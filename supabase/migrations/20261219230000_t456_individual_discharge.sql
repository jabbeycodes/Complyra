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
--   4. Writes stop. A BEFORE trigger on every table with an individual_id
--      column (read from the catalog; exemptions listed with a reason in
--      private.discharge_write_guard_exemptions, pinned by pgTAP) refuses any insert,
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
--      public.individual_discharges (which alone keeps the free-text note);
--      Activity gets 'individual.discharged' naming the actor, the house and
--      the reason — never the person, never the note.
--   7. public.preview_individual_readmission(person) +
--      public.readmit_individual(person, house, note): the re-admit path,
--      re-using the admission / transfer machinery — the same capacity rule
--      (private.individual_site_cap) under a lock on the house row, the same
--      house re-stamp of the person's house-scoped rows as a move
--      (T455 flag + guards), and the same plain "is full" refusal.
--      Activity 'individual.readmitted' (actor + house; no note). Staff assignments are not restored;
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

-- Which tables the guard covers is read from the catalog, not typed out: every
-- public table with an individual_id column gets the trigger unless it sits on
-- the exemption list below, each with its reason. pgTAP
-- (supabase/tests/individual_discharge.sql) fails if any table with an
-- individual_id column is neither guarded nor exempt, so a future table (or a
-- typo here) fails CI loudly instead of drifting unguarded. A migration that
-- adds a care table with individual_id must either re-run
-- private.apply_discharge_write_guard() or add the table here with a reason.
create or replace function private.discharge_write_guard_exemptions()
returns table (table_name text, mode text, reason text)
language sql
immutable
as $$
  values
    -- Insert-only guard: no NEW report for a discharged person; a report about
    -- something that happened before the discharge can still be reviewed and
    -- closed.
    ('ger_reports', 'insert_only',
     'Event reports: new reports refused; pre-discharge reports must still be reviewed and closed.'),
    -- Lifecycle records written by discharge / re-admit / transfer themselves.
    ('individual_discharges', 'exempt',
     'Written only by discharge_individual / readmit_individual (no client write policy); the discharge row is written for a discharged person by design.'),
    ('individual_transfers', 'exempt',
     'Written only by transfer_individual (no client write policy); a discharged person cannot be moved (transfer_person_for_caller refuses).'),
    -- Append-only history written by triggers / RPCs on a guarded parent
    -- table; clients can only select them. The parent''s guard already refuses
    -- the write that would produce a history row.
    ('staff_assignment_history', 'exempt',
     'Archive of removed assignments, written by the staff_assignments delete trigger, including during the discharge itself; no client access.'),
    ('behavior_entry_history', 'exempt', 'Correction history of behavior_entries (guarded); trigger-written, select-only.'),
    ('health_track_entry_history', 'exempt', 'Correction history of health_track_entries (guarded); trigger-written, select-only.'),
    ('med_dose_mark_history', 'exempt', 'Correction history of med_dose_marks (guarded); trigger-written, select-only.'),
    ('menu_entry_history', 'exempt', 'Correction history of menu_entries (guarded); trigger-written, select-only.'),
    ('shift_note_history', 'exempt', 'Correction history of shift_notes (guarded); trigger-written, select-only.'),
    ('consent_packet_audit', 'exempt', 'Audit trail of consent_packets (guarded); RPC-written, select-only.'),
    -- Staff-side and house-side records that name a person but belong to the
    -- staff member, the house or the audit. They must keep working after the
    -- person leaves (end a pattern, waive training, void a purchase, score an
    -- audit item). Batch writers that create them skip discharged people.
    ('hr_staffing_patterns', 'exempt',
     'HR staffing pattern of a staff member; HR must still end or edit a pattern that named a person who has left.'),
    ('training_requirements', 'exempt',
     'Staff training line; must still be waived or completed after the person leaves. Generators skip discharged people.'),
    ('training_checklists', 'exempt',
     'Staff sign-off record for person-specific training; the staff member''s training history, not the person''s chart.'),
    ('house_card_entries', 'exempt',
     'House money ledger (site-scoped); past purchases attributed to the person must still be voided or corrected. The person picker lists active people only.'),
    ('message_threads', 'exempt',
     'Internal messaging; every reply touches the thread row. Readers are already limited by can_read_individual.'),
    ('qa_audit_items', 'exempt',
     'QA audit of the record; auditors read the archive and must still score, dispute and resolve items about a discharged person.')
$$;
revoke all on function private.discharge_write_guard_exemptions() from public, anon;
grant execute on function private.discharge_write_guard_exemptions() to authenticated;

