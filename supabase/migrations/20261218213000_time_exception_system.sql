-- ============================================================================
-- Time exception system + employee missed-punch report (2026-12-18).
-- Paycor study build implications #1 and #2, built together: the missed-punch
-- report is an exception source, so building them apart would split one
-- system. Brief: goals/complyrer-platform-build/files/paycor-study-2026-12-18/
-- EXCEPTION_SYSTEM_BUILD_BRIEF.md. Rulings: D59 (no break punches anywhere —
-- the report claims a clock-in OR a clock-out), D60 (no sleep exclusion),
-- D64 (no new payroll power: deciding a missed punch and approving a
-- timecard stay on hub.review_timecards exactly as shipped), D54 (no
-- exception-to-points wiring in v1).
--
-- MODEL — derived exceptions with stored acknowledgments.
--   An exception is derived from the punch data every time it is read
--   (private.derive_time_exceptions); nothing has to remember to close it, so
--   nothing goes stale. What people DID is stored: an acknowledgment with its
--   note (public.hr_time_exception_acks), the resolution of an acknowledged
--   exception once its punch is fixed (stamped by a trigger on hr_punches),
--   and a missed-punch report's decision (hr_missed_punch_reports.reviewed_*).
--   The rules are the TypeScript statement in src/data/timeExceptions.ts —
--   same keys, kinds, severities, windows and comparisons. Query cost at
--   agency scale: one pass over the window's punches per person (indexed by
--   hr_punches_agency_staff_time_idx) plus one indexed shift probe per clock
--   session; a 300-person agency's two-week period is ~8,400 punches —
--   milliseconds, far below the cost of keeping stored exception rows in
--   step with every punch edit, kiosk sync and approval.
--
-- What this migration adds:
--   1. Permission timeclock.manage_exceptions — the exception queue. Role
--      default administrator / HR / PM / HM (seeded by
--      20261218213100_time_exception_permission_seed.sql); grantable to /
--      revocable from any one staff member by an administrator through
--      set_pipeline_permission_grant() (logged), with restrictive side-door
--      policies. Read by private.has_time_exception_capability(), which —
--      like D62's intake helper — does NOT redefine the shared
--      private.has_permission().
--   2. Scope: private.user_time_exception_in_scope() — house assignment
--      scope, the roster's rule (private.can_read_site): agency-wide seats
--      (administrator, compliance admin, DPM, PM, HR) see every house;
--      anyone else sees their membership home and their HOUSE-level
--      assignments (D68: a person-level assignment never opens the house).
--      Holding the permission opens the queue; the scope is the same for a
--      role default and a per-person grant — the role is never what opens
--      the surface (T478 / T451), and a granted seat is never scope-starved
--      (no hub.view_team or house-manager-only branch is required).
--   3. public.hr_time_exception_acks (RLS on, no client access at all) +
--      public.list_time_exceptions(from, to) + public.acknowledge_time_
--      exception(key, note) — a note is required; nobody acknowledges their
--      own time; a reported missed punch is decided, not acknowledged.
--      Every acknowledgment is in the Activity log
--      (timeclock.exception_acknowledged).
--   4. Fixing the punch auto-resolves its exception: AFTER trigger on
--      hr_punches re-derives the person's affected days and stamps
--      resolved_at / resolved_by on acknowledgments whose exception is gone
--      (timeclock.exception_resolved in Activity). An exception fixed before
--      anyone acknowledged it simply stops being derived; the fix itself is
--      on the correction ledger and in Activity (timecard.amended etc.).
--   5. Missed-punch report: a denial needs a note the employee can read
--      (decide_missed_punch_report re-created — gate, scope and approve path
--      unchanged); the employee is notified of the decision; a new report
--      is routed to the employee's manager(s) as an action item
--      (notification) — the exception-queue holders whose house scope covers
--      the report's house, or the agency-wide holders when no one at the
--      house holds it.
--   6. Approval awareness: approving a timecard while critical exceptions
--      are still pending is refused unless the approval carries an explicit
--      override note (hr_timecard_approvals.exception_override_note); the
--      override is logged to Activity with the approver
--      (timecard.exception_override). It never silently approves over them.
--
-- Not here (out of v1, per the brief): payroll processing, scheduling,
-- accruals, the unified approvals inbox, GPS / photo attestation capture
-- (so no missing-location or geofence-restricted exception has a source
-- yet), points from exceptions.
--
-- Idempotent: if-not-exists DDL, create-or-replace functions,
-- drop-if-exists triggers and policies.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Who holds the exception queue: the role default, or a per-person grant.
-- ----------------------------------------------------------------------------

create or replace function private.has_time_exception_capability(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'timeclock.manage_exceptions'))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = 'timeclock.manage_exceptions'
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.has_time_exception_capability(uuid) from public, anon;
grant execute on function private.has_time_exception_capability(uuid) to authenticated;

