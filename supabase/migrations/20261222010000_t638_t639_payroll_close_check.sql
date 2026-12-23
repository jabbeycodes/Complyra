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
--      (close_override_note, write-only: read once and cleared). The app also
--      sends the list the person was shown (close_reviewed_blockers,
--      write-only): when it no longer matches, the write is refused, so a
--      reason is never stored against items nobody read. The reason, who,
--      when and the blockers it covered are stored in
--      hr_pay_period_close_overrides and written to the Activity log.
--      Locking a period that hasn't started is refused outright (there is
--      nothing to lock).
--
--      The decision has its own table because every agency member can read a
--      pay period (My Timecard needs its dates), and the blockers name other
--      staff and what is wrong with their pay. Only someone who may run the
--      check may read it.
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
  add column if not exists close_reviewed_blockers text[];

comment on column public.hr_pay_periods.pay_date is
  'T639: the day staff are paid for this period (optional; on or after ends_on).';
comment on column public.hr_pay_periods.close_override_note is
  'T638: write-only. The reason for locking or exporting with blockers; the guard reads it once and clears it.';
comment on column public.hr_pay_periods.close_reviewed_blockers is
  'T638: write-only. The blockers the person was shown; a mismatch refuses the lock or export. Always cleared.';

create table if not exists public.hr_pay_period_close_overrides (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  pay_period_id uuid not null references public.hr_pay_periods (id) on delete cascade,
  stage text not null check (stage in ('lock', 'export')),
  reason text not null,
  blockers text[] not null,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz not null default now(),
  -- Set when the period is reopened, or locked / exported again: the row no
  -- longer describes how the period stands now. Rows are never deleted.
  superseded_at timestamptz
);

comment on table public.hr_pay_period_close_overrides is
  'T638: each time a pay period was locked or exported past unfinished items: the reason, who, when and the items. Written by the close gate only; read only by people who may lock, export or approve payroll.';

create index if not exists hr_pay_period_close_overrides_period_idx
  on public.hr_pay_period_close_overrides (pay_period_id);
create index if not exists hr_pay_period_close_overrides_agency_idx
  on public.hr_pay_period_close_overrides (agency_id);

alter table public.hr_pay_period_close_overrides enable row level security;
alter table public.hr_pay_period_close_overrides force row level security;
select private.apply_viewer_guard('public.hr_pay_period_close_overrides');

-- Read only, and there is no write policy: the gate (security definer) is the
-- only writer.
revoke all on public.hr_pay_period_close_overrides from anon, authenticated;
grant select on public.hr_pay_period_close_overrides to authenticated;

drop policy if exists hr_pay_period_close_overrides_select on public.hr_pay_period_close_overrides;
create policy hr_pay_period_close_overrides_select on public.hr_pay_period_close_overrides
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (
    (select private.has_permission(agency_id, 'payroll.lock_period'))
    or (select private.has_permission(agency_id, 'payroll.export'))
    or (select private.has_permission(agency_id, 'hub.approve_payroll'))
  )
);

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
      -- The very next clock-in or clock-out, however many days later: a missed
      -- clock-out can pair with one long after the period.
      select hp.staff_id, hp.punched_at, nx.kind as next_kind, nx.punched_at as next_at
      from public.hr_punches hp
      cross join lateral (
        select n.kind, n.punched_at
        from public.hr_punches n
        where n.agency_id = hp.agency_id
          and n.staff_id = hp.staff_id
          and n.kind in ('in', 'out')
          and n.punched_at >= hp.punched_at
          and (n.punched_at, n.id) > (hp.punched_at, hp.id)
        order by n.punched_at, n.id
        limit 1
      ) nx
      where hp.agency_id = pp.agency_id
        and hp.kind = 'in'
        and hp.punched_at >= v_from and hp.punched_at < v_to
    ) x
    join public.profiles pr on pr.id = x.staff_id
    where x.next_kind = 'out'
      -- Whole minutes, as the timecard and the message count them: 16 h and
      -- 20 seconds reads "16.00 h", so it is not over 16 hours.
      and round(extract(epoch from (x.next_at - x.punched_at)) / 60.0) > 960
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
-- 2. The close gate. Three BEFORE triggers run in name order:
--      hr_pay_periods_guard               (D64) the transition and permission
--      hr_pay_periods_guard_close_check   the blockers and the reason
--      hr_pay_periods_guard_close_fields  a new period starts open, pay date,
--                                         write-only inputs cleared
--
--    The check fires on UPDATE OF status: only a request that sets the status
--    is a lock or an export. Exporting an exported period again sets it too
--    (D64 stamps and logs that as a new export), so a second file past
--    unfinished items needs its own reason; any other write to an exported
--    period is not an export and is left alone.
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
  v_actor text;
