-- ============================================================================
-- H-C1 (2026-12-06): remote clock-in failed on every attempt with
--   null value in column "created_by" of relation "hr_punches" violates
--   not-null constraint
-- hr_punches.created_by is NOT NULL with no default (20260916120000), and the
-- hub/phone clock-in and clock-out inserts never sent it. The kiosk RPC and
-- the missed-punch decision already set it.
--
-- 1. Every punch insert gets created_by from the database, so no client path
--    can leave it out again or claim someone else wrote the punch.
-- 2. Managers add a punch for a staff member, or edit one, through audited
--    functions: who and when are stamped on the punch, the change goes in the
--    correction ledger with the original time, and an audit event is kept.
-- 3. A punch past the last pay period opens the next period(s) on the same
--    cadence, so the punch always lands on a timecard.
--
-- Idempotent: columns use "if not exists"; functions are "create or replace";
-- triggers are dropped before they are created.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Who wrote the punch, and who last changed it.
-- ----------------------------------------------------------------------------

alter table public.hr_punches
  add column if not exists edited_by uuid references public.profiles (id),
  add column if not exists edited_at timestamptz;

comment on column public.hr_punches.created_by is
  'Who recorded the punch. Set by the database: the signed-in person, or the staff member for a PIN-verified kiosk punch.';
comment on column public.hr_punches.edited_by is
  'Who last changed this punch after it was recorded (manager edit or approved correction).';
comment on column public.hr_punches.edited_at is
  'When this punch was last changed after it was recorded.';

create or replace function private.stamp_hr_punch_actor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.verification_method = 'kiosk_pin' then
      -- The kiosk verified the staff member's PIN: they recorded it, even when
      -- the kiosk laptop happens to have someone signed in.
      new.created_by := coalesce(new.created_by, new.staff_id);
    elsif auth.uid() is not null then
      -- The signed-in person, never a value the client sent.
      new.created_by := auth.uid();
    else
      -- Service role and seeds: keep what was sent, else the staff member.
      new.created_by := coalesce(new.created_by, new.staff_id);
    end if;
    new.edited_by := null;
    new.edited_at := null;
    return new;
  end if;

  -- UPDATE: the original author never changes; a real change is stamped.
  new.created_by := old.created_by;
  if (new.kind, new.punched_at, new.staff_id, new.site_id)
     is distinct from (old.kind, old.punched_at, old.staff_id, old.site_id) then
    new.edited_by := coalesce(auth.uid(), new.edited_by);
    new.edited_at := now();
  else
    new.edited_by := old.edited_by;
    new.edited_at := old.edited_at;
  end if;
  return new;
end;
$$;

revoke all on function private.stamp_hr_punch_actor() from public;

drop trigger if exists hr_punches_stamp_actor on public.hr_punches;
create trigger hr_punches_stamp_actor before insert or update on public.hr_punches
for each row execute function private.stamp_hr_punch_actor();

-- ----------------------------------------------------------------------------
-- 2. Manager add-punch and punch-edit.
-- ----------------------------------------------------------------------------

create or replace function private.assert_manager_punch_input(
  p_kind text, p_punched_at timestamptz, p_reason text
)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_kind is null or p_kind not in ('in', 'out', 'break_in', 'break_out') then
    raise exception 'Pick clock in, clock out, break start, or break end.' using errcode = 'P0001';
  end if;
  if p_punched_at is null then
    raise exception 'Pick the punch time.' using errcode = 'P0001';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Add a reason.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function private.assert_manager_punch_input(text, timestamptz, text) from public;

create or replace function public.add_punch_for_staff(
  p_staff_id uuid,
  p_kind text,
  p_punched_at timestamptz,
  p_reason text,
  p_site_id uuid default null
)
returns public.hr_punches
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
  v_punch public.hr_punches%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  perform private.assert_manager_punch_input(p_kind, p_punched_at, p_reason);
  if p_punched_at > now() + interval '1 minute' then
    raise exception 'A punch cannot be in the future.' using errcode = 'P0001';
  end if;

  if p_staff_id = auth.uid() then
    raise exception 'Someone else must add your own time.' using errcode = 'P0001';
  end if;
  select home_agency_id into v_agency_id from public.profiles where id = p_staff_id;
  -- The same test as private.can_review_punch, for a punch not yet written.
  if v_agency_id is null
     or not private.has_agency(v_agency_id)
     or not private.has_permission(v_agency_id, 'hub.review_timecards')
     or not (
       private.hr_team_visible(v_agency_id, p_site_id)
       or (p_site_id is null and private.hr_subject_team_visible(v_agency_id, p_staff_id))
     ) then
    raise exception 'You cannot add punches for this person.' using errcode = '42501';
  end if;

  -- The punch guard still applies: locked or approved time is refused.
  insert into public.hr_punches
    (agency_id, site_id, staff_id, kind, punched_at, source, verification_method, note)
  values
    (v_agency_id, p_site_id, p_staff_id, p_kind, p_punched_at, 'manager', 'web',
     concat('Added by manager: ', v_reason))
  returning * into v_punch;

  insert into public.hr_punch_corrections
    (punch_id, staff_id, requested_kind, requested_at, reason, status,
     reviewed_by, reviewed_at, review_note)
  values
    (v_punch.id, p_staff_id,
     case when p_kind in ('in', 'out') then p_kind end, p_punched_at, v_reason, 'approved',
     auth.uid(), now(), 'Punch added by a manager.');

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'timeclock.punch_added', 'hr_punch', v_punch.id,
    format('%s punch added at %s: %s', p_kind, p_punched_at, v_reason),
    jsonb_build_object('staff_id', p_staff_id, 'kind', p_kind, 'punched_at', p_punched_at));

  return v_punch;
