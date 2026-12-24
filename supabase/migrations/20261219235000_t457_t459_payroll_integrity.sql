-- ============================================================================
-- Payroll integrity (partner findings T457 / T459, Abbey Cluster D).
--
-- T457  The same punches were approved in two overlapping OPEN pay periods,
--       so the same time was approved (and could be paid) twice. Nothing
--       stopped a second period from covering days another period already
--       covered, and nothing stopped a timecard approval from covering time
--       already approved on another timecard.
--
--       1. A pay period cannot overlap another pay period of the same
--          agency (inclusive dates). Refused with the conflicting period's
--          dates and status. Checked under the same per-agency lock the
--          system roll-forward takes, so two creates cannot race past it.
--          Periods that already overlap are left exactly as they are.
--       2. A timecard approval (first approval or re-approval) is refused
--          when any of the punches it covers, on a day both periods share,
--          is already covered by an approved timecard of the same person in
--          another pay period. One lock per person serializes approvals.
--          (Adjacent periods are never in conflict: an overnight shift's
--          clock-out can sit on both cards, but on no shared day.)
--       3. Existing double approvals are NOT rewritten. They are reported by
--          public.list_timecard_double_approvals() and shown on the Payroll
--          tab so a person can pay that time once.
--
-- T459  A future, never-submitted 0.00 h timecard offered Approve and
--       Request changes, and Submit was offered at 0.00 h. The data layer
--       now refuses, whatever the client sends:
--       - deciding (approve / request changes) a timecard that is not
--         submitted. The amendment steps of 20261209150000 are unchanged;
--       - submitting or deciding a timecard in a pay period that has not
--         started yet (agency day, America/Chicago, as everywhere else);
--       - submitting a timecard with no punches in the period, or approving
--         one at 0 minutes, unless the person has approved paid leave in
--         the period (a leave-only timecard still has to be approved for
--         its leave to export). A re-approval of amended time may be 0:
--         removing wrong punches is a real correction.
--
-- A request with no signed-in user (service role, seeds) is not restricted,
-- except by the overlap rule, which protects every writer.
--
-- Idempotent: create or replace / drop-if-exists throughout. Apply by hand
-- on hosted after merge, then record the version in schema_migrations.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Shared wording: a period as people read it ("Dec 1 – Dec 14, 2026, open").
-- ----------------------------------------------------------------------------

create or replace function private.describe_pay_period(p_starts date, p_ends date, p_status text)
returns text
language sql
immutable
set search_path = public
as $$
  select format('%s – %s (%s)',
    case when extract(year from p_starts) = extract(year from p_ends)
      then to_char(p_starts, 'FMMon FMDD')
      else to_char(p_starts, 'FMMon FMDD, YYYY') end,
    to_char(p_ends, 'FMMon FMDD, YYYY'),
    coalesce(p_status, 'open'));
$$;

revoke all on function private.describe_pay_period(date, date, text) from public;

-- ----------------------------------------------------------------------------
-- 1. Pay periods do not overlap (T457).
-- ----------------------------------------------------------------------------

create or replace function private.guard_hr_pay_period_overlap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other public.hr_pay_periods%rowtype;
begin
  if tg_op = 'UPDATE'
     and new.starts_on is not distinct from old.starts_on
     and new.ends_on is not distinct from old.ends_on
     and new.agency_id is not distinct from old.agency_id then
    return new;
  end if;

  -- The same lock private.roll_hr_pay_period_forward takes: creates, date
  -- edits and the roll-forward for one agency run one at a time.
  perform pg_advisory_xact_lock(hashtextextended('hr_pay_period_roll:' || new.agency_id::text, 0));

  select * into v_other
  from public.hr_pay_periods pp
  where pp.agency_id = new.agency_id
    and pp.id <> new.id
    and pp.starts_on <= new.ends_on
    and pp.ends_on >= new.starts_on
  order by pp.starts_on, pp.id
  limit 1;

  if v_other.id is not null then
    raise exception 'These dates overlap the pay period %. Pay periods can''t overlap, so the same time is never approved or paid twice.',
      private.describe_pay_period(v_other.starts_on, v_other.ends_on, v_other.status)
      using errcode = '23P01';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_hr_pay_period_overlap() from public;

drop trigger if exists hr_pay_periods_no_overlap on public.hr_pay_periods;
create trigger hr_pay_periods_no_overlap
before insert or update of starts_on, ends_on, agency_id on public.hr_pay_periods
for each row execute function private.guard_hr_pay_period_overlap();

