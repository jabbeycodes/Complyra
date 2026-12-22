-- ============================================================================
-- Payroll close check (partner findings T638 / T639 / T640 / T641, payroll
-- journey 2026-12-21).
--
-- T638  "Lock period" locked straight away, and "Export CSV" downloaded and
--       marked the period exported, with no check and no confirmation. The
--       period still held a submitted, unapproved timecard and a timecard
--       that changed after approval (approved 0.42 h, 63.77 h now).
--
-- What this adds:
--
--   1. private.pay_period_close_blockers(period, stage) lists, in plain
--      words, everything still unfinished in a pay period:
--        overlap            another pay period covers some of the same days
--        not_ended          (lock only) the period hasn't ended yet
--        submitted          a timecard is submitted but not approved
--        changes_requested  a timecard was sent back and isn't approved
--        not_submitted      someone has time in the period but no timecard
--        changed            a timecard changed after it was approved
--        long_span          one clock-in to clock-out ran over 16 hours
--                           (the longest shift the product accepts) — a
--                           missed clock-out that got paired the next time
--        blank_rate         approved hours at a house with no pay rate on
--                           file, so they export with a blank rate
--      public.pay_period_close_check(period, stage) returns the same list to
--      a person who may lock or export, so the app shows exactly what the
--      database will check.
--
--   2. Lock (open → locked) and export (→ exported) are refused while any
--      blocker stands, UNLESS the request carries an override reason
--      (close_override_note, write-only: read once and cleared). The reason,
--      who, when and the blockers it covered are stored on the period and
--      written to the Activity log. Locking a period that hasn't started is
--      refused outright (there is nothing to lock).
--
--      Why override-with-reason and not a hard block: payroll has a deadline.
--      Unapproved time is never exported (only approved timecards are), and
--      a changed card exports its approved hours, so the file is never wrong
--      about what it contains — the risk is a person going unpaid or paid at
--      the wrong rate. Payroll vendors (ADP end-of-period checks, UKG pay
--      period close, Toast payroll preview, When I Work close-and-export)
--      gate close on an exceptions review, and the person running payroll
--      decides. So the checklist is shown first, every item must be read,
--      and going ahead anyway is a recorded decision with a reason.
--
--   3. T639: an optional pay date on a pay period (on or after the period's
--      last day, within 31 days of it), set when the period is created or
--      while it is open, by someone who creates pay periods.
--
-- A request with no signed-in user (service role, seeds, the roll-forward)
-- is not restricted. Idempotent: add-column-if-not-exists, create or
-- replace, drop-if-exists. Apply by hand on hosted after merge, then record
-- the version in supabase_migrations.schema_migrations.
-- ============================================================================

alter table public.hr_pay_periods
  add column if not exists pay_date date,
  add column if not exists close_override_note text,
  add column if not exists lock_override_reason text,
  add column if not exists lock_override_by uuid references public.profiles (id),
  add column if not exists lock_override_at timestamptz,
  add column if not exists lock_override_blockers text[],
  add column if not exists export_override_reason text,
  add column if not exists export_override_by uuid references public.profiles (id),
  add column if not exists export_override_at timestamptz,
  add column if not exists export_override_blockers text[];

comment on column public.hr_pay_periods.pay_date is
  'T639: the day staff are paid for this period (optional; on or after ends_on).';
comment on column public.hr_pay_periods.close_override_note is
  'T638: write-only. The reason for locking or exporting with blockers; the guard reads it once and clears it.';

-- ----------------------------------------------------------------------------
-- 1. The blockers.
-- ----------------------------------------------------------------------------

create or replace function private.payroll_hours_text(p_minutes integer)
returns text
language sql
immutable
set search_path = public
as $$
  select to_char(coalesce(p_minutes, 0) / 60.0, 'FM999990.00') || ' h';
$$;

revoke all on function private.payroll_hours_text(integer) from public;

