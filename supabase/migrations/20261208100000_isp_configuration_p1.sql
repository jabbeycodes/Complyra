-- ============================================================================
-- ISP workflow P1 (founder spec PCSP_EXTRACTION_ISP_WORKFLOW_2026-12-07):
-- editable proposals → one-tap Add / Decline → the system DISTRIBUTES each
-- accepted item → a DRAFT ISP Data configuration → publish → acknowledge.
--
-- Reuses the Issue #80 ISP Data model instead of a parallel one: the
-- configuration IS an isp_programs row (draft → approved = "published") and
-- its isp_program_tasks are what staff score in shift notes. This migration:
--
--   1. Grantable permissions. private.has_permission() also honors a
--      per-person grant in hr_staff_permission_grants for the pipeline keys
--      (documents.upload, documents.review, isp.configure), so an
--      administrator can grant any one staff member — HM, nurse, even a
--      DSP — the capability without changing their role. PM holds them by
--      role default. set_pipeline_permission_grant() grants / revokes,
--      logged to the Activity log with actor + time. The definition also
--      carries #434's qa.audit (QA auditor, program managers) grant branch
--      — the same union as 20261208160000_qa_auditor_grant.sql — so the
--      hosted function honours all four grantable keys whichever of the
--      two migrations is applied last.
--   2. Schema: isp_programs gains source_upload_id / site_id /
--      requires_acknowledgement; isp_program_tasks gains section,
--      group_title, a per-task scoring method, frequency, measure target,
--      scheduled checks and the source proposal; isp_scoring_methods gains
--      a stable scale_key; medication_orders gains source provenance; new
--      isp_program_acknowledgements.
--   3. Data-layer gates: draft programs and their tasks are invisible to
--      anyone without isp.configure (or the Issue #80 configuring roles);
--      a shift note can only be written against a PUBLISHED program, and
--      against an acknowledgement-required program only by someone who
--      acknowledged that publish.
--   4. activate_trackable_item() distributes: outcomes / protocols /
--      behavior supports / recurring orders → tasks in the draft
--      configuration; providers → profile care team; medications → DRAFT
--      medication orders. Providers and medications are deduped against the
--      chart first ("already on chart" — never duplicated). Every placement
--      writes an Activity log entry naming the accepter.
--   5. accept_trackable_item() — the one-tap Add. remove_placed_record()
--      undoes a placement. save_isp_configuration_tasks(),
--      update_isp_configuration(), publish_isp_configuration(),
--      acknowledge_isp_program(), isp_configuration_readiness().
--
-- Idempotent: columns use "if not exists", constraints / policies /
-- triggers are dropped before they are created, functions are
-- create-or-replace.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Grantable pipeline permissions
-- ----------------------------------------------------------------------------

create or replace function private.has_permission(p_agency_id uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (ar.permissions ->> p_key)::boolean
    from public.memberships m
    join public.agency_roles ar
      on ar.agency_id = m.agency_id
     and ar.template_key = coalesce(m.role_key, m.role::text)
    where m.user_id = auth.uid()
      and m.agency_id = p_agency_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    limit 1
  ), false)
  or (
    -- ISP workflow P1: the pipeline capabilities are grantable per person.
    p_key = any (array['documents.upload', 'documents.review', 'isp.configure'])
    and exists (
      select 1
      from public.hr_staff_permission_grants g
      join public.memberships m
        on m.user_id = g.staff_id
       and m.agency_id = g.agency_id
      where g.agency_id = p_agency_id
        and g.staff_id = auth.uid()
        and g.permission_key = p_key
        and g.revoked_at is null
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
  )
  or (
    -- QA auditor grant (#434, 20261208160000_qa_auditor_grant.sql):
    -- program managers only. Carried here so this definition is the same
    -- union as #434's — whichever of the two migrations is applied last
    -- (hosted applies this one by hand after #434), all four grantable
    -- keys stay honoured.
    p_key = 'qa.audit'
    and exists (
      select 1
      from public.memberships m
      join public.hr_staff_permission_grants g
        on g.agency_id = m.agency_id
       and g.staff_id = m.user_id
       and g.permission_key = 'qa.audit'
       and g.revoked_at is null
      where m.user_id = auth.uid()
        and m.agency_id = p_agency_id
        and coalesce(m.role_key, m.role::text) = 'program_manager'
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
  );
$$;

create or replace function private.pipeline_permission_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'documents.upload' then 'Upload a PCSP'
    when 'documents.review' then 'Review PCSP proposals (Add / Decline)'
    when 'isp.configure' then 'Edit and publish ISP data'
    else p_key
  end;
$$;

-- Grant (p_granted = true) or revoke one pipeline capability for one person.
-- Administrators only (roles.manage). Logged to the Activity log.
create or replace function public.set_pipeline_permission_grant(
  p_staff_id uuid,
  p_permission_key text,
  p_granted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
  v_row public.hr_staff_permission_grants%rowtype;
  v_actor_name text;
  v_staff_name text;
begin
  if p_permission_key is null
     or p_permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure']) then
    raise exception 'That permission cannot be granted here.';
  end if;

  select m.agency_id into v_agency_id
  from public.memberships m
  where m.user_id = p_staff_id
    and exists (
      select 1 from public.memberships c
      where c.user_id = auth.uid() and c.agency_id = m.agency_id
    )
  limit 1;
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can change access.';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = p_staff_id;

  if coalesce(p_granted, false) then
    select * into v_row
    from public.hr_staff_permission_grants
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    limit 1;
    if v_row.id is null then
      insert into public.hr_staff_permission_grants
        (agency_id, staff_id, permission_key, granted_by)
      values (v_agency_id, p_staff_id, p_permission_key, auth.uid())
      returning * into v_row;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_granted', 'profile', p_staff_id,
        format('%s granted %s the permission "%s".',
          coalesce(v_actor_name, 'An administrator'), coalesce(v_staff_name, 'a staff member'),
          private.pipeline_permission_label(p_permission_key)),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  else
    update public.hr_staff_permission_grants
    set revoked_at = now(), revoked_by = auth.uid()
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    returning * into v_row;
    if v_row.id is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_revoked', 'profile', p_staff_id,
        format('%s revoked the permission "%s" from %s.',
          coalesce(v_actor_name, 'An administrator'),
          private.pipeline_permission_label(p_permission_key),
          coalesce(v_staff_name, 'a staff member')),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  end if;

  return coalesce(to_jsonb(v_row), '{}'::jsonb);
end;
$$;

-- Every pipeline grant in the caller's agency (active and revoked), with names.
create or replace function public.list_pipeline_permission_grants()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
begin
  select agency_id into v_agency_id from public.memberships where user_id = auth.uid() limit 1;
  if v_agency_id is null or not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can view access grants.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id,
      'agency_id', g.agency_id,
      'staff_id', g.staff_id,
      'permission_key', g.permission_key,
      'granted_by', g.granted_by,
      'granted_by_name', coalesce(gp.full_name, ''),
      'granted_at', g.granted_at,
      'revoked_at', g.revoked_at,
      'revoked_by', g.revoked_by
    ) order by g.granted_at desc)
    from public.hr_staff_permission_grants g
    left join public.profiles gp on gp.id = g.granted_by
    where g.agency_id = v_agency_id
      and g.permission_key = any (array['documents.upload', 'documents.review', 'isp.configure'])
  ), '[]'::jsonb);
end;
$$;

-- The table's existing write policy (hub.manage_pay_settings, from the HR
-- kiosk time-clock feature) must not become a side door: pipeline keys are
-- written ONLY by set_pipeline_permission_grant() (roles.manage, logged).
-- Restrictive per-command policies so the staffer's own SELECT still works.
drop policy if exists hr_staff_permission_grants_pipeline_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_pipeline_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure']));

