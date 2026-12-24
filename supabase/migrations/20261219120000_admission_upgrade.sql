-- ============================================================================
-- Admission upgrade (2026-12-19). Add-a-new-client journey simulated against
-- Therap on 2026-12-18 at the founder's order; Therap-parity rule D66. D62
-- (intake drafts) and T499 (consent signing) shipped earlier; this closes the
-- data-layer half of the remaining admission gaps.
--
--   1. DUPLICATE-PERSON GATE. A live Individual is not created while someone
--      in the same agency has the same legal name (case / spacing ignored)
--      AND date of birth, or the same DMH ID when one is entered — unless the
--      insert carries an explicit "this is a different person" reason (at
--      least 5 characters). Enforced by a BEFORE INSERT trigger on
--      public.individuals for every signed-in caller, so no client can skip
--      it. A confirmed admission records who confirmed, when, why, and which
--      records it matched (Activity: individual.duplicate_confirmed). The
--      confirmation columns are server-stamped and cannot be forged or edited
--      later. check_individual_duplicates() lets the Intake form show the
--      matches BEFORE submit: name / site / date of birth only for people the
--      caller can already read; anyone else is reported as "a person you
--      cannot see" with no details.
--      Replaces the old client-only exact-NAME refusal (which blocked two
--      different people sharing a name and missed case / spacing variants).
--
--   2. ADMISSION DETAILS ON DRAFTS. private.intake_draft_fields() now keeps
--      the admission details the intake form captures once (sex, phone,
--      address, language, Medicaid, funding source, guardian and emergency
--      contacts, physician, pharmacy, diet, mobility, communication, risks).
--      Fixed-choice fields are validated; long care text is capped at 1000.
--      Activation still scrubs every field (D62 trigger, unchanged).
--
--   3. SITE COUNT FOR CAPACITY (T503). site_individual_count(site) returns
--      the TRUE number of Individuals living at a site the caller can reach,
--      not the RLS-filtered subset the caller happens to read — so the
--      capacity message and the at-capacity refusal always match the
--      selected site. Count only; no names.
--
--   4. READINESS SETUP ITEMS. private.readiness_item_keys() gains the five
--      admission setup essentials (diagnoses, allergies, guardian/emergency
--      contact, physician, staff with training sheet) so a PM or
--      administrator can mark one not applicable WITH a reason through the
--      existing D63 guard (reason + approver stamp + Activity, unchanged).
--
-- Idempotent: if-not-exists DDL, create-or-replace functions, drop-if-exists
-- triggers. private.has_permission() is not touched.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Duplicate-person gate
-- ----------------------------------------------------------------------------

alter table public.individuals
  add column if not exists admission_dmh_id text,
  add column if not exists duplicate_confirmed_reason text,
  add column if not exists duplicate_confirmed_by uuid references public.profiles (id) on delete set null,
  add column if not exists duplicate_confirmed_at timestamptz;

comment on column public.individuals.admission_dmh_id is
  'Admission upgrade: the DMH ID entered at intake, checked by the duplicate gate before the profile row exists. The profile''s dmhId stays the editable value.';
comment on column public.individuals.duplicate_confirmed_reason is
  'Admission upgrade: why the admitting user confirmed this is a different person from a possible duplicate (server-checked, never editable).';

create or replace function private.normalize_person_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
$$;
revoke all on function private.normalize_person_name(text) from public, anon, authenticated;

