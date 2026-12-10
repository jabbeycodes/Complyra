-- ============================================================================
-- Timecard approval freeze + amendments (partner finding T136).
--
-- T136  A punch recorded AFTER a timecard was approved was silently absorbed
--       into the approved timecard: its total rose (0.05 h -> 0.10 h) while
--       the approval still named the original approver and time, and nothing
--       was re-submitted, re-approved, or logged.
--
--       Root cause: an approval stored only a status, approver, time and
--       note — never WHAT it approved. Every displayed total was recomputed
--       from the live punches. And the punch guard
--       (private.guard_hr_punch, 20261204150000) let two kinds of insert
--       through before it ever checked for an approved timecard: an
--       employee's own clock in/out (staff_id = auth.uid()) and a kiosk
--       punch. Hub and kiosk clock punches are exactly how hours are
--       recorded, so they landed in the approved period unchecked.
--
-- The fix, at the data layer:
--   1. FREEZE. Approving a timecard records the exact punch set it covers
--      (approved_punch_ids, verified by the server against the person's
--      punches in the period: a punch the reviewer did not see refuses the
--      approval), a server-taken snapshot of those punches
--      (approved_punches: id, kind, time) and the approved hours
--      (approved_minutes / approved_overtime_minutes, as reviewed). Once
--      approved, none of these, nor the approver, time or note, change
--      outside a recorded re-approval.
--   2. AMENDMENT. Time still gets recorded (refusing a clock punch would
--      lose hours worked), but a punch added, edited or removed after
--      approval in that timecard's period, or on one of its covered
--      punches, never touches the approved record. It opens an amendment
--      (amendment_status = 'open': "changed since approval"), writes the
--      change to the timecard's history and to the Activity log, and the
--      changed hours count as approved only after the owner re-submits
--      (amendment_status = 'submitted') and someone else re-approves. A
--      reviewer may instead return the amendment with a reason. Every step
--      is attributed in hr_timecard_events and audit_events.
--   3. ENFORCED HERE. The guard trigger refuses any direct write that would
--      alter an approved record outside those transitions, whatever the
--      row policies allow.
--   4. BACKFILL. Approved timecards that predate this migration get their
--      covered punch set from the punches recorded before their approval.
--      Any punch recorded or edited after an approval opens an amendment,
--      logged as found during this upgrade. An approved timecard with no
--      approval entry in the Activity log gets one, materialized from its
--      own approval record and marked as such (approvals made before
--      20261208190000 were never logged).
--
-- Idempotent: "if not exists" columns, "create or replace" functions,
-- dropped-then-created triggers and policies, NOT EXISTS-guarded backfills.
-- Safe to apply once by hand on hosted after merge.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. What an approval covers, and the amendment state.
-- ----------------------------------------------------------------------------

alter table public.hr_timecard_approvals
  add column if not exists approved_minutes integer,
  add column if not exists approved_overtime_minutes integer,
  add column if not exists approved_punch_ids uuid[],
  add column if not exists approved_punches jsonb,
  add column if not exists amendment_status text,
  add column if not exists amendment_opened_at timestamptz,
  add column if not exists amendment_submitted_at timestamptz,
  add column if not exists amendment_note text;

alter table public.hr_timecard_approvals
  drop constraint if exists hr_timecard_approvals_amendment_status_check;
alter table public.hr_timecard_approvals
  add constraint hr_timecard_approvals_amendment_status_check
  check (
    amendment_status is null
    or (status = 'approved' and amendment_status in ('open', 'submitted'))
  );

comment on column public.hr_timecard_approvals.approved_minutes is
  'Paid minutes the approver reviewed and approved. Frozen: later punches never change it.';
comment on column public.hr_timecard_approvals.approved_overtime_minutes is
  'Overtime minutes within approved_minutes, as approved.';
comment on column public.hr_timecard_approvals.approved_punch_ids is
  'The exact punches this approval covers (verified by the server at approval).';