drop policy if exists hr_staff_permission_grants_pipeline_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_pipeline_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure']))
with check (permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure']));

drop policy if exists hr_staff_permission_grants_pipeline_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_pipeline_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure']));

-- ----------------------------------------------------------------------------
-- 2. Schema
-- ----------------------------------------------------------------------------

alter table public.isp_scoring_methods
  add column if not exists scale_key text null;
create unique index if not exists isp_scoring_methods_scale_key_uniq
  on public.isp_scoring_methods (agency_id, scale_key)
  where scale_key is not null;

alter table public.isp_programs
  add column if not exists source_upload_id uuid null
    references public.document_uploads (id) on delete set null,
  add column if not exists site_id uuid null
    references public.sites (id) on delete set null,
  add column if not exists requires_acknowledgement boolean not null default false;
create index if not exists isp_programs_source_upload_idx
  on public.isp_programs (source_upload_id)
  where source_upload_id is not null;

alter table public.isp_program_tasks
  add column if not exists section text not null default 'outcome',
  add column if not exists group_title text not null default '',
  add column if not exists scoring_method_id uuid null
    references public.isp_scoring_methods (id) on delete set null,
  add column if not exists frequency text not null default 'per_shift',
  add column if not exists measure_target text not null default '',
  add column if not exists check_schedule text not null default '',
  add column if not exists source_item_id uuid null
    references public.document_trackable_items (id) on delete set null;

alter table public.isp_program_tasks
  drop constraint if exists isp_program_tasks_section_check;
alter table public.isp_program_tasks
  add constraint isp_program_tasks_section_check
  check (section in ('outcome', 'protocol', 'behavior', 'standing_order'));
alter table public.isp_program_tasks
  drop constraint if exists isp_program_tasks_frequency_check;
alter table public.isp_program_tasks
  add constraint isp_program_tasks_frequency_check
  check (frequency in ('per_shift', 'daily', 'weekly'));
create index if not exists isp_program_tasks_source_item_idx
  on public.isp_program_tasks (source_item_id)
  where source_item_id is not null;

alter table public.medication_orders
  add column if not exists source text not null default 'manual',
  add column if not exists source_item_id uuid null
    references public.document_trackable_items (id) on delete set null;
alter table public.medication_orders
  drop constraint if exists medication_orders_source_check;
alter table public.medication_orders
  add constraint medication_orders_source_check
  check (source in ('manual', 'pcsp'));

create table if not exists public.isp_program_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  program_id uuid not null references public.isp_programs (id) on delete cascade,
  staff_user_id uuid not null references public.profiles (id) on delete cascade,
  staff_name text not null default '',
  -- The publish this acknowledgement answers (isp_programs.approved_at then).
  published_at timestamptz not null,
  acknowledged_at timestamptz not null default now(),
  unique (program_id, staff_user_id, published_at)
);
create index if not exists isp_program_acknowledgements_program_idx
  on public.isp_program_acknowledgements (program_id, staff_user_id);

alter table public.isp_program_acknowledgements enable row level security;
alter table public.isp_program_acknowledgements force row level security;
-- Fail-closed family-viewer guard (20261206220000_family_viewer_access):
-- every RLS table refuses viewer accounts; pgTAP family_viewer_access.sql
-- asserts it on every table.
select private.apply_viewer_guard('public.isp_program_acknowledgements');

drop policy if exists isp_program_acknowledgements_select on public.isp_program_acknowledgements;
create policy isp_program_acknowledgements_select on public.isp_program_acknowledgements
for select to authenticated
using (
  exists (
    select 1 from public.isp_programs p
    where p.id = isp_program_acknowledgements.program_id
      and (select private.can_read_individual(p.agency_id, p.individual_id))
  )
);
-- No write policy: acknowledge_isp_program() is the only writer.
grant select on public.isp_program_acknowledgements to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Data-layer gates
-- ----------------------------------------------------------------------------

-- Drafts are invisible to everyone who cannot configure ISP data.
drop policy if exists isp_programs_draft_visibility on public.isp_programs;
create policy isp_programs_draft_visibility on public.isp_programs
as restrictive for select to authenticated
using (
  status <> 'draft'
  or (select private.has_permission(agency_id, 'isp.configure'))
  or (select private.role_key_in(agency_id, '{administrator,program_manager,degreed_professional_manager}'))
);

drop policy if exists isp_program_tasks_draft_visibility on public.isp_program_tasks;
create policy isp_program_tasks_draft_visibility on public.isp_program_tasks
as restrictive for select to authenticated
using (
  exists (
    select 1 from public.isp_programs p
    where p.id = isp_program_tasks.program_id
      and (
        p.status <> 'draft'
        or (select private.has_permission(p.agency_id, 'isp.configure'))
        or (select private.role_key_in(p.agency_id, '{administrator,program_manager,degreed_professional_manager}'))
      )
  )
);

-- Shift notes against an ISP Data configuration (requires_acknowledgement —
-- every program the configuration workspace creates): only once it is
-- PUBLISHED, and only by someone who acknowledged that publish. Legacy
-- Issue #80 programs keep their existing rules. Service-role writes (no
-- auth.uid()) pass.
create or replace function private.shift_notes_isp_entry_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
  v_requires boolean;
  v_published_at timestamptz;
begin
  if v_uid is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.program_id is not distinct from old.program_id then
    return new;
  end if;
  select status, requires_acknowledgement, approved_at
    into v_status, v_requires, v_published_at
  from public.isp_programs
  where id = new.program_id;
  if not coalesce(v_requires, false) then
    return new;
  end if;
  if v_status is distinct from 'approved' then
    raise exception 'Notes can only be entered against a published ISP program.'
      using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.isp_program_acknowledgements a
    where a.program_id = new.program_id
      and a.staff_user_id = v_uid
      and a.published_at = v_published_at
  ) then
    raise exception 'Acknowledge this Individual''s plan and tasks before entering data.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists shift_notes_isp_entry_gate on public.shift_notes;
create trigger shift_notes_isp_entry_gate
before insert or update on public.shift_notes
for each row execute function private.shift_notes_isp_entry_gate();

-- ----------------------------------------------------------------------------
-- 4. Distribution helpers (mirror src/data/ispConfiguration.ts)
-- ----------------------------------------------------------------------------

