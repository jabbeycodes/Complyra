-- ============================================================================
-- Payroll approval integrity (partner findings T108 / T109 / T110 / T111).
--
-- T108  A timecard decision note belongs to ONE timecard. The note, its
--       author and its time are stored on hr_timecard_approvals (note,
--       decided_by, decided_at — the server stamps who and when), and every
--       decision is kept in an append-only per-timecard history,
--       hr_timecard_events, written only by the trigger below. (The shared
--       "Thanks — approved" text the partner saw was never stored: it was the
--       review form's placeholder plus one component-wide draft value — fixed
--       in the app. This migration makes the stored record the only source.)
-- T109  Submitting, approving and returning a timecard each write an
--       Activity-log entry (audit_events 'timecard.*', attributed), from the
--       server only: the browser cannot write or forge a timecard event.
-- T110  New capability activity.read: read the WORKFORCE slice of the
--       Activity log (timecards, time clock, payroll, onboarding/hiring,
--       staff binders). HR holds it by default (seed refresh
--       20261208190100); an administrator can grant it to one person through
--       hr_staff_permission_grants. Audit details can name care information,
--       so a workforce reader never receives the rest of the log.
-- T111  An APPROVED timecard is settled: it cannot be approved again (which
--       would overwrite who approved it, when and why) or returned for
--       changes. Reopening an approved timecard is a separate, recorded flow
--       that does not exist yet; until it does, nothing reopens one.
--
-- A request with no signed-in user (service role, seeds) is not restricted.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Per-timecard decision history (T108 / T109)
-- ----------------------------------------------------------------------------

create table if not exists public.hr_timecard_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  approval_id uuid not null references public.hr_timecard_approvals (id) on delete cascade,
  pay_period_id uuid not null references public.hr_pay_periods (id) on delete cascade,
  staff_id uuid not null references public.profiles (id),
  actor_id uuid references public.profiles (id),
  event text not null check (event in ('submitted', 'approved', 'changes_requested')),
  note text,
  created_at timestamptz not null default now()
);

comment on table public.hr_timecard_events is
  'Append-only decision history of one timecard (pay period + person). Written only by private.record_hr_timecard_event().';

create index if not exists hr_timecard_events_card_idx
  on public.hr_timecard_events (pay_period_id, staff_id, created_at);

create index if not exists hr_timecard_events_approval_idx
  on public.hr_timecard_events (approval_id);

alter table public.hr_timecard_events enable row level security;
alter table public.hr_timecard_events force row level security;

-- Family-viewer accounts never read workforce history: every RLS table
-- carries the restrictive viewer guard (20261206220000_family_viewer_access;
-- new tables call it in their own migration). Idempotent.
select private.apply_viewer_guard('public.hr_timecard_events');

-- Read: the timecard's owner, and the reviewers who can see that timecard
-- (the same rule as hr_timecard_approvals_select).
drop policy if exists hr_timecard_events_select on public.hr_timecard_events;
create policy hr_timecard_events_select on public.hr_timecard_events
for select to authenticated
using (
  staff_id = (select auth.uid())
  or exists (
    select 1
    from public.hr_pay_periods pp
    where pp.id = hr_timecard_events.pay_period_id
      and pp.agency_id = hr_timecard_events.agency_id
      and private.hr_subject_team_visible(pp.agency_id, hr_timecard_events.staff_id)
  )
);

-- No insert / update / delete policy or grant: only the trigger writes.
revoke all on public.hr_timecard_events from anon, authenticated;
grant select on public.hr_timecard_events to authenticated;

create or replace function private.forbid_timecard_event_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Timecard history is append-only.' using errcode = 'P0001';
end;
$$;

drop trigger if exists hr_timecard_events_no_update on public.hr_timecard_events;
create trigger hr_timecard_events_no_update
before update on public.hr_timecard_events
for each row execute function private.forbid_timecard_event_change();

-- Backfill: the decisions already recorded on timecards become their first
-- history entries. (No Activity-log entries are invented for the past.)
insert into public.hr_timecard_events
  (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, created_at)