comment on column public.hr_timecard_approvals.approved_punches is
  'Server snapshot of the covered punches at approval: [{id, kind, punched_at}].';
comment on column public.hr_timecard_approvals.amendment_status is
  'null = as approved; open = changed since approval, awaiting re-submission; submitted = awaiting re-approval.';

-- History gains the amendment steps and records what each approval covered.
alter table public.hr_timecard_events
  add column if not exists minutes integer,
  add column if not exists punch_ids uuid[],
  add column if not exists detail text;

alter table public.hr_timecard_events
  drop constraint if exists hr_timecard_events_event_check;
alter table public.hr_timecard_events
  add constraint hr_timecard_events_event_check
  check (event in (
    'submitted', 'approved', 'changes_requested',
    'amended', 'resubmitted', 'reapproved', 'amendment_returned'
  ));

-- ----------------------------------------------------------------------------
-- 2. Helpers: a timecard's punches, and freezing an approval.
-- ----------------------------------------------------------------------------

-- The person's punches whose agency day falls inside the pay period.
create or replace function private.timecard_period_punch_ids(p_period_id uuid, p_staff_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(p.id order by p.punched_at, p.id), '{}'::uuid[])
  from public.hr_pay_periods pp
  join public.hr_punches p
    on p.agency_id = pp.agency_id
   and p.staff_id = p_staff_id
   and (p.punched_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on
  where pp.id = p_period_id;
$$;

revoke all on function private.timecard_period_punch_ids(uuid, uuid) from public;

create or replace function private.timecard_punch_snapshot(p_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'punched_at', p.punched_at)
              order by p.punched_at, p.id),
    '[]'::jsonb)
  from public.hr_punches p
  where p.id = any(coalesce(p_ids, '{}'::uuid[]));
$$;

revoke all on function private.timecard_punch_snapshot(uuid[]) from public;

-- Fill and verify what an approval covers. p_require_review: a signed-in
-- approver must name the punches and hours they reviewed; the server checks
-- the punch set against the period and takes the snapshot itself.
create or replace function private.freeze_timecard_approval(
  p_card public.hr_timecard_approvals,
  p_require_review boolean
)
returns public.hr_timecard_approvals
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_card public.hr_timecard_approvals := p_card;
  v_current uuid[];
begin
  v_current := private.timecard_period_punch_ids(v_card.pay_period_id, v_card.staff_id);

  if v_card.approved_punch_ids is null then
    if p_require_review then
      raise exception 'Approving a timecard records the punches you reviewed. Reload the timecard and approve it again.'
        using errcode = 'P0001';
    end if;
    v_card.approved_punch_ids := v_current;
  else
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
      into v_card.approved_punch_ids
    from unnest(v_card.approved_punch_ids) x;
    -- Every punch in the period was reviewed, and every reviewed punch is
    -- this person's: otherwise the hours changed under the reviewer.
    if exists (select 1 from unnest(v_current) c where c <> all (v_card.approved_punch_ids))
       or exists (
         select 1 from unnest(v_card.approved_punch_ids) r
         where not exists (
           select 1 from public.hr_punches p where p.id = r and p.staff_id = v_card.staff_id
         )
       ) then
      raise exception 'This timecard changed while you were reviewing it. Reload it and review the hours again.'
        using errcode = 'P0001';
    end if;
  end if;

  if p_require_review and v_card.approved_minutes is null then
    raise exception 'Approving a timecard records the hours you reviewed. Reload the timecard and approve it again.'
      using errcode = 'P0001';
  end if;
  if v_card.approved_minutes is not null then
    v_card.approved_overtime_minutes := coalesce(v_card.approved_overtime_minutes, 0);
    if v_card.approved_minutes < 0
       or v_card.approved_overtime_minutes < 0
       or v_card.approved_overtime_minutes > v_card.approved_minutes then
      raise exception 'The approved hours are not valid.' using errcode = 'P0001';
    end if;
  end if;

  v_card.approved_punches := private.timecard_punch_snapshot(v_card.approved_punch_ids);
  return v_card;
