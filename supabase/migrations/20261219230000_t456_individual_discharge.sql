-- ============================================================================
-- T456 (2026-12-19): discharge / archive an Individual, and re-admit them.
--
-- Therap parity (D66): in Therap a discharge is started from the person's
-- demographic record; it ends the agency's link to the person (their program
-- enrollment / caseload), the person leaves the active lists, no new daily
-- records (T-Logs, MAR, GERs) are written for them, and their record is
-- KEPT, not deleted. A later admission re-uses the same record. We match that
-- behaviour; we do not copy Therap's discharge form. Unlike Therap there is
-- no discharge date or effective date (D68): a discharge is on the moment it
-- is saved. The system stamps when it was saved, like every audit row.
--
-- What this migration adds:
--   1. individuals.status ('active' | 'discharged'). A discharged person keeps
--      their last house in site_id (history), but no longer holds a seat:
--      every capacity count below counts active people only.
--   2. Permission individuals.discharge ("Discharge and re-admit people").
--      Role default administrator + program manager (seed refresh in
--      20261219230100); switchable per role in Roles & Access; grantable to /
--      revocable from any one staff member through
--      set_pipeline_permission_grant() (logged); restrictive side-door
--      policies. Read by private.can_discharge_individual(); the shared
--      private.has_permission() is NOT redefined.
--   3. Read-only archive. private.can_read_individual() now lets a
--      discharged person through only for agency-wide readers
--      (administrator, compliance admin, degreed professional manager,
--      program manager, auditor) and holders of individuals.discharge. House
--      staff (DSP, house manager, nurse at the house) stop seeing the person
--      at once. Because every care table's restrictive policy reads
--      can_read_individual, the whole chart follows this one rule.
--   4. Writes stop. A BEFORE trigger on every care table refuses any insert,
--      update or delete for a discharged person by a signed-in caller —
--      including writes made inside other security-definer RPCs, because the
--      caller is still 'authenticated'. Event reports (ger_reports) refuse new
--      reports only, so a report about something that happened before the
--      discharge can still be reviewed and closed. The person's own row
--      cannot be edited or deleted while discharged (records are never
--      hard-deleted; the archive keeps the full chart for audit).
--   5. public.preview_individual_discharge(person): what closes — house seat,
--      MAR medicines, person-level staff assignments, nurse delegations —
--      and the open items, listed by name.
--   6. public.discharge_individual(person, reason, note): ONE transaction.
--      Status flips; person-level staff assignments are turned off (archived
--      in staff_assignment_history with reason 'discharged'); nurse
--      delegation assignments are ended; a history row goes to
--      public.individual_discharges; Activity gets 'individual.discharged'
--      naming the actor, the house and the reason — never the person.
--   7. public.preview_individual_readmission(person) +
--      public.readmit_individual(person, house, note): the re-admit path,
--      re-using the admission / transfer machinery — the same capacity rule
--      (private.individual_site_cap) under a lock on the house row, the same
--      house re-stamp of the person's house-scoped rows as a move
--      (T455 flag + guards), and the same plain "is full" refusal.
--      Activity 'individual.readmitted'. Staff assignments are not restored;
--      the house's staff see the person again through the house.
--   8. Capacity and readiness recompute: transfer preview / move,
--      site_individual_count and agency_scorecard count active people only;
--      the person-for-caller check of a move refuses a discharged person.
--
-- Idempotent: if-not-exists DDL, create-or-replace functions, drop-if-exists
-- triggers and policies.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Status on the person.
-- ----------------------------------------------------------------------------

alter table public.individuals
  add column if not exists status text not null default 'active';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'individuals_status_check' and conrelid = 'public.individuals'::regclass
  ) then
    alter table public.individuals
      add constraint individuals_status_check check (status in ('active', 'discharged'));
  end if;
end $$;

comment on column public.individuals.status is
  'T456: active = lives at site_id and holds a seat; discharged = archived (site_id is their last house, kept as history; the chart is read-only). Changed only by discharge_individual / readmit_individual.';

create index if not exists individuals_active_site_idx
  on public.individuals (agency_id, site_id) where status = 'active';

-- Assignment history may now say why a person-level assignment went.
alter table public.staff_assignment_history
  drop constraint if exists staff_assignment_history_reason_check;
alter table public.staff_assignment_history
  add constraint staff_assignment_history_reason_check
  check (reason in ('removed', 'ended', 'account_deleted', 'migrated_ended', 'migrated_duplicate', 'discharged'));

create or replace function private.individual_is_discharged(p_individual_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.individuals i
    where i.id = p_individual_id and i.status = 'discharged'
  );
$$;
revoke all on function private.individual_is_discharged(uuid) from public, anon;
grant execute on function private.individual_is_discharged(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Who may discharge / re-admit: the role default, or a per-person grant.
-- ----------------------------------------------------------------------------

create or replace function private.can_discharge_individual(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'individuals.discharge'))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = 'individuals.discharge'
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.can_discharge_individual(uuid) from public, anon;
grant execute on function private.can_discharge_individual(uuid) to authenticated;

