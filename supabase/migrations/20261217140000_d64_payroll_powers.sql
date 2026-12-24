-- ============================================================================
-- D64 (founder ruling 2026-12-17; closes T428, folds in T443): the Program
-- Manager keeps timecard approval for their team. Creating, locking,
-- reopening and exporting pay periods, and editing pay settings / pay rates,
-- belong to HR and the Administrator by default. Supervisors own time;
-- HR / payroll admins own money and the payroll cycle.
--
-- The hole this closes: a pay period's status was a direct table write gated
-- only by hub.approve_payroll (hr_pay_periods_write, 20260916120000), which
-- the Program Manager holds by default — so a PM could lock, reopen and mark
-- a period exported, and reopen an exported period with no reason given.
--
-- Platform principle: capabilities are GRANTABLE, never role-locked. So each
-- power is its own named permission, held by HR + Administrator by default
-- (seed refresh 20261217140100), and an administrator can grant any of them
-- to any one staff member (Manage access → set_pipeline_permission_grant,
-- logged), e.g. to widen a trusted PM deliberately:
--
--   payroll.create_period   create a pay period (and change an open one's dates)
--   payroll.lock_period     lock an open period
--   payroll.reopen_period   reopen a locked or exported period — a reason is
--                           REQUIRED and written to the Activity log (T443/D40)
--   payroll.export          export payroll: mark a locked period exported, and
--                           the export's own data reads (per-site pay rates,
--                           employee numbers, assigning a missing number)
--   hub.manage_pay_settings pay settings and pay rates (existing key, already
--                           the gate on every pay-settings table); the PM
--                           default loses it, and it becomes grantable per person
--
-- hub.approve_payroll stays (the Payroll tab: pay periods and who approved
-- each timecard) but no longer writes pay periods or reads pay rates.
-- Timecard approval is untouched (hub.review_timecards). D42 untouched.
--
-- Enforcement is at the data layer, on every path:
--   1. private.has_permission() honours per-person grants of the five keys
--      (the #427 grant union), so every policy and check that already reads
--      hub.manage_pay_settings honours a grant without being rewritten.
--   2. hr_pay_periods: the hub.approve_payroll write policy is dropped. Row
--      policies now only scope writes to the caller's agency; a BEFORE trigger
--      (private.guard_hr_pay_period, security invoker) decides every insert
--      and every status / date change against the specific permission, and
--      stamps who and when server-side. Nobody deletes a pay period from the
--      client (no delete policy). The system's own roll-forward
--      (private.roll_hr_pay_period_forward, which opens the next period when
--      a punch lands past the last one) runs as its owner and still works.
--   3. Every create and status change is Activity-logged with the actor;
--      a reopen carries its reason.
--   4. Grant rows for the five keys are written ONLY by
--      set_pipeline_permission_grant() (roles.manage, logged).
--   5. Existing agencies: the stored Program Manager copies lose
--      hub.manage_pay_settings (and carry the four new keys as false). New
--      keys reach HR / Administrator copies through the seed refresh's
--      inherit step.
--
-- Idempotent: create-or-replace functions, drop-if-exists policies/triggers,
-- add-column-if-not-exists.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. private.has_permission: the per-person grant union gains the payroll
--    powers and pay settings. Body is 20261208160000_qa_auditor_grant.sql's
--    with only the grantable-key list extended.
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
    -- ISP workflow P1 (#427): pipeline capabilities grantable per person.
    -- D64: the payroll powers and pay settings, the same way.
    p_key = any (array['documents.upload', 'documents.review', 'isp.configure',
      'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
      'payroll.export', 'hub.manage_pay_settings'])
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
    -- QA auditor grant: program managers only.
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

-- ----------------------------------------------------------------------------
-- 2. The per-person grant path carries the five keys. Bodies are the
--    20261217100000_staff_assignment_management.sql definitions with the keys
--    added to each grantable-key list (and their labels); nothing else changes.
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
       'payroll.export', 'hub.manage_pay_settings']) then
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
        'payroll.export', 'hub.manage_pay_settings'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: grant rows for these keys are written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works. (The remote-punch write
-- policy is limited to hub.remote_punch rows already; this is the backstop.)
drop policy if exists hr_staff_permission_grants_payroll_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_payroll_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> all (array['payroll.create_period', 'payroll.lock_period',
  'payroll.reopen_period', 'payroll.export', 'hub.manage_pay_settings']));

drop policy if exists hr_staff_permission_grants_payroll_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_payroll_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> all (array['payroll.create_period', 'payroll.lock_period',
  'payroll.reopen_period', 'payroll.export', 'hub.manage_pay_settings']))
