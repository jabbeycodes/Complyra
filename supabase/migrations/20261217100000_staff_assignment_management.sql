-- ============================================================================
-- T454 (major, settled from hosted data 2026-12-16): there was no additive way
-- to give an existing staff member access to one more house.
--
-- The only house control on a staff record is Manage access → "Role and home"
-- (the membership home site), which REPLACES. Meanwhile public.staff_assignments
-- already carries house-level (site_id) and person-level (individual_id) rows
-- with starts_on / ends_on, and every access check already reads them
-- (private.can_read_site, private.dsp_works_at_site, private.can_read_individual
-- and their TS mirrors in src/data/access.ts). Effective access is the union of
-- the membership home and the assignment rows. Nothing managed those rows.
--
-- This adds the management path and NOTHING else — no access rule changes:
--
--   1. New capability members.manage_assignments. Administrator holds it by
--      default (seed refresh 20261217100100); an administrator can switch it
--      on for any role template, and grant it to / revoke it from any one
--      staff member through the existing per-person grant path
--      (hr_staff_permission_grants + set_pipeline_permission_grant(), logged).
--      private.can_manage_staff_assignments() reads both, like
--      private.can_reveal_cover_sheet_values() does for its key.
--   2. RPCs — the ONLY management write path:
--        list_staff_assignments(user)            — the staffer's rows
--        add_staff_assignment(user, site | individual, starts_on)
--        end_staff_assignment(assignment, last day)
--      Adding inserts a new row; it never touches the membership (home site)
--      or any existing row. Removing is END-DATING (ends_on = the last day):
--      rows are never deleted, so the history stays.
--   3. Every add / end writes an Activity log entry (audit_events): actor,
--      staffer (target), what changed, when. Detail and metadata carry only
--      identifiers and dates — never an Individual's name.
--   4. No side doors: authenticated clients can no longer UPDATE or DELETE
--      staff_assignments rows directly (restrictive policies). The existing
--      insert path used by an Individual's "assign staff" flow
--      (assignments_write, requirements.approve) is unchanged. Security-definer
--      functions (account deletion's end-dating) are not affected.
--
-- private.has_permission() is deliberately NOT redefined (shared, hot,
-- hand-coordinated union — see 20261216120000).
--
-- Idempotent: create-or-replace functions, drop-if-exists policies.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Who may manage assignments: the capability from the person's role, or
--    granted to that one person (active grant, current membership).
-- ----------------------------------------------------------------------------

create or replace function private.can_manage_staff_assignments(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'members.manage_assignments'))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = 'members.manage_assignments'
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.can_manage_staff_assignments(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. The per-person grant path carries the new key. Bodies are the
--    20261216120000_cover_sheet_reveal.sql definitions with the key added to
--    each grantable-key list (and its label); nothing else changes.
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
       'hr.reveal_cover_sheet_values', 'members.manage_assignments']) then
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
        'hr.reveal_cover_sheet_values', 'members.manage_assignments'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: a members.manage_assignments grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works.
drop policy if exists hr_staff_permission_grants_assignments_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_assignments_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> 'members.manage_assignments');

drop policy if exists hr_staff_permission_grants_assignments_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_assignments_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> 'members.manage_assignments')
with check (permission_key <> 'members.manage_assignments');

drop policy if exists hr_staff_permission_grants_assignments_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_assignments_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> 'members.manage_assignments');

-- ----------------------------------------------------------------------------
-- 3. No direct UPDATE / DELETE of assignment rows by clients: end-dating goes
--    through end_staff_assignment() (permission-checked, logged), and history
--    is never deleted. Inserts keep their existing policy.
-- ----------------------------------------------------------------------------

drop policy if exists staff_assignments_no_client_update on public.staff_assignments;
create policy staff_assignments_no_client_update on public.staff_assignments
as restrictive for update to authenticated
using (false)
with check (false);

drop policy if exists staff_assignments_no_client_delete on public.staff_assignments;
create policy staff_assignments_no_client_delete on public.staff_assignments
as restrictive for delete to authenticated
using (false);

-- ----------------------------------------------------------------------------
-- 4. Helpers
-- ----------------------------------------------------------------------------