-- Who reads a discharged person's archived chart: agency-wide readers and
-- holders of individuals.discharge. Never house-scoped staff.
create or replace function private.can_read_discharged(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      exists (
        select 1 from public.memberships m
        where m.user_id = auth.uid() and m.agency_id = p_agency_id
          and m.role_key in ('administrator', 'compliance_admin', 'degreed_professional_manager',
                             'program_manager', 'auditor')
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
      or (select private.can_discharge_individual(p_agency_id))
    );
$$;
revoke all on function private.can_read_discharged(uuid) from public, anon;
grant execute on function private.can_read_discharged(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Read rule: body = 20261218160000_d68_person_assignment_scope.sql plus the
--    discharged branch. Nothing else changes.
-- ----------------------------------------------------------------------------

create or replace function private.can_read_individual(p_agency_id uuid, p_individual_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_agency(p_agency_id)
    and private.has_permission(p_agency_id, 'individuals.view') and exists (
      select 1 from individuals i join memberships m on m.agency_id = i.agency_id
      where m.user_id = auth.uid() and i.agency_id = p_agency_id and i.id = p_individual_id
        and (
          (m.role_key <> 'dsp' and private.can_read_site(p_agency_id, i.site_id))
          or (m.role_key = 'dsp' and private.dsp_works_at_site(p_agency_id, i.site_id))
          or private.holds_person_assignment(p_agency_id, i.id)
        )
        -- T456: a discharged person's archive is for agency-wide readers and
        -- holders of individuals.discharge only.
        and (i.status = 'active' or private.can_read_discharged(p_agency_id))
    );
$$;

-- ----------------------------------------------------------------------------
-- 4. History of discharges and re-admissions.
-- ----------------------------------------------------------------------------

create or replace function private.discharge_reason_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'moved_to_another_provider' then 'Moved to another provider'
    when 'moved_home_or_family' then 'Moved home or in with family'
    when 'needs_more_care' then 'Needs more care than we provide (hospital, nursing home)'
    when 'chose_to_leave' then 'Chose to leave services'
    when 'funding_ended' then 'Funding or eligibility ended'
    when 'passed_away' then 'Passed away'
    when 'other' then 'Other reason'
    else null
  end;
$$;

create table if not exists public.individual_discharges (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  kind text not null check (kind in ('discharged', 'readmitted')),
  -- Discharge only: the plain reason picked from the list.
  reason_key text check (reason_key is null or private.discharge_reason_label(reason_key) is not null),
  reason_label text not null default '',
  note text not null default '' check (length(note) <= 1000),
  -- The house the person left (discharge) or came back to (re-admission),
  -- with its name as it was, so the history reads true after a rename.
  site_id uuid references public.sites (id) on delete set null,
  site_name text not null default '',
  acted_by uuid references public.profiles (id) on delete set null,
  acted_by_name text not null default '',
  -- What the action closed or re-stamped (counts).
  closed jsonb not null default '{}'::jsonb,
  -- System stamp of when it was saved (not a field anyone enters; D68).
  created_at timestamptz not null default now(),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade,
  check (kind <> 'discharged' or reason_key is not null)
);

comment on table public.individual_discharges is
  'T456: one row per discharge or re-admission of an Individual (written only by discharge_individual / readmit_individual). Never edited or deleted by a client.';

create index if not exists individual_discharges_person_idx
  on public.individual_discharges (agency_id, individual_id, created_at desc);

alter table public.individual_discharges enable row level security;
alter table public.individual_discharges force row level security;

revoke all on public.individual_discharges from anon, authenticated;
grant select on public.individual_discharges to authenticated;

drop policy if exists individual_discharges_select on public.individual_discharges;
create policy individual_discharges_select on public.individual_discharges
for select to authenticated
using ((select private.can_read_individual(agency_id, individual_id)));
-- No insert / update / delete policy: only the definer RPCs write.

-- ----------------------------------------------------------------------------
-- 5. No side doors on the person row.
-- ----------------------------------------------------------------------------

create or replace function private.guard_individual_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flag text := coalesce(current_setting('complyrer.discharge_individual', true), '');
begin
  if auth.role() is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'discharged' then
      raise exception 'A discharged person''s record is kept for audit and cannot be deleted.'
        using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'active' then
      raise exception 'A new person starts as active.' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_flag = new.id::text then
    return new;
  end if;
  if new.status is distinct from old.status then
    raise exception 'Use "Discharge" or "Re-admit" on the chart to change whether someone is active.'
      using errcode = '42501';
  end if;
  if old.status = 'discharged' then
    raise exception 'This person has been discharged. Their chart is read-only. Re-admit them first.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_individual_status() from public, anon, authenticated;

drop trigger if exists individuals_status_guard on public.individuals;
create trigger individuals_status_guard
before insert or update or delete on public.individuals
for each row execute function private.guard_individual_status();

-- ----------------------------------------------------------------------------
-- 6. Writes stop: the care tables refuse changes for a discharged person.
-- ----------------------------------------------------------------------------

create or replace function private.guard_discharged_care_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_id uuid;
  v_flag text := coalesce(current_setting('complyrer.discharge_individual', true), '');
begin
  if auth.role() is distinct from 'authenticated' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then
    v_ids := array[(to_jsonb(new) ->> 'individual_id')::uuid];
  elsif tg_op = 'UPDATE' then
    v_ids := array[(to_jsonb(new) ->> 'individual_id')::uuid, (to_jsonb(old) ->> 'individual_id')::uuid];
  else
    v_ids := array[(to_jsonb(old) ->> 'individual_id')::uuid];
  end if;
  foreach v_id in array v_ids loop
    if v_id is not null and v_flag <> v_id::text and private.individual_is_discharged(v_id) then
      raise exception 'This person has been discharged. Their chart is read-only.'
        using errcode = '42501';
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.guard_discharged_care_write() from public, anon, authenticated;

do $$
declare
  v_table text;
  v_all text[] := array[
    'acknowledgment_packets', 'adaptive_equipment', 'alone_time_windows',
    'appointment_consultations', 'appointments', 'behavior_entries', 'behavior_plans',
    'chart_files', 'clinical_renewals', 'consent_packet_evidence', 'consent_packets',
    'consent_revocations', 'document_uploads', 'documents', 'health_track_entries',
    'individual_care_plans', 'individual_consents', 'individual_delegation_assignments',
    'individual_health_screenings', 'individual_photos', 'individual_physician_orders',
    'individual_profiles', 'individual_relationships', 'isp_programs', 'life_events',
    'med_dose_exceptions', 'med_dose_marks', 'med_inventory', 'medication_orders',
    'medication_reconciliations', 'medications', 'menu_entries', 'obligations',
    'personal_spending_entries', 'personal_spending_month_closes',
    'physician_order_requests', 'requirement_definitions', 'rights_packet_evidence',
    'rights_packets', 'shift_notes', 'staff_assignments'
  ];
begin
  foreach v_table in array v_all loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = v_table and column_name = 'individual_id'
    ) then
      execute format('drop trigger if exists zz_discharged_read_only on public.%I', v_table);
      execute format(
        'create trigger zz_discharged_read_only before insert or update or delete on public.%I '
        'for each row execute function private.guard_discharged_care_write()', v_table);
    end if;
  end loop;
  -- Event reports: no NEW report for a discharged person; an existing report
  -- (something that happened before the discharge) can still be reviewed and
  -- closed.
  drop trigger if exists zz_discharged_read_only on public.ger_reports;
  create trigger zz_discharged_read_only
  before insert on public.ger_reports
  for each row execute function private.guard_discharged_care_write();
end $$;

-- ----------------------------------------------------------------------------
-- 7. The person the caller may discharge / re-admit.
-- ----------------------------------------------------------------------------

create or replace function private.discharge_person_for_caller(p_individual_id uuid)
returns public.individuals
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype;
begin
  select * into v_person from public.individuals where id = p_individual_id;
  if v_person.id is null or not private.has_agency(v_person.agency_id) then
    raise exception 'That person was not found in your access.' using errcode = 'P0002';
  end if;
  if not private.can_discharge_individual(v_person.agency_id) then
    raise exception 'You don''t have permission to discharge or re-admit people.' using errcode = '42501';
  end if;
  if not private.can_read_individual(v_person.agency_id, v_person.id) then
    raise exception 'That person was not found in your access.' using errcode = 'P0002';
  end if;
  return v_person;
end;
$$;
revoke all on function private.discharge_person_for_caller(uuid) from public, anon, authenticated;

-- Active people living at a house (the seat count).
create or replace function private.site_active_people(p_agency_id uuid, p_site_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.individuals i
  where i.agency_id = p_agency_id and i.site_id = p_site_id and i.status = 'active';
$$;
revoke all on function private.site_active_people(uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Discharge preview: what closes, and the open items by name.
-- ----------------------------------------------------------------------------

create or replace function public.preview_individual_discharge(p_individual_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.discharge_person_for_caller(p_individual_id);
  v_cap integer := private.individual_site_cap(v_person.agency_id);
  v_open jsonb;
begin
  if v_person.status = 'discharged' then
    raise exception 'This person has already been discharged.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(item order by item ->> 'kind', item ->> 'label'), '[]'::jsonb) into v_open
  from (
    select jsonb_build_object(
      'kind', 'event_report',
      'label', 'Event report: ' || coalesce(nullif(btrim(g.event_type), ''), 'event')
               || ' (' || to_char(g.event_date, 'Mon FMDD, YYYY') || ')',
      'status', case when g.status in ('draft', 'submitted', 'returned') then 'Not reviewed yet'
                     else 'Not resolved yet' end
    ) as item
    from public.ger_reports g
    where g.agency_id = v_person.agency_id and g.individual_id = v_person.id
      and (g.status in ('draft', 'submitted', 'returned')
           or g.resolution_status in ('unaddressed', 'in_progress'))
    union all
    select jsonb_build_object(
      'kind', 'requirement',
      'label', r.title,
      'status', case when r.status = 'pending_review' then 'Waiting for review' else 'Not done yet' end
    )
    from public.requirement_definitions r
    where r.agency_id = v_person.agency_id and r.individual_id = v_person.id
      and r.status <> 'compliant'
    union all
    select jsonb_build_object(
      'kind', 'personal_funds',
      'label', 'Personal funds',
      'status', 'Settle the balance and hand it over'
    )
    where exists (
      select 1 from public.personal_spending_entries p
      where p.agency_id = v_person.agency_id and p.individual_id = v_person.id
    )
  ) items;

  return jsonb_build_object(
    'individual_id', v_person.id,
    'site_id', v_person.site_id,
    'site_name', coalesce((select s.name from public.sites s where s.id = v_person.site_id), ''),
    'site_people', private.site_active_people(v_person.agency_id, v_person.site_id),
    'site_cap', v_cap,
    'closes', jsonb_build_object(
      'medications', (select count(*) from public.medications m
                      where m.agency_id = v_person.agency_id and m.individual_id = v_person.id),
      'person_assignments', (select count(*) from public.staff_assignments a
                             where a.agency_id = v_person.agency_id and a.individual_id = v_person.id),
      'delegations', (select count(*) from public.individual_delegation_assignments d
                      where d.agency_id = v_person.agency_id and d.individual_id = v_person.id
                        and d.status = 'assigned')
    ),
    'kept', jsonb_build_object(
      'documents', (select count(*) from public.document_uploads d
                    where d.agency_id = v_person.agency_id and d.individual_id = v_person.id)
                 + (select count(*) from public.chart_files f
                    where f.agency_id = v_person.agency_id and f.individual_id = v_person.id),
      'notes', (select count(*) from public.shift_notes n
                where n.agency_id = v_person.agency_id and n.individual_id = v_person.id)
    ),
    'open_items', v_open
  );
end;
$$;
revoke all on function public.preview_individual_discharge(uuid) from public, anon;
grant execute on function public.preview_individual_discharge(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. The discharge. One transaction; refuses plainly; logs actor / house /
--    reason, never the person's name.
-- ----------------------------------------------------------------------------

create or replace function public.discharge_individual(
  p_individual_id uuid,
  p_reason_key text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.discharge_person_for_caller(p_individual_id);
  v_site public.sites%rowtype;
  v_label text := private.discharge_reason_label(p_reason_key);
  v_note text := btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'));
  v_assignments integer := 0;
  v_delegations integer := 0;
  v_medications integer := 0;
  v_closed jsonb;
  v_actor_name text;
  v_id uuid;
  v_prior_reason text := current_setting('complyra.assignment_removal_reason', true);
begin
  if v_label is null then
    raise exception 'Choose why this person is leaving.' using errcode = '22023';
  end if;
  if p_reason_key = 'other' and length(v_note) < 5 then
    raise exception 'Say why this person is leaving (at least 5 characters).' using errcode = '22023';
  end if;
  if length(v_note) > 1000 then
    raise exception 'Keep the note under 1000 characters.' using errcode = '22023';
  end if;

  select * into v_person from public.individuals where id = v_person.id for update;
  if v_person.status = 'discharged' then
    raise exception 'This person has already been discharged.' using errcode = '22023';
  end if;
  select * into v_site from public.sites where id = v_person.site_id;

  perform set_config('complyrer.discharge_individual', v_person.id::text, true);

  update public.individuals set status = 'discharged', updated_at = now() where id = v_person.id;

  -- Person-level assignments are turned off (D68 on/off; archived with why).
  perform set_config('complyra.assignment_removal_reason', 'discharged', true);
  delete from public.staff_assignments
  where agency_id = v_person.agency_id and individual_id = v_person.id;
  get diagnostics v_assignments = row_count;
  perform set_config('complyra.assignment_removal_reason', coalesce(v_prior_reason, ''), true);

  update public.individual_delegation_assignments set status = 'ended'
  where agency_id = v_person.agency_id and individual_id = v_person.id and status = 'assigned';
  get diagnostics v_delegations = row_count;

  select count(*)::integer into v_medications from public.medications m
  where m.agency_id = v_person.agency_id and m.individual_id = v_person.id;

  perform set_config('complyrer.discharge_individual', '', true);

  v_closed := jsonb_build_object(
    'person_assignments', v_assignments,
    'delegations', v_delegations,
    'medications', v_medications
  );
  select full_name into v_actor_name from public.profiles where id = auth.uid();

  insert into public.individual_discharges
    (agency_id, individual_id, kind, reason_key, reason_label, note, site_id, site_name,
     acted_by, acted_by_name, closed)
  values
    (v_person.agency_id, v_person.id, 'discharged', p_reason_key, v_label, v_note, v_site.id,
     coalesce(v_site.name, ''), auth.uid(), coalesce(v_actor_name, ''), v_closed)
  returning id into v_id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_person.agency_id, auth.uid(), 'individual.discharged', 'individual', v_person.id,
    format('%s discharged a person from %s. Reason: %s%s',
      coalesce(v_actor_name, 'A staff member'), coalesce(v_site.name, 'their house'), v_label,
      case when v_note <> '' then '. Note: ' || v_note else '' end),
    jsonb_build_object(
      'discharge_id', v_id,
      'site_id', v_site.id,
      'site_name', coalesce(v_site.name, ''),
      'reason_key', p_reason_key,
      'reason', v_label,
      'note', v_note,
      'closed', v_closed));

  return jsonb_build_object(
    'discharge_id', v_id,
    'individual_id', v_person.id,
    'site_id', v_site.id,
    'site_name', coalesce(v_site.name, ''),
    'reason_key', p_reason_key,
    'reason', v_label,
    'note', v_note,
    'closed', v_closed
  );
end;
$$;
revoke all on function public.discharge_individual(uuid, text, text) from public, anon;
grant execute on function public.discharge_individual(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 10. Re-admission: houses with room, then the re-admit itself.
-- ----------------------------------------------------------------------------

create or replace function public.preview_individual_readmission(p_individual_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.discharge_person_for_caller(p_individual_id);
  v_cap integer := private.individual_site_cap(v_person.agency_id);
begin
  if v_person.status <> 'discharged' then
    raise exception 'This person is already active.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'individual_id', v_person.id,
    'last_site_id', v_person.site_id,
    'last_site_name', coalesce((select s.name from public.sites s where s.id = v_person.site_id), ''),
    'sites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'people', c.people,
        'cap', v_cap,
        'full', c.people >= v_cap,
        'staff', private.house_staff_count(v_person.agency_id, s.id)
      ) order by s.name, s.id)
      from public.sites s
      cross join lateral (
        select private.site_active_people(v_person.agency_id, s.id) as people
      ) c
      where s.agency_id = v_person.agency_id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.preview_individual_readmission(uuid) from public, anon;
grant execute on function public.preview_individual_readmission(uuid) to authenticated;

create or replace function public.readmit_individual(
  p_individual_id uuid,
  p_site_id uuid,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.discharge_person_for_caller(p_individual_id);
  v_to public.sites%rowtype;
  v_note text := btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'));
  v_cap integer;
  v_people integer;
  v_requirements integer := 0;
  v_documents integer := 0;
  v_life_events integer := 0;
  v_isp integer := 0;
  v_closed jsonb;
  v_actor_name text;
  v_id uuid;
begin
  if length(v_note) < 5 then
    raise exception 'Say why this person is coming back (at least 5 characters).' using errcode = '22023';
  end if;
  if length(v_note) > 1000 then
    raise exception 'Keep the note under 1000 characters.' using errcode = '22023';
  end if;

  -- Lock the person, then the house (the same order as a move).
  select * into v_person from public.individuals where id = v_person.id for update;
  if v_person.status <> 'discharged' then
    raise exception 'This person is already active.' using errcode = '22023';
  end if;
  select * into v_to from public.sites
  where id = p_site_id and agency_id = v_person.agency_id
  for update;
  if v_to.id is null then
    raise exception 'Choose a house in your agency.' using errcode = '22023';
  end if;

  v_cap := private.individual_site_cap(v_person.agency_id);
  v_people := private.site_active_people(v_person.agency_id, v_to.id);
  if v_people >= v_cap then
    raise exception '% is full. % of % places are taken. Choose another house.', v_to.name, v_people, v_cap
      using errcode = '23514';
  end if;

  perform set_config('complyrer.discharge_individual', v_person.id::text, true);
  perform set_config('complyrer.transfer_individual', v_person.id::text, true);

  update public.individuals
  set status = 'active', site_id = v_to.id, updated_at = now()
  where id = v_person.id;

  -- A different house: re-stamp the person's house-scoped rows exactly as a
  -- move does (T455 guards accept this under the transfer flag).
  update public.requirement_definitions set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_requirements = row_count;

  update public.document_uploads set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_documents = row_count;

  update public.life_events set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_life_events = row_count;

  update public.isp_programs set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id
    and site_id is not null and site_id <> v_to.id and status <> 'discarded';
  get diagnostics v_isp = row_count;

  perform set_config('complyrer.transfer_individual', '', true);
  perform set_config('complyrer.discharge_individual', '', true);

  v_closed := jsonb_build_object(
    'requirements', v_requirements,
    'document_uploads', v_documents,
    'life_events', v_life_events,
    'isp_programs', v_isp
  );
  select full_name into v_actor_name from public.profiles where id = auth.uid();

  insert into public.individual_discharges
    (agency_id, individual_id, kind, reason_key, reason_label, note, site_id, site_name,
     acted_by, acted_by_name, closed)
  values
    (v_person.agency_id, v_person.id, 'readmitted', null, '', v_note, v_to.id, v_to.name,
     auth.uid(), coalesce(v_actor_name, ''), v_closed)
  returning id into v_id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_person.agency_id, auth.uid(), 'individual.readmitted', 'individual', v_person.id,
    format('%s re-admitted a person to %s. Note: %s',
      coalesce(v_actor_name, 'A staff member'), v_to.name, v_note),
    jsonb_build_object(
      'discharge_id', v_id,
      'site_id', v_to.id,
      'site_name', v_to.name,
      'note', v_note,
      'moved', v_closed));

  return jsonb_build_object(
    'discharge_id', v_id,
    'individual_id', v_person.id,
    'site_id', v_to.id,
    'site_name', v_to.name,
    'note', v_note,
    'moved', v_closed
  );
end;
$$;
revoke all on function public.readmit_individual(uuid, uuid, text) from public, anon;
grant execute on function public.readmit_individual(uuid, uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 11. Capacity recomputes: active people only.
-- ----------------------------------------------------------------------------

-- T503 site count (body = 20261219120000_admission_upgrade.sql, active only).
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
  return private.site_active_people(v_agency_id, p_site_id);
end;
$$;

-- A discharged person is not moved; they are re-admitted (body =
-- 20261219200000_t455_individual_transfer.sql plus the status check).
create or replace function private.transfer_person_for_caller(p_individual_id uuid)
returns public.individuals
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype;
begin
  select * into v_person from public.individuals where id = p_individual_id;
  if v_person.id is null or not private.has_agency(v_person.agency_id) then
    raise exception 'That person was not found in your access.' using errcode = 'P0002';
  end if;
  if not private.can_transfer_individual(v_person.agency_id) then
    raise exception 'You don''t have permission to move people between houses.' using errcode = '42501';
  end if;
  if not private.can_read_individual(v_person.agency_id, v_person.id) then
    raise exception 'That person was not found in your access.' using errcode = 'P0002';
  end if;
  if v_person.status = 'discharged' then
    raise exception 'This person has been discharged. Re-admit them to a house instead.' using errcode = '22023';
  end if;
  return v_person;
end;
$$;
revoke all on function private.transfer_person_for_caller(uuid) from public, anon, authenticated;

-- Transfer preview (body = 20261219200000, seat count = active people only).
create or replace function public.preview_individual_transfer(p_individual_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.transfer_person_for_caller(p_individual_id);
  v_cap integer := private.individual_site_cap(v_person.agency_id);
begin
  return jsonb_build_object(
    'individual_id', v_person.id,
    'from_site_id', v_person.site_id,
    'from_site_name', coalesce((select s.name from public.sites s where s.id = v_person.site_id), ''),
    'sites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'people', c.people,
        'cap', v_cap,
        'full', c.people >= v_cap,
        'staff', private.house_staff_count(v_person.agency_id, s.id)
      ) order by s.name, s.id)
      from public.sites s
      cross join lateral (
        select count(*)::integer as people
        from public.individuals i
        where i.agency_id = v_person.agency_id and i.site_id = s.id and i.status = 'active'
      ) c
      where s.agency_id = v_person.agency_id
        and s.id <> v_person.site_id
    ), '[]'::jsonb),
    'moves', jsonb_build_object(
      'medications', (select count(*) from public.medications m
                      where m.agency_id = v_person.agency_id and m.individual_id = v_person.id),
      'consents', (select count(distinct c.type_id) from public.individual_consents c
                   where c.agency_id = v_person.agency_id and c.individual_id = v_person.id),
      'documents', (select count(*) from public.document_uploads d
                    where d.agency_id = v_person.agency_id and d.individual_id = v_person.id)
                 + (select count(*) from public.chart_files f
                    where f.agency_id = v_person.agency_id and f.individual_id = v_person.id),
      'life_events', (select count(*) from public.life_events e
                      where e.agency_id = v_person.agency_id and e.individual_id = v_person.id
                        and e.voided_at is null),
      'open_items', (select count(*) from public.ger_reports g
                     where g.agency_id = v_person.agency_id and g.individual_id = v_person.id
                       and (g.status in ('draft', 'submitted', 'returned')
                            or g.resolution_status in ('unaddressed', 'in_progress')))
                  + (select count(*) from public.requirement_definitions r
                     where r.agency_id = v_person.agency_id and r.individual_id = v_person.id
                       and r.status <> 'compliant')
    ),
    'stays', jsonb_build_object(
      'person_assignments', (select count(*) from public.staff_assignments a
                             where a.agency_id = v_person.agency_id and a.individual_id = v_person.id),
      'delegations', (select count(*) from public.individual_delegation_assignments d
                      where d.agency_id = v_person.agency_id and d.individual_id = v_person.id
                        and d.status = 'assigned')
    )
  );
end;
$$;
revoke all on function public.preview_individual_transfer(uuid) from public, anon;
grant execute on function public.preview_individual_transfer(uuid) to authenticated;

-- The move (body = 20261219200000, seat count = active people only).
create or replace function public.transfer_individual(
  p_individual_id uuid,
  p_to_site_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person public.individuals%rowtype := private.transfer_person_for_caller(p_individual_id);
  v_from public.sites%rowtype;
  v_to public.sites%rowtype;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_cap integer;
  v_people integer;
  v_documents integer := 0;
  v_requirements integer := 0;
  v_life_events integer := 0;
  v_isp integer := 0;
  v_moved jsonb;
  v_actor_name text;
  v_transfer_id uuid;
begin
  if length(v_reason) < 5 then
    raise exception 'Say why this person is moving (at least 5 characters).' using errcode = '22023';
  end if;
  if length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.' using errcode = '22023';
  end if;

  -- Lock the person, then the destination house (always this order).
  select * into v_person from public.individuals where id = v_person.id for update;
  select * into v_to from public.sites
  where id = p_to_site_id and agency_id = v_person.agency_id
  for update;
  if v_to.id is null then
    raise exception 'Choose a house in your agency.' using errcode = '22023';
  end if;
  if v_to.id = v_person.site_id then
    raise exception 'This person already lives at %.', v_to.name using errcode = '22023';
  end if;
  select * into v_from from public.sites where id = v_person.site_id;

  v_cap := private.individual_site_cap(v_person.agency_id);
  select count(*)::integer into v_people
  from public.individuals i
  where i.agency_id = v_person.agency_id and i.site_id = v_to.id and i.status = 'active';
  if v_people >= v_cap then
    raise exception '% is full. % of % places are taken. Choose another house.', v_to.name, v_people, v_cap
      using errcode = '23514';
  end if;

  -- The flag lets the guards accept this person's house re-stamp, and only
  -- inside this transaction.
  perform set_config('complyrer.transfer_individual', v_person.id::text, true);

  update public.individuals set site_id = v_to.id where id = v_person.id;

  update public.requirement_definitions set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_requirements = row_count;

  update public.document_uploads set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_documents = row_count;

  update public.life_events set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id and site_id <> v_to.id;
  get diagnostics v_life_events = row_count;

  update public.isp_programs set site_id = v_to.id
  where agency_id = v_person.agency_id and individual_id = v_person.id
    and site_id is not null and site_id <> v_to.id and status <> 'discarded';
  get diagnostics v_isp = row_count;

  perform set_config('complyrer.transfer_individual', '', true);

  v_moved := jsonb_build_object(
    'requirements', v_requirements,
    'document_uploads', v_documents,
    'life_events', v_life_events,
    'isp_programs', v_isp
  );
  select full_name into v_actor_name from public.profiles where id = auth.uid();

  insert into public.individual_transfers
    (agency_id, individual_id, from_site_id, to_site_id, from_site_name, to_site_name,
     reason, transferred_by, transferred_by_name, moved)
  values
    (v_person.agency_id, v_person.id, v_from.id, v_to.id, coalesce(v_from.name, ''), v_to.name,
     v_reason, auth.uid(), coalesce(v_actor_name, ''), v_moved)
  returning id into v_transfer_id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_person.agency_id, auth.uid(), 'individual.transferred', 'individual', v_person.id,
    format('%s moved a person from %s to %s. Reason: %s',
      coalesce(v_actor_name, 'A staff member'), coalesce(v_from.name, 'their house'), v_to.name, v_reason),
    jsonb_build_object(
      'transfer_id', v_transfer_id,
      'from_site_id', v_from.id,
      'from_site_name', coalesce(v_from.name, ''),
      'to_site_id', v_to.id,
      'to_site_name', v_to.name,
      'reason', v_reason,
      'moved', v_moved));

  return jsonb_build_object(
    'transfer_id', v_transfer_id,
    'individual_id', v_person.id,
    'from_site_id', v_from.id,
    'from_site_name', coalesce(v_from.name, ''),
    'to_site_id', v_to.id,
    'to_site_name', v_to.name,
    'reason', v_reason,
    'moved', v_moved
  );
end;
$$;
revoke all on function public.transfer_individual(uuid, uuid, text) from public, anon;
grant execute on function public.transfer_individual(uuid, uuid, text) to authenticated;

-- Agency scorecard (body = 20261120120000_central_day_defaults.sql, the latest;
-- discharged people's requirements excluded).
create or replace function public.agency_scorecard(p_agency_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (private.has_agency(p_agency_id) or private.is_platform_admin()) then
    raise exception 'Agency outside your access' using errcode = '42501';
  end if;
  return (
    with scoped as (
      select case
        when r.status in ('compliant','pending_review') then r.status::text
        when r.due_on < (now() at time zone 'America/Chicago')::date then
          case when r.category ~* 'delegat' then 'expired' else 'overdue' end
        when r.due_on <= (now() at time zone 'America/Chicago')::date + 7 then 'due_soon'
        else 'upcoming'
      end as status
      from public.requirement_definitions r
      where r.agency_id = p_agency_id
        -- T456: a discharged person's tasks leave the score.
        and (r.individual_id is null or not private.individual_is_discharged(r.individual_id))
        and (
        private.is_platform_admin()
        or private.role_key_in(p_agency_id, array['hr'])
        or (
          private.has_permission(p_agency_id, 'individuals.view')
          and private.can_read_site(p_agency_id, r.site_id)
          and (r.individual_id is null or private.can_read_individual(p_agency_id, r.individual_id))
        )
      )
    ), active as (select * from scoped where status <> 'pending_review')
    select jsonb_build_object(
      'score', case when (select count(*) from active) = 0 then 100
        else round(100.0 * (select count(*) from active where status = 'compliant') / (select count(*) from active)) end,
      'total', (select count(*) from active),
      'done', (select count(*) from active where status = 'compliant'),
      'overdue', (select count(*) from active where status in ('overdue','expired')),
      'dueSoon', (select count(*) from active where status = 'due_soon'),
      'review', (select count(*) from scoped where status = 'pending_review')
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. The per-person grant path carries individuals.discharge. Bodies are the
--     20261219200000_t455_individual_transfer.sql definitions (latest on main)
--     with the one key added to each grantable-key list (and its label);
--     nothing else changes. Any later migration that re-creates these three
--     functions must carry this key.
-- ----------------------------------------------------------------------------
create or replace function private.pipeline_permission_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'documents.upload' then 'Upload a PCSP'
    when 'documents.review' then 'Review PCSP proposals (Add / Decline)'
    when 'isp.configure' then 'Edit and publish ISP data'
    when 'hr.reveal_cover_sheet_values' then 'Reveal full cover sheet values (SSN, date of birth, license)'
    when 'members.manage_assignments' then 'Add or end staff house and person assignments'
    when 'payroll.create_period' then 'Create pay periods'
    when 'payroll.lock_period' then 'Lock pay periods'
    when 'payroll.reopen_period' then 'Reopen locked or exported pay periods'
    when 'payroll.export' then 'Export payroll'
    when 'hub.manage_pay_settings' then 'Edit pay settings and pay rates'
    when 'timeclock.manage_kiosk_credentials' then 'Pair house kiosks (kiosk tokens)'
    when 'timeclock.manage_remote_punch' then 'Turn phone clock-in on or off for homes'
    when 'intake.save_draft' then 'Save, resume and discard Intake drafts'
    when 'intake.activate' then 'Activate a completed intake as a live Individual'
    when 'timeclock.manage_exceptions' then 'Work the time exception queue'
    when 'individuals.transfer' then 'Move a person to another house'
    when 'individuals.discharge' then 'Discharge and re-admit people'
    else p_key
  end;
$$;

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
     or p_permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure',
       'hr.reveal_cover_sheet_values', 'members.manage_assignments',
       'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
       'payroll.export', 'hub.manage_pay_settings',
       'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch',
       'intake.save_draft', 'intake.activate',
       'timeclock.manage_exceptions',
       'individuals.transfer',
       'individuals.discharge']) then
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
      and g.permission_key = any (array['documents.upload', 'documents.review', 'isp.configure',
        'hr.reveal_cover_sheet_values', 'members.manage_assignments',
        'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
        'payroll.export', 'hub.manage_pay_settings',
        'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch',
        'intake.save_draft', 'intake.activate',
        'timeclock.manage_exceptions',
        'individuals.transfer',
        'individuals.discharge'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: an individuals.discharge grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works.
drop policy if exists hr_staff_permission_grants_discharge_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_discharge_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> 'individuals.discharge');

drop policy if exists hr_staff_permission_grants_discharge_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_discharge_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> 'individuals.discharge')
with check (permission_key <> 'individuals.discharge');

drop policy if exists hr_staff_permission_grants_discharge_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_discharge_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> 'individuals.discharge');

-- ----------------------------------------------------------------------------
-- 13. Fail-closed family-viewer guard on the new table (20261206220000).
-- ----------------------------------------------------------------------------
select private.apply_viewer_guard_all();

commit;