select pp.agency_id, a.id, a.pay_period_id, a.staff_id, a.staff_id, 'submitted', null, a.submitted_at
from public.hr_timecard_approvals a
join public.hr_pay_periods pp on pp.id = a.pay_period_id
where a.submitted_at is not null
  and not exists (select 1 from public.hr_timecard_events e where e.approval_id = a.id);

insert into public.hr_timecard_events
  (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, created_at)
select pp.agency_id, a.id, a.pay_period_id, a.staff_id, a.decided_by, a.status, a.note, a.decided_at
from public.hr_timecard_approvals a
join public.hr_pay_periods pp on pp.id = a.pay_period_id
where a.decided_at is not null
  and a.status in ('approved', 'changes_requested')
  and not exists (
    select 1 from public.hr_timecard_events e
    where e.approval_id = a.id and e.event = a.status
  );

-- ----------------------------------------------------------------------------
-- 2. Every submission and decision is recorded — on the timecard's history
--    and in the Activity log (T109).
-- ----------------------------------------------------------------------------

create or replace function private.record_hr_timecard_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_starts date;
  v_ends date;
  v_name text;
  v_note text;
  v_actor uuid;
  v_at timestamptz;
begin
  if new.status not in ('submitted', 'approved', 'changes_requested') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.submitted_at is not distinct from old.submitted_at
     and new.decided_at is not distinct from old.decided_at then
    return new;
  end if;

  select pp.agency_id, pp.starts_on, pp.ends_on into v_agency, v_starts, v_ends
  from public.hr_pay_periods pp where pp.id = new.pay_period_id;
  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_name
  from public.profiles p where p.id = new.staff_id;

  if new.status = 'submitted' then
    v_note := null;
    v_actor := coalesce(auth.uid(), new.staff_id);
    v_at := coalesce(new.submitted_at, now());
  else
    v_note := nullif(btrim(coalesce(new.note, '')), '');
    v_actor := coalesce(auth.uid(), new.decided_by);
    v_at := coalesce(new.decided_at, now());
  end if;

  insert into public.hr_timecard_events
    (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, created_at)
  values
    (v_agency, new.id, new.pay_period_id, new.staff_id, v_actor, new.status, v_note, v_at);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_agency,
    v_actor,
    'timecard.' || new.status,
    'hr_timecard_approval',
    new.id,
    format(
      'Timecard for %s, %s to %s: %s.%s',
      coalesce(v_name, 'a staff member'),
      v_starts,
      v_ends,
      case new.status
        when 'submitted' then 'submitted for approval'
        when 'approved' then 'approved'
        else 'changes requested'
      end,
      case when v_note is null then '' else format(' Note: %s', v_note) end
    ),
    jsonb_build_object(
      'staff_id', new.staff_id,
      'pay_period_id', new.pay_period_id,
      'status', new.status,
      'note', v_note
    )
  );
  return new;
end;
$$;

revoke all on function private.record_hr_timecard_event() from public;

drop trigger if exists hr_timecard_approvals_record on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_record
after insert or update on public.hr_timecard_approvals
for each row execute function private.record_hr_timecard_event();

-- Timecard entries in the Activity log come from the server only (the same
-- shape as password_reset_audit_server_only).
drop policy if exists timecard_audit_server_only on public.audit_events;
create policy timecard_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action not like 'timecard.%');

-- ----------------------------------------------------------------------------
-- 3. An approved timecard is settled (T111). Body from
--    20261204150000_hr_timecard_integrity.sql; the approved → changes
--    requested "return" path is removed, and so is re-approval.
-- ----------------------------------------------------------------------------

