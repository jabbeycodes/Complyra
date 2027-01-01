-- AI Phase 2, slice 1: shift-note drafting from what the DSP said or typed.
--
-- AI drafts, a person signs. Nothing here creates a new kind of record: the
-- draft fills the existing shift-note form and the DSP saves and signs it
-- through the existing flow. What this migration adds:
--
-- 1. Per-agency switch + monthly cost cap (agency_ai_settings), on top of the
--    existing BAA switch (ai_processing_enabled). Drafting runs only when
--    both are on and the month's metered spend is under the cap. A platform
--    drafting model (Flash-Lite class) on platform_ai_settings.
-- 2. ai_note_drafts: the audit log of every drafting request — what was sent
--    to the model (names already replaced), the checked draft the DSP saw
--    (known names replaced), a SHA-256 of the model's raw answer (never the
--    answer itself: it is unchecked text that can carry a name), tokens,
--    metered cost, and, once the DSP signs a note from it, which note, when,
--    and the text that was signed. Refusals (AI off, cap reached, person
--    discharged) and failures are logged too. Written only by the
--    draft-shift-note edge function (service role) and the note triggers.
--    ai_reserve_note_draft() is the hard cap: it checks the switches, the
--    discharge status and the month's spend under a per-agency row lock and
--    reserves the worst-case cost of the call in the same step, before any
--    model call. Concurrent requests therefore see each other's
--    reservations; the cap holds as long as each call stays within the worst
--    case reserved for it (see ai_reserve_note_draft below).
-- 3. shift_notes.ai_draft_id links a signed note to its draft. A trigger
--    checks the draft is the author's own, for this individual, unused; a
--    second trigger records the signing on the draft row.
-- 4. ai_note_drafting_status(agency) for the note form; operator RPCs to set
--    the switch, cap and drafting model; operator_ai_setup() reports the
--    month's metered spend per agency.

begin;

-- 1. Settings ---------------------------------------------------------------

alter table public.agency_ai_settings
  add column if not exists note_drafting_enabled boolean not null default false,
  add column if not exists monthly_ai_cap_cents integer not null default 2500;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'agency_ai_settings_monthly_ai_cap_cents_check'
  ) then
    alter table public.agency_ai_settings
      add constraint agency_ai_settings_monthly_ai_cap_cents_check
      check (monthly_ai_cap_cents between 0 and 1000000);
  end if;
end $$;

comment on column public.agency_ai_settings.note_drafting_enabled is
  'Shift-note drafting from the DSP''s words. Runs only when ai_processing_enabled is also on.';
comment on column public.agency_ai_settings.monthly_ai_cap_cents is
  'Hard monthly cap on metered AI drafting spend, in US cents. 0 = no drafting.';

alter table public.platform_ai_settings
  add column if not exists drafting_model text not null default 'gemini-3.5-flash-lite';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'platform_ai_settings_drafting_model_check'
  ) then
    alter table public.platform_ai_settings
      add constraint platform_ai_settings_drafting_model_check
      check (char_length(btrim(drafting_model)) between 1 and 120);
  end if;
end $$;

-- 2. The audit log ---------------------------------------------------------

