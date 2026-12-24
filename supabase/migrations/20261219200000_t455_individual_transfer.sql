-- ============================================================================
-- T455 (2026-12-19): move an Individual to another house.
--
-- Therap parity (D66): in Therap a home is a Program tied to a Site, staff
-- reach a person through the Program's caseload, and moving someone is a
-- change of program enrollment — the caseload follows the new Program and the
-- old Program is "no longer linked". The person's records stay the person's.
-- We match that behaviour with one guarded action; we do not copy Therap's
-- enrollment / discharge forms, and (D68) there are NO start, end or
-- effective dates anywhere: a move is on the moment it is saved.
--
-- What this migration adds:
--   1. Permission individuals.transfer. Role default administrator + program
--      manager (seeded by 20261219200100_t455_transfer_permission_seed.sql);
--      switchable per role in Roles & Access and grantable to / revocable
--      from any one staff member through set_pipeline_permission_grant()
--      (logged), with restrictive side-door policies. Read by
--      private.can_transfer_individual(), which does NOT redefine the shared
--      private.has_permission().
--   2. Capacity in the database: private.individual_site_cap() mirrors
--      siteIndividualCap() in src/data/siteCapacity.ts (2 for the
--      EVERGREEN-MO demo agency, 3 otherwise). The move locks the destination
--      house row, so two moves into the same house cannot both take its last
--      place.
--   3. public.preview_individual_transfer(person) — what the "Move to another
--      house" screen shows before anything changes: every other house with
--      its count / cap / full flag and staff count, plus counts of what goes
--      with the person and what stays. Counts only.
--   4. public.transfer_individual(person, house, reason) — ONE transaction:
--        * individuals.site_id moves. Access follows at once through the
--          EXISTING functions (private.can_read_individual, can_read_site,
--          dsp_works_at_site): the new house's staff see the person, the old
--          house's staff stop seeing them. Person-level assignments
--          (D68) are kept — they name the person, not the house.
--        * The person's own records that carry a house stamp only for scope
--          are re-stamped to the new house so the restrictive
--          audit_site_scope / life_events_audit_site_scope policies let the
--          new house read them: document_uploads, requirement_definitions
--          (individual rows; the requirement guard requires the person to
--          live at the stamped site), life_events, and non-discarded
--          isp_programs. MAR, consents, chart files, profile, GERs, menus and
--          personal funds are keyed to the person and follow with no change.
--        * Records that belong to the HOUSE stay with the house (house card,
--          staffing patterns, corrective actions, the staff's delegations at
--          the old house) — nothing is deleted.
--        * public.individual_transfers keeps the history row (from, to,
--          actor, reason, counts) and audit_events gets
--          'individual.transferred' naming the actor, both houses and the
--          reason. The detail never contains the person's name (Activity
--          readers include HR, who never see care files).
--   5. Side doors closed: a BEFORE UPDATE trigger refuses any client change
--      of individuals.site_id that does not come from transfer_individual(),
--      so the old client-side "reassign" write path cannot bypass the
--      permission, the capacity lock or the log.
--   6. The life-event and requirement write guards allow exactly one extra
--      update: the house re-stamp made inside transfer_individual() (the
--      transaction-local complyrer.transfer_individual flag names the
--      person, and nothing but site_id / updated_at may change).
--
-- Never gates: training hours (D55), consent gaps (D65) and readiness do not
-- block a move. Readiness recomputes for the new house on read (the
-- "staff with a training sheet" item counts only staff who work at the
-- person's current house — src/data/individualTransfer.ts).
--
-- Idempotent: if-not-exists DDL, create-or-replace functions, drop-if-exists
-- triggers and policies.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Who may move people: the role default, or a per-person grant.
-- ----------------------------------------------------------------------------

create or replace function private.can_transfer_individual(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'individuals.transfer'))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = 'individuals.transfer'
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.can_transfer_individual(uuid) from public, anon;
grant execute on function private.can_transfer_individual(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. House capacity (mirror of siteIndividualCap in src/data/siteCapacity.ts).
-- ----------------------------------------------------------------------------

create or replace function private.individual_site_cap(p_agency_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when upper(regexp_replace(coalesce(a.agency_code, ''), '\s+', '', 'g')) = 'EVERGREEN-MO' then 2
    else 3
  end
  from public.agencies a
  where a.id = p_agency_id;
$$;
revoke all on function private.individual_site_cap(uuid) from public, anon, authenticated;

-- Staff who work at a house: membership home or a current HOUSE-level
-- assignment (D68: a person-level assignment never opens the house).
create or replace function private.house_staff_count(p_agency_id uuid, p_site_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(distinct u.user_id)::integer from (
    select m.user_id
    from public.memberships m
    where m.agency_id = p_agency_id
      and m.site_id = p_site_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    union
    select a.user_id
    from public.staff_assignments a
    join public.memberships m
      on m.user_id = a.user_id and m.agency_id = a.agency_id
    where a.agency_id = p_agency_id
      and a.site_id = p_site_id
      and a.individual_id is null
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  ) u;
$$;
revoke all on function private.house_staff_count(uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. History of moves.
-- ----------------------------------------------------------------------------

create table if not exists public.individual_transfers (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  from_site_id uuid references public.sites (id) on delete set null,
  to_site_id uuid references public.sites (id) on delete set null,
  -- House names as they were at the move, so the history reads true after a
  -- rename or a house closing.
  from_site_name text not null default '',
  to_site_name text not null default '',
  reason text not null check (length(btrim(reason)) between 5 and 500),
  transferred_by uuid references public.profiles (id) on delete set null,
  transferred_by_name text not null default '',
  -- What was re-stamped to the new house (counts).
  moved jsonb not null default '{}'::jsonb,
  -- System stamp of when the move was saved (not a field anyone enters).
  created_at timestamptz not null default now(),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade
);

comment on table public.individual_transfers is
  'T455: one row per move of an Individual between houses (written only by public.transfer_individual). History is never edited or deleted by a client.';

create index if not exists individual_transfers_person_idx
  on public.individual_transfers (agency_id, individual_id, created_at desc);

alter table public.individual_transfers enable row level security;
alter table public.individual_transfers force row level security;

revoke all on public.individual_transfers from anon, authenticated;
grant select on public.individual_transfers to authenticated;

drop policy if exists individual_transfers_select on public.individual_transfers;
create policy individual_transfers_select on public.individual_transfers
for select to authenticated
using (
  -- Whoever can read the person reads their moves (the reason can hold care
  -- detail, so holding individuals.transfer alone opens nothing). The old
  -- house stops reading them with the person.
  (select private.can_read_individual(agency_id, individual_id))
);
-- No insert / update / delete policy and no grant: only the definer RPC writes.

-- ----------------------------------------------------------------------------
-- 4. No side door: individuals.site_id changes only inside transfer_individual().
-- ----------------------------------------------------------------------------

create or replace function private.guard_individual_site_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.site_id is distinct from old.site_id
     and auth.role() = 'authenticated'
     and coalesce(current_setting('complyrer.transfer_individual', true), '') <> new.id::text then
    raise exception 'Use "Move to another house" to change where someone lives.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_individual_site_change() from public, anon, authenticated;

drop trigger if exists individuals_site_change_guard on public.individuals;
create trigger individuals_site_change_guard
before update of site_id on public.individuals
for each row execute function private.guard_individual_site_change();

-- True only for the house re-stamp transfer_individual() performs on this
-- person's own rows: the flag names the person and nothing but site_id /
-- updated_at changes.
create or replace function private.is_transfer_restamp(p_individual_id uuid, p_old jsonb, p_new jsonb)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_individual_id is not null
    and coalesce(current_setting('complyrer.transfer_individual', true), '') = p_individual_id::text
    and (p_new - array['site_id', 'updated_at']) is not distinct from (p_old - array['site_id', 'updated_at']);
$$;
revoke all on function private.is_transfer_restamp(uuid, jsonb, jsonb) from public, anon, authenticated;

-- Life events: body = 20261027190000_life_events.sql plus the re-stamp
-- exception at the top of the UPDATE branch. Nothing else changes.
create or replace function private.guard_life_event_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.individuals i
      where i.id = new.individual_id
        and i.agency_id = new.agency_id
        and i.site_id = new.site_id
    ) then
      raise exception 'The Individual does not belong to this site.';
    end if;
    if auth.role() = 'authenticated' then
      new.recorded_by := (select auth.uid());
    end if;
    return new;
  end if;

  -- UPDATE from here.
  -- T455: the move re-stamps the person's entries to their new house.
  if private.is_transfer_restamp(new.individual_id, to_jsonb(old), to_jsonb(new))
     and exists (
       select 1 from public.individuals i
       where i.id = new.individual_id and i.agency_id = new.agency_id and i.site_id = new.site_id
     ) then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.agency_id is distinct from old.agency_id
     or new.site_id is distinct from old.site_id
     or new.individual_id is distinct from old.individual_id
     or new.recorded_by is distinct from old.recorded_by
     or new.created_at is distinct from old.created_at then
    raise exception 'A life event''s identity cannot change.';
  end if;

  if old.voided_at is not null then
    raise exception 'A voided life event cannot be changed.';
  end if;

  if new.voided_at is not null then
    -- The void transition: only the three void columns may move, the
    -- reason must be real text, and the void is the caller's own.
    if new.event_date is distinct from old.event_date
       or new.category is distinct from old.category
       or new.title is distinct from old.title
       or new.note is distinct from old.note
       or new.related_ger_id is distinct from old.related_ger_id
       or new.updated_by is distinct from old.updated_by
       or new.updated_at is distinct from old.updated_at then
      raise exception 'Voiding a life event cannot change its content.';
    end if;
    if new.void_reason is null or length(trim(new.void_reason)) = 0 then
      raise exception 'Say why this entry is being voided.';
    end if;
    if auth.role() = 'authenticated' and new.voided_by is distinct from (select auth.uid()) then
      raise exception 'A life event can only be voided by the signed-in user.';
    end if;
    return new;
  end if;

  -- A plain content edit: the void columns stay empty, and the edit is
  -- stamped from the caller server-side.
  if new.voided_by is not null or new.void_reason is not null then
    raise exception 'A life event can only be voided in a void update.';
  end if;
  if auth.role() = 'authenticated' then
    new.updated_by := (select auth.uid());
    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- Requirements: body = 20261120120000_central_day_defaults.sql (the latest
-- definition, Central-day membership expiry) plus the re-stamp exception
-- after the "person lives at this site" check.
create or replace function private.guard_requirement_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.individual_id is not null and not exists (
    select 1 from individuals i where i.id = new.individual_id and i.agency_id = new.agency_id and i.site_id = new.site_id
  ) then raise exception 'The individual does not belong to this site.'; end if;
  -- T455: the move re-stamps the person's requirements to their new house.
  if tg_op = 'UPDATE' and private.is_transfer_restamp(new.individual_id, to_jsonb(old), to_jsonb(new)) then
    return new;
  end if;
  if new.owner_user_id is not null and not exists (
    select 1 from memberships m where m.user_id = new.owner_user_id and m.agency_id = new.agency_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  ) then raise exception 'Choose an active staff member in this agency.'; end if;
  if new.document_version_id is not null and new.individual_id is not null and not exists (
    select 1 from document_versions v join documents d on d.id = v.document_id
    where v.id = new.document_version_id and d.agency_id = new.agency_id and d.individual_id = new.individual_id
  ) then raise exception 'The source document belongs to a different individual.'; end if;
  if length(trim(new.title)) = 0 then raise exception 'Enter a title for the requirement.'; end if;
  if auth.role() = 'authenticated' then
    if tg_op = 'INSERT' and new.status <> 'pending_review' then
      raise exception 'New requirements must be reviewed before activation.';
    end if;
    if tg_op = 'UPDATE' and not private.can_approve(new.agency_id) then
      if not private.has_permission(new.agency_id, 'requirements.complete')
        or old.owner_user_id is distinct from auth.uid()
        or old.status = 'pending_review'
        or new.status <> 'compliant'
        or (to_jsonb(new) - array['status','evidence_note','completed_at','updated_at'])
          is distinct from (to_jsonb(old) - array['status','evidence_note','completed_at','updated_at']) then
        raise exception 'You may only complete your assigned, approved requirements.';
      end if;
    end if;
    if new.status = 'compliant' and (tg_op = 'INSERT' or old.status <> 'compliant') then
      if length(trim(new.evidence_note)) = 0 then raise exception 'A completion record is required.'; end if;
      new.completed_at := now();
    end if;
  end if;
  return new;
end $$;

-- ----------------------------------------------------------------------------
-- 5. The person the caller may move (shared by preview and move).
-- ----------------------------------------------------------------------------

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
  return v_person;
end;
$$;
revoke all on function private.transfer_person_for_caller(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Preview: the houses and what goes with the person. Counts only.
-- ----------------------------------------------------------------------------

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
        where i.agency_id = v_person.agency_id and i.site_id = s.id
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

-- ----------------------------------------------------------------------------
-- 7. The move. One transaction; refuses plainly; logs actor / from / to / reason.
-- ----------------------------------------------------------------------------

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
  where i.agency_id = v_person.agency_id and i.site_id = v_to.id;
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

-- ----------------------------------------------------------------------------
-- 8. The per-person grant path carries individuals.transfer. Bodies are the
--    20261218213000_time_exception_system.sql definitions (latest on main)
--    with the one key added to each grantable-key list (and its label);
--    nothing else changes. Any later migration that re-creates these three
--    functions must carry this key.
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
       'individuals.transfer']) then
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
        'individuals.transfer'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: an individuals.transfer grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works.
drop policy if exists hr_staff_permission_grants_transfer_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_transfer_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> 'individuals.transfer');

drop policy if exists hr_staff_permission_grants_transfer_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_transfer_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> 'individuals.transfer')
with check (permission_key <> 'individuals.transfer');

drop policy if exists hr_staff_permission_grants_transfer_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_transfer_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> 'individuals.transfer');

-- ----------------------------------------------------------------------------
-- 9. Fail-closed family-viewer guard on the new table (20261206220000).
-- ----------------------------------------------------------------------------
select private.apply_viewer_guard_all();

commit;