create or replace function private.apply_discharge_write_guard()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table text;
  v_count integer := 0;
begin
  for v_table in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'individual_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname not in (select e.table_name from private.discharge_write_guard_exemptions() e)
    order by c.relname
  loop
    execute format('drop trigger if exists zz_discharged_read_only on public.%I', v_table);
    execute format(
      'create trigger zz_discharged_read_only before insert or update or delete on public.%I '
      'for each row execute function private.guard_discharged_care_write()', v_table);
    v_count := v_count + 1;
  end loop;

  for v_table in
    select e.table_name from private.discharge_write_guard_exemptions() e
    where e.mode = 'insert_only' and to_regclass('public.' || e.table_name) is not null
  loop
    execute format('drop trigger if exists zz_discharged_read_only on public.%I', v_table);
    execute format(
      'create trigger zz_discharged_read_only before insert on public.%I '
      'for each row execute function private.guard_discharged_care_write()', v_table);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.apply_discharge_write_guard() from public, anon, authenticated;

select private.apply_discharge_write_guard();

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
    -- Actor, house and reason only. The free-text note stays on the
    -- individual_discharges row (archive readers only): HR reads Activity, and
    -- a note can name the person or where they went.
    format('%s discharged a person from %s. Reason: %s',
      coalesce(v_actor_name, 'A staff member'), coalesce(v_site.name, 'their house'), v_label),
    jsonb_build_object(
      'discharge_id', v_id,
      'site_id', v_site.id,
      'site_name', coalesce(v_site.name, ''),
      'reason_key', p_reason_key,
      'reason', v_label,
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
    -- Actor and house only; the note stays on the individual_discharges row.
    format('%s re-admitted a person to %s.',
      coalesce(v_actor_name, 'A staff member'), v_to.name),
    jsonb_build_object(
      'discharge_id', v_id,
      'site_id', v_to.id,
      'site_name', v_to.name,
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
-- 13. Batch / service-role writers skip discharged people.
--     The write guard lets non-'authenticated' callers through (cron sweeps,
--     edge functions on the service role), so each per-person batch writer
--     filters active people itself instead of aborting on the guard or
--     writing past it. Bodies are the latest definitions on main with only
--     the T456 lines added:
--       private.sweep_consents          (20261104120000) active people only
--       private.sweep_packet_alerts     (20261120120000) active people only
--       private.sweep_physician_orders  (20261201180000) active people only
--       public.read_consent_packet_token (20261027180000) refuses a
--         discharged person's packet; complete_consent_packet_token reads
--         through it, so the e-sign link can neither open nor sign.
--     Unchanged on purpose: sweep_delegation_ack_overdue only reads
--     delegations with status 'assigned' (the discharge ends them);
--     sweep_event_deadlines keeps reminding about open event reports, which
--     must still be closed after a discharge. The client per-load setup
--     (clinical renewals, training checklists, equipment month logs) and the
--     sweep-operating-reminders / select-weekly-winners edge functions filter
--     active people in TypeScript.
-- ----------------------------------------------------------------------------

create or replace function private.sweep_consents(p_agency_id uuid,p_scoped boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare g record; target record; alert text; entity text; key text;
  today date := (now() at time zone 'America/Chicago')::date;
begin
 for g in
  select i.id individual_id,i.full_name,i.site_id,t.value typ,c.id consent_id,c.state
  from public.individuals i
  cross join lateral jsonb_array_elements(private.consent_types(i.agency_id)) t(value)
  left join lateral (
    select c0.id,case
      when c0.activated_at is null then 'Draft'
      when exists(select 1 from public.consent_revocations r where r.consent_id=c0.id and r.revoked_on<=today) then 'Revoked'
      when exists(select 1 from public.individual_consents n where n.supersedes_id=c0.id and n.activated_at is not null and (n.details->>'effectiveOn')::date<=today) then 'Superseded'
      when (c0.details->>'effectiveOn')::date>today then 'Scheduled'
      when (c0.details->>'reviewOn')::date<today then 'Expired'
      when (c0.details->>'reviewOn')::date<=today+30 then 'Expiring soon'
      else 'Active' end state
    from public.individual_consents c0
    where c0.agency_id=i.agency_id and c0.individual_id=i.id and c0.type_id=t.value->>'id'
    order by
      case when private.consent_current(c0.id) then 0
           when c0.activated_at is not null then 1
           else 2 end,
      case when private.consent_current(c0.id) then (c0.details->>'effectiveOn')::date end desc nulls last,
      c0.created_at desc limit 1
  ) c on true
  where i.agency_id=p_agency_id and t.value->'required'='true'::jsonb
    and i.status='active'  -- T456: no consent alerts for a discharged person
    and (not p_scoped or private.can_read_individual(i.agency_id,i.id))
    and coalesce(c.state,'Missing')<>'Active'
 loop
  alert:=case when g.state='Expiring soon' then 'expiring' else 'missing' end;
  entity:=coalesce(g.consent_id::text,g.individual_id::text||':'||(g.typ->>'id'));
  for target in
    select distinct m.user_id,null::text role_key,m.user_id::text target_key
      from public.memberships m join public.profiles p on p.id=m.user_id
      where m.agency_id=p_agency_id and m.role_key='house_manager'
      and (m.site_id is null or m.site_id=g.site_id) and (m.expires_on is null or m.expires_on>=today)
    union all select null::uuid,'program_manager','role:program_manager'
    union all select null::uuid,'administrator','role:administrator'
    union all select null::uuid,'nurse','role:nurse' where g.typ->'medication'='true'::jsonb
  loop
   key:='consent.'||alert||':'||entity||':'||target.target_key;
   -- Retire this gap's unread sibling alerts for this recipient: the
   -- person:type incarnation and the consent-id incarnation of the same
   -- gap (either alert flavor). Read rows are never deleted.
   delete from public.notifications n
   where n.agency_id=p_agency_id
     and n.type in ('consent.missing','consent.expiring')
     and n.entity_type='consent'
     and (n.entity_id=entity or n.entity_id=g.individual_id::text||':'||(g.typ->>'id'))
     and n.user_id is not distinct from target.user_id
     and n.role_key is not distinct from target.role_key
     and n.dedupe_key is distinct from key
     and (case when n.user_id is not null then n.read_at is null
               else not exists(select 1 from public.notification_reads r where r.notification_id=n.id) end);
   insert into public.notifications(agency_id,user_id,role_key,type,title,body,deep_link,entity_type,entity_id,dedupe_key)
   values(p_agency_id,target.user_id,target.role_key,'consent.'||alert,
     case when alert='expiring' then 'Consent expiring soon' else 'Consent needs attention' end,
     g.full_name||': '||(g.typ->>'label')||' — '||coalesce(g.state,'Missing')||'.',
     '/consents','consent',entity,key)
   on conflict do nothing;
  end loop;
 end loop;
end;
$$;

create or replace function private.sweep_packet_alerts(p_agency_id uuid,p_scoped boolean) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare p record;t record;
begin
 for p in select cp.*,i.site_id from public.consent_packets cp join public.individuals i on i.id=cp.individual_id where cp.agency_id=p_agency_id and i.status='active' and cp.status='sent' and cp.sent_at+make_interval(days=>cp.outstanding_after_days)<=now() and (not p_scoped or private.can_read_individual(cp.agency_id,cp.individual_id)) loop
  for t in select distinct m.user_id,null::text role_key,m.user_id::text target from public.memberships m where m.agency_id=p_agency_id and m.role_key='house_manager' and (m.site_id is null or m.site_id=p.site_id) and (m.expires_on is null or m.expires_on>=(now() at time zone 'America/Chicago')::date)
   union all select null::uuid,'program_manager','program_manager'
   union all select null::uuid,'administrator','administrator'
   union all select null::uuid,'nurse','nurse' loop
   insert into public.notifications(agency_id,user_id,role_key,type,title,body,deep_link,entity_type,entity_id,dedupe_key)
   values(p_agency_id,t.user_id,t.role_key,'consent.packet_outstanding','Outstanding consent packet',(p.snapshot->>'individualName')||': consent packet remains unsigned.','/consents','consent_packet',p.id::text,'consent.packet_outstanding:'||p.id::text||':'||t.target) on conflict do nothing;
  end loop;
 end loop;
end;
$$;

create or replace function private.sweep_physician_orders(
  p_agency_id uuid,
  p_today date default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'America/Chicago')::date);
  v_thresholds jsonb := private.rule_value(p_agency_id, null, 'expirations.order_reminder_days');
  v_followup integer := greatest(1, coalesce(
    private.rule_number(p_agency_id, null, 'expirations.order_signature_followup_days'), 14)::integer);
  v_row record;
  v_days integer;
  v_band integer;
  v_waited integer;
  v_count integer := 0;
begin
  -- Due soon / overdue, one renewal per Individual.
  for v_row in
    select r.id, r.next_due_on, i.id as individual_id, i.full_name, i.site_id
    from public.clinical_renewals r
    join public.individuals i on i.id = r.individual_id and i.agency_id = r.agency_id
      and i.status = 'active'  -- T456
    where r.agency_id = p_agency_id
      and r.kind = 'physician_orders'
  loop
    v_days := v_row.next_due_on - v_today;
    if v_days < 0 then
      perform private.notify_permission_holders(
        p_agency_id, v_row.site_id, 'documents.review',
        'physician_order.overdue',
        'Physician orders overdue',
        v_row.full_name || ': annual physician orders were due ' ||
          to_char(v_row.next_due_on, 'Mon FMDD, YYYY') ||
          '. Prepare the renewal letter from the chart.',
        '/plans/' || v_row.individual_id::text || '#annuals-heading',
        'clinical_renewal', v_row.id::text,
        'physician_order.overdue:' || v_row.id::text || ':' || v_row.next_due_on::text);
      v_count := v_count + 1;
    else
      v_band := private.reminder_band(v_days, v_thresholds);
      if v_band is not null then
        perform private.notify_permission_holders(
          p_agency_id, v_row.site_id, 'documents.review',
          'physician_order.due_soon',
          'Physician orders due soon',
          v_row.full_name || ': annual physician orders are due ' ||
            to_char(v_row.next_due_on, 'Mon FMDD, YYYY') ||
            case when v_days = 0 then ' (today)' else ' (in ' || v_days || ' days)' end ||
            '. Prepare the renewal letter from the chart.',
          '/plans/' || v_row.individual_id::text || '#annuals-heading',
          'clinical_renewal', v_row.id::text,
          'physician_order.due_soon:' || v_row.id::text || ':' || v_row.next_due_on::text || ':' || v_band);
        v_count := v_count + 1;
      end if;
    end if;
  end loop;

  -- Printed letters whose signed copy has not come back.
  for v_row in
    select q.id, q.printed_at, i.id as individual_id, i.full_name, i.site_id
    from public.physician_order_requests q
    join public.individuals i on i.id = q.individual_id and i.agency_id = q.agency_id
      and i.status = 'active'  -- T456
    where q.agency_id = p_agency_id
      and q.status = 'awaiting_signature'
      and q.printed_at is not null
  loop
    v_waited := v_today - (v_row.printed_at at time zone 'America/Chicago')::date;
    if v_waited >= v_followup then
      perform private.notify_permission_holders(
        p_agency_id, v_row.site_id, 'documents.review',
        'physician_order.signature_pending',
        'Signed physician orders not back',
        v_row.full_name || ': the renewal letter was printed ' || v_waited ||
          ' days ago and the signed copy has not been uploaded.',
        '/plans/' || v_row.individual_id::text || '#annuals-heading',
        'physician_order_request', v_row.id::text,
        -- One notice per follow-up period while the letter stays unsigned.
        'physician_order.signature_pending:' || v_row.id::text || ':' || (v_waited / v_followup));
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

create or replace function public.read_consent_packet_token(p_token text,p_open boolean default true) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.consent_packets;t private.consent_packet_tokens;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Signing link is unavailable or expired.' using errcode='42501'; end if;
 select * into t from private.consent_packet_tokens where token_hash=encode(extensions.digest(p_token,'sha256'),'hex');
 if t.packet_id is null or t.expires_at<=now() then raise exception 'Signing link is unavailable or expired.' using errcode='42501'; end if;
 select * into p from public.consent_packets where id=t.packet_id for update;
 select * into t from private.consent_packet_tokens where packet_id=p.id and token_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update;
 if t.packet_id is null or t.expires_at<=now() then raise exception 'Signing link is unavailable or expired.' using errcode='42501'; end if;
 if p.status<>'sent' or p.signed_at is not null then raise exception 'Signing link is unavailable or expired.' using errcode='42501'; end if;
 -- T456: the service-role signing path writes past the discharge guard, so it
 -- refuses here: a discharged person's packet can no longer be opened or signed
 -- (complete_consent_packet_token reads through this first).
 if private.individual_is_discharged(p.individual_id) then raise exception 'Signing link is unavailable or expired.' using errcode='42501'; end if;
 if p_open then
  update public.consent_packets set opened_at=coalesce(opened_at,now()) where id=p.id returning * into p;
  perform private.packet_audit(p,'opened');
 end if;
 return jsonb_build_object('id',p.id,'snapshot',p.snapshot);
end;
$$;

-- ----------------------------------------------------------------------------
-- 14. Fail-closed family-viewer guard on the new table (20261206220000).
-- ----------------------------------------------------------------------------
select private.apply_viewer_guard_all();

commit;