-- ----------------------------------------------------------------------------
-- 2. Helpers for the timecard rules.
-- ----------------------------------------------------------------------------

-- The agency's day now. Every HR rule uses the America/Chicago agency clock.
create or replace function private.hr_agency_today()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'America/Chicago')::date;
$$;

revoke all on function private.hr_agency_today() from public;

-- Approved paid leave (anything but unpaid) on any day of the range.
create or replace function private.has_paid_leave_in_range(
  p_agency_id uuid, p_staff_id uuid, p_starts date, p_ends date
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hr_time_off_requests r
    where r.agency_id = p_agency_id
      and r.staff_id = p_staff_id
      and r.status = 'approved'
      and coalesce(r.kind, 'pto') <> 'unpaid'
      and r.starts_on <= p_ends
      and r.ends_on >= p_starts
  );
$$;

revoke all on function private.has_paid_leave_in_range(uuid, uuid, date, date) from public;

-- The approved timecard of the same person in ANOTHER pay period that
-- already covers any of p_punch_ids on a day both periods share. Null when
-- there is none.
create or replace function private.timecard_double_approval(
  p_approval_id uuid, p_period_id uuid, p_staff_id uuid, p_punch_ids uuid[]
)
returns table (
  other_approval_id uuid,
  other_period_id uuid,
  other_starts date,
  other_ends date,
  other_status text,
  shared_punches integer
)
language sql
stable
security definer
set search_path = public
as $$
  select a2.id, pp2.id, pp2.starts_on, pp2.ends_on, pp2.status, count(*)::int
  from public.hr_pay_periods pp
  join public.hr_pay_periods pp2
    on pp2.agency_id = pp.agency_id
   and pp2.id <> pp.id
   and pp2.starts_on <= pp.ends_on
   and pp2.ends_on >= pp.starts_on
  join public.hr_timecard_approvals a2
    on a2.pay_period_id = pp2.id
   and a2.staff_id = p_staff_id
   and a2.status = 'approved'
   and a2.id is distinct from p_approval_id
  join lateral jsonb_to_recordset(coalesce(a2.approved_punches, '[]'::jsonb))
    as s(id uuid, kind text, punched_at timestamptz) on true
  where pp.id = p_period_id
    and s.id = any (coalesce(p_punch_ids, '{}'::uuid[]))
    and (s.punched_at at time zone 'America/Chicago')::date
        between greatest(pp.starts_on, pp2.starts_on) and least(pp.ends_on, pp2.ends_on)
  group by a2.id, pp2.id, pp2.starts_on, pp2.ends_on, pp2.status
  order by pp2.starts_on, a2.id
  limit 1;
$$;

revoke all on function private.timecard_double_approval(uuid, uuid, uuid, uuid[]) from public;

-- ----------------------------------------------------------------------------
-- 3. The timecard state gate (T459) and the double-approval guard (T457).
--
--    A separate BEFORE trigger. It fires after hr_timecard_approvals_guard
--    (triggers fire in name order: exception_gate, guard, state_gate), so
--    the approval it checks is the one the guard froze. The guard's own
--    rules (settled approvals, amendments, own timecard, locked/exported
--    periods) are unchanged.
-- ----------------------------------------------------------------------------

create or replace function private.gate_hr_timecard_state()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.hr_pay_periods%rowtype;
  v_old_status text := case when tg_op = 'UPDATE' then old.status end;
  v_submitting boolean;
  v_deciding boolean;
  v_approving boolean;
  v_reapproving boolean;
  v_conflict record;
