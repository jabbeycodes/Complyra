-- T777 (also T344, T624, T627): the event report (GER) to ISP admission owner
-- handoff could not be finished in the app.
--
--   1. The PCSP owner was only a role. Every admitted Individual can now have
--      one named ISP admission owner. It defaults at admission when exactly one
--      program manager fits; otherwise the chart says an owner is needed.
--   2. ger_reports.assigned_manager_user_id accepted any profile id, from any
--      agency or role. A trigger now decides who may own a follow-up.
--   3. Assigning either one notifies that person, and the assignment itself
--      records who was told and when. Members can read only their own rows in
--      public.notifications, so the record cannot come from there alone.
--
-- One append-only table holds both kinds. The newest row for an Individual with
-- no report is the admission owner; a report's current owner stays where it
-- was, in ger_reports.assigned_manager_user_id.
--
-- No backfill: people already admitted read "needs an owner" until a manager
-- picks one, so nobody is made responsible by a deploy. Apply BEFORE the app
-- ships; the old app keeps working with it.

begin;

create table if not exists public.ownership_assignments (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  -- null: the Individual's ISP admission owner. Set: this report's follow-up.
  ger_report_id uuid references public.ger_reports (id) on delete cascade,
  -- null: the follow-up was put back to unassigned, or the account was erased.
  owner_user_id uuid references public.profiles (id) on delete set null,
  owner_name text not null default '',
  assigned_by uuid references public.profiles (id) on delete set null,
  assigned_by_name text not null default '',
  source text not null default 'picked' check (source in ('default', 'picked')),
  -- null: no notice was needed (they assigned themself, or it was cleared).
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade
);

create index if not exists ownership_assignments_individual_idx
  on public.ownership_assignments (agency_id, individual_id, seq desc);
create index if not exists ownership_assignments_report_idx
  on public.ownership_assignments (ger_report_id, seq desc);
create index if not exists ownership_assignments_owner_idx
  on public.ownership_assignments (owner_user_id);
create index if not exists ownership_assignments_assigned_by_idx
  on public.ownership_assignments (assigned_by);

alter table public.ownership_assignments enable row level security;
alter table public.ownership_assignments force row level security;

-- Read only, and only the admission owner. Report rows go through
-- public.ger_handoff, which applies the report's own rules.
drop policy if exists ownership_assignments_select on public.ownership_assignments;
create policy ownership_assignments_select on public.ownership_assignments
for select to authenticated
using (
  ger_report_id is null
  and (select private.can_read_individual(agency_id, individual_id))
);

revoke all on public.ownership_assignments from public, anon, authenticated;
grant select on public.ownership_assignments to authenticated;
grant all on public.ownership_assignments to service_role;

-- ---------------------------------------------------------------------------
-- Who may own what. These take a user id because the caller is choosing
-- somebody else; private.has_permission only answers for the caller.
-- ---------------------------------------------------------------------------

-- The role a person holds in this agency today, or null.
create or replace function private.active_member_role(p_agency_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case coalesce(m.role_key, m.role::text)
           when 'compliance_admin' then 'administrator'
           when 'degreed_professional_manager' then 'program_manager'
           else coalesce(m.role_key, m.role::text)
         end
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  where m.agency_id = p_agency_id
    and m.user_id = p_user_id
    and p.active
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date);
$$;

-- A follow-up owner must be able to open the report and work it: the role
-- holds ger.resolve, and it is agency-wide or the person works at this home.
create or replace function private.can_own_ger(p_agency_id uuid, p_user_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select coalesce((ar.permissions ->> 'ger.resolve')::boolean, false)
      and (
        r.role_key in ('administrator', 'program_manager', 'nurse')
        or m.site_id = p_site_id
        or (r.role_key = 'house_manager' and exists (
          select 1 from public.staff_assignments a
          where a.agency_id = p_agency_id and a.user_id = p_user_id
            and a.individual_id is null and a.site_id = p_site_id
            and a.starts_on <= (now() at time zone 'America/Chicago')::date
            and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
        ))
      )
    from public.memberships m
    cross join lateral (select private.active_member_role(p_agency_id, p_user_id) as role_key) r
    join public.agency_roles ar
      on ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
    where m.agency_id = p_agency_id and m.user_id = p_user_id and r.role_key is not null
    limit 1
  ), false);