-- The caller's agency for a staff member: the agency they share, where the
-- staffer's membership is current.
create or replace function private.staff_assignment_agency(p_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.agency_id
  from public.memberships m
  where m.user_id = p_user_id
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    and exists (
      select 1 from public.memberships c
      where c.user_id = auth.uid() and c.agency_id = m.agency_id
    )
  limit 1;
$$;
revoke all on function private.staff_assignment_agency(uuid) from public, anon, authenticated;

-- One row as the app reads it. The Individual's name is returned only to a
-- caller who may read that Individual's record; otherwise null.
create or replace function private.staff_assignment_json(p_row public.staff_assignments)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_row.id,
    'agency_id', p_row.agency_id,
    'user_id', p_row.user_id,
    'kind', case when p_row.individual_id is null then 'house' else 'person' end,
    'site_id', coalesce(p_row.site_id, i.site_id),
    'site_name', s.name,
    'individual_id', p_row.individual_id,
    'individual_name', case
      when p_row.individual_id is not null
       and (select private.can_read_individual(p_row.agency_id, p_row.individual_id))
      then i.full_name
    end,
    'starts_on', p_row.starts_on,
    'ends_on', p_row.ends_on,
    'created_at', p_row.created_at
  )
  from (select 1) one
  left join public.individuals i
    on i.id = p_row.individual_id and i.agency_id = p_row.agency_id
  left join public.sites s
    on s.id = coalesce(p_row.site_id, i.site_id) and s.agency_id = p_row.agency_id;
$$;
revoke all on function private.staff_assignment_json(public.staff_assignments) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. List one staff member's assignments (newest first).
-- ----------------------------------------------------------------------------

create or replace function public.list_staff_assignments(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.staff_assignment_json(a) order by a.starts_on desc, a.created_at desc)
    from public.staff_assignments a
    where a.agency_id = v_agency_id and a.user_id = p_user_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_staff_assignments(uuid) from public, anon;