with check (permission_key <> all (array['payroll.create_period', 'payroll.lock_period',
  'payroll.reopen_period', 'payroll.export', 'hub.manage_pay_settings']));

drop policy if exists hr_staff_permission_grants_payroll_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_payroll_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> all (array['payroll.create_period', 'payroll.lock_period',
  'payroll.reopen_period', 'payroll.export', 'hub.manage_pay_settings']));

-- ----------------------------------------------------------------------------
-- 3. hr_pay_periods: who created it, and the reason for the latest reopen.
--    All four are stamped by the guard below, never taken from the client
--    (reopen_reason is the one value a client supplies, on a reopen only).
-- ----------------------------------------------------------------------------

alter table public.hr_pay_periods
  add column if not exists created_by uuid references public.profiles (id),
  add column if not exists reopen_reason text,
  add column if not exists reopened_by uuid references public.profiles (id),
  add column if not exists reopened_at timestamptz;

comment on column public.hr_pay_periods.created_by is
  'D64: who created this period. Null for a period the system opened (roll-forward on a punch) or a seed.';
comment on column public.hr_pay_periods.reopen_reason is
  'D64 / T443: why the period was last reopened (required to reopen; cleared when it is locked or exported again). The Activity log keeps every reopen.';

-- ----------------------------------------------------------------------------
-- 4. Row policies: writes are scoped to the caller's agency; the guard
--    trigger decides each one. No delete policy: periods are never deleted
--    from the client (deleting would cascade away the timecard approvals).
-- ----------------------------------------------------------------------------

drop policy if exists hr_pay_periods_write on public.hr_pay_periods;

drop policy if exists hr_pay_periods_insert on public.hr_pay_periods;
create policy hr_pay_periods_insert on public.hr_pay_periods
for insert to authenticated
with check ((select private.has_agency(agency_id)));

drop policy if exists hr_pay_periods_update on public.hr_pay_periods;
create policy hr_pay_periods_update on public.hr_pay_periods
for update to authenticated
using ((select private.has_agency(agency_id)))
with check ((select private.has_agency(agency_id)));

-- ----------------------------------------------------------------------------
-- 5. The guard. Runs as the caller (security invoker) so it can tell a
--    client statement (current_user authenticated / anon) from one issued
--    inside a security-definer function (current_user = the owner) — the
--    same technique as private.guard_kiosk_claim (20261204150000).
--
--    A request with no signed-in user (service role, seeds, scheduled jobs)
--    is not restricted, as in every other HR guard.
-- ----------------------------------------------------------------------------