create or replace function private.isp_jtext(p_value jsonb)
returns text
language sql
immutable
as $$
  select case jsonb_typeof(p_value)
    when 'string' then btrim(p_value #>> '{}')
    when 'array' then coalesce((
      select string_agg(btrim(e #>> '{}'), '; ')
      from jsonb_array_elements(p_value) e
      where jsonb_typeof(e) = 'string' and btrim(e #>> '{}') <> ''
    ), '')
    else ''
  end;
$$;

create or replace function private.isp_text_list(p_value jsonb)
returns text[]
language sql
immutable
as $$
  select case jsonb_typeof(p_value)
    when 'array' then coalesce((
      select array_agg(btrim(e #>> '{}') order by ord)
      from jsonb_array_elements(p_value) with ordinality as t(e, ord)
      where jsonb_typeof(e) = 'string' and btrim(e #>> '{}') <> ''
    ), '{}'::text[])
    when 'string' then coalesce((
      select array_agg(btrim(part) order by ord)
      from regexp_split_to_table(p_value #>> '{}', E'\\n|;') with ordinality as t(part, ord)
      where btrim(part) <> ''
    ), '{}'::text[])
    else '{}'::text[]
  end;
$$;

create or replace function private.isp_infer_scale(p_text text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(p_text, '')) ~ '(independen|verbal prompt|physical prompt|partial assist|full assist|hand[- ]over[- ]hand|level of (assist|support|prompt)|prompt level)'
      then 'independence'
    when lower(coalesce(p_text, '')) ~ '([0-9]+\s*(x|times?)\M|\mnumber of\M|\mcount\M|\mat least [0-9]|≥|>=|\m[0-9]+\s*(oz|ounces|ml|minutes?|steps|percent)\M|%)'
      then 'numeric'
    else 'yes_no_refused'
  end;
$$;

create or replace function private.isp_infer_frequency(p_text text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(p_text, '')) ~ '(per|each|every|all) shifts?' then 'per_shift'
    when lower(coalesce(p_text, '')) ~ '(weekly|per week|a week|each week|every week|/\s*week|/wk)' then 'weekly'
    when lower(coalesce(p_text, '')) ~ '(daily|per day|a day|each day|every day|\mqd\M|nightly|(each|every) (morning|evening|night))' then 'daily'
    else 'per_shift'
  end;
$$;

create or replace function private.isp_is_recurring(p_text text)
returns boolean
language sql
immutable
as $$
  select lower(coalesce(p_text, '')) ~ '((per|each|every) shift|daily|every day|each day|\mq\s?[0-9]+\s?h\M|every [0-9]+ hours?|times? (a|per) day|\mbid\M|\mtid\M|\mqid\M|each (meal|morning|evening|night)|with (each|every) meal|at least|≥|>=|minimum of|[0-9]+\s*(oz|ounces|ml|cups?)\M|reposition|turn(ed)? every)';
$$;

create or replace function private.med_match_key(p_name text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    lower(coalesce(p_name, '')),
    '\m[0-9]+(\.[0-9]+)?\s*(mg|mcg|g|ml|units?|iu|%)', ' ', 'g'),
    '\m(tablets?|tabs?|capsules?|caps?|oral|solution|suspension|liquid)\M', ' ', 'g'),
    '[^a-z0-9 ]', ' ', 'g'),
    '\s+', ' ', 'g'));
$$;

create or replace function private.medications_match(p_a text, p_b text)
returns boolean
language sql
immutable
as $$
  select x <> '' and y <> ''
    and (x = y or x like y || ' %' or y like x || ' %')
  from (select private.med_match_key(p_a) as x, private.med_match_key(p_b) as y) k;
$$;

create or replace function private.provider_match_key(p_name text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    lower(coalesce(p_name, '')),
    '^\s*(dr\.?|doctor)\s+', ''),
    ',?\s*\m(md|do|np|pa-?c|aprn|rn|dds|dmd|phd)\M\.?', ' ', 'g'),
    '[^a-z0-9 ]', ' ', 'g'),
    '\s+', ' ', 'g'));
$$;

-- The agency's scoring method for a stable scale, created on first use.
create or replace function private.isp_scale_method(p_agency_id uuid, p_scale_key text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_key text := case when p_scale_key in ('independence', 'yes_no_refused', 'numeric')
                     then p_scale_key else 'yes_no_refused' end;
  v_name text;
  v_levels jsonb;
begin
  select id into v_id from public.isp_scoring_methods
  where agency_id = p_agency_id and scale_key = v_key
  limit 1;
  if v_id is not null then
    return v_id;
  end if;
  v_name := case v_key
    when 'independence' then 'Independence scale'
    when 'numeric' then 'Count toward a target'
    else 'Yes / No / Refused'
  end;
  select jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid(), 'caption', l.caption, 'short_label', l.short_label,
      'reportable', true, 'sort_order', l.ord - 1) order by l.ord)
    into v_levels
  from unnest(
    case v_key
      when 'independence' then array['Independent', 'Verbal prompt', 'Partial assist', 'Full assist']
      when 'numeric' then array['Completed', 'Not completed', 'Refused']
      else array['Yes', 'No', 'Refused']
    end,
    case v_key
      when 'independence' then array['I', 'VP', 'PA', 'FA']
      when 'numeric' then array['C', 'NC', 'R']
      else array['Y', 'N', 'R']
    end
  ) with ordinality as l(caption, short_label, ord);
  insert into public.isp_scoring_methods (agency_id, name, levels, scale_key, created_by_name)
  values (p_agency_id, v_name, v_levels, v_key, 'Complyrer')
  on conflict (agency_id, scale_key) where scale_key is not null do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.isp_scoring_methods
    where agency_id = p_agency_id and scale_key = v_key limit 1;
  end if;
  return v_id;
end;
$$;