-- The same rule for any member (notification routing runs as the reporter).
create or replace function private.user_has_time_exception_capability(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_user_id is not null and (
    exists (
      select 1
      from public.memberships m
      join public.agency_roles ar
        on ar.agency_id = m.agency_id
       and ar.template_key = coalesce(m.role_key, m.role::text)
      where m.user_id = p_user_id
        and m.agency_id = p_agency_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
        and coalesce((ar.permissions ->> 'timeclock.manage_exceptions')::boolean, false)
    )
    or exists (
      select 1
      from public.hr_staff_permission_grants g
      join public.memberships m
        on m.user_id = g.staff_id
       and m.agency_id = g.agency_id
      where g.agency_id = p_agency_id
        and g.staff_id = p_user_id
        and g.permission_key = 'timeclock.manage_exceptions'
        and g.revoked_at is null
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
  );
$$;
revoke all on function private.user_has_time_exception_capability(uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Scope: house assignment scope, the roster's rule (private.can_read_site).
--    p_site_id is the exception's house; a row with no house follows the
--    employee's membership home. p_site_only = true answers "does this
--    member work AT the house" (home or house assignment) without the
--    agency-wide branch — used to route a report to the house's own manager.
-- ----------------------------------------------------------------------------

create or replace function private.user_time_exception_in_scope(
  p_agency_id uuid, p_user_id uuid, p_site_id uuid, p_staff_id uuid, p_site_only boolean default false
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with target as (
    select coalesce(
      p_site_id,
      (select hm.site_id from public.memberships hm
       where hm.user_id = p_staff_id and hm.agency_id = p_agency_id
       limit 1)
    ) as site_id
  )
  select p_user_id is not null and exists (
    select 1
    from public.memberships m, target t
    where m.user_id = p_user_id
      and m.agency_id = p_agency_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and (
        (not p_site_only and coalesce(m.role_key, m.role::text) in
          ('administrator', 'compliance_admin', 'degreed_professional_manager', 'program_manager', 'hr'))
        or (t.site_id is not null and (
          m.site_id = t.site_id
          or exists (
            select 1 from public.staff_assignments a
            where a.agency_id = p_agency_id
              and a.user_id = p_user_id
              and a.individual_id is null
              and a.site_id = t.site_id
              and a.starts_on <= (now() at time zone 'America/Chicago')::date
              and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
          )
        ))
      )
  );
$$;
revoke all on function private.user_time_exception_in_scope(uuid, uuid, uuid, uuid, boolean) from public, anon, authenticated;

create or replace function private.time_exception_in_scope(p_agency_id uuid, p_site_id uuid, p_staff_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.user_time_exception_in_scope(p_agency_id, auth.uid(), p_site_id, p_staff_id, false);
$$;
revoke all on function private.time_exception_in_scope(uuid, uuid, uuid) from public, anon;
grant execute on function private.time_exception_in_scope(uuid, uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. The derivation (mirror of deriveTimeExceptions in
--    src/data/timeExceptions.ts). Internal: no auth checks — every caller
--    checks capability and scope itself. Emits only exceptions whose Central
--    work date falls in [p_from, p_to]; reads punches one day either side so
--    a night shift pairs across the window edge.
-- ----------------------------------------------------------------------------

create or replace function private.derive_time_exceptions(
  p_agency_id uuid, p_from date, p_to date, p_staff_id uuid default null
)
returns table (
  ex_key text,
  ex_kind text,
  ex_severity text,
  ex_staff_id uuid,
  ex_site_id uuid,
  ex_work_date date,
  ex_at timestamptz,
  ex_punch_id uuid,
  ex_report_id uuid,
  ex_punch_at timestamptz,
  ex_shift_starts_at timestamptz,
  ex_shift_ends_at timestamptz,
  ex_worked_minutes integer,
  ex_scheduled_minutes integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_grace integer;
  v_now timestamptz := now();
  v_window_start timestamptz := ((p_from - 1)::timestamp at time zone 'America/Chicago');
  v_window_end timestamptz := ((p_to + 2)::timestamp at time zone 'America/Chicago');
  v_staff uuid;
  p record;
  v_open_id uuid;
  v_open_at timestamptz;
  v_open_site uuid;
  v_in_date date;
  v_date date;
  s public.hr_shifts%rowtype;
  v_days jsonb;
  v_day jsonb;
  v_mins integer;
  v_sched integer;
  v_deadline timestamptz;
  d record;
begin
  select pr.grace_minutes into v_grace from public.hr_punch_rules pr where pr.agency_id = p_agency_id;
  v_grace := greatest(coalesce(v_grace, 5), 0);

  for v_staff in
    select distinct hp.staff_id
    from public.hr_punches hp
    where hp.agency_id = p_agency_id
      and hp.punched_at >= v_window_start and hp.punched_at < v_window_end
      and (p_staff_id is null or hp.staff_id = p_staff_id)
  loop
    v_open_id := null;
    v_open_at := null;
    v_open_site := null;
    v_days := '{}'::jsonb;

    for p in
      select hp.id, hp.kind, hp.punched_at, hp.site_id, hp.offline, hp.auto_clockout
      from public.hr_punches hp
      where hp.agency_id = p_agency_id
        and hp.staff_id = v_staff
        and hp.punched_at >= v_window_start and hp.punched_at < v_window_end
      order by hp.punched_at, hp.id
    loop
      v_date := (p.punched_at at time zone 'America/Chicago')::date;

      if coalesce(p.offline, false) and v_date between p_from and p_to then
        return query select 'offline:' || p.id::text, 'offline_punch'::text, 'non_critical'::text,
          v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
          null::timestamptz, null::timestamptz, null::integer, null::integer;
      end if;
      if coalesce(p.auto_clockout, false) and v_date between p_from and p_to then
        return query select 'auto_clockout:' || p.id::text, 'auto_clockout'::text, 'non_critical'::text,
          v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
          null::timestamptz, null::timestamptz, null::integer, null::integer;
      end if;

      if p.kind = 'in' then
        if v_open_id is not null then
          if v_date between p_from and p_to then
            return query select 'extra_in:' || p.id::text, 'extra_in'::text, 'critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              null::timestamptz, null::timestamptz, null::integer, null::integer;
          end if;
        else
          v_open_id := p.id;
          v_open_at := p.punched_at;
          v_open_site := p.site_id;
        end if;
      elsif p.kind = 'out' then
        if v_open_id is null then
          if v_date between p_from and p_to then
            return query select 'missed_in:' || p.id::text, 'missed_in'::text, 'critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              null::timestamptz, null::timestamptz, null::integer, null::integer;
          end if;
        else
          -- Close the session (v_open_* → p).
          v_in_date := (v_open_at at time zone 'America/Chicago')::date;
          select hs.* into s
          from public.hr_shifts hs
          where hs.agency_id = p_agency_id
            and hs.status = 'published'
            and (hs.staff_id = v_staff
                 or (hs.staff_id is null and (hs.site_id is null or hs.site_id = v_open_site)))
            and v_open_at >= hs.starts_at
            and v_open_at <= hs.ends_at + interval '60 minutes'
          order by hs.starts_at desc, hs.id
          limit 1;
          if s.id is not null and v_open_at > s.starts_at + make_interval(mins => v_grace)
             and v_in_date between p_from and p_to then
            return query select 'late_in:' || v_open_id::text, 'late_in'::text, 'non_critical'::text,
              v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
              s.starts_at, s.ends_at, null::integer, null::integer;
          end if;
          if s.id is not null and p.punched_at < s.ends_at - make_interval(mins => v_grace)
             and v_date between p_from and p_to then
            return query select 'early_out:' || p.id::text, 'early_out'::text, 'non_critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              s.starts_at, s.ends_at, null::integer, null::integer;
          end if;
          v_day := coalesce(
            v_days -> v_in_date::text,
            jsonb_build_object('worked', 0, 'shifts', '{}'::jsonb, 'site', to_jsonb(v_open_site))
          );
          v_mins := greatest(round(extract(epoch from (p.punched_at - v_open_at)) / 60.0)::integer, 0);
          v_day := jsonb_set(v_day, '{worked}', to_jsonb((v_day ->> 'worked')::integer + v_mins));
          if s.id is not null and not ((v_day -> 'shifts') ? s.id::text) then
            v_day := jsonb_set(v_day, array['shifts', s.id::text],
              to_jsonb(greatest(round(extract(epoch from (s.ends_at - s.starts_at)) / 60.0)::integer, 0)));
          end if;
          v_days := jsonb_set(v_days, array[v_in_date::text], v_day);
          v_open_id := null;
          v_open_at := null;
          v_open_site := null;
        end if;
      end if;
      -- break_in / break_out / transfer: timeline events, never pairable.
    end loop;

    -- A session still open at the end of the window.
    if v_open_id is not null then
      v_in_date := (v_open_at at time zone 'America/Chicago')::date;
      select hs.* into s
      from public.hr_shifts hs
      where hs.agency_id = p_agency_id
        and hs.status = 'published'
        and (hs.staff_id = v_staff
             or (hs.staff_id is null and (hs.site_id is null or hs.site_id = v_open_site)))
        and v_open_at >= hs.starts_at
        and v_open_at <= hs.ends_at + interval '60 minutes'
      order by hs.starts_at desc, hs.id
      limit 1;
      if s.id is not null and v_open_at > s.starts_at + make_interval(mins => v_grace)
         and v_in_date between p_from and p_to then
        return query select 'late_in:' || v_open_id::text, 'late_in'::text, 'non_critical'::text,
          v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
          s.starts_at, s.ends_at, null::integer, null::integer;
      end if;
      v_deadline := case
        when s.id is not null then s.ends_at + interval '15 minutes'
        else v_open_at + interval '16 hours'
      end;
      if v_now > v_deadline and v_in_date between p_from and p_to then
        return query select 'missed_out:' || v_open_id::text, 'missed_out'::text, 'critical'::text,
          v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
          s.starts_at, s.ends_at, null::integer, null::integer;
      end if;
    end if;

    -- Worked past schedule, per work day that had a matched published shift.
    for d in select e.key, e.value from jsonb_each(v_days) e loop
      v_date := d.key::date;
      select coalesce(sum((x.value #>> '{}')::integer), 0) into v_sched
      from jsonb_each(d.value -> 'shifts') x;
      if v_sched > 0 and (d.value ->> 'worked')::integer > v_sched + v_grace
         and v_date between p_from and p_to then
        return query select 'over_schedule:' || v_staff::text || ':' || d.key, 'over_schedule'::text,
          'non_critical'::text, v_staff, (d.value ->> 'site')::uuid, v_date,
          ((v_date + time '12:00') at time zone 'UTC'), null::uuid, null::uuid, null::timestamptz,
          null::timestamptz, null::timestamptz, (d.value ->> 'worked')::integer, v_sched;
      end if;
    end loop;
  end loop;

  -- Employee-reported missed punches waiting for a decision.
  return query
    select 'report:' || r.id::text, 'reported_missed_punch'::text, 'critical'::text,
      r.staff_id, r.site_id, r.work_date,
      coalesce(r.claimed_in_at, r.claimed_out_at, r.created_at), null::uuid, r.id,
      coalesce(r.claimed_in_at, r.claimed_out_at),
      null::timestamptz, null::timestamptz, null::integer, null::integer
    from public.hr_missed_punch_reports r
    where r.agency_id = p_agency_id
      and r.status = 'pending'
      and r.work_date between p_from and p_to
      and (p_staff_id is null or r.staff_id = p_staff_id);
end;
$$;
revoke all on function private.derive_time_exceptions(uuid, date, date, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Stored acknowledgments.
-- ----------------------------------------------------------------------------

create table if not exists public.hr_time_exception_acks (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  exception_key text not null,
  kind text not null,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  work_date date not null,
  note text not null,
  acknowledged_by uuid not null references public.profiles (id),
  acknowledged_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id),
  resolution_note text,
  constraint hr_time_exception_acks_key_unique unique (agency_id, exception_key),
  constraint hr_time_exception_acks_note check (btrim(note) <> ''),
  constraint hr_time_exception_acks_kind check (kind in (
    'missed_out', 'missed_in', 'extra_in', 'late_in', 'early_out',
    'over_schedule', 'offline_punch', 'auto_clockout'))
);

create index if not exists hr_time_exception_acks_staff_date_idx
  on public.hr_time_exception_acks (agency_id, staff_id, work_date);
create index if not exists hr_time_exception_acks_agency_date_idx
  on public.hr_time_exception_acks (agency_id, work_date);

-- No client access at all (the D62 intake_drafts pattern): every privilege
-- revoked and no permissive policy. Acknowledgments are read only through
-- list_time_exceptions() (capability + house scope per row) and written only
-- by acknowledge_time_exception() and the punch trigger. Exempted, with that
-- reason, in supabase/tests/scope_policy_coverage.sql.
alter table public.hr_time_exception_acks enable row level security;
alter table public.hr_time_exception_acks force row level security;
revoke all on table public.hr_time_exception_acks from anon, authenticated;
drop policy if exists hr_time_exception_acks_select on public.hr_time_exception_acks;

-- ----------------------------------------------------------------------------
-- 5. The queue read.
-- ----------------------------------------------------------------------------

create or replace function private.time_exception_caller_agency()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.agency_id
  from public.memberships m
  where m.user_id = auth.uid()
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  limit 1;
$$;
revoke all on function private.time_exception_caller_agency() from public, anon, authenticated;

create or replace function public.list_time_exceptions(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_derived jsonb;
  v_acks jsonb;
  v_reports jsonb;
  v_names jsonb;
  v_sites jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  v_agency := private.time_exception_caller_agency();
  if v_agency is null or not private.has_time_exception_capability(v_agency) then
    raise exception 'You cannot open the time exception queue.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose a date range.' using errcode = '22023';
  end if;
  if p_to - p_from > 62 then
    raise exception 'Choose a range of 62 days or fewer.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'key', x.ex_key, 'kind', x.ex_kind, 'severity', x.ex_severity,
      'staff_id', x.ex_staff_id, 'site_id', x.ex_site_id, 'work_date', x.ex_work_date,
      'at', x.ex_at, 'punch_id', x.ex_punch_id, 'report_id', x.ex_report_id,
      'punch_at', x.ex_punch_at, 'shift_starts_at', x.ex_shift_starts_at,
      'shift_ends_at', x.ex_shift_ends_at, 'worked_minutes', x.ex_worked_minutes,
      'scheduled_minutes', x.ex_scheduled_minutes)), '[]'::jsonb)
  into v_derived
  from private.derive_time_exceptions(v_agency, p_from, p_to, null) x
  where private.time_exception_in_scope(v_agency, x.ex_site_id, x.ex_staff_id);

  select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb)
  into v_acks
  from public.hr_time_exception_acks a
  where a.agency_id = v_agency
    and a.work_date between p_from and p_to
    and private.time_exception_in_scope(v_agency, a.site_id, a.staff_id);

  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
  into v_reports
  from public.hr_missed_punch_reports r
  where r.agency_id = v_agency
    and r.work_date between p_from and p_to
    and private.time_exception_in_scope(v_agency, r.site_id, r.staff_id);

  select coalesce(jsonb_object_agg(pr.id::text, coalesce(nullif(btrim(pr.full_name), ''), 'A staff member')), '{}'::jsonb)
  into v_names
  from public.profiles pr
  where pr.id in (
    select (e ->> 'staff_id')::uuid from jsonb_array_elements(v_derived) e
    union select (e ->> 'staff_id')::uuid from jsonb_array_elements(v_acks) e
    union select (e ->> 'acknowledged_by')::uuid from jsonb_array_elements(v_acks) e
    union select (e ->> 'resolved_by')::uuid from jsonb_array_elements(v_acks) e
    union select (e ->> 'staff_id')::uuid from jsonb_array_elements(v_reports) e
    union select (e ->> 'reviewed_by')::uuid from jsonb_array_elements(v_reports) e
  );

  select coalesce(jsonb_object_agg(st.id::text, st.name), '{}'::jsonb)
  into v_sites
  from public.sites st
  where st.agency_id = v_agency
    and st.id in (
      select (e ->> 'site_id')::uuid from jsonb_array_elements(v_derived) e
      union select (e ->> 'site_id')::uuid from jsonb_array_elements(v_acks) e
      union select (e ->> 'site_id')::uuid from jsonb_array_elements(v_reports) e
    );

  return jsonb_build_object(
    'derived', v_derived,
    'acks', v_acks,
    'reports', v_reports,
    'names', v_names,
    'site_names', v_sites
  );
end;
$$;
revoke all on function public.list_time_exceptions(date, date) from public, anon;
grant execute on function public.list_time_exceptions(date, date) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Acknowledge with a note.
-- ----------------------------------------------------------------------------

create or replace function private.time_exception_label(p_kind text)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'missed_out' then 'a missed clock-out'
    when 'missed_in' then 'a missed clock-in'
    when 'extra_in' then 'a double clock-in'
    when 'reported_missed_punch' then 'a reported missed punch'
    when 'late_in' then 'a late clock-in'
    when 'early_out' then 'an early clock-out'
    when 'over_schedule' then 'time worked past the schedule'
    when 'offline_punch' then 'a punch recorded offline'
    when 'auto_clockout' then 'a clock-out set by the system'
    else 'a time exception'
  end;
$$;

create or replace function public.acknowledge_time_exception(p_key text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_parts text[] := string_to_array(coalesce(p_key, ''), ':');
  v_staff uuid;
  v_date date;
  v_at timestamptz;
  x record;
  v_ack public.hr_time_exception_acks%rowtype;
  v_actor_name text;
  v_staff_name text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  v_agency := private.time_exception_caller_agency();
  if v_agency is null or not private.has_time_exception_capability(v_agency) then
    raise exception 'You cannot open the time exception queue.' using errcode = '42501';
  end if;
  if v_note is null then
    raise exception 'Add a note saying why you are acknowledging this exception.' using errcode = 'P0001';
  end if;
  if v_parts[1] = 'report' then
    raise exception 'A reported missed punch is approved or denied, not acknowledged.' using errcode = 'P0001';
  end if;

  begin
    if v_parts[1] = 'over_schedule' then
      v_staff := v_parts[2]::uuid;
      v_date := v_parts[3]::date;
    else
      select hp.staff_id, hp.punched_at into v_staff, v_at
      from public.hr_punches hp
      where hp.id = v_parts[2]::uuid and hp.agency_id = v_agency;
      v_date := (v_at at time zone 'America/Chicago')::date;
    end if;
  exception when others then
    v_staff := null;
  end;
  if v_staff is null or v_date is null then
    raise exception 'This exception is no longer waiting. Reload the queue.' using errcode = 'P0001';
  end if;

  select * into x
  from private.derive_time_exceptions(v_agency, v_date - 1, v_date + 1, v_staff) dx
  where dx.ex_key = p_key
  limit 1;
  if not found then
    raise exception 'This exception is no longer waiting. Reload the queue.' using errcode = 'P0001';
  end if;
  if not private.time_exception_in_scope(v_agency, x.ex_site_id, x.ex_staff_id) then
    raise exception 'You cannot act on this exception.' using errcode = '42501';
  end if;
  if x.ex_staff_id = auth.uid() then
    raise exception 'Someone else must acknowledge your own time exception.' using errcode = 'P0001';
  end if;

  -- A key re-derived after its earlier acknowledgment was resolved is a new
  -- occurrence: the row is reopened with the new note.
  insert into public.hr_time_exception_acks
    (agency_id, exception_key, kind, staff_id, site_id, work_date, note, acknowledged_by)
  values
    (v_agency, x.ex_key, x.ex_kind, x.ex_staff_id, x.ex_site_id, x.ex_work_date, v_note, auth.uid())
  on conflict (agency_id, exception_key) do update
    set note = excluded.note,
        acknowledged_by = excluded.acknowledged_by,
        acknowledged_at = now(),
        site_id = excluded.site_id,
        work_date = excluded.work_date,
        resolved_at = null,
        resolved_by = null,
        resolution_note = null
    where public.hr_time_exception_acks.resolved_at is not null
  returning * into v_ack;
  if v_ack.id is null then
    raise exception 'This exception is no longer waiting. Reload the queue.' using errcode = 'P0001';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'A manager') into v_actor_name from public.profiles where id = auth.uid();
  select coalesce(nullif(btrim(full_name), ''), 'a staff member') into v_staff_name from public.profiles where id = x.ex_staff_id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_agency, auth.uid(), 'timeclock.exception_acknowledged', 'hr_time_exception_ack', v_ack.id,
    format('%s acknowledged %s for %s on %s. Note: %s',
      v_actor_name, private.time_exception_label(x.ex_kind), v_staff_name,
      to_char(x.ex_work_date, 'Mon DD, YYYY'), v_note),
    jsonb_build_object(
      'exception_key', x.ex_key, 'kind', x.ex_kind, 'severity', x.ex_severity,
      'staff_id', x.ex_staff_id, 'site_id', x.ex_site_id, 'work_date', x.ex_work_date,
      'note', v_note)
  );

  return to_jsonb(v_ack) || jsonb_build_object('acknowledged_by_name', v_actor_name);
end;
$$;
revoke all on function public.acknowledge_time_exception(text, text) from public, anon;
grant execute on function public.acknowledge_time_exception(text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Fixing the punch resolves its acknowledged exception.
-- ----------------------------------------------------------------------------

create or replace function private.resolve_time_exception_acks_for(
  p_agency_id uuid, p_staff_id uuid, p_from date, p_to date, p_actor uuid, p_change text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_staff_name text;
begin
  if not exists (
    select 1 from public.hr_time_exception_acks a
    where a.agency_id = p_agency_id and a.staff_id = p_staff_id
      and a.resolved_at is null and a.work_date between p_from and p_to
  ) then
    return;
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'a staff member') into v_staff_name
  from public.profiles where id = p_staff_id;

  for r in
    update public.hr_time_exception_acks a
    set resolved_at = now(),
        resolved_by = p_actor,
        resolution_note = p_change
    where a.agency_id = p_agency_id
      and a.staff_id = p_staff_id
      and a.resolved_at is null
      and a.work_date between p_from and p_to
      and a.exception_key not in (
        select dx.ex_key from private.derive_time_exceptions(p_agency_id, p_from, p_to, p_staff_id) dx
      )
    returning a.*
  loop
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      p_agency_id, p_actor, 'timeclock.exception_resolved', 'hr_time_exception_ack', r.id,
      format('Resolved %s for %s on %s: %s',
        private.time_exception_label(r.kind), v_staff_name, to_char(r.work_date, 'Mon DD, YYYY'),
        coalesce(p_change, 'the punch was fixed.')),
      jsonb_build_object('exception_key', r.exception_key, 'kind', r.kind,
        'staff_id', r.staff_id, 'work_date', r.work_date)
    );
  end loop;
end;
$$;
revoke all on function private.resolve_time_exception_acks_for(uuid, uuid, date, date, uuid, text) from public, anon, authenticated;

create or replace function private.resolve_time_exceptions_on_punch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_change text;
  v_new_date date;
  v_old_date date;
begin
  if tg_op = 'UPDATE'
     and new.kind is not distinct from old.kind
     and new.punched_at = old.punched_at
     and new.staff_id = old.staff_id then
    return null;
  end if;
  if tg_op = 'INSERT' then
    v_actor := coalesce(auth.uid(), new.created_by);
    v_change := 'the punch was fixed — ' || private.describe_punch(new.kind, new.punched_at) || ' was recorded.';
  elsif tg_op = 'UPDATE' then
    v_actor := coalesce(auth.uid(), new.edited_by);
    v_change := 'the punch was fixed — ' || private.describe_punch(old.kind, old.punched_at)
      || ' was changed to ' || private.describe_punch(new.kind, new.punched_at) || '.';
  else
    v_actor := auth.uid();
    v_change := 'the punch was fixed — ' || private.describe_punch(old.kind, old.punched_at) || ' was removed.';
  end if;

  if tg_op <> 'DELETE' then
    v_new_date := (new.punched_at at time zone 'America/Chicago')::date;
    perform private.resolve_time_exception_acks_for(new.agency_id, new.staff_id, v_new_date - 1, v_new_date + 1, v_actor, v_change);
  end if;
  if tg_op <> 'INSERT' then
    v_old_date := (old.punched_at at time zone 'America/Chicago')::date;
    perform private.resolve_time_exception_acks_for(old.agency_id, old.staff_id, v_old_date - 1, v_old_date + 1, v_actor, v_change);
  end if;
  return null;
end;
$$;
revoke all on function private.resolve_time_exceptions_on_punch() from public;

drop trigger if exists hr_punches_resolve_time_exceptions on public.hr_punches;
create trigger hr_punches_resolve_time_exceptions
after insert or update or delete on public.hr_punches
for each row execute function private.resolve_time_exceptions_on_punch();

-- ----------------------------------------------------------------------------
-- 8. Missed-punch report: routed to the employee's manager as an action item.
--    "Manager" = the exception-queue holders who work AT the report's house
--    (home or house assignment); when nobody at the house holds the queue,
--    the agency-wide holders (PM / HR / administrator) get it instead.
-- ----------------------------------------------------------------------------

create or replace function private.notify_missed_punch_reported()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_staff_name text;
  v_body text;
  v_recipients uuid[];
begin
  select coalesce(nullif(btrim(full_name), ''), 'A staff member') into v_staff_name
  from public.profiles where id = new.staff_id;
  v_body := format('%s reported a missed %s on %s. Reason: %s',
    v_staff_name,
    case when new.claimed_in_at is not null then 'clock-in' else 'clock-out' end,
    to_char(new.work_date, 'Mon DD, YYYY'),
    new.reason);

  select coalesce(array_agg(distinct m.user_id), '{}'::uuid[]) into v_recipients
  from public.memberships m
  where m.agency_id = new.agency_id
    and m.user_id <> new.staff_id
    and (m.expires_on is null or m.expires_on >= v_today)
    and private.user_has_time_exception_capability(new.agency_id, m.user_id)
    and private.user_time_exception_in_scope(new.agency_id, m.user_id, new.site_id, new.staff_id, true);

  if cardinality(v_recipients) = 0 then
    select coalesce(array_agg(distinct m.user_id), '{}'::uuid[]) into v_recipients
    from public.memberships m
    where m.agency_id = new.agency_id
      and m.user_id <> new.staff_id
      and (m.expires_on is null or m.expires_on >= v_today)
      and private.user_has_time_exception_capability(new.agency_id, m.user_id)
      and private.user_time_exception_in_scope(new.agency_id, m.user_id, new.site_id, new.staff_id, false);
  end if;

  insert into public.notifications
    (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select new.agency_id, u, 'hr.missed_punch_reported', 'Missed punch to review', v_body,
    '/hub/exceptions#exceptions-missed-punch', 'hr_missed_punch_report', new.id::text,
    'hr.missed_punch_reported:' || new.id::text || ':' || u::text
  from unnest(v_recipients) as u
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function private.notify_missed_punch_reported() from public;

drop trigger if exists hr_missed_punch_reports_notify on public.hr_missed_punch_reports;
create trigger hr_missed_punch_reports_notify
after insert on public.hr_missed_punch_reports
for each row execute function private.notify_missed_punch_reported();

-- The deny-note rule holds on the table too (the decide policy lets a
-- reviewer write the status directly): a denial without a note is refused.
create or replace function private.guard_missed_punch_denial_note()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and old.status = 'pending' and new.status = 'denied'
     and nullif(btrim(coalesce(new.review_note, '')), '') is null then
    raise exception 'Add a note the employee will see before you deny their report.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_missed_punch_denial_note() from public;

drop trigger if exists hr_missed_punch_reports_denial_note on public.hr_missed_punch_reports;
create trigger hr_missed_punch_reports_denial_note before update on public.hr_missed_punch_reports
for each row execute function private.guard_missed_punch_denial_note();

-- D59 on the report itself: one punch per report, clock-in or clock-out.
-- (The table already refuses a report with neither; the form now files
-- exactly one. Older two-time reports stay valid history — not constrained.)

-- ----------------------------------------------------------------------------
-- 9. Deciding a report: a denial needs a note the employee can read; the
--    employee is told the decision. Body = 20261204150000's definition
--    (gate, scope, own-report rule, one-transaction approve path) plus the
--    note rule and the notification.
-- ----------------------------------------------------------------------------

create or replace function public.decide_missed_punch_report(
  p_report_id uuid, p_approve boolean, p_note text default null
)
returns public.hr_missed_punch_reports
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report public.hr_missed_punch_reports%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_punch_id uuid;
  v_kind text;
  v_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_report from public.hr_missed_punch_reports where id = p_report_id for update;
  if v_report.id is null
     or not private.has_permission(v_report.agency_id, 'hub.review_timecards')
     or not (
       private.hr_team_visible(v_report.agency_id, v_report.site_id)
       or (v_report.site_id is null
           and private.hr_subject_team_visible(v_report.agency_id, v_report.staff_id))
     ) then
    raise exception 'You cannot decide this missed punch.' using errcode = '42501';
  end if;
  if v_report.staff_id = auth.uid() then
    raise exception 'Someone else must decide your own missed punch.' using errcode = 'P0001';
  end if;
  if v_report.status <> 'pending' then
    raise exception 'This report has already been decided.' using errcode = 'P0001';
  end if;
  if not coalesce(p_approve, false) and v_note is null then
    raise exception 'Add a note the employee will see before you deny their report.' using errcode = 'P0001';
  end if;

  if p_approve then
    foreach v_kind in array array['in', 'out'] loop
      v_at := case v_kind when 'in' then v_report.claimed_in_at else v_report.claimed_out_at end;
      continue when v_at is null;
      insert into public.hr_punches
        (agency_id, site_id, staff_id, kind, punched_at, source, verification_method, note, created_by)
      values
        (v_report.agency_id, v_report.site_id, v_report.staff_id, v_kind, v_at, 'correction', 'web',
         concat_ws(': ', 'Missed-punch report approved', v_note), auth.uid())
      returning id into v_punch_id;
      insert into public.hr_punch_corrections
        (punch_id, staff_id, requested_kind, requested_at, reason, status, reviewed_by, reviewed_at, review_note)
      values
        (v_punch_id, v_report.staff_id, v_kind, v_at, v_report.reason, 'approved', auth.uid(), now(), v_note);
    end loop;
  end if;

  update public.hr_missed_punch_reports
  set status = case when p_approve then 'approved' else 'denied' end,
      reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
  where id = p_report_id
  returning * into v_report;

  insert into public.notifications
    (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (
    v_report.agency_id, v_report.staff_id, 'hr.missed_punch_decided',
    case when p_approve then 'Your missed punch was approved' else 'Your missed punch was denied' end,
    case when p_approve
      then format('The missed punch you reported for %s is now on your timecard.%s',
        to_char(v_report.work_date, 'Mon DD, YYYY'),
        case when v_note is null then '' else ' Note: ' || v_note end)
      else format('The missed punch you reported for %s was not added. Your manager wrote: %s',
        to_char(v_report.work_date, 'Mon DD, YYYY'), v_note)
    end,
    '/hub/timecard', 'hr_missed_punch_report', v_report.id::text,
    'hr.missed_punch_decided:' || v_report.id::text
  )
  on conflict do nothing;

  return v_report;
end;
$$;

revoke all on function public.decide_missed_punch_report(uuid, boolean, text) from public, anon;
grant execute on function public.decide_missed_punch_report(uuid, boolean, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 10. Approval awareness: never approve silently over pending critical
--     exceptions. The gate fires BEFORE the existing guard
--     (hr_timecard_approvals_exception_gate sorts before
--     hr_timecard_approvals_guard); the override is logged AFTER.
-- ----------------------------------------------------------------------------

alter table public.hr_timecard_approvals
  add column if not exists exception_override_note text;

create or replace function private.timecard_pending_critical_exceptions(
  p_pay_period_id uuid, p_staff_id uuid
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.hr_pay_periods pp
  cross join lateral private.derive_time_exceptions(pp.agency_id, pp.starts_on, pp.ends_on, p_staff_id) dx
  where pp.id = p_pay_period_id
    and dx.ex_severity = 'critical'
    and not exists (
      select 1 from public.hr_time_exception_acks a
      where a.agency_id = pp.agency_id
        and a.exception_key = dx.ex_key
        and a.resolved_at is null
    );
$$;
revoke all on function private.timecard_pending_critical_exceptions(uuid, uuid) from public, anon;
grant execute on function private.timecard_pending_critical_exceptions(uuid, uuid) to authenticated;

create or replace function private.timecard_write_is_approval(
  p_op text, p_old_status text, p_old_amendment text, p_new_status text, p_new_amendment text
)
returns boolean
language sql
immutable
as $$
  select case
    when p_op = 'INSERT' then p_new_status = 'approved'
    else (p_new_status = 'approved' and p_old_status is distinct from 'approved')
      or (p_old_status = 'approved' and p_new_status = 'approved'
          and p_old_amendment = 'submitted' and p_new_amendment is null)
  end;
$$;

create or replace function private.gate_timecard_exceptions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_approval boolean;
  v_pending integer;
begin
  v_is_approval := private.timecard_write_is_approval(
    tg_op,
    case when tg_op = 'UPDATE' then old.status else null end,
    case when tg_op = 'UPDATE' then old.amendment_status else null end,
    new.status, new.amendment_status);

  if not v_is_approval then
    -- An override note belongs to the approval it was written for. Keep it
    -- while the approved record is unchanged; any other step clears it, so a
    -- later re-approval needs a fresh one.
    if tg_op = 'INSERT' or new.status <> 'approved'
       or new.amendment_status is distinct from old.amendment_status then
      new.exception_override_note := null;
    elsif new.exception_override_note is distinct from old.exception_override_note then
      new.exception_override_note := old.exception_override_note;
    end if;
    return new;
  end if;

  -- Service role, seeds, migrations: not gated.
  if auth.uid() is null then
    return new;
  end if;

  v_pending := private.timecard_pending_critical_exceptions(new.pay_period_id, new.staff_id);
  if v_pending = 0 then
    new.exception_override_note := null;
    return new;
  end if;
  if nullif(btrim(coalesce(new.exception_override_note, '')), '') is null then
    raise exception 'This timecard still has critical time exceptions waiting. Add an override note to approve it anyway.'
      using errcode = 'P0001';
  end if;
  new.exception_override_note := btrim(new.exception_override_note);
  return new;
end;
$$;
revoke all on function private.gate_timecard_exceptions() from public;

drop trigger if exists hr_timecard_approvals_exception_gate on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_exception_gate
before insert or update on public.hr_timecard_approvals
for each row execute function private.gate_timecard_exceptions();

create or replace function private.log_timecard_exception_override()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_starts date;
  v_ends date;
  v_pending integer;
  v_actor_name text;
  v_staff_name text;
begin
  if new.exception_override_note is null or auth.uid() is null then
    return null;
  end if;
  if not private.timecard_write_is_approval(
    tg_op,
    case when tg_op = 'UPDATE' then old.status else null end,
    case when tg_op = 'UPDATE' then old.amendment_status else null end,
    new.status, new.amendment_status) then
    return null;
  end if;
  select pp.agency_id, pp.starts_on, pp.ends_on into v_agency, v_starts, v_ends
  from public.hr_pay_periods pp where pp.id = new.pay_period_id;
  v_pending := private.timecard_pending_critical_exceptions(new.pay_period_id, new.staff_id);
  select coalesce(nullif(btrim(full_name), ''), 'A manager') into v_actor_name from public.profiles where id = auth.uid();
  select coalesce(nullif(btrim(full_name), ''), 'a staff member') into v_staff_name from public.profiles where id = new.staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_agency, auth.uid(), 'timecard.exception_override', 'hr_timecard_approval', new.id,
    format('%s approved the timecard for %s, %s to %s, with %s critical time exception%s still waiting. Override note: %s',
      v_actor_name, v_staff_name, v_starts, v_ends, v_pending,
      case when v_pending = 1 then '' else 's' end, new.exception_override_note),
    jsonb_build_object(
      'staff_id', new.staff_id, 'pay_period_id', new.pay_period_id,
      'pending_critical', v_pending, 'override_note', new.exception_override_note)
  );
  return null;
end;
$$;
revoke all on function private.log_timecard_exception_override() from public;

drop trigger if exists hr_timecard_approvals_exception_override_log on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_exception_override_log
after insert or update on public.hr_timecard_approvals
for each row execute function private.log_timecard_exception_override();

-- ----------------------------------------------------------------------------
-- 11. The per-person grant path carries timeclock.manage_exceptions. Bodies
--     are the 20261218180000_d62_intake_drafts.sql definitions (latest on
--     main: PCSP pipeline + T425 + T454 + D64 payroll + D64 ripple time
--     clock + D62 intake keys) with the one key added to each grantable-key
--     list (and its label); nothing else changes. Any later migration that
--     re-creates these three functions must carry this key.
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
       'timeclock.manage_exceptions']) then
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
        'timeclock.manage_exceptions'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: a timeclock.manage_exceptions grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works.
drop policy if exists hr_staff_permission_grants_exceptions_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_exceptions_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> 'timeclock.manage_exceptions');

drop policy if exists hr_staff_permission_grants_exceptions_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_exceptions_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> 'timeclock.manage_exceptions')
with check (permission_key <> 'timeclock.manage_exceptions');

drop policy if exists hr_staff_permission_grants_exceptions_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_exceptions_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> 'timeclock.manage_exceptions');

-- ----------------------------------------------------------------------------
-- 12. Fail-closed family-viewer guard on the new table (20261206220000).
-- ----------------------------------------------------------------------------
select private.apply_viewer_guard_all();

commit;