grant execute on function public.list_staff_assignments(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Add one assignment alongside the existing ones.
--    Exactly one of p_site_id / p_individual_id. starts_on defaults to the
--    agency's today (Central) and may be backdated, never future-dated: DSP
--    read scope deliberately ignores ends_on (they keep correcting their own
--    notes), so a future row "cancelled" by end-dating would still open read
--    access on its start day. Starting today or earlier keeps end-dating the
--    one, sound removal path.
-- ----------------------------------------------------------------------------

create or replace function public.add_staff_assignment(
  p_user_id uuid,
  p_site_id uuid default null,
  p_individual_id uuid default null,
  p_starts_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_starts date := coalesce(p_starts_on, (now() at time zone 'America/Chicago')::date);
  v_home uuid;
  v_site public.sites;
  v_individual public.individuals;
  v_staff text;
  v_row public.staff_assignments;
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  if (p_site_id is null) = (p_individual_id is null) then
    raise exception 'Choose one house or one person.';
  end if;
  if v_starts > v_today then
    raise exception 'The start date cannot be in the future.';
  end if;

  if p_site_id is not null then
    select * into v_site from public.sites where id = p_site_id and agency_id = v_agency_id;
    if v_site.id is null then
      raise exception 'House not found.';
    end if;
    select m.site_id into v_home from public.memberships m
    where m.user_id = p_user_id and m.agency_id = v_agency_id limit 1;
    if v_home = v_site.id then
      raise exception 'This house is already their home house.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id is null and a.site_id = v_site.id
        and (a.ends_on is null or a.ends_on >= v_today)
    ) then
      raise exception 'They already have a current assignment to this house.';
    end if;
  else
    select * into v_individual from public.individuals
    where id = p_individual_id and agency_id = v_agency_id;
    if v_individual.id is null then
      raise exception 'Person not found.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id = v_individual.id
        and (a.ends_on is null or a.ends_on >= v_today)
    ) then
      raise exception 'They already have a current assignment to this person.';
    end if;
    select * into v_site from public.sites where id = v_individual.site_id and agency_id = v_agency_id;
  end if;

  -- A person-level row also names the person's house, the same shape the
  -- Individual "assign staff" flow writes (hostedApi assignStaff).
  insert into public.staff_assignments (agency_id, user_id, individual_id, site_id, starts_on, ends_on)
  values (v_agency_id, p_user_id, v_individual.id, v_site.id, v_starts, null)
  returning * into v_row;

  select full_name into v_staff from public.profiles where id = p_user_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'staff_assignment.added', 'profile', p_user_id,
    case when v_individual.id is null then
      format('Assignment added for %s: house "%s", starting %s, no end date.',
        coalesce(v_staff, 'a staff member'), coalesce(v_site.name, 'a house'), to_char(v_starts, 'YYYY-MM-DD'))
    else
      format('Assignment added for %s: one person at house "%s", starting %s, no end date.',
        coalesce(v_staff, 'a staff member'), coalesce(v_site.name, 'a house'), to_char(v_starts, 'YYYY-MM-DD'))
    end,
    jsonb_build_object('assignment_id', v_row.id, 'user_id', p_user_id,
      'kind', case when v_individual.id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id,
      'starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));

  return private.staff_assignment_json(v_row);
end;
$$;
revoke all on function public.add_staff_assignment(uuid, uuid, uuid, date) from public, anon;
grant execute on function public.add_staff_assignment(uuid, uuid, uuid, date) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. End one assignment: set its last day. Never deletes.
--    p_ends_on defaults to today (they keep it through today). Yesterday is
--    the earliest choice — "stop right away" — and it may not fall before
--    the day before the start. An assignment that has already ended cannot
--    be ended again (its history stays as written).
-- ----------------------------------------------------------------------------

create or replace function public.end_staff_assignment(
  p_assignment_id uuid,
  p_ends_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_ends date := coalesce(p_ends_on, (now() at time zone 'America/Chicago')::date);
  v_row public.staff_assignments;
  v_site text;
  v_staff text;
begin
  select a.* into v_row from public.staff_assignments a
  where a.id = p_assignment_id
    and exists (select 1 from public.memberships c where c.user_id = auth.uid() and c.agency_id = a.agency_id);
  if v_row.id is null then
    raise exception 'Assignment not found.';
  end if;
  if not private.can_manage_staff_assignments(v_row.agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  if v_row.ends_on is not null and v_row.ends_on < v_today then
    raise exception 'This assignment has already ended.';
  end if;
  if v_ends < v_today - 1 then
    raise exception 'The last day cannot be earlier than yesterday.';
  end if;
  if v_ends < v_row.starts_on - 1 then
    raise exception 'The last day cannot be before the start date.';
  end if;

  update public.staff_assignments set ends_on = v_ends
  where id = v_row.id
  returning * into v_row;

  select s.name into v_site from public.sites s
  left join public.individuals i on i.id = v_row.individual_id and i.agency_id = v_row.agency_id
  where s.id = coalesce(v_row.site_id, i.site_id) and s.agency_id = v_row.agency_id;
  select full_name into v_staff from public.profiles where id = v_row.user_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'staff_assignment.ended', 'profile', v_row.user_id,
    format('Assignment ended for %s: %s "%s", last day %s.',
      coalesce(v_staff, 'a staff member'),
      case when v_row.individual_id is null then 'house' else 'one person at house' end,
      coalesce(v_site, 'a house'), to_char(v_ends, 'YYYY-MM-DD')),
    jsonb_build_object('assignment_id', v_row.id, 'user_id', v_row.user_id,
      'kind', case when v_row.individual_id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id,
      'starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));

  return private.staff_assignment_json(v_row);
end;
$$;
revoke all on function public.end_staff_assignment(uuid, date) from public, anon;
grant execute on function public.end_staff_assignment(uuid, date) to authenticated;

comment on function public.add_staff_assignment(uuid, uuid, uuid, date) is
  'T454: add one house- or person-level staff assignment alongside the existing ones (members.manage_assignments, role default or per-person grant). Never touches the membership home or other rows. Activity-logged (staff_assignment.added).';
comment on function public.end_staff_assignment(uuid, date) is
  'T454: end-date one staff assignment (members.manage_assignments). Never deletes. Activity-logged (staff_assignment.ended).';

commit;