begin
  if auth.uid() is null then
    return new;
  end if;

  -- A reopen ends the last close decision (its row and the Activity log stay).
  if new.status = 'open' and old.status in ('locked', 'exported') then
    update public.hr_pay_period_close_overrides
    set superseded_at = now()
    where pay_period_id = new.id and superseded_at is null;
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

  if cardinality(v_blockers) > 0 then
    if v_note is null then
      raise exception '% Say why you are going ahead anyway, or fix these first: %',
        case v_stage when 'lock' then 'This pay period isn''t ready to lock.' else 'This pay period isn''t ready to export.' end,
        array_to_string(v_blockers, ' ')
        using errcode = 'P0001';
    end if;
    if length(v_note) > 1000 then
      raise exception 'Keep the reason under 1,000 characters.' using errcode = 'P0001';
    end if;
    if new.close_reviewed_blockers is not null and new.close_reviewed_blockers is distinct from v_blockers then
      raise exception 'Something in this pay period changed while you were looking. Read the list again, then decide.'
        using errcode = 'P0001';
    end if;
  end if;

  update public.hr_pay_period_close_overrides
  set superseded_at = now()
  where pay_period_id = new.id and stage = v_stage and superseded_at is null;

  if cardinality(v_blockers) = 0 then
    return new;
  end if;

  -- The reason is written here, not in an AFTER trigger, because the typed
  -- note is cleared before the row is stored. A later refusal rolls it back.
  insert into public.hr_pay_period_close_overrides (agency_id, pay_period_id, stage, reason, blockers, decided_by)
  values (new.agency_id, new.id, v_stage, v_note, v_blockers, auth.uid());

  -- Activity log. Server-written only (payroll_period_audit_server_only
  -- already restricts 'payroll.period%').
  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, auth.uid(), 'payroll.period_close_override', 'hr_pay_period', new.id,
    format('%s %s the pay period %s to %s with %s unfinished item(s). Reason: %s',
      coalesce(v_actor, 'Someone'), case v_stage when 'lock' then 'locked' else 'exported' end,
      new.starts_on, new.ends_on, cardinality(v_blockers), v_note),
    jsonb_build_object('stage', v_stage, 'reason', v_note,
      'blockers', to_jsonb(v_blockers), 'actor_name', v_actor));
  return new;
end;
$$;

revoke all on function private.guard_hr_pay_period_close() from public;

drop trigger if exists hr_pay_periods_guard_close_check on public.hr_pay_periods;
create trigger hr_pay_periods_guard_close_check
before update of status on public.hr_pay_periods
for each row execute function private.guard_hr_pay_period_close();

create or replace function private.guard_hr_pay_period_close_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- The inputs are never stored as sent.
  new.close_override_note := null;
  new.close_reviewed_blockers := null;

  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- D64 refuses this too. Checked here as well, so a period can never be
    -- created already locked or exported, past the check above.
    if new.status is distinct from 'open' then
      raise exception 'A new pay period starts open.' using errcode = 'P0001';
    end if;
  elsif new.pay_date is distinct from old.pay_date then
    if not private.has_permission(new.agency_id, 'payroll.create_period') then
      raise exception 'You don''t have permission to change the pay date.' using errcode = '42501';
    end if;
    if old.status <> 'open' then
      raise exception 'Only an open pay period''s pay date can change. Reopen it first.' using errcode = 'P0001';
    end if;
  else
    return new;
  end if;

  if new.pay_date < new.ends_on then
    raise exception 'The pay date can''t be before the period''s last day.' using errcode = 'P0001';
  end if;
  if new.pay_date > new.ends_on + 31 then
    raise exception 'Pick a pay date within 31 days of the period''s last day.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_hr_pay_period_close_fields() from public;

drop trigger if exists hr_pay_periods_guard_close_fields on public.hr_pay_periods;
create trigger hr_pay_periods_guard_close_fields
before insert or update on public.hr_pay_periods
for each row execute function private.guard_hr_pay_period_close_fields();