create table if not exists public.ai_note_drafts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  program_id uuid references public.isp_programs (id) on delete set null,
  staff_user_id uuid not null references public.profiles (id) on delete cascade,
  -- pending = cost reserved, model call in flight (counts toward the cap at
  -- the reserved worst case until settled; a row left pending by a crashed
  -- call keeps counting at that worst case — the meter errs high).
  status text not null,
  input_mode text not null check (input_mode in ('voice', 'typed')),
  prompt_version text not null,
  model text,
  location text,
  -- Exactly what the model was sent. Names are replaced before sending, so
  -- this never holds a person's name from the DSP's words.
  prompt jsonb,
  -- SHA-256 (hex) of the model's raw answer. The answer itself is not kept:
  -- it is unchecked model text and may carry a name the scrubber did not know.
  raw_output_sha256 text check (raw_output_sha256 is null or raw_output_sha256 ~ '^[0-9a-f]{64}$'),
  -- The checked draft the DSP saw (accepted / held back / left out, sources).
  result jsonb,
  confidence text check (confidence in ('high', 'medium', 'low')),
  names_replaced integer not null default 0,
  prompt_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_microusd bigint not null default 0 check (cost_microusd >= 0),
  failure jsonb,
  -- Set when the DSP signs a note from this draft.
  note_id uuid references public.shift_notes (id) on delete set null,
  used_at timestamptz,
  final_summary text,
  summary_edited boolean,
  created_at timestamptz not null default now(),
  foreign key (individual_id, agency_id) references public.individuals (id, agency_id) on delete cascade
);

-- Idempotent shape for a database that ran an earlier draft of this file.
alter table public.ai_note_drafts drop column if exists raw_output;
alter table public.ai_note_drafts add column if not exists raw_output_sha256 text;
alter table public.ai_note_drafts drop constraint if exists ai_note_drafts_status_check;
alter table public.ai_note_drafts add constraint ai_note_drafts_status_check
  check (status in ('pending', 'drafted', 'failed', 'refused_off', 'refused_cap', 'refused_discharged'));

create index if not exists ai_note_drafts_agency_month_idx
  on public.ai_note_drafts (agency_id, created_at desc);
create index if not exists ai_note_drafts_staff_idx
  on public.ai_note_drafts (staff_user_id, created_at desc);
create unique index if not exists ai_note_drafts_note_uidx
  on public.ai_note_drafts (note_id) where note_id is not null;

alter table public.ai_note_drafts enable row level security;
alter table public.ai_note_drafts force row level security;
revoke all on table public.ai_note_drafts from public, anon, authenticated;
grant select on table public.ai_note_drafts to authenticated;

-- Read: the author (their own drafts), the agency's activity-log readers,
-- and the platform operator. Nobody writes through the API.
drop policy if exists ai_note_drafts_select on public.ai_note_drafts;
create policy ai_note_drafts_select on public.ai_note_drafts
for select to authenticated
using (
  (staff_user_id = (select auth.uid()) and (select private.has_agency(agency_id)))
  or (select private.can_read_activity_log(agency_id))
  or (select private.is_platform_admin())
);