create or replace function private.pay_period_close_blockers(p_period_id uuid, p_stage text)
returns table (code text, staff_id uuid, message text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  pp public.hr_pay_periods%rowtype;
  v_from timestamptz;
  v_to timestamptz;
begin
  select * into pp from public.hr_pay_periods where id = p_period_id;
  if pp.id is null then
    return;
  end if;
  -- The period's instants on the agency clock (America/Chicago, as every HR rule).
  v_from := (pp.starts_on::timestamp at time zone 'America/Chicago');
  v_to := ((pp.ends_on + 1)::timestamp at time zone 'America/Chicago');

  -- Another period covering some of the same days.
  return query
    select 'overlap'::text, null::uuid,
      format('This period overlaps the pay period %s. Hours on the days they share could be paid twice.',
        private.describe_pay_period(o.starts_on, o.ends_on, o.status))
    from public.hr_pay_periods o
    where o.agency_id = pp.agency_id
      and o.id <> pp.id
      and o.starts_on <= pp.ends_on
      and o.ends_on >= pp.starts_on
    order by o.starts_on, o.id;

  if p_stage = 'lock' and pp.ends_on >= private.hr_agency_today() then
    return query select 'not_ended'::text, null::uuid,
      format('This period hasn''t ended yet (it ends %s). Locking it now stops anyone adding time for the rest of it.',
        to_char(pp.ends_on, 'FMMon FMDD, YYYY'));
  end if;

  -- Timecards that are not approved.
  return query
    select case a.status when 'submitted' then 'submitted' else 'changes_requested' end,
      a.staff_id,
      case a.status
        when 'submitted' then format('%s''s timecard is submitted but not approved. Unapproved hours are left out of the export.', pr.full_name)
        else format('%s''s timecard was sent back for changes and isn''t approved. Its hours are left out of the export.', pr.full_name)
      end
    from public.hr_timecard_approvals a
    join public.profiles pr on pr.id = a.staff_id
    where a.pay_period_id = pp.id
      and a.status in ('submitted', 'changes_requested')
    order by pr.full_name, a.staff_id;

  -- Time in the period with no timecard submitted.
  return query
    select 'not_submitted'::text, s.staff_id,
      format('%s has time in this period but hasn''t submitted a timecard. Those hours are left out of the export.', pr.full_name)
    from (
      select distinct hp.staff_id
      from public.hr_punches hp
      where hp.agency_id = pp.agency_id
        and hp.kind in ('in', 'out')
        and hp.punched_at >= v_from and hp.punched_at < v_to
    ) s
    join public.profiles pr on pr.id = s.staff_id
    where not exists (
      select 1 from public.hr_timecard_approvals a
      where a.pay_period_id = pp.id and a.staff_id = s.staff_id
        and a.status in ('submitted', 'changes_requested', 'approved')
    )
    order by pr.full_name, s.staff_id;

  -- Approved, then changed.
  return query
    select 'changed'::text, a.staff_id,
      case when a.approved_minutes is null
        then format('%s''s timecard changed after it was approved. The export pays the approved hours, not the changes.', pr.full_name)
        else format('%s''s timecard changed after it was approved. The export pays the %s that were approved, not the changes.',
          pr.full_name, private.payroll_hours_text(a.approved_minutes))
      end
    from public.hr_timecard_approvals a
    join public.profiles pr on pr.id = a.staff_id
    where a.pay_period_id = pp.id
      and a.status = 'approved'
      and a.amendment_status is not null
    order by pr.full_name, a.staff_id;

  -- One clock-in to clock-out over 16 hours, clocked in during the period.
  return query
    select 'long_span'::text, x.staff_id,
      format('%s was clocked in for %s straight from %s. Check for a missed clock-out before paying it.',
        pr.full_name,
        private.payroll_hours_text(round(extract(epoch from (x.next_at - x.punched_at)) / 60.0)::integer),
        to_char(x.punched_at at time zone 'America/Chicago', 'FMMon FMDD, FMHH12:MI AM'))
    from (
      select hp.staff_id, hp.kind, hp.punched_at,
        lead(hp.kind) over w as next_kind,
        lead(hp.punched_at) over w as next_at
      from public.hr_punches hp
      where hp.agency_id = pp.agency_id
        and hp.kind in ('in', 'out')
        and hp.punched_at >= v_from - interval '1 day'
        and hp.punched_at < v_to + interval '7 days'
      window w as (partition by hp.staff_id order by hp.punched_at, hp.id)
    ) x
    join public.profiles pr on pr.id = x.staff_id
    where x.kind = 'in'
      and x.next_kind = 'out'
      and x.punched_at >= v_from and x.punched_at < v_to
      and x.next_at - x.punched_at > interval '16 hours'
    order by pr.full_name, x.punched_at;

  -- Approved hours at a house with no pay rate on file.
  return query
    select 'blank_rate'::text, r.staff_id,
      case when r.site_id is null
        then format('%s has approved hours with no house recorded, so they export with a blank pay rate.', r.full_name)
        else format('%s has approved hours at %s with no pay rate on file. Those hours export with a blank pay rate.', r.full_name, r.site_name)
      end
    from (
      select distinct a.staff_id, pr.full_name, hp.site_id, st.name as site_name
      from public.hr_timecard_approvals a
      join public.profiles pr on pr.id = a.staff_id
      join public.hr_punches hp
        on hp.id = any (coalesce(a.approved_punch_ids, '{}'::uuid[]))
       and hp.kind = 'in'
      left join public.sites st on st.id = hp.site_id
      where a.pay_period_id = pp.id
        and a.status = 'approved'
        and coalesce(a.approved_minutes, 1) > 0
        and not exists (
          select 1 from public.hr_staff_site_pay_rates rt
          where rt.agency_id = pp.agency_id
            and rt.staff_id = a.staff_id
            and rt.site_id = hp.site_id
        )
    ) r
    order by r.full_name, r.site_name nulls first;
end;
$$;

revoke all on function private.pay_period_close_blockers(uuid, text) from public, anon, authenticated;

-- What the app shows before locking or exporting. Only for someone who may
-- lock or export (or see the Payroll tab) in the period's agency.
create or replace function public.pay_period_close_check(p_period_id uuid, p_stage text)
returns table (code text, staff_id uuid, message text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency uuid;
begin
  if p_stage not in ('lock', 'export') then
    raise exception 'Unknown check.' using errcode = '22023';
  end if;
  select agency_id into v_agency from public.hr_pay_periods where id = p_period_id;
  if v_agency is null
     or not private.has_agency(v_agency)
     or not (
       private.has_permission(v_agency, 'payroll.lock_period')
       or private.has_permission(v_agency, 'payroll.export')
       or private.has_permission(v_agency, 'hub.approve_payroll')
     ) then
    raise exception 'You don''t have permission to check this pay period.' using errcode = '42501';
  end if;
  return query select * from private.pay_period_close_blockers(p_period_id, p_stage);
end;
$$;

revoke all on function public.pay_period_close_check(uuid, text) from public, anon;
grant execute on function public.pay_period_close_check(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. The close gate. Fires after private.guard_hr_pay_period (trigger name
--    order: hr_pay_periods_guard < hr_pay_periods_guard_close_check), so the
--    transition and the permission are already decided when it runs.
-- ----------------------------------------------------------------------------

create or replace function private.guard_hr_pay_period_close()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := nullif(btrim(coalesce(new.close_override_note, '')), '');
  v_stage text;
  v_blockers text[];
begin
  -- The input is never stored as typed.
  new.close_override_note := null;

  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.lock_override_reason := null;
    new.lock_override_by := null;
    new.lock_override_at := null;
    new.lock_override_blockers := null;
    new.export_override_reason := null;
    new.export_override_by := null;
    new.export_override_at := null;
    new.export_override_blockers := null;
    if new.pay_date is not null then
      if new.pay_date < new.ends_on then
        raise exception 'The pay date can''t be before the period''s last day.' using errcode = 'P0001';
      end if;
      if new.pay_date > new.ends_on + 31 then
        raise exception 'Pick a pay date within 31 days of the period''s last day.' using errcode = 'P0001';
      end if;
    end if;
    return new;
  end if;

  -- Stored override details are the server's alone.
  new.lock_override_reason := old.lock_override_reason;
  new.lock_override_by := old.lock_override_by;
  new.lock_override_at := old.lock_override_at;
  new.lock_override_blockers := old.lock_override_blockers;
  new.export_override_reason := old.export_override_reason;
  new.export_override_by := old.export_override_by;
  new.export_override_at := old.export_override_at;
  new.export_override_blockers := old.export_override_blockers;

  if new.pay_date is distinct from old.pay_date then
    if not private.has_permission(new.agency_id, 'payroll.create_period') then
      raise exception 'You don''t have permission to change the pay date.' using errcode = '42501';
    end if;
    if old.status <> 'open' then
      raise exception 'Only an open pay period''s pay date can change. Reopen it first.' using errcode = 'P0001';
    end if;
    if new.pay_date is not null and new.pay_date < new.ends_on then
      raise exception 'The pay date can''t be before the period''s last day.' using errcode = 'P0001';
    end if;
    if new.pay_date is not null and new.pay_date > new.ends_on + 31 then
      raise exception 'Pick a pay date within 31 days of the period''s last day.' using errcode = 'P0001';
    end if;
  end if;

  -- A reopen clears the last close decision (the Activity log keeps it).
  if new.status = 'open' and old.status in ('locked', 'exported') then
    new.lock_override_reason := null;
    new.lock_override_by := null;
    new.lock_override_at := null;
    new.lock_override_blockers := null;
    new.export_override_reason := null;
    new.export_override_by := null;
    new.export_override_at := null;
    new.export_override_blockers := null;
    return new;
  end if;

  if new.status = 'locked' and old.status = 'open' then
    v_stage := 'lock';
    if new.starts_on > private.hr_agency_today() then
      raise exception 'This period hasn''t started yet, so there is nothing to lock.' using errcode = 'P0001';
    end if;
  elsif new.status = 'exported' then
    v_stage := 'export';
  else
    return new;
  end if;

  v_blockers := array(select x.message from private.pay_period_close_blockers(new.id, v_stage) x);

  if coalesce(array_length(v_blockers, 1), 0) = 0 then
    return new;
  end if;

  if v_note is null then
    raise exception '% Say why you are going ahead anyway, or fix these first: %',
      case v_stage when 'lock' then 'This pay period isn''t ready to lock.' else 'This pay period isn''t ready to export.' end,
      array_to_string(v_blockers, ' ')
      using errcode = 'P0001';
  end if;
  if length(v_note) > 1000 then
    raise exception 'Keep the reason under 1,000 characters.' using errcode = 'P0001';
  end if;

  if v_stage = 'lock' then
    new.lock_override_reason := v_note;
    new.lock_override_by := auth.uid();
    new.lock_override_at := now();
    new.lock_override_blockers := v_blockers;
  else
    new.export_override_reason := v_note;
    new.export_override_by := auth.uid();
    new.export_override_at := now();
    new.export_override_blockers := v_blockers;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_hr_pay_period_close() from public;

drop trigger if exists hr_pay_periods_guard_close_check on public.hr_pay_periods;
create trigger hr_pay_periods_guard_close_check
before insert or update on public.hr_pay_periods
for each row execute function private.guard_hr_pay_period_close();

-- ----------------------------------------------------------------------------
-- 3. Activity log: a lock or export that went ahead past blockers names the
--    reason and every blocker it covered. Server-written only
--    (payroll_period_audit_server_only already restricts 'payroll.period%').
-- ----------------------------------------------------------------------------

create or replace function private.audit_hr_pay_period_close_override()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text;
  v_range text := format('%s to %s', new.starts_on, new.ends_on);
begin
  if new.lock_override_at is distinct from old.lock_override_at and new.lock_override_at is not null then
    select full_name into v_actor from public.profiles where id = new.lock_override_by;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, new.lock_override_by, 'payroll.period_close_override', 'hr_pay_period', new.id,
      format('%s locked the pay period %s with %s unfinished item(s). Reason: %s',
        coalesce(v_actor, 'Someone'), v_range, coalesce(array_length(new.lock_override_blockers, 1), 0), new.lock_override_reason),
      jsonb_build_object('stage', 'lock', 'reason', new.lock_override_reason,
        'blockers', to_jsonb(new.lock_override_blockers), 'actor_name', v_actor));
  end if;
  if new.export_override_at is distinct from old.export_override_at and new.export_override_at is not null then
    select full_name into v_actor from public.profiles where id = new.export_override_by;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, new.export_override_by, 'payroll.period_close_override', 'hr_pay_period', new.id,
      format('%s exported the pay period %s with %s unfinished item(s). Reason: %s',
        coalesce(v_actor, 'Someone'), v_range, coalesce(array_length(new.export_override_blockers, 1), 0), new.export_override_reason),
      jsonb_build_object('stage', 'export', 'reason', new.export_override_reason,
        'blockers', to_jsonb(new.export_override_blockers), 'actor_name', v_actor));
  end if;
  return new;
end;
$$;

revoke all on function private.audit_hr_pay_period_close_override() from public;

drop trigger if exists hr_pay_periods_audit_close_override on public.hr_pay_periods;
create trigger hr_pay_periods_audit_close_override
after update on public.hr_pay_periods
for each row execute function private.audit_hr_pay_period_close_override();