end;
$$;

revoke all on function public.add_punch_for_staff(uuid, text, timestamptz, text, uuid) from public, anon;
grant execute on function public.add_punch_for_staff(uuid, text, timestamptz, text, uuid) to authenticated;

create or replace function public.edit_punch(
  p_punch_id uuid,
  p_kind text,
  p_punched_at timestamptz,
  p_reason text
)
returns public.hr_punches
language plpgsql
security definer
set search_path = public
as $$
declare
  v_punch public.hr_punches%rowtype;
  v_correction_id uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  perform private.assert_manager_punch_input(p_kind, p_punched_at, p_reason);
  if p_punched_at > now() + interval '1 minute' then
    raise exception 'A punch cannot be in the future.' using errcode = 'P0001';
  end if;

  select * into v_punch from public.hr_punches where id = p_punch_id;
  if v_punch.id is null or not private.can_review_punch(v_punch) then
    raise exception 'You cannot edit this punch.' using errcode = '42501';
  end if;
  if v_punch.staff_id = auth.uid() then
    raise exception 'Someone else must change your own time.' using errcode = 'P0001';
  end if;

  if v_punch.kind in ('in', 'out') and p_kind in ('in', 'out') then
    -- In/out punches go through the correction ledger: approving it records
    -- the original kind and time, then changes the punch (apply trigger).
    insert into public.hr_punch_corrections (punch_id, staff_id, requested_kind, requested_at, reason)
    values (v_punch.id, v_punch.staff_id, p_kind, p_punched_at, v_reason)
    returning id into v_correction_id;
    update public.hr_punch_corrections
    set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
        review_note = 'Edited by a manager.'
    where id = v_correction_id;
  else
    insert into public.hr_punch_corrections
      (punch_id, staff_id, requested_kind, requested_at, reason, status,
       reviewed_by, reviewed_at, review_note, original_kind, original_at)
    values
      (v_punch.id, v_punch.staff_id, case when p_kind in ('in', 'out') then p_kind end,
       p_punched_at, v_reason, 'approved', auth.uid(), now(), 'Edited by a manager.',
       v_punch.kind, v_punch.punched_at);
    update public.hr_punches set kind = p_kind, punched_at = p_punched_at where id = v_punch.id;
  end if;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_punch.agency_id, auth.uid(), 'timeclock.punch_edited', 'hr_punch', v_punch.id,
    format('%s %s changed to %s %s: %s', v_punch.kind, v_punch.punched_at, p_kind, p_punched_at, v_reason),
    jsonb_build_object('staff_id', v_punch.staff_id,
      'from', jsonb_build_object('kind', v_punch.kind, 'punched_at', v_punch.punched_at),
      'to', jsonb_build_object('kind', p_kind, 'punched_at', p_punched_at)));

  select * into v_punch from public.hr_punches where id = p_punch_id;
  return v_punch;
end;
$$;

revoke all on function public.edit_punch(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.edit_punch(uuid, text, timestamptz, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Pay-period roll-forward.
--
-- When a punch's Central date is after the agency's last pay period, open the
-- next period(s) at the same length as the last one until the date is
-- covered. Only forward from the last period: an agency with no periods has
-- not set up payroll, and a date before or between periods is left for a
-- payroll reviewer. Never blocks the punch: worked time always saves.
-- ----------------------------------------------------------------------------

create or replace function private.roll_hr_pay_period_forward(p_agency_id uuid, p_day date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last public.hr_pay_periods%rowtype;
  v_len integer;
  v_start date;
  v_new_id uuid;
begin
  if p_agency_id is null or p_day is null then
    return;
  end if;
  -- One roll per agency at a time, so two punches cannot open the same period.
  perform pg_advisory_xact_lock(hashtextextended('hr_pay_period_roll:' || p_agency_id::text, 0));

  select * into v_last from public.hr_pay_periods
  where agency_id = p_agency_id
  order by ends_on desc, starts_on desc
  limit 1;
  if v_last.id is null or p_day <= v_last.ends_on then
    return;
  end if;

  v_len := (v_last.ends_on - v_last.starts_on) + 1;
  -- A punch years ahead is a bad clock, not a payroll calendar: at most a
  -- year of periods, else leave it for a reviewer.
  if (p_day - v_last.ends_on) > 366 then
    return;
  end if;

  v_start := v_last.ends_on + 1;
  while v_start <= p_day loop
    insert into public.hr_pay_periods (agency_id, starts_on, ends_on, status)
    values (p_agency_id, v_start, v_start + v_len - 1, 'open')
    returning id into v_new_id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (p_agency_id, auth.uid(), 'payroll.period_auto_created', 'hr_pay_period', v_new_id,
      format('%s to %s opened for a punch on %s', v_start, v_start + v_len - 1, p_day));
    v_start := v_start + v_len;
  end loop;
end;
$$;

revoke all on function private.roll_hr_pay_period_forward(uuid, date) from public;

create or replace function private.hr_punch_roll_pay_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform private.roll_hr_pay_period_forward(
      new.agency_id, (new.punched_at at time zone 'America/Chicago')::date);
  exception when others then
    raise warning 'Pay period roll-forward skipped for agency %: %', new.agency_id, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function private.hr_punch_roll_pay_period() from public;

drop trigger if exists hr_punches_roll_pay_period on public.hr_punches;
create trigger hr_punches_roll_pay_period after insert or update of punched_at on public.hr_punches
for each row execute function private.hr_punch_roll_pay_period();