-- Metered spend this calendar month (agency time, Central).
create or replace function private.ai_month_spend_microusd(p_agency_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(d.cost_microusd), 0)::bigint
  from ai_note_drafts d
  where d.agency_id = p_agency_id
    and d.created_at >= (date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago');
$$;

-- For the edge function (service role) only.
create or replace function public.ai_agency_month_spend(p_agency_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select private.ai_month_spend_microusd(p_agency_id);
$$;

revoke all on function private.ai_month_spend_microusd(uuid) from public, anon, authenticated;
revoke all on function public.ai_agency_month_spend(uuid) from public, anon, authenticated;
grant execute on function public.ai_agency_month_spend(uuid) to service_role;

-- The hard cap. One call per drafting request, from the edge function
-- (service role) right before the model call. Under a row lock on the
-- agency's settings (every reservation for the agency queues here) it:
--   * refuses when either switch is off (refused_off),
--   * refuses a discharged person's chart (refused_discharged),
--   * refuses when month spend + this reservation would pass the cap
--     (refused_cap) — spend includes other requests' open reservations,
--   * otherwise inserts the request as 'pending' at the reserved cost.
-- Every outcome is inserted as an audit row, so the refusal is logged in the
-- same step. The edge function then settles the row ('drafted' / 'failed')
-- with the metered cost. The meter is an estimate that errs high (list
-- price +10%, unknown models at the highest rate, and every attempt that
-- cannot be metered from usage — no usage numbers, a transport failure, or an
-- HTTP error — at its worst case). It can fall short of the real bill only if
-- a call uses more tokens than the worst case assumes (input at one token per
-- two characters of the whole request body, schema and config included;
-- output at twice the output cap); any such excess is recorded and counted
-- against every later request.
create or replace function public.ai_reserve_note_draft(
  p_agency_id uuid,
  p_individual_id uuid,
  p_program_id uuid,
  p_staff_user_id uuid,
  p_input_mode text,
  p_prompt_version text,
  p_model text,
  p_reserve_microusd bigint
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_settings agency_ai_settings%rowtype;
  v_status text;
  v_id uuid;
begin
  if p_reserve_microusd is null or p_reserve_microusd <= 0 then
    raise exception 'A drafting reservation must be a positive amount.' using errcode = '22023';
  end if;
  select * into v_settings from agency_ai_settings where agency_id = p_agency_id for update;
  if not found
     or not coalesce(v_settings.ai_processing_enabled, false)
     or not coalesce(v_settings.note_drafting_enabled, false) then
    v_status := 'refused_off';
  elsif private.individual_is_discharged(p_individual_id) then
    v_status := 'refused_discharged';
  elsif v_settings.monthly_ai_cap_cents <= 0
     or private.ai_month_spend_microusd(p_agency_id) + p_reserve_microusd
        > v_settings.monthly_ai_cap_cents::bigint * 10000 then
    v_status := 'refused_cap';
  else
    v_status := 'pending';
  end if;
  insert into ai_note_drafts (agency_id, individual_id, program_id, staff_user_id, status, input_mode,
                              prompt_version, model, cost_microusd)
  values (p_agency_id, p_individual_id, p_program_id, p_staff_user_id, v_status, p_input_mode,
          p_prompt_version,
          case when v_status = 'pending' then p_model end,
          case when v_status = 'pending' then p_reserve_microusd else 0 end)
  returning id into v_id;
  return jsonb_build_object('status', v_status, 'id', v_id);
end;
$$;

revoke all on function public.ai_reserve_note_draft(uuid, uuid, uuid, uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.ai_reserve_note_draft(uuid, uuid, uuid, uuid, text, text, text, bigint) to service_role;

-- 3. Link a signed note to its draft ----------------------------------------

alter table public.shift_notes
  add column if not exists ai_draft_id uuid references public.ai_note_drafts (id) on delete set null;

create unique index if not exists shift_notes_ai_draft_uidx
  on public.shift_notes (ai_draft_id) where ai_draft_id is not null;

comment on column public.shift_notes.ai_draft_id is
  'The AI draft this note was written from. The note itself is the DSP''s, edited and signed by them.';

create or replace function private.shift_notes_ai_draft_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draft ai_note_drafts%rowtype;
begin
  if new.ai_draft_id is null then
    if tg_op = 'UPDATE' and old.ai_draft_id is not null then
      raise exception 'The AI draft link on a note cannot be removed.' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.ai_draft_id is not distinct from old.ai_draft_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.ai_draft_id is not null then
    raise exception 'The AI draft link on a note cannot be changed.' using errcode = '42501';
  end if;
  select * into v_draft from ai_note_drafts where id = new.ai_draft_id;
  if not found
     or v_draft.agency_id is distinct from new.agency_id
     or v_draft.individual_id is distinct from new.individual_id
     or v_draft.staff_user_id is distinct from new.staff_user_id
     or v_draft.status <> 'drafted'
     or v_draft.note_id is not null then
    raise exception 'This AI draft is not yours for this note.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists shift_notes_ai_draft_guard on public.shift_notes;
create trigger shift_notes_ai_draft_guard
before insert or update of ai_draft_id on public.shift_notes
for each row execute function private.shift_notes_ai_draft_guard();

create or replace function private.shift_notes_ai_draft_record()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.ai_draft_id is null then
    return null;
  end if;
  update ai_note_drafts d
     set note_id = new.id,
         used_at = coalesce(d.used_at, now()),
         final_summary = new.summary,
         summary_edited = new.summary is distinct from (d.result->>'summary')
   where d.id = new.ai_draft_id;
  return null;
end;
$$;

drop trigger if exists shift_notes_ai_draft_record on public.shift_notes;
create trigger shift_notes_ai_draft_record
after insert or update of ai_draft_id, summary on public.shift_notes
for each row execute function private.shift_notes_ai_draft_record();

revoke all on function private.shift_notes_ai_draft_guard() from public, anon, authenticated;
revoke all on function private.shift_notes_ai_draft_record() from public, anon, authenticated;

-- 4. Status for the note form ------------------------------------------------

create or replace function public.ai_note_drafting_status(p_agency_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_settings agency_ai_settings%rowtype;
  v_enabled boolean;
  v_spent bigint;
begin
  if not (select private.has_agency(p_agency_id)) then
    raise exception 'Not a member of this agency.' using errcode = '42501';
  end if;
  select * into v_settings from agency_ai_settings where agency_id = p_agency_id;
  v_enabled := coalesce(v_settings.ai_processing_enabled, false) and coalesce(v_settings.note_drafting_enabled, false);
  if not v_enabled then
    return jsonb_build_object('enabled', false, 'cap_reached', false);
  end if;
  v_spent := private.ai_month_spend_microusd(p_agency_id);
  return jsonb_build_object(
    'enabled', true,
    'cap_reached', v_settings.monthly_ai_cap_cents <= 0 or v_spent >= v_settings.monthly_ai_cap_cents::bigint * 10000
  );
end;
$$;

revoke all on function public.ai_note_drafting_status(uuid) from public, anon;
grant execute on function public.ai_note_drafting_status(uuid) to authenticated;

-- 5. Operator controls -------------------------------------------------------

create or replace function public.operator_set_agency_note_drafting(
  p_agency_id uuid,
  p_enabled boolean,
  p_monthly_cap_cents integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old agency_ai_settings%rowtype;
  v_enabled boolean := coalesce(p_enabled, false);
begin
  perform private.assert_ai_operator();
  if p_agency_id is null or not exists (select 1 from agencies where id = p_agency_id) then
    raise exception 'Agency not found.' using errcode = '22023';
  end if;
  if p_monthly_cap_cents is null or p_monthly_cap_cents < 0 or p_monthly_cap_cents > 1000000 then
    raise exception 'Enter a monthly cap between $0 and $10,000.' using errcode = '22023';
  end if;
  select * into v_old from agency_ai_settings where agency_id = p_agency_id;
  if v_enabled and not coalesce(v_old.ai_processing_enabled, false) then
    raise exception 'Turn AI on for this agency (Google Cloud BAA and agency authorization) before turning on note drafting.' using errcode = '22023';
  end if;
  if v_old.agency_id is null then
    insert into agency_ai_settings (agency_id, ai_processing_enabled, note_drafting_enabled, monthly_ai_cap_cents, updated_by, updated_at)
    values (p_agency_id, false, false, p_monthly_cap_cents, auth.uid(), now());
  else
    update agency_ai_settings
       set note_drafting_enabled = v_enabled,
           monthly_ai_cap_cents = p_monthly_cap_cents,
           updated_by = auth.uid(),
           updated_at = now()
     where agency_id = p_agency_id;
  end if;
  insert into ai_settings_changes (agency_id, actor, change)
  values (p_agency_id, auth.uid(), jsonb_build_object(
    'note_drafting_enabled', jsonb_build_object('from', coalesce(v_old.note_drafting_enabled, false), 'to', v_enabled),
    'monthly_ai_cap_cents', jsonb_build_object('from', v_old.monthly_ai_cap_cents, 'to', p_monthly_cap_cents)
  ));
end;
$$;

create or replace function public.operator_set_drafting_model(p_model text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_model text;
  v_old text;
begin
  perform private.assert_ai_operator();
  v_model := private.ai_model_or_null(p_model);
  if v_model is null then
    raise exception 'Enter the drafting model.' using errcode = '22023';
  end if;
  select drafting_model into v_old from platform_ai_settings where id;
  update platform_ai_settings
     set drafting_model = v_model, updated_at = now(), updated_by = auth.uid()
   where id;
  insert into ai_settings_changes (agency_id, actor, change)
  values (null, auth.uid(), jsonb_build_object('drafting_model', jsonb_build_object('from', v_old, 'to', v_model)));
end;
$$;

-- operator_ai_setup(): as 20261204210000, plus drafting fields and spend.
create or replace function public.operator_ai_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_platform platform_ai_settings%rowtype;
  v_agencies jsonb;
  v_month_start timestamptz := date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago';
begin
  perform private.assert_ai_operator();
  select * into v_platform from platform_ai_settings where id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'agency_id', a.id,
    'name', a.name,
    'agency_code', a.agency_code,
    'enabled', coalesce(s.ai_processing_enabled, false),
    'model', s.model,
    'effective_model', coalesce(s.model, v_platform.default_model),
    'authorization_confirmed_at', s.authorization_confirmed_at,
    'authorization_confirmed_by_name', cp.full_name,
    'updated_at', s.updated_at,
    'updated_by_name', up.full_name,
    'note_drafting_enabled', coalesce(s.note_drafting_enabled, false),
    'monthly_ai_cap_cents', coalesce(s.monthly_ai_cap_cents, 2500),
    'month_spend_microusd', coalesce(m.spend, 0),
    'month_drafts', coalesce(m.drafts, 0),
    'month_drafts_signed', coalesce(m.signed, 0)
  ) order by a.name, a.id), '[]'::jsonb)
    into v_agencies
  from agencies a
  left join agency_ai_settings s on s.agency_id = a.id
  left join profiles cp on cp.id = s.authorization_confirmed_by
  left join profiles up on up.id = s.updated_by
  left join lateral (
    select sum(d.cost_microusd)::bigint as spend,
           count(*) filter (where d.status = 'drafted')::int as drafts,
           count(d.note_id)::int as signed
    from ai_note_drafts d
    where d.agency_id = a.id and d.created_at >= v_month_start
  ) m on true;

  return jsonb_build_object(
    'platform', jsonb_build_object(
      'default_model', v_platform.default_model,
      'drafting_model', v_platform.drafting_model,
      'last_check_at', v_platform.last_check_at,
      'last_check_ok', v_platform.last_check_ok,
      'last_check_model', v_platform.last_check_model,
      'last_check_error', v_platform.last_check_error,
      'vertex_project_id', v_platform.vertex_project_id,
      'vertex_location', v_platform.vertex_location,
      'updated_at', v_platform.updated_at
    ),
    'agencies', v_agencies
  );
end;
$$;

revoke all on function public.operator_set_agency_note_drafting(uuid, boolean, integer) from public, anon;
revoke all on function public.operator_set_drafting_model(text) from public, anon;
revoke all on function public.operator_ai_setup() from public, anon;
grant execute on function public.operator_set_agency_note_drafting(uuid, boolean, integer) to authenticated;
grant execute on function public.operator_set_drafting_model(text) to authenticated;
grant execute on function public.operator_ai_setup() to authenticated;

-- Standard guards for the new table: family viewers are denied (restrictive
-- viewer guard), and it carries individual_id, so it gets the discharged-person
-- write guard like every other care table. That guard passes the service role
-- through, so it does NOT stop drafting for a discharged person on its own:
-- ai_reserve_note_draft() refuses a discharged chart before any model call,
-- and the edge function checks the person's status first as well. pgTAP
-- (supabase/tests/ai_shift_note_drafting.sql) proves the viewer and
-- discharge cases.
select private.apply_viewer_guard('public.ai_note_drafts');
select private.apply_discharge_write_guard();

commit;