-- The DRAFT configuration an upload's accepted items distribute into.
-- Accepting more items after the configuration was published opens a new
-- draft revision that starts from the published tasks.
create or replace function private.isp_draft_configuration(p_upload_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.document_uploads%rowtype;
  v_extraction public.document_extractions%rowtype;
  v_id uuid;
  v_published public.isp_programs%rowtype;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_effective date;
  v_expires date;
  v_actor_name text;
begin
  select * into v_upload from public.document_uploads where id = p_upload_id;
  select id into v_id from public.isp_programs
  where source_upload_id = p_upload_id and status = 'draft'
  order by created_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;

  select * into v_extraction from public.document_extractions where upload_id = p_upload_id;
  begin
    v_effective := nullif(v_extraction.extracted_data -> 'plan' ->> 'effective_date', '')::date;
  exception when others then v_effective := null;
  end;
  begin
    v_expires := nullif(v_extraction.extracted_data -> 'plan' ->> 'expiry_date', '')::date;
  exception when others then v_expires := null;
  end;
  v_effective := coalesce(v_effective, v_today);
  if v_expires is null or v_expires < v_effective then
    v_expires := (v_effective + interval '12 months' - interval '1 day')::date;
  end if;
  select full_name into v_actor_name from public.profiles where id = auth.uid();

  select * into v_published from public.isp_programs
  where source_upload_id = p_upload_id and status = 'approved'
  order by approved_at desc nulls last limit 1;

  insert into public.isp_programs
    (agency_id, individual_id, plan_year, name, effective_on, expires_on,
     schedule, max_entries_per_day, scoring_method_id, status,
     goal_service, completion_criteria, schedule_comment,
     source_upload_id, site_id, requires_acknowledgement,
     created_by, created_by_name)
  values
    (v_upload.agency_id, v_upload.individual_id, to_char(v_effective, 'YYYY'),
     left('ISP data — ' || v_upload.original_filename, 200),
     coalesce(v_published.effective_on, v_effective),
     coalesce(v_published.expires_on, v_expires),
     'per_shift', 3,
     coalesce(v_published.scoring_method_id,
              private.isp_scale_method(v_upload.agency_id, 'yes_no_refused')),
     'draft', coalesce(v_published.goal_service, ''), '', '',
     p_upload_id, v_upload.site_id, true,
     auth.uid(), coalesce(v_actor_name, ''))
  returning id into v_id;

  if v_published.id is not null then
    insert into public.isp_program_tasks
      (program_id, title, instructions, sort_order, section, group_title,
       scoring_method_id, frequency, measure_target, check_schedule, source_item_id)
    select v_id, title, instructions, sort_order, section, group_title,
           scoring_method_id, frequency, measure_target, check_schedule, source_item_id
    from public.isp_program_tasks where program_id = v_published.id;
  end if;
  return v_id;
end;
$$;

-- Does an accepted proposal feed ISP Data? (planIspTasks() non-empty.)
create or replace function private.isp_item_feeds_isp(p_item public.document_trackable_items)
returns boolean
language sql
stable
as $$
  select case
    when p_item.item_type in ('isp_goal', 'protocol_needs_delegation', 'behavior_support') then true
    when p_item.item_type in ('diet_order', 'physician_order') then
      case when jsonb_typeof(p_item.detail -> 'standing_task') = 'boolean'
           then (p_item.detail ->> 'standing_task')::boolean
           else private.isp_is_recurring(
             coalesce(nullif(private.isp_jtext(p_item.detail -> 'description'), ''), p_item.title)
             || ' ' || private.isp_jtext(p_item.detail -> 'frequency'))
      end
    else false
  end;
$$;

-- Append the tasks one accepted proposal distributes into (planIspTasks()).
create or replace function private.isp_append_item_tasks(
  p_program_id uuid,
  p_item public.document_trackable_items
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d jsonb := coalesce(p_item.detail, '{}'::jsonb);
  v_title text := left(btrim(regexp_replace(p_item.title,
    '^(protocol needs delegation|behavior support|diet|provider|medication|diagnosis|allergy)\s*:\s*', '', 'i')), 200);
  v_section text;
  v_group text;
  v_steps text[];
  v_instructions text := '';
  v_scale text;
  v_frequency text;
  v_target text := '';
  v_check text := btrim(private.isp_jtext(v_d -> 'check_schedule'));
  v_measure text;
  v_tracking text;
  v_desc text;
  v_method uuid;
  v_sort integer;
  v_count integer;
  v_agency uuid;
begin
  if not private.isp_item_feeds_isp(p_item) then
    return 0;
  end if;
  select agency_id into v_agency from public.isp_programs where id = p_program_id;

  if p_item.item_type = 'isp_goal' then
    v_measure := private.isp_jtext(v_d -> 'measurement');
    v_tracking := private.isp_jtext(v_d -> 'tracking_frequency');
    v_desc := private.isp_jtext(v_d -> 'description');
    v_section := 'outcome';
    v_group := v_title;
    v_scale := coalesce(nullif(v_d ->> 'scoring_scale', ''),
                        private.isp_infer_scale(v_measure || ' ' || v_desc));
    v_frequency := coalesce(nullif(v_d ->> 'frequency_key', ''),
                            private.isp_infer_frequency(v_tracking || ' ' || v_measure));
    v_target := case
      when jsonb_typeof(v_d -> 'measure_target') = 'string' then btrim(v_d ->> 'measure_target')
      when v_scale = 'numeric' then concat_ws(' — ', nullif(v_measure, ''), nullif(v_tracking, ''))
      else '' end;
    v_steps := private.isp_text_list(v_d -> 'support_strategies');
    v_instructions := v_desc;
  elsif p_item.item_type = 'protocol_needs_delegation' then
    v_section := 'protocol';
    v_group := coalesce(nullif(private.isp_jtext(v_d -> 'protocol_name'), ''), v_title);
    v_scale := coalesce(nullif(v_d ->> 'scoring_scale', ''), 'yes_no_refused');
    v_frequency := coalesce(nullif(v_d ->> 'frequency_key', ''), 'per_shift');
    v_steps := private.isp_text_list(v_d -> 'steps');
    if cardinality(v_steps) = 0 then
      v_steps := array['Follow the ' || v_group];
    end if;
    v_instructions := private.isp_jtext(v_d -> 'description');
  elsif p_item.item_type = 'behavior_support' then
    v_section := 'behavior';
    v_group := coalesce(nullif(private.isp_jtext(v_d -> 'behavior'), ''),
                        nullif(private.isp_jtext(v_d -> 'description'), ''), v_title);
    v_scale := coalesce(nullif(v_d ->> 'scoring_scale', ''), 'yes_no_refused');
    v_frequency := coalesce(nullif(v_d ->> 'frequency_key', ''), 'per_shift');
    v_steps := array['Did ' || left(v_group, 160) || ' occur?'];
    v_instructions := btrim('If yes, record what happened before, what the person did, and the support used.'
      || case when private.isp_jtext(v_d -> 'strategies') <> ''
              then ' Supports: ' || private.isp_jtext(v_d -> 'strategies') else '' end);
    v_check := coalesce(nullif(private.isp_jtext(v_d -> 'record_when'), ''), 'Each occurrence');
  else
    v_section := 'standing_order';
    v_group := case when p_item.item_type = 'diet_order' then 'Diet order' else 'Physician order' end;
    v_scale := coalesce(nullif(v_d ->> 'scoring_scale', ''), 'yes_no_refused');
    v_frequency := coalesce(nullif(v_d ->> 'frequency_key', ''), 'per_shift');
    v_steps := array[coalesce(nullif(private.isp_jtext(v_d -> 'description'), ''), v_title)];
    v_instructions := private.isp_jtext(v_d -> 'frequency');
  end if;

  if cardinality(coalesce(v_steps, '{}'::text[])) = 0 then
    v_steps := array[v_title];
  end if;
  if v_scale not in ('independence', 'yes_no_refused', 'numeric') then
    v_scale := 'yes_no_refused';
  end if;
  if v_frequency not in ('per_shift', 'daily', 'weekly') then
    v_frequency := 'per_shift';
  end if;

  v_method := private.isp_scale_method(v_agency, v_scale);
  select coalesce(max(sort_order) + 1, 0) into v_sort
  from public.isp_program_tasks where program_id = p_program_id;

  insert into public.isp_program_tasks
    (program_id, title, instructions, sort_order, section, group_title,
     scoring_method_id, frequency, measure_target, check_schedule, source_item_id)
  select p_program_id, left(step, 200), left(coalesce(v_instructions, ''), 500),
         v_sort + (ord - 1)::int, v_section, left(coalesce(v_group, ''), 200),
         v_method, v_frequency, left(coalesce(v_target, ''), 200),
         left(coalesce(v_check, ''), 200), p_item.id
  from unnest(v_steps) with ordinality as s(step, ord)
  where btrim(step) <> '';
  get diagnostics v_count = row_count;

  perform private.isp_refresh_goal_summary(p_program_id);
  return v_count;
end;
$$;

-- goal_service = the outcomes the configuration carries (configurationGoalSummary()).
create or replace function private.isp_refresh_goal_summary(p_program_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_summary text;
begin
  select string_agg(group_title, '; ' order by first_sort) into v_summary
  from (
    select group_title, min(sort_order) as first_sort
    from public.isp_program_tasks
    where program_id = p_program_id and section = 'outcome' and btrim(group_title) <> ''
    group by group_title
  ) g;
  -- A progress note needs a goal line; a configuration without outcomes
  -- (protocols / behavior / standing tasks only) still has one.
  update public.isp_programs
  set goal_service = case when v_summary is null then 'ISP data from the current PCSP'
                          else left('PCSP outcomes: ' || v_summary, 4000) end,
      updated_at = now()
  where id = p_program_id;
end;
$$;
-- ----------------------------------------------------------------------------
-- 5. activate_trackable_item(): the distribution step. Re-created from its
--    current definition (20261201160000_physician_order_lines.sql); the
--    delegation, physician-order and diet branches are unchanged. The old
--    "one draft ISP program per goal" branch is replaced by distribution into
--    the upload's draft ISP Data configuration, and providers / medications
--    now materialize (deduped, provenance, Activity log).
-- ----------------------------------------------------------------------------

create or replace function public.activate_trackable_item(
  p_item_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.document_trackable_items%rowtype;
  v_upload public.document_uploads%rowtype;
  v_extraction public.document_extractions%rowtype;
  v_individual public.individuals%rowtype;
  v_site public.sites%rowtype;
  v_protocol_name text;
  v_template public.delegation_templates%rowtype;
  v_activation public.site_delegation_activations%rowtype;
  v_assignment public.individual_delegation_assignments%rowtype;
  v_material public.delegation_training_materials%rowtype;
  v_draft jsonb;
  v_mark text := 'Digital record generated by Complyrer.';
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_order public.individual_physician_orders%rowtype;
  v_signed_on date;
  v_diet text;
  v_existing_diet text;
  v_program_id uuid;
  v_effective date;
  v_expires date;
  v_frequency text;
  v_schedule text;
  v_method_id uuid;
  v_actor_name text;
  -- ISP workflow P1: distribution.
  v_task_count integer := 0;
  v_already boolean := false;
  v_existing_id text;
  v_contact_id text;
  v_med_order_id uuid;
  v_name text;
  v_role text;
  v_org text;
  v_phone text;
  v_profile jsonb;
  v_note text;
  v_freq_text text;
  v_times text[];
begin
  select * into v_item from public.document_trackable_items where id = p_item_id;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_item.status <> 'approved' then
    raise exception 'Only approved items can be activated.';
  end if;

  select * into v_extraction
  from public.document_extractions where id = v_item.extraction_id;
  select * into v_upload
  from public.document_uploads where id = v_extraction.upload_id;
  select * into v_individual
  from public.individuals
  where id = v_upload.individual_id and agency_id = v_upload.agency_id;
  select * into v_site
  from public.sites
  where id = v_upload.site_id and agency_id = v_upload.agency_id;

  -- Protocol handoff into the delegation system.
  if v_item.item_type = 'protocol_needs_delegation' then
    v_protocol_name := coalesce(
      nullif(btrim(v_item.detail ->> 'protocol_name'), ''),
      nullif(btrim(v_item.title), ''),
      'PCSP protocol'
    );

    select * into v_template
    from public.delegation_templates t
    where t.agency_id = v_item.agency_id
      and t.active
      and lower(btrim(t.name)) = lower(btrim(v_protocol_name))
    limit 1;

    if v_template.id is null then
      insert into public.delegation_templates
        (agency_id, name, category, sections, individualization_note, active)
      values (
        v_item.agency_id,
        v_protocol_name,
        coalesce(nullif(btrim(v_item.detail ->> 'category'), ''), 'PCSP'),
        jsonb_build_object(
          'purpose', coalesce(v_item.detail ->> 'description',
                              v_item.detail ->> 'support_strategies', ''),
          'steps', coalesce(v_item.detail -> 'support_strategies', '[]'::jsonb),
          'safetyWarnings', coalesce(v_item.detail -> 'safety_warnings', '[]'::jsonb),
          'documentation', coalesce(v_item.detail -> 'documentation', '[]'::jsonb)
        ),
        'Seeded from PCSP extraction on ' || to_char(now(), 'YYYY-MM-DD') ||
          '. Individualize before publication. ' || v_mark,
        true
      )
      returning * into v_template;
    end if;

    update public.site_delegation_activations
    set status = 'active', activated_at = now(), activated_by = auth.uid()
    where template_id = v_template.id
      and site_id = v_site.id
      and status = 'deactivated'
    returning * into v_activation;

    if not found then
      insert into public.site_delegation_activations
        (agency_id, template_id, site_id, status, activated_by)
      values (v_item.agency_id, v_template.id, v_site.id, 'active', auth.uid())
      on conflict do nothing;
      select * into v_activation
      from public.site_delegation_activations
      where template_id = v_template.id
        and site_id = v_site.id
        and status = 'active'
      limit 1;
    end if;

    select * into v_assignment
    from public.individual_delegation_assignments
    where activation_id = v_activation.id
      and individual_id = v_individual.id
      and status = 'assigned'
    limit 1;

    if v_assignment.id is null then
      insert into public.individual_delegation_assignments
        (agency_id, activation_id, template_id, individual_id, site_id,
         status, assigned_by)
      values
        (v_item.agency_id, v_activation.id, v_template.id, v_individual.id,
         v_site.id, 'assigned', auth.uid())
      returning * into v_assignment;
    end if;

    select * into v_material
    from public.delegation_training_materials
    where assignment_id = v_assignment.id
    limit 1;

    if v_material.id is null then
      v_draft := jsonb_build_object(
        'templateId', v_template.id,
        'templateName', v_template.name,
        'individualId', v_individual.id,
        'individualName', v_individual.full_name,
        'siteId', v_site.id,
        'siteName', v_site.name,
        'purpose', v_template.sections ->> 'purpose',
        'steps', coalesce(v_template.sections -> 'steps', '[]'::jsonb),
        'safetyWarnings', coalesce(v_template.sections -> 'safetyWarnings', '[]'::jsonb),
        'documentation', coalesce(v_template.sections -> 'documentation', '[]'::jsonb),
        'individualNotes', '',
        'individualizationNote', v_template.individualization_note,
        'sourceTrackableItemId', v_item.id,
        'generatedMark', v_mark
      );

      insert into public.delegation_training_materials
        (agency_id, assignment_id, site_id, status, draft_content)
      values
        (v_item.agency_id, v_assignment.id, v_site.id, 'draft', v_draft)
      returning * into v_material;

      insert into public.notifications
        (agency_id, user_id, type, title, body, deep_link,
         entity_type, entity_id, dedupe_key)
      select distinct
        v_item.agency_id,
        m.user_id,
        'delegation.review_ready',
        'Delegation ready for review',
        v_template.name || ' was assigned to ' || v_individual.full_name ||
          ' at ' || v_site.name ||
          ' (from PCSP extraction). Review and individualize the training draft.',
        '/delegations/templates',
        'delegation_assignment',
        v_assignment.id::text,
        'pcsp.delegation:' || v_assignment.id::text || ':' || m.user_id::text
      from public.memberships m
      join public.agency_roles ar
        on ar.agency_id = m.agency_id
       and ar.template_key = coalesce(m.role_key, m.role::text)
      where m.agency_id = v_item.agency_id
        and (m.site_id = v_site.id or m.site_id is null)
        and (m.expires_on is null or m.expires_on >= v_today)
        and coalesce((ar.permissions ->> 'delegation.training.review')::boolean, false)
      on conflict (agency_id, dedupe_key) do nothing;
    end if;
  end if;

  -- Physician order -> standing order list (+ equipment checks).
  if v_item.item_type = 'physician_order' then
    if v_upload.document_type = 'annual_physician_order' then
      begin
        v_signed_on := nullif(v_extraction.extracted_data ->> 'order_date', '')::date;
      exception when others then v_signed_on := null;
      end;
      v_signed_on := least(coalesce(v_signed_on, v_today), v_today);
    end if;
    v_order := private.upsert_physician_order(
      v_item.agency_id, v_individual.id,
      v_item.detail ->> 'category',
      coalesce(nullif(btrim(v_item.detail ->> 'description'), ''), v_item.title),
      v_item.detail ->> 'frequency',
      v_item.detail ->> 'quantity',
      case when v_upload.document_type = 'annual_physician_order'
           then 'annual_order' else 'pcsp' end,
      v_item.id,
      v_signed_on);
  end if;

  -- Diet / texture order -> order line + the profile's diet field.
  if v_item.item_type = 'diet_order' then
    v_diet := left(coalesce(nullif(btrim(v_item.detail ->> 'description'), ''),
                            btrim(v_item.title)), 500);
    v_order := private.upsert_physician_order(
      v_item.agency_id, v_individual.id, 'diet', v_diet, null, null,
      case when v_upload.document_type = 'annual_physician_order'
           then 'annual_order' else 'pcsp' end,
      v_item.id, null);

    insert into public.individual_profiles (agency_id, individual_id, profile)
    values (v_item.agency_id, v_individual.id, '{}'::jsonb)
    on conflict (individual_id) do nothing;

    select coalesce(profile ->> 'specializedDiet', '') into v_existing_diet
    from public.individual_profiles
    where individual_id = v_individual.id;

    if position(lower(v_diet) in lower(v_existing_diet)) = 0 then
      update public.individual_profiles
      set profile = jsonb_set(
        profile, '{specializedDiet}',
        to_jsonb(case when btrim(v_existing_diet) = '' then v_diet
                      else btrim(v_existing_diet) || '; ' || v_diet end))
      where individual_id = v_individual.id;
    end if;
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  v_note := format('From PCSP extraction, accepted by %s on %s.',
    coalesce(nullif(v_actor_name, ''), 'a reviewer'), to_char(v_today, 'YYYY-MM-DD'));

  -- ISP workflow P1 (Stage 3): outcomes, protocols, behavior supports and
  -- RECURRING diet / physician orders distribute into the Individual's DRAFT
  -- ISP Data configuration. Informational orders stay chart orders only.
  if v_upload.document_type = 'pcsp' and private.isp_item_feeds_isp(v_item) then
    v_program_id := private.isp_draft_configuration(v_upload.id);
    v_task_count := private.isp_append_item_tasks(v_program_id, v_item);
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_item.agency_id, auth.uid(), 'pcsp.isp_tasks_added', 'isp_program', v_program_id,
      format('%s ISP data task(s) for %s added to the draft configuration from "%s". %s',
        v_task_count, v_individual.full_name, v_item.title, v_note),
      jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'task_count', v_task_count));
  end if;

  -- ISP workflow P1 (Stage 2b): a provider joins the profile care team,
  -- unless the chart already lists them.
  if v_item.item_type = 'provider' then
    v_name := coalesce(nullif(private.isp_jtext(v_item.detail -> 'name'), ''),
                       btrim(split_part(regexp_replace(v_item.title, '^provider\s*:\s*', '', 'i'), ' — ', 1)));
    v_role := private.isp_jtext(v_item.detail -> 'role');
    v_org := private.isp_jtext(v_item.detail -> 'organization');
    v_phone := private.isp_jtext(v_item.detail -> 'phone');
    insert into public.individual_profiles (agency_id, individual_id, profile)
    values (v_item.agency_id, v_individual.id, '{}'::jsonb)
    on conflict (individual_id) do nothing;
    select profile into v_profile from public.individual_profiles where individual_id = v_individual.id;
    select c ->> 'id' into v_existing_id
    from jsonb_array_elements(coalesce(v_profile -> 'providerContacts', '[]'::jsonb)) c
    where private.provider_match_key(c ->> 'name') = private.provider_match_key(v_name)
      and private.provider_match_key(v_name) <> ''
    limit 1;
    if v_existing_id is not null then
      v_already := true;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', v_individual.id,
        format('%s is already on %s''s care team — not duplicated. Checked by %s.',
          v_name, v_individual.full_name, coalesce(nullif(v_actor_name, ''), 'a reviewer')),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'existing_id', v_existing_id));
    else
      v_contact_id := gen_random_uuid()::text;
      update public.individual_profiles
      set profile = jsonb_set(
            coalesce(profile, '{}'::jsonb), '{providerContacts}',
            coalesce(profile -> 'providerContacts', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'id', v_contact_id,
              'name', left(v_name, 200),
              'role', left(v_role, 200),
              'phone', left(v_phone, 60),
              'email', '',
              'address', '',
              'organization', left(v_org, 200),
              'notes', left(btrim(case when v_org <> '' then 'Organization: ' || v_org || '. ' else '' end || v_note), 1000),
              'source', 'pcsp',
              'sourceItemId', v_item.id::text))),
          updated_at = now()
      where individual_id = v_individual.id;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.provider_added', 'individual', v_individual.id,
        format('%s added to %s''s care team. %s', v_name, v_individual.full_name, v_note),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'contact_id', v_contact_id));
    end if;
  end if;

  -- ISP workflow P1 (Stage 2b): a medication becomes a DRAFT order (never
  -- active) unless the chart already has it as an order or a MAR medication.
  if v_item.item_type = 'medication' then
    v_name := coalesce(nullif(private.isp_jtext(v_item.detail -> 'medication'), ''),
                       btrim(regexp_replace(v_item.title, '^medication\s*:\s*', '', 'i')));
    select mo.id::text into v_existing_id
    from public.medication_orders mo
    where mo.agency_id = v_item.agency_id
      and mo.individual_id = v_individual.id
      and mo.status in ('draft', 'active')
      and private.medications_match(mo.medication_name, v_name)
    limit 1;
    if v_existing_id is null then
      select m.id::text into v_existing_id
      from public.medications m
      where m.agency_id = v_item.agency_id
        and m.individual_id = v_individual.id
        and private.medications_match(m.name, v_name)
      limit 1;
    end if;
    if v_existing_id is not null then
      v_already := true;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', v_individual.id,
        format('%s is already on %s''s chart — not duplicated. Checked by %s.',
          v_name, v_individual.full_name, coalesce(nullif(v_actor_name, ''), 'a reviewer')),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'existing_id', v_existing_id));
    else
      v_freq_text := private.isp_jtext(v_item.detail -> 'frequency');
      select coalesce(array_agg(t order by t), '{}'::text[]) into v_times
      from (
        select distinct btrim(x) as t
        from unnest(private.isp_text_list(v_item.detail -> 'times')) x
        where btrim(x) ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      ) s;
      insert into public.medication_orders
        (agency_id, individual_id, medication_name, dose, route, schedule,
         schedule_times, is_prn, start_date, prescriber_name, reason, status,
         created_by, created_by_name, source, source_item_id)
      values
        (v_item.agency_id, v_individual.id, left(v_name, 200),
         left(private.isp_jtext(v_item.detail -> 'dose'), 200),
         left(private.isp_jtext(v_item.detail -> 'route'), 120),
         left(v_freq_text, 200),
         case when v_freq_text ~* '(\mprn\M|as needed)' then '{}'::text[] else v_times end,
         v_freq_text ~* '(\mprn\M|as needed)',
         v_today,
         left(private.isp_jtext(v_item.detail -> 'prescriber'), 200),
         left(private.isp_jtext(v_item.detail -> 'purpose'), 500),
         'draft', auth.uid(), coalesce(v_actor_name, ''), 'pcsp', v_item.id)
      returning id into v_med_order_id;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.medication_draft_created', 'medication_order', v_med_order_id,
        format('Draft medication order for %s created for %s. A nurse or PM completes and activates it. %s',
          v_name, v_individual.full_name, v_note),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'individual_id', v_individual.id));
    end if;
  end if;

  update public.document_trackable_items
  set status = 'activated',
      updated_at = now(),
      detail = detail || jsonb_strip_nulls(jsonb_build_object(
        'physician_order_id', v_order.id,
        'isp_program_id', v_program_id,
        'isp_task_count', nullif(v_task_count, 0),
        'provider_contact_id', v_contact_id,
        'medication_order_id', v_med_order_id,
        'already_on_chart', case when v_already then true else null end,
        'existing_record_id', v_existing_id,
        'placed_by_name', case when v_item.item_type in ('provider', 'medication')
                               then coalesce(v_actor_name, '') else null end,
        'placed_on', case when v_item.item_type in ('provider', 'medication')
                          then to_char(v_today, 'YYYY-MM-DD') else null end,
        'delegation_assignment_id', v_assignment.id))
  where id = p_item_id
  returning * into v_item;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (
    v_item.agency_id, v_upload.id, auth.uid(), 'item_activated',
    jsonb_build_object(
      'item_id', p_item_id,
      'item_type', v_item.item_type,
      'delegation_assignment_id',
        case when v_item.item_type = 'protocol_needs_delegation'
             then v_assignment.id else null end,
      'physician_order_id', v_order.id,
      'isp_program_id', v_program_id
    )
  );

  perform private.notify_permission_holders(
    v_item.agency_id, v_upload.site_id, 'documents.review',
    'document.item_activated',
    'Trackable item activated',
    v_item.title || ' is now tracked.',
    '/documents/extractions/' || v_upload.id::text,
    'document_trackable_item', v_item.id::text,
    'document.item_activated:' || v_item.id::text
  );

  return jsonb_build_object(
    'item', to_jsonb(v_item),
    'delegation_assignment_id',
      case when v_item.item_type = 'protocol_needs_delegation'
           then v_assignment.id else null end,
    'physician_order_id', v_order.id,
    'isp_program_id', v_program_id,
    'medication_order_id', v_med_order_id,
    'provider_contact_id', v_contact_id,
    'already_on_chart', v_already
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. One-tap Add, and undo
-- ----------------------------------------------------------------------------

-- "Add": confirm one proposal and distribute it in the same call. No need to
-- approve the whole extraction first; nothing is written for an item until
-- a person adds it. Decline is remove_trackable_item().
create or replace function public.accept_trackable_item(
  p_item_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.document_trackable_items%rowtype;
  v_upload public.document_uploads%rowtype;
begin
  select * into v_item from public.document_trackable_items where id = p_item_id;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  select u.* into v_upload
  from public.document_uploads u
  join public.document_extractions e on e.upload_id = u.id
  where e.id = v_item.extraction_id;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if v_upload.status = 'rejected' then
    raise exception 'This upload was rejected. Nothing from it can be added.';
  end if;
  if v_item.status not in ('proposed', 'edited', 'approved') then
    raise exception 'This item was already added or declined.';
  end if;

  if v_item.status in ('proposed', 'edited') then
    update public.document_trackable_items
    set status = 'approved', updated_at = now()
    where id = p_item_id;
  end if;
  if v_upload.status = 'extracted' then
    update public.document_uploads set status = 'in_review' where id = v_upload.id;
  end if;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_item.agency_id, v_upload.id, auth.uid(), 'item_accepted',
    jsonb_build_object('item_id', p_item_id, 'item_type', v_item.item_type, 'title', v_item.title));

  return public.activate_trackable_item(p_item_id);
end;
$$;

-- Undo a placement: the provider leaves the care team, the DRAFT order is
-- deleted, the ISP Data tasks leave the draft configuration. An order that
-- was already activated, or tasks already published, are not touched here —
-- they leave through their own lifecycle.
create or replace function public.remove_placed_record(
  p_item_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.document_trackable_items%rowtype;
  v_upload public.document_uploads%rowtype;
  v_actor_name text;
  v_removed integer := 0;
  v_status text;
  v_row public.document_trackable_items%rowtype;
begin
  select * into v_item from public.document_trackable_items where id = p_item_id;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_item.status <> 'activated' or coalesce((v_item.detail ->> 'already_on_chart')::boolean, false) then
    raise exception 'Nothing was placed from this item.';
  end if;
  if v_item.detail ? 'placement_removed_at' then
    raise exception 'This placement was already removed.';
  end if;
  select u.* into v_upload
  from public.document_uploads u
  join public.document_extractions e on e.upload_id = u.id
  where e.id = v_item.extraction_id;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;

  if v_item.detail ? 'medication_order_id' then
    select status into v_status from public.medication_orders
    where id = (v_item.detail ->> 'medication_order_id')::uuid;
    if v_status is not null and v_status <> 'draft' then
      raise exception 'This order is no longer a draft. Discontinue it through medication orders.';
    end if;
    delete from public.medication_orders
    where id = (v_item.detail ->> 'medication_order_id')::uuid
      and status = 'draft'
      and source_item_id = v_item.id;
    get diagnostics v_removed = row_count;
  end if;

  if v_item.detail ? 'provider_contact_id' then
    update public.individual_profiles
    set profile = jsonb_set(profile, '{providerContacts}', coalesce((
          select jsonb_agg(c)
          from jsonb_array_elements(coalesce(profile -> 'providerContacts', '[]'::jsonb)) c
          where c ->> 'id' is distinct from (v_item.detail ->> 'provider_contact_id')
        ), '[]'::jsonb)),
        updated_at = now()
    where individual_id = v_upload.individual_id;
    v_removed := v_removed + 1;
  end if;

  if exists (
    select 1 from public.isp_program_tasks t
    join public.isp_programs p on p.id = t.program_id
    where t.source_item_id = v_item.id and p.status = 'approved'
      and not exists (select 1 from public.isp_programs d
                      where d.source_upload_id = p.source_upload_id and d.status = 'draft')
  ) then
    raise exception 'These tasks are already published. Edit the configuration to change them.';
  end if;
  delete from public.isp_program_tasks t
  using public.isp_programs p
  where p.id = t.program_id and p.status = 'draft' and t.source_item_id = v_item.id;
  if found then
    v_removed := v_removed + 1;
    perform private.isp_refresh_goal_summary(p.id)
    from public.isp_programs p
    where p.source_upload_id = v_upload.id and p.status = 'draft';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  update public.document_trackable_items
  set detail = detail || jsonb_build_object(
        'placement_removed_at', now(),
        'placement_removed_by', auth.uid(),
        'placement_removed_by_name', coalesce(v_actor_name, '')),
      updated_at = now()
  where id = p_item_id
  returning * into v_row;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_item.agency_id, auth.uid(), 'pcsp.placement_removed', 'individual', v_upload.individual_id,
    format('%s removed what "%s" placed from the PCSP extraction.',
      coalesce(nullif(v_actor_name, ''), 'A reviewer'), v_item.title),
    jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'records', v_removed));

  return to_jsonb(v_row);
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. The configuration workspace
-- ----------------------------------------------------------------------------