end;
$$;

revoke all on function private.freeze_timecard_approval(public.hr_timecard_approvals, boolean) from public;

-- ----------------------------------------------------------------------------
-- 3. The timecard guard: approvals freeze, amendments follow their steps.
--    Body from 20261208190000 (T111) plus the freeze and amendment paths.
-- ----------------------------------------------------------------------------

create or replace function private.guard_hr_timecard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
  v_frozen_changed boolean := false;
begin
  if tg_op = 'UPDATE' and old.status = 'approved' then
    v_frozen_changed :=
      new.status is distinct from old.status
      or new.decided_by is distinct from old.decided_by
      or new.decided_at is distinct from old.decided_at
      or new.note is distinct from old.note
      or new.submitted_at is distinct from old.submitted_at
      or new.approved_minutes is distinct from old.approved_minutes
      or new.approved_overtime_minutes is distinct from old.approved_overtime_minutes
      or new.approved_punch_ids is distinct from old.approved_punch_ids
      or new.approved_punches is distinct from old.approved_punches;
  end if;

  -- Service role, seeds, migrations: not restricted, but an approval still
  -- records what it covers.
  if auth.uid() is null then
    if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
      new := private.freeze_timecard_approval(new, false);
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and (new.pay_period_id <> old.pay_period_id or new.staff_id <> old.staff_id) then
    raise exception 'A timecard cannot move to another person or pay period.' using errcode = 'P0001';
  end if;

  -- An amendment opened by a punch change (private.open_timecard_amendment,
  -- a trigger on hr_punches): only the amendment marker moves. A direct
  -- write is never nested inside another trigger.
  if tg_op = 'UPDATE' and old.status = 'approved' and pg_trigger_depth() > 1
     and not v_frozen_changed
     and new.amendment_status = 'open'
     and new.amendment_note is not distinct from old.amendment_note then
    return new;
  end if;

  select status into v_period from public.hr_pay_periods where id = new.pay_period_id;
  if v_period = 'exported' then
    raise exception 'This pay period was already sent to payroll. Reopen it first.' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' and old.status = 'approved' then
    -- Settled (T111): no second approval, no request for changes, no
    -- resubmission, no edited note — unless the timecard changed since its
    -- approval, and then only through the amendment steps.
    if new.status <> 'approved' or old.amendment_status is null then
      raise exception 'This timecard is already approved. An approved timecard cannot be decided again.'
        using errcode = 'P0001';
    end if;

    if old.amendment_status = 'open' then
      if new.amendment_status is distinct from 'submitted' or v_frozen_changed then
        raise exception 'This timecard changed since it was approved. It must be re-submitted before it can be approved again.'
          using errcode = 'P0001';
      end if;
      if new.staff_id <> auth.uid() then
        raise exception 'Only the person whose timecard it is can re-submit it.' using errcode = 'P0001';
      end if;
      if v_period <> 'open' then
        raise exception 'This pay period is locked. Reopen it first.' using errcode = 'P0001';
      end if;
      new.amendment_submitted_at := now();
      new.amendment_opened_at := old.amendment_opened_at;
      new.amendment_note := old.amendment_note;
      return new;
    end if;

    -- old.amendment_status = 'submitted': someone else decides the changes.
    if new.staff_id = auth.uid() then
      raise exception 'Someone else must decide your own timecard.' using errcode = 'P0001';
    end if;
    if new.amendment_status = 'open' then
      -- Returned: the approved record stays exactly as it was.
      if v_frozen_changed then
        raise exception 'Returning the changes leaves the approved hours as they were.' using errcode = 'P0001';
      end if;
      if btrim(coalesce(new.amendment_note, '')) = '' then
        raise exception 'Say what needs to change before returning the timecard.' using errcode = 'P0001';
      end if;
      new.amendment_note := btrim(new.amendment_note);
      new.amendment_submitted_at := null;
      new.amendment_opened_at := old.amendment_opened_at;
      return new;
    end if;
    if new.amendment_status is null then
      -- Re-approved: a new attributed approval of the changed hours.
      new := private.freeze_timecard_approval(new, true);
      new.decided_by := auth.uid();
      new.decided_at := now();
      new.note := nullif(btrim(coalesce(new.note, '')), '');
      new.submitted_at := old.submitted_at;
      new.amendment_opened_at := null;
      new.amendment_submitted_at := null;
      new.amendment_note := null;
      return new;
    end if;
    raise exception 'This timecard is already approved. An approved timecard cannot be decided again.'
      using errcode = 'P0001';
  end if;

  -- Not (yet) approved: no frozen hours and no amendment can be written.
  new.amendment_status := null;
  new.amendment_opened_at := null;
  new.amendment_submitted_at := null;
  new.amendment_note := null;
  if new.status <> 'approved' then
    new.approved_minutes := null;
    new.approved_overtime_minutes := null;
    new.approved_punch_ids := null;
    new.approved_punches := null;
  end if;

  if new.status in ('approved', 'changes_requested') then
    if new.staff_id = auth.uid() then
      raise exception 'Someone else must decide your own timecard.' using errcode = 'P0001';
    end if;
    if new.status = 'approved' then
      new := private.freeze_timecard_approval(new, true);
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