create or replace function private.guard_hr_timecard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
begin
  if auth.uid() is null then
    return new;
  end if;
  select status into v_period from public.hr_pay_periods where id = new.pay_period_id;

  if v_period = 'exported' then
    raise exception 'This pay period was already sent to payroll. Reopen it first.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and (new.pay_period_id <> old.pay_period_id or new.staff_id <> old.staff_id) then
    raise exception 'A timecard cannot move to another person or pay period.' using errcode = 'P0001';
  end if;
  -- Settled: no second approval, no request for changes, no resubmission,
  -- no edited note. Reopening is a separate, recorded flow.
  if tg_op = 'UPDATE' and old.status = 'approved' then
    raise exception 'This timecard is already approved. An approved timecard cannot be decided again.'
      using errcode = 'P0001';
  end if;

  if new.status in ('approved', 'changes_requested') then
    if new.staff_id = auth.uid() then
      raise exception 'Someone else must decide your own timecard.' using errcode = 'P0001';
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
    new.note := nullif(btrim(coalesce(new.note, '')), '');
    return new;
  end if;

  -- pending / submitted: the employee's own side.
  if v_period <> 'open' then
    raise exception 'This pay period is locked. Reopen it first.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- The punch lock's reason for an approved timecard no longer points at the
-- removed return path. Body otherwise from 20261204150000.
create or replace function private.punch_lock_reason(
  p_agency_id uuid, p_staff_id uuid, p_at timestamptz
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when pp.status = 'exported' then 'This pay period was already sent to payroll. Reopen it first.'
    when pp.status = 'locked' then 'This pay period is locked. Reopen it first.'
    else 'This timecard is approved, so its time cannot change.'
  end
  from public.hr_pay_periods pp
  where pp.agency_id = p_agency_id
    and (p_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on
    and (
      pp.status <> 'open'
      or exists (
        select 1 from public.hr_timecard_approvals a
        where a.pay_period_id = pp.id and a.staff_id = p_staff_id and a.status = 'approved'
      )
    )
  order by (pp.status = 'exported') desc, (pp.status = 'locked') desc
  limit 1;
$$;

revoke all on function private.punch_lock_reason(uuid, uuid, timestamptz) from public;

-- ----------------------------------------------------------------------------
-- 4. The workforce slice of the Activity log (T110)
-- ----------------------------------------------------------------------------

-- Keep in step with WORKFORCE_AUDIT_PREFIXES in src/data/activityAccess.ts.
create or replace function private.is_workforce_audit_action(p_action text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select split_part(coalesce(p_action, ''), '.', 1)
    = any (array['timecard', 'timeclock', 'payroll', 'employee', 'candidate', 'binder']);
$$;

-- activity.read from the person's role, or granted to that one person.
create or replace function private.can_read_activity_log(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'activity.read'))
      or (select private.has_staff_permission(p_agency_id, auth.uid(), 'activity.read'))
    );
$$;

drop policy if exists audit_select_workforce on public.audit_events;
create policy audit_select_workforce on public.audit_events
for select to authenticated
using (
  private.is_workforce_audit_action(action)
  and (select private.can_read_activity_log(agency_id))
);

-- Per-person activity.read grants: written by administrators (roles.manage)
-- only, recorded as granted by the caller. The restrictive policies hold
-- whatever the permissive grant policies become.
drop policy if exists activity_read_grants_write on public.hr_staff_permission_grants;
create policy activity_read_grants_write on public.hr_staff_permission_grants
for all to authenticated
using (permission_key = 'activity.read' and (select private.has_permission(agency_id, 'roles.manage')))
with check (permission_key = 'activity.read' and (select private.has_permission(agency_id, 'roles.manage')));

drop policy if exists activity_read_grants_admin_insert on public.hr_staff_permission_grants;
create policy activity_read_grants_admin_insert on public.hr_staff_permission_grants as restrictive
for insert to authenticated
with check (
  permission_key <> 'activity.read'
  or ((select private.has_permission(agency_id, 'roles.manage')) and granted_by = (select auth.uid()))
);

drop policy if exists activity_read_grants_admin_update on public.hr_staff_permission_grants;
create policy activity_read_grants_admin_update on public.hr_staff_permission_grants as restrictive
for update to authenticated
using (permission_key <> 'activity.read' or (select private.has_permission(agency_id, 'roles.manage')))
with check (permission_key <> 'activity.read' or (select private.has_permission(agency_id, 'roles.manage')));

drop policy if exists activity_read_grants_admin_delete on public.hr_staff_permission_grants;
create policy activity_read_grants_admin_delete on public.hr_staff_permission_grants as restrictive
for delete to authenticated
using (permission_key <> 'activity.read' or (select private.has_permission(agency_id, 'roles.manage')));