$$;

create or replace function private.can_own_admission(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(private.active_member_role(p_agency_id, p_user_id) in ('administrator', 'program_manager'), false);
$$;

-- The one program manager who fits: placed at this home if exactly one is;
-- when none is placed there, the agency's only program manager. Else null.
create or replace function private.default_admission_owner(p_agency_id uuid, p_site_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with pm as (
    select m.user_id,
      coalesce(m.site_id = p_site_id, false) or exists (
        select 1 from public.staff_assignments a
        where a.agency_id = p_agency_id and a.user_id = m.user_id
          and a.individual_id is null and a.site_id = p_site_id
          and a.starts_on <= (now() at time zone 'America/Chicago')::date
          and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
      ) as at_home
    from public.memberships m
    where m.agency_id = p_agency_id
      and private.active_member_role(p_agency_id, m.user_id) = 'program_manager'
  )
  select case
    when count(*) filter (where at_home) = 1 then (array_agg(user_id) filter (where at_home))[1]
    when count(*) filter (where at_home) = 0 and count(*) = 1 then (array_agg(user_id))[1]
  end
  from pm;
$$;

-- The named owner on file, whether or not they can still act.
create or replace function private.current_admission_owner(p_agency_id uuid, p_individual_id uuid)
returns public.ownership_assignments
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select o.* from public.ownership_assignments o
  where o.agency_id = p_agency_id and o.individual_id = p_individual_id and o.ger_report_id is null
  order by o.seq desc
  limit 1;
$$;

revoke all on function private.active_member_role(uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_own_ger(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_own_admission(uuid, uuid) from public, anon, authenticated;
revoke all on function private.default_admission_owner(uuid, uuid) from public, anon, authenticated;
revoke all on function private.current_admission_owner(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The admission owner: record, audit, notify. One path for both the
--    default and a manager's pick.
-- ---------------------------------------------------------------------------

create or replace function private.record_admission_owner(
  p_agency_id uuid, p_individual_id uuid, p_owner uuid, p_source text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := gen_random_uuid();
  v_actor uuid := auth.uid();
  v_person text;
  v_owner text;
  v_by text;
  v_before public.ownership_assignments := private.current_admission_owner(p_agency_id, p_individual_id);
  v_notify boolean := p_owner is distinct from v_actor;
begin
  select full_name into v_person from public.individuals where id = p_individual_id and agency_id = p_agency_id;
  select full_name into v_owner from public.profiles where id = p_owner;
  select full_name into v_by from public.profiles where id = v_actor;

  insert into public.ownership_assignments
    (id, agency_id, individual_id, owner_user_id, owner_name, assigned_by, assigned_by_name, source, notified_at)
  values (v_id, p_agency_id, p_individual_id, p_owner, coalesce(v_owner, ''), v_actor, coalesce(v_by, ''),
          p_source, case when v_notify then now() end);

  -- The person is the target, never named: HR reads this feed (T535).
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency_id, v_actor, 'individual.admission_owner_set', 'individual', p_individual_id,
          coalesce(v_owner, 'A staff member') || ' is now the ISP admission owner'
            || case when p_source = 'default' then ' (set at admission: the only program manager for this home)' else '' end
            || case when v_before.owner_name <> '' then '. Before: ' || v_before.owner_name else '' end || '.',
          jsonb_build_object('owner_user_id', p_owner, 'previous_owner_user_id', v_before.owner_user_id, 'source', p_source));

  if v_notify then
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (p_agency_id, p_owner, 'admission.owner_assigned', 'You are the ISP admission owner',
            coalesce(v_person, 'An Individual') || ': you are now responsible for getting the care plan (PCSP) and ISP in place.',
            '/plans/' || p_individual_id || '#chart-admission-owner', 'individual', p_individual_id::text,
            'admission.owner_assigned:' || v_id)
    on conflict (agency_id, dedupe_key) do nothing;
  end if;
end;
$$;
revoke all on function private.record_admission_owner(uuid, uuid, uuid, text) from public, anon, authenticated;

-- At admission and re-admission. An owner who can still act is kept.
create or replace function private.individuals_default_admission_owner()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current public.ownership_assignments;
  v_owner uuid;
begin
  if tg_op = 'UPDATE' then
    v_current := private.current_admission_owner(new.agency_id, new.id);
    if private.can_own_admission(new.agency_id, v_current.owner_user_id) then return null; end if;
  end if;
  v_owner := private.default_admission_owner(new.agency_id, new.site_id);
  if v_owner is not null then
    perform private.record_admission_owner(new.agency_id, new.id, v_owner, 'default');
  end if;
  return null;
end;
$$;
revoke all on function private.individuals_default_admission_owner() from public, anon, authenticated;

drop trigger if exists individuals_default_admission_owner on public.individuals;
create trigger individuals_default_admission_owner
after insert on public.individuals
for each row when (new.status = 'active')
execute function private.individuals_default_admission_owner();

drop trigger if exists individuals_readmit_admission_owner on public.individuals;
create trigger individuals_readmit_admission_owner
after update of status on public.individuals
for each row when (old.status is distinct from 'active' and new.status = 'active')
execute function private.individuals_default_admission_owner();

create or replace function public.admission_owner(p_individual_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_person public.individuals;
  v_row public.ownership_assignments;
  v_can_assign boolean;
begin
  select * into v_person from public.individuals where id = p_individual_id;
  if v_person.id is null or not private.can_read_individual(v_person.agency_id, v_person.id) then
    raise exception 'Individual not found or outside your assigned access.' using errcode = '42501';
  end if;
  v_can_assign := v_person.status = 'active'
    and private.role_key_in(v_person.agency_id, '{administrator,program_manager}');
  v_row := private.current_admission_owner(v_person.agency_id, v_person.id);
  return jsonb_build_object(
    'owner', case when v_row.id is not null then jsonb_build_object(
      'user_id', v_row.owner_user_id,
      'name', v_row.owner_name,
      'role_key', private.active_member_role(v_person.agency_id, v_row.owner_user_id),
      'can_act', private.can_own_admission(v_person.agency_id, v_row.owner_user_id),
      'source', v_row.source,
      'assigned_by_user_id', v_row.assigned_by,
      'assigned_by_name', v_row.assigned_by_name,
      'assigned_at', v_row.created_at,
      'notified_at', v_row.notified_at) end,
    'can_assign', v_can_assign,
    'suggested_user_id', case when v_can_assign
      then private.default_admission_owner(v_person.agency_id, v_person.site_id) end,
    'candidates', case when v_can_assign then (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', c.full_name, 'role_key', c.role_key)
                                order by c.role_key desc, c.full_name, c.user_id), '[]'::jsonb)
      from (
        select m.user_id, p.full_name, private.active_member_role(m.agency_id, m.user_id) as role_key
        from public.memberships m join public.profiles p on p.id = m.user_id
        where m.agency_id = v_person.agency_id and private.can_own_admission(m.agency_id, m.user_id)
      ) c) else '[]'::jsonb end
  );
end;
$$;
revoke all on function public.admission_owner(uuid) from public, anon;
grant execute on function public.admission_owner(uuid) to authenticated;

create or replace function public.set_admission_owner(p_individual_id uuid, p_owner_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person public.individuals;
begin
  -- The lock makes two managers saving at once record two changes in order.
  select * into v_person from public.individuals where id = p_individual_id for update;
  if v_person.id is null or not private.can_read_individual(v_person.agency_id, v_person.id) then
    raise exception 'Individual not found or outside your assigned access.' using errcode = '42501';
  end if;
  if not private.role_key_in(v_person.agency_id, '{administrator,program_manager}') then
    raise exception 'Only a program manager or administrator can choose the ISP admission owner.' using errcode = '42501';
  end if;
  if v_person.status <> 'active' then
    raise exception 'This person is discharged. Re-admit them before choosing an owner.' using errcode = 'P0001';
  end if;
  if not private.can_own_admission(v_person.agency_id, p_owner_user_id) then
    raise exception 'Choose a current program manager or administrator in this agency.' using errcode = '42501';
  end if;
  if (private.current_admission_owner(v_person.agency_id, v_person.id)).owner_user_id is distinct from p_owner_user_id then
    perform private.record_admission_owner(v_person.agency_id, v_person.id, p_owner_user_id, 'picked');
  end if;
  return public.admission_owner(p_individual_id);
end;
$$;
revoke all on function public.set_admission_owner(uuid, uuid) from public, anon;
grant execute on function public.set_admission_owner(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. and 3. The event report follow-up owner.
-- ---------------------------------------------------------------------------

create or replace function private.ger_reports_assignee_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' and new.status = 'draft' and new.assigned_manager_user_id is not null then
    raise exception 'Follow-up starts once a report is submitted.' using errcode = 'check_violation';
  end if;
  if new.assigned_manager_user_id is not null
     and (tg_op = 'INSERT' or new.assigned_manager_user_id is distinct from old.assigned_manager_user_id)
     and not private.can_own_ger(new.agency_id, new.assigned_manager_user_id, new.site_id) then
    raise exception 'That person cannot own this follow-up. Choose a manager or nurse who covers this home.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.ger_reports_assignee_guard() from public, anon, authenticated;

drop trigger if exists ger_reports_assignee_guard on public.ger_reports;
create trigger ger_reports_assignee_guard
before insert or update of assigned_manager_user_id on public.ger_reports
for each row execute function private.ger_reports_assignee_guard();

create or replace function private.ger_reports_after_assign()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := gen_random_uuid();
  v_actor uuid := auth.uid();
  v_owner text;
  v_by text;
  v_person text;
  v_notify boolean := new.assigned_manager_user_id is not null and new.assigned_manager_user_id is distinct from v_actor;
begin
  if tg_op = 'INSERT' then
    if new.assigned_manager_user_id is null then return null; end if;
  elsif new.assigned_manager_user_id is not distinct from old.assigned_manager_user_id then
    return null;
  end if;
  select full_name into v_owner from public.profiles where id = new.assigned_manager_user_id;
  select full_name into v_by from public.profiles where id = v_actor;
  select full_name into v_person from public.individuals where id = new.individual_id and agency_id = new.agency_id;

  insert into public.ownership_assignments
    (id, agency_id, individual_id, ger_report_id, owner_user_id, owner_name, assigned_by, assigned_by_name, notified_at)
  values (v_id, new.agency_id, new.individual_id, new.id, new.assigned_manager_user_id, coalesce(v_owner, ''),
          v_actor, coalesce(v_by, ''), case when v_notify then now() end);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, v_actor,
          case when new.assigned_manager_user_id is null then 'ger.unassigned' else 'ger.assigned' end,
          'ger_report', new.id,
          case when new.assigned_manager_user_id is null
            then 'Event follow-up has no assigned manager'
            else 'Event follow-up assigned to ' || coalesce(v_owner, 'a manager') end,
          jsonb_build_object('individual_id', new.individual_id, 'owner_user_id', new.assigned_manager_user_id));

  -- Says no more than the notice sent when the report was submitted.
  if v_notify then
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (new.agency_id, new.assigned_manager_user_id, 'incident.followup', 'Event follow-up assigned to you',
            coalesce(v_person, 'An Individual') || ': you now own the follow-up on the ' || new.event_type || ' of ' || new.event_date || '.'
              || case when new.resolution_due_on is not null then ' It is due ' || new.resolution_due_on || '.' else '' end,
            '/plans/' || new.individual_id, 'ger_report', new.id::text, 'incident.assigned:' || v_id)
    on conflict (agency_id, dedupe_key) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.ger_reports_after_assign() from public, anon, authenticated;

drop trigger if exists ger_reports_after_assign on public.ger_reports;
create trigger ger_reports_after_assign
after insert or update of assigned_manager_user_id on public.ger_reports
for each row execute function private.ger_reports_after_assign();

-- What the report page needs to hand the follow-up over: who can own it, who
-- was told and when, and the person's admission owner. A DSP sees their own
-- reports only.
create or replace function public.ger_handoff(p_ger_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ger public.ger_reports;
  v_owner public.ownership_assignments;
begin
  select * into v_ger from public.ger_reports where id = p_ger_id;
  if v_ger.id is null
     or not private.has_permission(v_ger.agency_id, 'individuals.view')
     or private.role_key_in(v_ger.agency_id, '{hr}')
     or not (private.can_read_individual(v_ger.agency_id, v_ger.individual_id)
             or private.role_key_in(v_ger.agency_id, '{nurse}'))
     or (private.role_key_in(v_ger.agency_id, '{dsp}') and v_ger.created_by_user_id is distinct from auth.uid()) then
    raise exception 'Event report not found.' using errcode = '42501';
  end if;
  v_owner := private.current_admission_owner(v_ger.agency_id, v_ger.individual_id);
  return jsonb_build_object(
    'candidates', case when private.has_permission(v_ger.agency_id, 'ger.resolve') then (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', c.full_name, 'role_key', c.role_key)
                                order by c.full_name, c.user_id), '[]'::jsonb)
      from (
        select m.user_id, p.full_name, private.active_member_role(m.agency_id, m.user_id) as role_key
        from public.memberships m join public.profiles p on p.id = m.user_id
        where m.agency_id = v_ger.agency_id and private.can_own_ger(m.agency_id, m.user_id, v_ger.site_id)
      ) c) else '[]'::jsonb end,
    'admission_owner', case when private.can_own_admission(v_ger.agency_id, v_owner.owner_user_id)
      then jsonb_build_object('user_id', v_owner.owner_user_id, 'name', v_owner.owner_name) end,
    'assignments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', o.owner_name, 'user_id', o.owner_user_id, 'assigned_by_name', o.assigned_by_name,
        'assigned_at', o.created_at, 'notified_at', o.notified_at) order by o.seq), '[]'::jsonb)
      from public.ownership_assignments o where o.ger_report_id = v_ger.id),
    -- Notices the app and the deadline sweep already sent about this report.
    'notices', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'reason', n.reason, 'role_key', n.role_key, 'name', n.full_name, 'sent_at', n.created_at)
        order by n.created_at, n.full_name, n.role_key), '[]'::jsonb)
      from (
        select x.role_key, p.full_name, x.created_at,
               case when x.dedupe_key like 'incident.followup:ger:%:overdue:%' or x.dedupe_key like 'incident.deadline:%'
                    then 'overdue' else 'submitted' end as reason
        from public.notifications x left join public.profiles p on p.id = x.user_id
        where x.agency_id = v_ger.agency_id and x.entity_type = 'ger_report' and x.entity_id = v_ger.id::text
          and (x.dedupe_key like 'incident.followup:ger:%' or x.dedupe_key like 'incident.deadline:%')
      ) n)
  );
end;
$$;
revoke all on function public.ger_handoff(uuid) from public, anon;
grant execute on function public.ger_handoff(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The two catalog guards every table with an individual_id must answer to.
-- The list below is 20261219230000's with one row added.
-- ---------------------------------------------------------------------------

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
    ('ownership_assignments', 'exempt',
     'T777: who owns the ISP admission and each event report follow-up. Written only by triggers and set_admission_owner (which refuses a discharged person); a discharged person''s open event reports still change hands.'),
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

select private.apply_viewer_guard_all();

commit;