-- The owner re-submits a changed approved timecard. The submit policy only
-- admits pending/submitted rows; the guard above admits only the
-- open -> submitted amendment step on an approved row.
drop policy if exists hr_timecard_approvals_resubmit on public.hr_timecard_approvals;
create policy hr_timecard_approvals_resubmit on public.hr_timecard_approvals
for update to authenticated
using (staff_id = (select auth.uid()) and status = 'approved' and amendment_status = 'open')
with check (staff_id = (select auth.uid()) and status = 'approved' and amendment_status = 'submitted');

-- ----------------------------------------------------------------------------
-- 4. Punches after approval: recorded, never absorbed.
-- ----------------------------------------------------------------------------

-- Locked and exported periods still refuse a change. An approved timecard no
-- longer does: the change becomes an amendment (section 5) and the approved
-- record keeps its own snapshot. Body otherwise from 20261208190000.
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
    else 'This pay period is locked. Reopen it first.'
  end
  from public.hr_pay_periods pp
  where pp.agency_id = p_agency_id
    and (p_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on
    and pp.status <> 'open'
  order by (pp.status = 'exported') desc
  limit 1;
$$;

revoke all on function private.punch_lock_reason(uuid, uuid, timestamptz) from public;

create or replace function private.describe_punch(p_kind text, p_at timestamptz)
returns text
language sql
stable
set search_path = public
as $$
  select format('%s at %s',
    case p_kind
      when 'in' then 'a clock-in'
      when 'out' then 'a clock-out'
      when 'break_in' then 'a break start'
      when 'break_out' then 'a break end'
      else 'a punch'
    end,
    to_char(p_at at time zone 'America/Chicago', 'Mon DD, YYYY, HH12:MI AM'));
$$;

revoke all on function private.describe_punch(text, timestamptz) from public;

create or replace function private.open_timecard_amendment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_id uuid;
  v_old_staff uuid;
  v_old_agency uuid;
  v_old_at timestamptz;
  v_new_id uuid;
  v_new_staff uuid;
  v_new_agency uuid;
  v_new_at timestamptz;
  v_actor uuid;
  v_change text;
  v_name text;
  r record;
begin
  if tg_op <> 'INSERT' then
    v_old_id := old.id; v_old_staff := old.staff_id; v_old_agency := old.agency_id; v_old_at := old.punched_at;
  end if;
  if tg_op <> 'DELETE' then
    v_new_id := new.id; v_new_staff := new.staff_id; v_new_agency := new.agency_id; v_new_at := new.punched_at;
  end if;

  if tg_op = 'UPDATE'
     and new.kind is not distinct from old.kind
     and new.punched_at = old.punched_at
     and new.staff_id = old.staff_id then
    return null;
  end if;

  if tg_op = 'INSERT' then
    v_actor := coalesce(auth.uid(), new.created_by);
    v_change := private.describe_punch(new.kind, new.punched_at) || ' was recorded';
  elsif tg_op = 'UPDATE' then
    v_actor := coalesce(auth.uid(), new.edited_by);
    v_change := private.describe_punch(old.kind, old.punched_at) || ' was changed to '
      || private.describe_punch(new.kind, new.punched_at);
  else
    v_actor := auth.uid();
    v_change := private.describe_punch(old.kind, old.punched_at) || ' was removed';
  end if;

  for r in
    select a.id, a.pay_period_id, a.staff_id, a.amendment_status, pp.agency_id, pp.starts_on, pp.ends_on
    from public.hr_timecard_approvals a
    join public.hr_pay_periods pp on pp.id = a.pay_period_id
    where a.status = 'approved'
      and (
        (v_new_staff is not null and a.staff_id = v_new_staff and pp.agency_id = v_new_agency
          and (v_new_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on)
        or (v_old_staff is not null and a.staff_id = v_old_staff and pp.agency_id = v_old_agency
          and (v_old_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on)
        or (v_old_id is not null and v_old_id = any (coalesce(a.approved_punch_ids, '{}'::uuid[])))
      )
    order by a.id
    for update of a
  loop
    update public.hr_timecard_approvals
    set amendment_status = 'open',
        amendment_opened_at = coalesce(amendment_opened_at, now()),
        amendment_submitted_at = null
    where id = r.id;

    select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_name
    from public.profiles p where p.id = r.staff_id;

    insert into public.hr_timecard_events
      (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, detail)
    values
      (r.agency_id, r.id, r.pay_period_id, r.staff_id, v_actor, 'amended', null,
       'Changed since approval: ' || v_change || '.');

    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      r.agency_id, v_actor, 'timecard.amended', 'hr_timecard_approval', r.id,
      format('Timecard for %s, %s to %s: changed since approval — %s. The approved hours stay as approved until the timecard is re-submitted and re-approved.',
        coalesce(v_name, 'a staff member'), r.starts_on, r.ends_on, v_change),
      jsonb_build_object(
        'staff_id', r.staff_id,
        'pay_period_id', r.pay_period_id,
        'punch_id', coalesce(v_new_id, v_old_id),
        'operation', lower(tg_op)
      )
    );
  end loop;
  return null;
end;
$$;

revoke all on function private.open_timecard_amendment() from public;

drop trigger if exists hr_punches_timecard_amendment on public.hr_punches;
create trigger hr_punches_timecard_amendment
after insert or update or delete on public.hr_punches
for each row execute function private.open_timecard_amendment();

-- ----------------------------------------------------------------------------
-- 5. Every step is recorded on the timecard's history and in the Activity
--    log. Body from 20261208190000 plus the amendment steps and the hours.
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
  v_event text;
  v_note text;
  v_actor uuid;
  v_at timestamptz;
  v_minutes integer;
  v_ids uuid[];
  v_phrase text;
begin
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved' then
    if old.amendment_status = 'open' and new.amendment_status = 'submitted' then
      v_event := 'resubmitted';
      v_actor := coalesce(auth.uid(), new.staff_id);
      v_at := coalesce(new.amendment_submitted_at, now());
    elsif old.amendment_status = 'submitted' and new.amendment_status = 'open' then
      v_event := 'amendment_returned';
      v_note := nullif(btrim(coalesce(new.amendment_note, '')), '');
      v_actor := auth.uid();
      v_at := now();
    elsif old.amendment_status = 'submitted' and new.amendment_status is null then
      -- The guard admits this step only as a re-approval.
      v_event := 'reapproved';
      v_note := nullif(btrim(coalesce(new.note, '')), '');
      v_actor := coalesce(auth.uid(), new.decided_by);
      v_at := coalesce(new.decided_at, now());
      v_minutes := new.approved_minutes;
      v_ids := new.approved_punch_ids;
    else
      -- Opened by a punch change (that trigger writes the entry) or a
      -- snapshot backfill: nothing to add here.
      return new;
    end if;
  else
    if new.status not in ('submitted', 'approved', 'changes_requested') then
      return new;
    end if;
    if tg_op = 'UPDATE'
       and new.status is not distinct from old.status
       and new.submitted_at is not distinct from old.submitted_at
       and new.decided_at is not distinct from old.decided_at then
      return new;
    end if;
    v_event := new.status;
    if new.status = 'submitted' then
      v_actor := coalesce(auth.uid(), new.staff_id);
      v_at := coalesce(new.submitted_at, now());
    else
      v_note := nullif(btrim(coalesce(new.note, '')), '');
      v_actor := coalesce(auth.uid(), new.decided_by);
      v_at := coalesce(new.decided_at, now());
      if new.status = 'approved' then
        v_minutes := new.approved_minutes;
        v_ids := new.approved_punch_ids;
      end if;
    end if;
  end if;

  select pp.agency_id, pp.starts_on, pp.ends_on into v_agency, v_starts, v_ends
  from public.hr_pay_periods pp where pp.id = new.pay_period_id;
  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_name
  from public.profiles p where p.id = new.staff_id;

  insert into public.hr_timecard_events
    (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, created_at, minutes, punch_ids)
  values
    (v_agency, new.id, new.pay_period_id, new.staff_id, v_actor, v_event, v_note, v_at, v_minutes, v_ids);

  v_phrase := case v_event
    when 'submitted' then 'submitted for approval'
    when 'approved' then 'approved'
    when 'changes_requested' then 'changes requested'
    when 'resubmitted' then 're-submitted with its changes since approval'
    when 'reapproved' then 're-approved with its changes'
    else 'changes since approval returned'
  end;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_agency,
    v_actor,
    'timecard.' || v_event,
    'hr_timecard_approval',
    new.id,
    format(
      'Timecard for %s, %s to %s%s: %s.%s',
      coalesce(v_name, 'a staff member'),
      v_starts,
      v_ends,
      case when v_minutes is null then ''
        else format(', %s h', to_char(v_minutes / 60.0, 'FM99990.00')) end,
      v_phrase,
      case when v_note is null then '' else format(' Note: %s', v_note) end
    ),
    jsonb_build_object(
      'staff_id', new.staff_id,
      'pay_period_id', new.pay_period_id,
      'status', new.status,
      'event', v_event,
      'note', v_note,
      'approved_minutes', v_minutes,
      'approved_punch_ids', to_jsonb(v_ids)
    )
  );
  return new;
end;
$$;

revoke all on function private.record_hr_timecard_event() from public;

-- (Triggers hr_timecard_approvals_guard and hr_timecard_approvals_record
-- already call these functions by name; re-created here so the file stands
-- on its own.)
drop trigger if exists hr_timecard_approvals_guard on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_guard before insert or update on public.hr_timecard_approvals
for each row execute function private.guard_hr_timecard();

drop trigger if exists hr_timecard_approvals_record on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_record
after insert or update on public.hr_timecard_approvals
for each row execute function private.record_hr_timecard_event();

-- ----------------------------------------------------------------------------
-- 6. Backfill (runs as the migration role: auth.uid() is null).
-- ----------------------------------------------------------------------------

-- 6a. What existing approvals covered: the punches recorded before them.
update public.hr_timecard_approvals a
set approved_punch_ids = s.ids,
    approved_punches = private.timecard_punch_snapshot(s.ids)
from (
  select a2.id,
    coalesce(array_agg(p.id order by p.punched_at, p.id) filter (where p.id is not null), '{}'::uuid[]) as ids
  from public.hr_timecard_approvals a2
  join public.hr_pay_periods pp on pp.id = a2.pay_period_id
  left join public.hr_punches p
    on p.agency_id = pp.agency_id
   and p.staff_id = a2.staff_id
   and (p.punched_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on
   and p.created_at <= coalesce(a2.decided_at, now())
  where a2.status = 'approved' and a2.approved_punch_ids is null
  group by a2.id
) s
where a.id = s.id;

-- 6b. Punches recorded or edited after an existing approval open an
--     amendment, logged as found during this upgrade.
with changed as (
  select a.id, a.pay_period_id, a.staff_id, pp.agency_id, pp.starts_on, pp.ends_on,
    count(p.id) as n
  from public.hr_timecard_approvals a
  join public.hr_pay_periods pp on pp.id = a.pay_period_id
  join public.hr_punches p
    on p.agency_id = pp.agency_id
   and p.staff_id = a.staff_id
   and (
     (p.punched_at at time zone 'America/Chicago')::date between pp.starts_on and pp.ends_on
     or p.id = any (coalesce(a.approved_punch_ids, '{}'::uuid[]))
   )
   and (p.created_at > a.decided_at or p.edited_at > a.decided_at)
  where a.status = 'approved'
    and a.amendment_status is null
    and a.decided_at is not null
    and not exists (
      select 1 from public.hr_timecard_events e where e.approval_id = a.id and e.event = 'amended'
    )
  group by a.id, a.pay_period_id, a.staff_id, pp.agency_id, pp.starts_on, pp.ends_on
),
opened as (
  update public.hr_timecard_approvals a
  set amendment_status = 'open', amendment_opened_at = now()
  from changed c
  where a.id = c.id
  returning c.*
),
history as (
  insert into public.hr_timecard_events
    (agency_id, approval_id, pay_period_id, staff_id, actor_id, event, note, detail)
  select o.agency_id, o.id, o.pay_period_id, o.staff_id, null, 'amended', null,
    format('Changed since approval: %s punch(es) were recorded or edited after this timecard was approved (found when approvals began freezing their hours).', o.n)
  from opened o
  returning approval_id
)
insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
select o.agency_id, null, 'timecard.amended', 'hr_timecard_approval', o.id,
  format('Timecard for %s, %s to %s: changed since approval — %s punch(es) were recorded or edited after it was approved. The approved hours stay as approved until the timecard is re-submitted and re-approved.',
    coalesce((select nullif(btrim(p.full_name), '') from public.profiles p where p.id = o.staff_id), 'a staff member'),
    o.starts_on, o.ends_on, o.n),
  jsonb_build_object('staff_id', o.staff_id, 'pay_period_id', o.pay_period_id,
    'punches_after_approval', o.n, 'backfilled', true)
from opened o;

-- 6c. Approvals made before 20261208190000 were never logged. Materialize
--     each from its own approval record (who, when, note), marked as such.
insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
select pp.agency_id, a.decided_by, 'timecard.approved', 'hr_timecard_approval', a.id,
  format('Timecard for %s, %s to %s: approved.%s (Recorded from the timecard''s approval record.)',
    coalesce((select nullif(btrim(p.full_name), '') from public.profiles p where p.id = a.staff_id), 'a staff member'),
    pp.starts_on, pp.ends_on,
    case when nullif(btrim(coalesce(a.note, '')), '') is null then '' else format(' Note: %s', btrim(a.note)) end),
  jsonb_build_object('staff_id', a.staff_id, 'pay_period_id', a.pay_period_id, 'status', 'approved',
    'note', nullif(btrim(coalesce(a.note, '')), ''), 'backfilled', true,
    'source', 'hr_timecard_approvals'),
  a.decided_at
from public.hr_timecard_approvals a
join public.hr_pay_periods pp on pp.id = a.pay_period_id
where a.status = 'approved'
  and a.decided_at is not null
  and not exists (
    select 1 from public.audit_events x
    where x.target_id = a.id and x.action in ('timecard.approved', 'timecard.reapproved')
  );