-- Every possible duplicate of (name, date of birth, DMH ID) in one agency.
create or replace function private.individual_duplicate_matches(
  p_agency_id uuid,
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text,
  p_exclude_id uuid default null
)
returns table (individual_id uuid, site_id uuid, match text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id,
         i.site_id,
         case
           when nullif(lower(btrim(coalesce(p_dmh_id, ''))), '') is not null
                and (lower(btrim(coalesce(ip.profile ->> 'dmhId', ''))) = lower(btrim(p_dmh_id))
                     or lower(btrim(coalesce(i.admission_dmh_id, ''))) = lower(btrim(p_dmh_id)))
             then 'dmh_id'
           else 'name_dob'
         end
  from public.individuals i
  left join public.individual_profiles ip on ip.individual_id = i.id
  where i.agency_id = p_agency_id
    and i.id is distinct from p_exclude_id
    and (
      (private.normalize_person_name(i.full_name) = private.normalize_person_name(p_full_name)
        and private.normalize_person_name(p_full_name) <> ''
        and i.date_of_birth = p_date_of_birth)
      or (nullif(lower(btrim(coalesce(p_dmh_id, ''))), '') is not null
        and (lower(btrim(coalesce(ip.profile ->> 'dmhId', ''))) = lower(btrim(p_dmh_id))
             or lower(btrim(coalesce(i.admission_dmh_id, ''))) = lower(btrim(p_dmh_id))))
    );
$$;
revoke all on function private.individual_duplicate_matches(uuid, text, date, text, uuid) from public, anon, authenticated;

-- What the Intake form shows before submit. Details only for people the
-- caller can already read.
create or replace function public.check_individual_duplicates(
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
begin
  if v_agency_id is null
     or not (private.can_activate_intake(v_agency_id) or private.can_save_intake_draft(v_agency_id)) then
    raise exception 'You do not have permission to check for duplicate Individuals.';
  end if;
  return coalesce((
    select jsonb_agg(
      case when private.can_read_individual(v_agency_id, m.individual_id) then
        jsonb_build_object(
          'visible', true,
          'individual_id', m.individual_id,
          'full_name', i.full_name,
          'date_of_birth', i.date_of_birth,
          'site_name', coalesce(s.name, ''),
          'match', m.match)
      else
        jsonb_build_object('visible', false, 'match', m.match)
      end
      order by i.full_name)
    from private.individual_duplicate_matches(v_agency_id, p_full_name, p_date_of_birth, p_dmh_id) m
    join public.individuals i on i.id = m.individual_id
    left join public.sites s on s.id = m.site_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.check_individual_duplicates(text, date, text) from public, anon;
grant execute on function public.check_individual_duplicates(text, date, text) to authenticated;

create or replace function private.individuals_admission_duplicate_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_matches jsonb;
  v_reason text;
  v_actor_name text;
begin
  if tg_op = 'UPDATE' then
    -- The confirmation is a record of what happened at admission: it is
    -- never written or rewritten afterwards (clearing via the profile FK's
    -- on delete set null is allowed).
    if new.duplicate_confirmed_reason is distinct from old.duplicate_confirmed_reason
       or new.duplicate_confirmed_at is distinct from old.duplicate_confirmed_at
       or new.admission_dmh_id is distinct from old.admission_dmh_id
       or (new.duplicate_confirmed_by is distinct from old.duplicate_confirmed_by
           and new.duplicate_confirmed_by is not null) then
      raise exception 'An Individual''s admission duplicate check cannot be changed.';
    end if;
    return new;
  end if;

  new.admission_dmh_id := nullif(btrim(coalesce(new.admission_dmh_id, '')), '');
  v_reason := nullif(btrim(coalesce(new.duplicate_confirmed_reason, '')), '');

  -- Server-side maintenance (service role / migrations) is not an admission.
  if auth.uid() is null then
    if v_reason is null then
      new.duplicate_confirmed_reason := null;
      new.duplicate_confirmed_by := null;
      new.duplicate_confirmed_at := null;
    end if;
    return new;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('individual_id', m.individual_id, 'match', m.match)), '[]'::jsonb)
  into v_matches
  from private.individual_duplicate_matches(new.agency_id, new.full_name, new.date_of_birth, new.admission_dmh_id, new.id) m;

  if jsonb_array_length(v_matches) = 0 then
    -- Nothing to confirm: a confirmation cannot be stamped onto a clean admission.
    new.duplicate_confirmed_reason := null;
    new.duplicate_confirmed_by := null;
    new.duplicate_confirmed_at := null;
    return new;
  end if;

  if v_reason is null then
    raise exception 'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.'
      using errcode = 'P0001', hint = 'possible_duplicate';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Say how you know this is a different person (at least 5 characters).'
      using errcode = 'P0001', hint = 'possible_duplicate';
  end if;

  new.duplicate_confirmed_reason := v_reason;
  new.duplicate_confirmed_by := auth.uid();
  new.duplicate_confirmed_at := now();

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, auth.uid(), 'individual.duplicate_confirmed', 'individual', new.id,
    format('%s confirmed a new admission is a different person from %s possible duplicate%s. Reason: %s',
      coalesce(v_actor_name, 'A staff member'),
      jsonb_array_length(v_matches),
      case when jsonb_array_length(v_matches) = 1 then '' else 's' end,
      v_reason),
    jsonb_build_object('matches', v_matches, 'reason', v_reason));
  return new;
end;
$$;
revoke all on function private.individuals_admission_duplicate_guard() from public, anon, authenticated;

-- Named to sort before individuals_intake_draft_activation, so a refused
-- duplicate never reaches the draft consumption (all one transaction anyway).
drop trigger if exists individuals_admission_duplicate_guard on public.individuals;
create trigger individuals_admission_duplicate_guard
before insert or update of admission_dmh_id, duplicate_confirmed_reason, duplicate_confirmed_by, duplicate_confirmed_at
on public.individuals
for each row execute function private.individuals_admission_duplicate_guard();

-- ----------------------------------------------------------------------------
-- 2. Admission details on intake drafts (activation still scrubs them).
-- ----------------------------------------------------------------------------

create or replace function private.intake_draft_fields(p_fields jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_value text;
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Intake draft details must be an object.';
  end if;
  foreach v_key in array array[
    -- D62 identity
    'fullName', 'goesBy', 'dateOfBirth', 'dmhId', 'siteId', 'enrolledOn',
    -- admission details (short)
    'sex', 'phone', 'language', 'medicaidStatus', 'medicaidNumber', 'fundingSource',
    'guardianName', 'guardianRelationship', 'guardianPhone',
    'emergencyName', 'emergencyRelationship', 'emergencyPhone',
    'physicianName', 'physicianPhone', 'pharmacyName', 'pharmacyPhone'
  ] loop
    v_value := btrim(coalesce(p_fields ->> v_key, ''));
    if length(v_value) > 200 then
      raise exception 'Intake draft details are too long.';
    end if;
    v_out := v_out || jsonb_build_object(v_key, v_value);
  end loop;
  foreach v_key in array array['address', 'diet', 'mobility', 'communication', 'risks'] loop
    v_value := btrim(coalesce(p_fields ->> v_key, ''));
    if length(v_value) > 1000 then
      raise exception 'Intake draft details are too long.';
    end if;
    v_out := v_out || jsonb_build_object(v_key, v_value);
  end loop;
  if v_out ->> 'sex' not in ('', 'F', 'M', 'X') then
    raise exception 'Choose a listed option for sex.';
  end if;
  if v_out ->> 'medicaidStatus' not in ('', 'yes', 'no', 'ida', 'cd_only') then
    raise exception 'Choose a listed Medicaid option.';
  end if;
  return v_out;
end;
$$;
revoke all on function private.intake_draft_fields(jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. T503: the true Individual count at a site (count only).
-- ----------------------------------------------------------------------------

create or replace function public.site_individual_count(p_site_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
begin
  if v_agency_id is null
     or not exists (select 1 from public.sites s where s.id = p_site_id and s.agency_id = v_agency_id)
     or not private.can_read_site(v_agency_id, p_site_id) then
    raise exception 'Choose a program site you can add Individuals to.';
  end if;
  return (select count(*)::integer from public.individuals i
          where i.agency_id = v_agency_id and i.site_id = p_site_id);
end;
$$;
revoke all on function public.site_individual_count(uuid) from public, anon;
grant execute on function public.site_individual_count(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Readiness: the admission setup items may be marked N/A (D63 guard).
--    Body = 20261217230000 plus the five setup keys. Keep in step with
--    READINESS_SETUP_ITEMS in src/data/individualReadiness.ts.
-- ----------------------------------------------------------------------------

create or replace function private.readiness_item_keys(p_agency_id uuid)
returns table (item_key text, label text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select v.item_key, v.label
  from (values
    ('care-plan', 'Care plan (PCSP)'),
    ('rights-packet', 'Rights packet signed'),
    ('health:annual_physical', 'Annual physical'),
    ('health:dental', 'Annual dental exam'),
    ('health:vision', 'Annual vision exam'),
    ('health:flu_shot', 'Flu immunization'),
    ('health:physician_orders', 'Medication & equipment orders (annual)'),
    ('setup:diagnosis', 'Diagnoses recorded'),
    ('setup:allergies', 'Allergies recorded (or none known)'),
    ('setup:contacts', 'Guardian or emergency contact'),
    ('setup:physician', 'Physician on file'),
    ('setup:staff', 'Staff assigned with a training sheet')
  ) as v(item_key, label)
  union all
  select 'consent:' || (t ->> 'id'), coalesce(nullif(t ->> 'label', ''), t ->> 'id')
  from jsonb_array_elements(private.consent_types(p_agency_id)) t
  where coalesce((t ->> 'required')::boolean, false)
    and coalesce(t ->> 'id', '') <> '';
$$;
revoke all on function private.readiness_item_keys(uuid) from public;

commit;