create or replace function private.guard_hr_pay_period()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client boolean := current_user in ('authenticated', 'anon');
  v_reason text;
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- The system roll-forward: private.roll_hr_pay_period_forward opens the
    -- next period (always open) when a punch lands past the last one. It runs
    -- as its owner, whoever punched.
    if not v_client and new.status = 'open' then
      new.created_by := null;
      new.locked_by := null;
      new.locked_at := null;
      new.reopen_reason := null;
      new.reopened_by := null;
      new.reopened_at := null;
      return new;
    end if;
    if not private.has_permission(new.agency_id, 'payroll.create_period') then
      raise exception 'You don''t have permission to create pay periods.' using errcode = '42501';
    end if;
    if new.status is distinct from 'open' then
      raise exception 'A new pay period starts open.' using errcode = 'P0001';
    end if;
    new.created_by := auth.uid();
    new.locked_by := null;
    new.locked_at := null;
    new.reopen_reason := null;
    new.reopened_by := null;
    new.reopened_at := null;
    return new;
  end if;

  -- UPDATE ------------------------------------------------------------------
  if new.id is distinct from old.id or new.agency_id is distinct from old.agency_id then
    raise exception 'A pay period cannot move to another agency.' using errcode = 'P0001';
  end if;

  -- Server-stamped columns keep their stored values unless a transition
  -- below sets them. The reopen reason is read once, then reset.
  v_reason := nullif(btrim(coalesce(new.reopen_reason, '')), '');
  new.created_by := old.created_by;
  new.locked_by := old.locked_by;
  new.locked_at := old.locked_at;
  new.reopen_reason := old.reopen_reason;
  new.reopened_by := old.reopened_by;
  new.reopened_at := old.reopened_at;

  -- Dates: only an open period's, and only by someone who creates periods.
  if new.starts_on is distinct from old.starts_on or new.ends_on is distinct from old.ends_on then
    if not private.has_permission(new.agency_id, 'payroll.create_period') then
      raise exception 'You don''t have permission to change pay period dates.' using errcode = '42501';
    end if;
    if old.status <> 'open' or new.status <> 'open' then
      raise exception 'Only an open pay period''s dates can change. Reopen it first.' using errcode = 'P0001';
    end if;
  end if;

  if new.status = 'exported' then
    -- Export, or export again (a re-export stamps the new exporter + time).
    if old.status = 'open' then
      raise exception 'Lock the pay period before exporting it.' using errcode = 'P0001';
    end if;
    if not private.has_permission(new.agency_id, 'payroll.export') then
      raise exception 'You don''t have permission to export payroll.' using errcode = '42501';
    end if;
    new.locked_by := auth.uid();
    new.locked_at := now();
    new.reopen_reason := null;
    new.reopened_by := null;
    new.reopened_at := null;
    return new;
  end if;

  if new.status = 'locked' and old.status = 'open' then
    if not private.has_permission(new.agency_id, 'payroll.lock_period') then
      raise exception 'You don''t have permission to lock pay periods.' using errcode = '42501';
    end if;
    new.locked_by := auth.uid();
    new.locked_at := now();
    new.reopen_reason := null;
    new.reopened_by := null;
    new.reopened_at := null;
    return new;
  end if;

  if new.status = 'locked' and old.status = 'exported' then
    raise exception 'An exported pay period can only be reopened.' using errcode = 'P0001';
  end if;

  if new.status = 'open' and old.status in ('locked', 'exported') then
    if not private.has_permission(new.agency_id, 'payroll.reopen_period') then
      raise exception 'You don''t have permission to reopen pay periods.' using errcode = '42501';
    end if;
    if v_reason is null then
      raise exception 'Say why this pay period is being reopened.' using errcode = 'P0001';
    end if;
    if length(v_reason) > 1000 then
      raise exception 'Keep the reason under 1,000 characters.' using errcode = 'P0001';
    end if;
    new.reopen_reason := v_reason;
    new.reopened_by := auth.uid();
    new.reopened_at := now();
    new.locked_by := null;
    new.locked_at := null;
    return new;
  end if;

  -- No status change (open → open, locked → locked). Dates were checked
  -- above; anything else is a no-op on stored values, still only for
  -- someone who holds a pay-period power.
  if not (
    private.has_permission(new.agency_id, 'payroll.create_period')
    or private.has_permission(new.agency_id, 'payroll.lock_period')
    or private.has_permission(new.agency_id, 'payroll.reopen_period')
    or private.has_permission(new.agency_id, 'payroll.export')
  ) then
    raise exception 'You don''t have permission to change pay periods.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists hr_pay_periods_guard on public.hr_pay_periods;
create trigger hr_pay_periods_guard before insert or update on public.hr_pay_periods
for each row execute function private.guard_hr_pay_period();

-- ----------------------------------------------------------------------------
-- 6. Activity log: every create and status change, with the actor; a reopen
--    names its reason (T443 / D40). Status changes keep the established
--    action 'payroll.period_status' (Activity readers + the workforce slice
--    already know it); creation is 'payroll.period_created'; an export of an
--    already-exported period is 'payroll.period_reexported'. The system
--    roll-forward logs its own 'payroll.period_auto_created'.
-- ----------------------------------------------------------------------------

create or replace function private.audit_hr_pay_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text;
  v_range text := format('%s to %s', new.starts_on, new.ends_on);
begin
  select full_name into v_actor from public.profiles where id = auth.uid();

  if tg_op = 'INSERT' then
    if new.created_by is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (new.agency_id, auth.uid(), 'payroll.period_created', 'hr_pay_period', new.id,
        format('%s created the pay period %s.', coalesce(v_actor, 'Someone'), v_range),
        jsonb_build_object('starts_on', new.starts_on, 'ends_on', new.ends_on, 'actor_name', v_actor));
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, auth.uid(), 'payroll.period_status', 'hr_pay_period', new.id,
      case
        when new.status = 'open' then
          format('%s reopened the pay period %s (%s to open). Reason: %s',
            coalesce(v_actor, 'Someone'), v_range, old.status, coalesce(new.reopen_reason, 'none given'))
        when new.status = 'locked' then
          format('%s locked the pay period %s (%s to locked).', coalesce(v_actor, 'Someone'), v_range, old.status)
        else
          format('%s exported the pay period %s (%s to exported).', coalesce(v_actor, 'Someone'), v_range, old.status)
      end,
      jsonb_build_object('from', old.status, 'to', new.status,
        'starts_on', new.starts_on, 'ends_on', new.ends_on,
        'reason', case when new.status = 'open' then new.reopen_reason end,
        'actor_name', v_actor));
  elsif new.status = 'exported' and old.status = 'exported' then
    -- The guard treats any accepted write to an exported period as an export
    -- again (payroll.export, re-stamped), so it is logged as one.
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, auth.uid(), 'payroll.period_reexported', 'hr_pay_period', new.id,
      format('%s exported the pay period %s again.', coalesce(v_actor, 'Someone'), v_range),
      jsonb_build_object('starts_on', new.starts_on, 'ends_on', new.ends_on, 'actor_name', v_actor));
  end if;
  return new;