create or replace function private.isp_config_for_edit(p_program_id uuid)
returns public.isp_programs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
begin
  select * into v_program from public.isp_programs where id = p_program_id;
  if v_program.id is null then
    raise exception 'ISP data configuration not found.';
  end if;
  if not private.has_permission(v_program.agency_id, 'isp.configure') then
    raise exception 'You do not have permission to edit ISP data.';
  end if;
  if not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if v_program.status <> 'draft' then
    raise exception 'Published ISP data is locked. Accepting a new item opens a draft revision.';
  end if;
  return v_program;
end;
$$;

-- Replace the draft's task list (add / remove / change frequency or scale).
create or replace function public.save_isp_configuration_tasks(
  p_program_id uuid,
  p_tasks jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_count integer;
  v_actor_name text;
begin
  v_program := private.isp_config_for_edit(p_program_id);
  if jsonb_typeof(coalesce(p_tasks, '[]'::jsonb)) <> 'array' then
    raise exception 'Tasks must be a list.';
  end if;
  if jsonb_array_length(coalesce(p_tasks, '[]'::jsonb)) > 150 then
    raise exception 'An ISP data configuration holds at most 150 tasks.';
  end if;

  delete from public.isp_program_tasks where program_id = p_program_id;
  insert into public.isp_program_tasks
    (program_id, title, instructions, sort_order, section, group_title,
     scoring_method_id, frequency, measure_target, check_schedule, source_item_id)
  select p_program_id,
         left(btrim(t ->> 'title'), 200),
         left(btrim(coalesce(t ->> 'instructions', '')), 500),
         (ord - 1)::int,
         case when t ->> 'section' in ('outcome', 'protocol', 'behavior', 'standing_order')
              then t ->> 'section' else 'outcome' end,
         left(btrim(coalesce(t ->> 'group_title', '')), 200),
         private.isp_scale_method(v_program.agency_id, coalesce(t ->> 'scale_key', 'yes_no_refused')),
         case when t ->> 'frequency' in ('per_shift', 'daily', 'weekly')
              then t ->> 'frequency' else 'per_shift' end,
         left(btrim(coalesce(t ->> 'measure_target', '')), 200),
         left(btrim(coalesce(t ->> 'check_schedule', '')), 200),
         (select i.id from public.document_trackable_items i
          where i.id::text = t ->> 'source_item_id' and i.agency_id = v_program.agency_id)
  from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb)) with ordinality as x(t, ord)
  where btrim(coalesce(t ->> 'title', '')) <> '';
  get diagnostics v_count = row_count;

  perform private.isp_refresh_goal_summary(p_program_id);

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_program.agency_id, auth.uid(), 'isp.configuration_edited', 'isp_program', p_program_id,
    format('%s saved %s task(s) in the draft ISP data "%s".',
      coalesce(nullif(v_actor_name, ''), 'A staff member'), v_count, v_program.name),
    jsonb_build_object('task_count', v_count));
  return v_count;