begin
  if auth.uid() is null then
    return new;
  end if;

  v_submitting := new.status = 'submitted' and v_old_status is distinct from 'submitted';
  v_deciding := new.status in ('approved', 'changes_requested')
    and v_old_status is distinct from new.status;
  v_approving := new.status = 'approved' and v_old_status is distinct from 'approved';
  v_reapproving := tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved'
    and old.amendment_status = 'submitted' and new.amendment_status is null;

  if not (v_submitting or v_deciding or v_reapproving) then
    return new;
  end if;

  select * into v_period from public.hr_pay_periods where id = new.pay_period_id;

  -- No action on a period that has not started (T459).
  if v_period.starts_on > private.hr_agency_today() then
    raise exception 'This pay period hasn''t started yet. It starts %. Timecards can be submitted and decided once it starts.',
      to_char(v_period.starts_on, 'FMMon FMDD, YYYY')
      using errcode = 'P0001';
  end if;

  -- No decision before submission (T459). The amendment steps decide a
  -- re-submitted approved timecard and are not affected.
  if v_deciding and v_old_status is distinct from 'submitted' then
    raise exception 'This timecard hasn''t been submitted yet. It can be approved or returned once it is submitted.'
      using errcode = 'P0001';
  end if;

  -- No submission or approval of an empty timecard (T459).
  if v_submitting
     and cardinality(private.timecard_period_punch_ids(new.pay_period_id, new.staff_id)) = 0
     and not private.has_paid_leave_in_range(v_period.agency_id, new.staff_id, v_period.starts_on, v_period.ends_on) then
    raise exception 'There are no hours on this timecard to submit.' using errcode = 'P0001';
  end if;
  if v_approving
     and coalesce(new.approved_minutes, 0) = 0
     and not private.has_paid_leave_in_range(v_period.agency_id, new.staff_id, v_period.starts_on, v_period.ends_on) then
    raise exception 'This timecard has 0.00 hours, so there is nothing to approve.' using errcode = 'P0001';
  end if;

  -- The same time is approved in one pay period only (T457).
  if v_approving or v_reapproving then
    perform pg_advisory_xact_lock(hashtextextended('hr_timecard_approve:' || new.staff_id::text, 0));
    select * into v_conflict
    from private.timecard_double_approval(new.id, new.pay_period_id, new.staff_id, new.approved_punch_ids);
    if v_conflict.other_approval_id is not null then
      raise exception 'Some of these hours are already approved in the pay period %. The same time can be approved in only one pay period.',
        private.describe_pay_period(v_conflict.other_starts, v_conflict.other_ends, v_conflict.other_status)
        using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.gate_hr_timecard_state() from public;

drop trigger if exists hr_timecard_approvals_state_gate on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_state_gate
before insert or update on public.hr_timecard_approvals
for each row execute function private.gate_hr_timecard_state();

-- ----------------------------------------------------------------------------
-- 4. Report existing double approvals (T457). Read-only; nothing is changed.
--    Visible to a reviewer who can see both timecards' owner (the same rule
--    as hr_timecard_approvals_select).
-- ----------------------------------------------------------------------------

create or replace function public.list_timecard_double_approvals()
returns table (
  staff_id uuid,
  approval_id uuid,
  pay_period_id uuid,
  starts_on date,
  ends_on date,
  period_status text,
  other_approval_id uuid,
  other_pay_period_id uuid,
  other_starts_on date,
  other_ends_on date,
  other_period_status text,
  shared_punches integer
)
language sql
stable
security definer
set search_path = public
as $$
  select a.staff_id, a.id, pp.id, pp.starts_on, pp.ends_on, pp.status,
    a2.id, pp2.id, pp2.starts_on, pp2.ends_on, pp2.status, count(*)::int
  from public.hr_timecard_approvals a
  join public.hr_pay_periods pp on pp.id = a.pay_period_id
  join public.hr_pay_periods pp2
    on pp2.agency_id = pp.agency_id
   and pp2.starts_on <= pp.ends_on
   and pp2.ends_on >= pp.starts_on
   -- Each pair once: the earlier period first.
   and (pp2.starts_on, pp2.id) > (pp.starts_on, pp.id)
  join public.hr_timecard_approvals a2
    on a2.pay_period_id = pp2.id
   and a2.staff_id = a.staff_id
   and a2.status = 'approved'
  join lateral jsonb_to_recordset(coalesce(a.approved_punches, '[]'::jsonb))
    as s(id uuid, kind text, punched_at timestamptz) on true
  where a.status = 'approved'
    and auth.uid() is not null
    and private.has_permission(pp.agency_id, 'hub.review_timecards')
    and private.hr_subject_team_visible(pp.agency_id, a.staff_id)
    and s.id = any (coalesce(a2.approved_punch_ids, '{}'::uuid[]))
    and (s.punched_at at time zone 'America/Chicago')::date
        between greatest(pp.starts_on, pp2.starts_on) and least(pp.ends_on, pp2.ends_on)
  group by a.staff_id, a.id, pp.id, pp.starts_on, pp.ends_on, pp.status,
    a2.id, pp2.id, pp2.starts_on, pp2.ends_on, pp2.status
  order by pp.starts_on, a.staff_id;
$$;

revoke all on function public.list_timecard_double_approvals() from public, anon;
grant execute on function public.list_timecard_double_approvals() to authenticated;

comment on function public.list_timecard_double_approvals() is
  'T457: approved timecards whose covered punches are also approved in an overlapping pay period. Read-only report; history is never rewritten.';