end;
$$;

drop trigger if exists hr_pay_periods_audit on public.hr_pay_periods;
create trigger hr_pay_periods_audit after insert or update on public.hr_pay_periods
for each row execute function private.audit_hr_pay_period();

-- Pay-period entries in the Activity log come from the server only (the
-- same shape as timecard_audit_server_only, 20261208190000).
drop policy if exists payroll_period_audit_server_only on public.audit_events;
create policy payroll_period_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action not like 'payroll.period%');

-- ----------------------------------------------------------------------------
-- 7. The export's own data: per-site pay rates and employee numbers are read
--    by pay-settings managers, exporters (payroll.export, which replaces
--    hub.approve_payroll here) and the HR seat; assigning a missing employee
--    number at export time is the exporter's. Bodies are
--    20261211150000 / 20261213120000's with only that key swapped.
-- ----------------------------------------------------------------------------

drop policy if exists hr_staff_site_pay_rates_select on public.hr_staff_site_pay_rates;
create policy hr_staff_site_pay_rates_select on public.hr_staff_site_pay_rates
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (
    staff_id = (select auth.uid())
    or (select private.has_permission(agency_id, 'hub.manage_pay_settings'))
    or (select private.has_permission(agency_id, 'payroll.export'))
    or (select private.role_key_in(agency_id, array['hr']))
  )
);

drop policy if exists hr_staff_employee_numbers_select on public.hr_staff_employee_numbers;
create policy hr_staff_employee_numbers_select on public.hr_staff_employee_numbers
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (
    staff_id = (select auth.uid())
    or (select private.has_permission(agency_id, 'hub.manage_pay_settings'))
    or (select private.has_permission(agency_id, 'payroll.export'))
    or (select private.role_key_in(agency_id, array['hr']))
  )
);

create or replace function public.ensure_staff_employee_numbers(
  p_agency_id uuid,
  p_staff_ids uuid[]
)
returns table (staff_id uuid, employee_number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  if auth.uid() is null
     or not private.has_agency(p_agency_id)
     or not (
       private.has_permission(p_agency_id, 'hub.manage_pay_settings')
       or private.has_permission(p_agency_id, 'payroll.export')
       or private.role_key_in(p_agency_id, array['hr'])
     ) then
    raise exception 'You don''t have permission to export payroll.'
      using errcode = '42501';
  end if;

  for r in
    select m.user_id
    from public.memberships m
    where m.agency_id = p_agency_id
      and m.user_id = any(coalesce(p_staff_ids, '{}'::uuid[]))
      and not exists (
        select 1 from public.hr_staff_employee_numbers e
        where e.agency_id = m.agency_id and e.staff_id = m.user_id
      )
    order by m.created_at, m.id
  loop
    perform private.assign_employee_number(p_agency_id, r.user_id, 'export');
  end loop;

  return query
    select e.staff_id, e.employee_number
    from public.hr_staff_employee_numbers e
    where e.agency_id = p_agency_id
      and e.staff_id = any(coalesce(p_staff_ids, '{}'::uuid[]))
    order by e.employee_number;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Existing agencies: the stored Program Manager copies lose pay settings
--    and carry the four payroll powers as off. (The seed refresh's inherit
--    step only ADDS keys a stored copy lacks, so a key the PM copy already
--    holds as true must be switched off here.) An agency that wants a PM to
--    hold any of these grants it to that person in Manage access, or turns it
--    back on for the PM role in Roles & access.
-- ----------------------------------------------------------------------------

update public.agency_roles
set permissions = permissions || '{"hub.manage_pay_settings":false,"payroll.create_period":false,"payroll.lock_period":false,"payroll.reopen_period":false,"payroll.export":false}'::jsonb
where template_key = 'program_manager';

commit;