end;
$$;

create or replace function public.update_isp_configuration(
  p_program_id uuid,
  p_name text,
  p_effective_on date,
  p_expires_on date
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
begin
  v_program := private.isp_config_for_edit(p_program_id);
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Give the configuration a name.';
  end if;
  if p_effective_on is null or p_expires_on is null or p_expires_on < p_effective_on then
    raise exception 'The expiry date must be on or after the effective date.';
  end if;
  update public.isp_programs
  set name = left(btrim(p_name), 200),
      effective_on = p_effective_on,
      expires_on = p_expires_on,
      plan_year = to_char(p_effective_on, 'YYYY'),
      updated_at = now()
  where id = p_program_id
  returning * into v_program;
  return to_jsonb(v_program);
end;
$$;

-- Publish: the draft becomes the Individual's live ISP data for the plan
-- year (any earlier approved program for that year is superseded) and every
-- staff member must acknowledge it before their data entry unlocks.
create or replace function public.publish_isp_configuration(
  p_program_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_actor_name text;
  v_person text;
  v_tasks integer;
begin
  v_program := private.isp_config_for_edit(p_program_id);
  select count(*) into v_tasks from public.isp_program_tasks where program_id = p_program_id;
  if v_tasks = 0 then
    raise exception 'Add at least one task before publishing.';
  end if;
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  update public.isp_programs
  set status = 'superseded', updated_at = now()
  where agency_id = v_program.agency_id
    and individual_id = v_program.individual_id
    and plan_year = v_program.plan_year
    and status = 'approved'
    and id <> p_program_id;

  update public.isp_programs
  set status = 'approved',
      approved_by = auth.uid(),
      approved_by_name = coalesce(v_actor_name, ''),
      approved_at = now(),
      requires_acknowledgement = true,
      updated_at = now()
  where id = p_program_id
  returning * into v_program;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_program.agency_id, auth.uid(), 'isp.configuration_published', 'isp_program', p_program_id,
    format('%s published ISP data for %s (%s tasks). Staff acknowledge it before entering data.',
      coalesce(nullif(v_actor_name, ''), 'A staff member'), coalesce(v_person, 'an Individual'), v_tasks),
    jsonb_build_object('task_count', v_tasks, 'individual_id', v_program.individual_id));
  return to_jsonb(v_program);
end;
$$;

-- A staff member acknowledges the published plan and tasks. Data entry
-- unlocks for them on the next save (the shift_notes gate checks this row).
create or replace function public.acknowledge_isp_program(
  p_program_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_row public.isp_program_acknowledgements%rowtype;
  v_name text;
  v_person text;
begin
  select * into v_program from public.isp_programs where id = p_program_id;
  if v_program.id is null
     or not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'ISP data not found.';
  end if;
  if v_program.status <> 'approved' or v_program.approved_at is null then
    raise exception 'Only published ISP data can be acknowledged.';
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  insert into public.isp_program_acknowledgements
    (agency_id, program_id, staff_user_id, staff_name, published_at)
  values (v_program.agency_id, p_program_id, auth.uid(), coalesce(v_name, ''), v_program.approved_at)
  on conflict (program_id, staff_user_id, published_at) do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.isp_program_acknowledgements
    where program_id = p_program_id and staff_user_id = auth.uid()
      and published_at = v_program.approved_at;
  else
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_program.agency_id, auth.uid(), 'isp.plan_acknowledged', 'isp_program', p_program_id,
      format('%s acknowledged %s''s ISP data plan and tasks.',
        coalesce(nullif(v_name, ''), 'A staff member'), coalesce(v_person, 'an Individual')),
      jsonb_build_object('individual_id', v_program.individual_id, 'published_at', v_program.approved_at));
  end if;
  return to_jsonb(v_row);
end;
$$;

-- The HM readiness view: who works with this Individual, who has
-- acknowledged the current publish, who is still blocking.
create or replace function public.isp_configuration_readiness(
  p_program_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_site uuid;
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  select * into v_program from public.isp_programs where id = p_program_id;
  if v_program.id is null
     or not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'ISP data not found.';
  end if;
  if not (private.has_permission(v_program.agency_id, 'isp.configure')
          or private.has_permission(v_program.agency_id, 'acknowledgments.manage')) then
    raise exception 'You do not have permission to view readiness.';
  end if;
  select site_id into v_site from public.individuals where id = v_program.individual_id;

  return jsonb_build_object(
    'program_id', v_program.id,
    'status', v_program.status,
    'approved_at', v_program.approved_at,
    'requires_acknowledgement', v_program.requires_acknowledgement,
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'name', s.full_name,
        'role_key', s.role_key,
        'acknowledged_at', (
          select a.acknowledged_at from public.isp_program_acknowledgements a
          where a.program_id = v_program.id and a.staff_user_id = s.user_id
            and a.published_at = v_program.approved_at
          limit 1)
      ) order by s.full_name)
      from (
        select distinct m.user_id, p.full_name, coalesce(m.role_key, m.role::text) as role_key
        from public.memberships m
        join public.profiles p on p.id = m.user_id and p.active
        where m.agency_id = v_program.agency_id
          and (m.expires_on is null or m.expires_on >= v_today)
          and coalesce(m.role_key, m.role::text) in ('dsp', 'house_manager', 'nurse')
          and (m.site_id = v_site
               or exists (
                 select 1 from public.staff_assignments sa
                 where sa.user_id = m.user_id and sa.agency_id = m.agency_id
                   and sa.individual_id = v_program.individual_id
                   and sa.starts_on <= v_today
                   and (sa.ends_on is null or sa.ends_on >= v_today)))
      ) s
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.set_pipeline_permission_grant(uuid, text, boolean) to authenticated;
grant execute on function public.list_pipeline_permission_grants() to authenticated;
grant execute on function public.accept_trackable_item(uuid) to authenticated;
grant execute on function public.remove_placed_record(uuid) to authenticated;
grant execute on function public.save_isp_configuration_tasks(uuid, jsonb) to authenticated;
grant execute on function public.update_isp_configuration(uuid, text, date, date) to authenticated;
grant execute on function public.publish_isp_configuration(uuid) to authenticated;
grant execute on function public.acknowledge_isp_program(uuid) to authenticated;
grant execute on function public.isp_configuration_readiness(uuid) to authenticated;

commit;
