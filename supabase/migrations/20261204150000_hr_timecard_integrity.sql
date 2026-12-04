-- ============================================================================
-- HR Phase 0 (2026-12-02): HR reads the time it owns, and settled time stays
-- settled.
--
-- 1. HR joins the team-visibility reads. Founder decision 2026-12-02, which
--    replaces the deliberate exclusion kept by 20261112230000.
-- 2. Nobody approves, corrects, or edits their own time.
-- 3. An approved timecard, and a locked or exported pay period, cannot be
--    changed until a reviewer reopens it. Live clock punches always save:
--    worked time is recorded even if a period was locked early.
-- 4. An approved punch correction now changes the punch. It used to change
--    only the request's status, so hours never moved.
-- 5. A missed-punch decision is one transaction. The client used to write
--    the punch, then fail on the correction row's own policy.
--
-- A request with no signed-in user (service role, seeds) is not restricted.
-- ============================================================================

create or replace function private.hr_subject_team_visible(
  p_agency_id uuid, p_staff_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select private.has_permission(p_agency_id, 'hub.view_team'))
    and (
      (select private.role_key_in(
        p_agency_id, '{administrator,compliance_admin,program_manager,hr}'))
      or (select private.hr_hm_subject_in_scope(p_agency_id, p_staff_id))
    );
$$;

create or replace function private.hr_team_visible(p_agency_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select private.has_permission(p_agency_id, 'hub.view_team'))
    and (
      (select private.role_key_in(
        p_agency_id, '{administrator,compliance_admin,program_manager,hr}'))
      or (select private.hr_hm_site_in_scope(p_agency_id, p_site_id))
    );
$$;

-- Stored role copies carry an explicit false from older seeds, which the
-- seed refresh leaves alone. HR owns these, so turn them on once.
update public.agency_roles
set permissions = permissions || '{"hub.view_team":true,"hub.review_timecards":true,"hub.approve_payroll":true,"hub.manage_schedule":true,"hub.approve_time_off":true,"hub.manage_documents":true}'::jsonb
where template_key = 'hr';

-- ----------------------------------------------------------------------------
-- Why a punch at this moment cannot change; null when it can.
-- ----------------------------------------------------------------------------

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
    else 'This timecard is approved. Return it for changes first.'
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

create or replace function private.guard_hr_punch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then
    -- The clock itself: a kiosk punch (only submit_kiosk_punch can write one,
    -- see guard_kiosk_claim), or staff punching for themselves now.
    if new.verification_method = 'kiosk_pin' then
      return new;
    end if;
    if new.staff_id = auth.uid() then
      -- The server's clock, so a wrong phone clock cannot move a punch.
      new.punched_at := now();
      return new;
    end if;
    v_reason := private.punch_lock_reason(new.agency_id, new.staff_id, new.punched_at);
  else
    if old.staff_id = auth.uid() then
      raise exception 'Someone else must change your own time.' using errcode = 'P0001';
    end if;
    v_reason := private.punch_lock_reason(old.agency_id, old.staff_id, old.punched_at);
    if v_reason is null and tg_op = 'UPDATE' then
      v_reason := private.punch_lock_reason(new.agency_id, new.staff_id, new.punched_at);
    end if;
  end if;

  if v_reason is not null then
    raise exception '%', v_reason using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists hr_punches_guard on public.hr_punches;
create trigger hr_punches_guard before insert or update or delete on public.hr_punches
for each row execute function private.guard_hr_punch();

-- A kiosk punch keeps the device's time, so the label must be earned. This
-- runs as the caller, not as its owner: a direct write arrives as the API's
-- role, while submit_kiosk_punch, which checks the kiosk token, arrives as
-- the function's owner. It does not rely on the row policies.
create or replace function private.guard_kiosk_claim()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.verification_method = 'kiosk_pin'
     and (tg_op = 'INSERT' or old.verification_method is distinct from 'kiosk_pin')
     and current_user in ('authenticated', 'anon') then
    raise exception 'Only the kiosk can record a kiosk punch.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists hr_punches_a_kiosk_claim on public.hr_punches;
create trigger hr_punches_a_kiosk_claim before insert or update on public.hr_punches
for each row execute function private.guard_kiosk_claim();

-- ----------------------------------------------------------------------------
-- Timecard approvals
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

  if new.status in ('approved', 'changes_requested') then
    if new.staff_id = auth.uid() then
      raise exception 'Someone else must decide your own timecard.' using errcode = 'P0001';
    end if;
    if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'changes_requested' then
      if v_period <> 'open' then
        raise exception 'This pay period is locked. Reopen it first.' using errcode = 'P0001';
      end if;
      if btrim(coalesce(new.note, '')) = '' then
        raise exception 'Say why this approved timecard is being returned.' using errcode = 'P0001';
      end if;
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
    return new;
  end if;

  -- pending / submitted: the employee's own side.
  if v_period <> 'open' then
    raise exception 'This pay period is locked. Reopen it first.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' then
    raise exception 'This timecard is approved. Ask a reviewer to return it first.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists hr_timecard_approvals_guard on public.hr_timecard_approvals;
create trigger hr_timecard_approvals_guard before insert or update on public.hr_timecard_approvals
for each row execute function private.guard_hr_timecard();

-- Pay-period status changes are kept. Reopening says who and when.
create or replace function private.audit_hr_pay_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (new.agency_id, auth.uid(), 'payroll.period_status', 'hr_pay_period', new.id,
      format('%s to %s: %s to %s', new.starts_on, new.ends_on, old.status, new.status));
  end if;
  return new;
end;
$$;

drop trigger if exists hr_pay_periods_audit on public.hr_pay_periods;
create trigger hr_pay_periods_audit after update on public.hr_pay_periods
for each row execute function private.audit_hr_pay_period();

-- ----------------------------------------------------------------------------
-- Punch corrections
-- ----------------------------------------------------------------------------

alter table public.hr_punch_corrections
  add column if not exists original_kind text,
  add column if not exists original_at timestamptz;

comment on column public.hr_punch_corrections.original_at is
  'The punch time before an approved correction changed it.';

create or replace function private.apply_hr_punch_correction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_punch public.hr_punches%rowtype;
begin
  if auth.uid() is not null then
    if new.status is distinct from old.status and new.staff_id = auth.uid() then
      raise exception 'Someone else must decide your own correction.' using errcode = 'P0001';
    end if;
    if old.status <> 'pending' and new.status is distinct from old.status then
      raise exception 'This correction was already decided.' using errcode = 'P0001';
    end if;
  end if;
  if old.status = 'pending' and new.status = 'approved' then
    select * into v_punch from public.hr_punches where id = new.punch_id for update;
    if v_punch.staff_id is distinct from new.staff_id then
      raise exception 'This correction does not belong to that punch.' using errcode = 'P0001';
    end if;
    new.original_kind := v_punch.kind;
    new.original_at := v_punch.punched_at;
    -- The punch guard applies here too: locked or approved time is refused.
    update public.hr_punches
    set kind = coalesce(new.requested_kind, kind),
        punched_at = coalesce(new.requested_at, punched_at)
    where id = new.punch_id;
  end if;
  return new;
end;
$$;

drop trigger if exists hr_punch_corrections_apply on public.hr_punch_corrections;
create trigger hr_punch_corrections_apply before update on public.hr_punch_corrections
for each row execute function private.apply_hr_punch_correction();

-- ----------------------------------------------------------------------------
-- Missed-punch decisions
-- ----------------------------------------------------------------------------

create or replace function private.guard_missed_punch_decision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and new.status is distinct from old.status
     and new.staff_id = auth.uid() then
    raise exception 'Someone else must decide your own missed punch.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists hr_missed_punch_reports_guard on public.hr_missed_punch_reports;
create trigger hr_missed_punch_reports_guard before update on public.hr_missed_punch_reports
for each row execute function private.guard_missed_punch_decision();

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
  return v_report;
end;
$$;

revoke all on function public.decide_missed_punch_report(uuid, boolean, text) from public, anon;
grant execute on function public.decide_missed_punch_report(uuid, boolean, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Asking for a correction, and approving a punch as-is. The insert policy only
-- covers the punch's owner, so a reviewer's flag or as-is approval on someone
-- else's punch was refused.
-- ----------------------------------------------------------------------------

create or replace function private.can_review_punch(p_punch public.hr_punches)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.has_permission(p_punch.agency_id, 'hub.review_timecards')
    and (
      private.hr_team_visible(p_punch.agency_id, p_punch.site_id)
      or (p_punch.site_id is null
          and private.hr_subject_team_visible(p_punch.agency_id, p_punch.staff_id))
    );
$$;

revoke all on function private.can_review_punch(public.hr_punches) from public;

create or replace function public.request_punch_correction(
  p_punch_id uuid, p_requested_kind text, p_requested_at timestamptz, p_reason text
)
returns public.hr_punch_corrections
language plpgsql
security definer
set search_path = public
as $$
declare
  v_punch public.hr_punches%rowtype;
  v_correction public.hr_punch_corrections%rowtype;
begin
  select * into v_punch from public.hr_punches where id = p_punch_id;
  if auth.uid() is null or v_punch.id is null
     or not private.has_agency(v_punch.agency_id)
     or not (v_punch.staff_id = auth.uid() or private.can_review_punch(v_punch)) then
    raise exception 'You cannot ask to change this punch.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Add a reason.' using errcode = 'P0001';
  end if;
  insert into public.hr_punch_corrections (punch_id, staff_id, requested_kind, requested_at, reason)
  values (v_punch.id, v_punch.staff_id, p_requested_kind, p_requested_at, btrim(p_reason))
  returning * into v_correction;
  return v_correction;
end;
$$;

revoke all on function public.request_punch_correction(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.request_punch_correction(uuid, text, timestamptz, text) to authenticated;

-- A record that a reviewer looked. The punch itself does not change.
create or replace function public.approve_punch_as_is(p_punch_id uuid, p_reason text)
returns public.hr_punch_corrections
language plpgsql
security definer
set search_path = public
as $$
declare
  v_punch public.hr_punches%rowtype;
  v_correction public.hr_punch_corrections%rowtype;
begin
  select * into v_punch from public.hr_punches where id = p_punch_id;
  if auth.uid() is null or v_punch.id is null or not private.can_review_punch(v_punch) then
    raise exception 'You cannot review this punch.' using errcode = '42501';
  end if;
  if v_punch.staff_id = auth.uid() then
    raise exception 'Someone else must review your own punch.' using errcode = 'P0001';
  end if;
  insert into public.hr_punch_corrections
    (punch_id, staff_id, requested_kind, requested_at, reason, status, reviewed_by, reviewed_at,
     review_note, original_kind, original_at)
  values
    (v_punch.id, v_punch.staff_id,
     case when v_punch.kind in ('in', 'out') then v_punch.kind end, v_punch.punched_at,
     coalesce(nullif(btrim(p_reason), ''), 'Approved as-is'), 'approved', auth.uid(), now(),
     'Approved as-is.', v_punch.kind, v_punch.punched_at)
  returning * into v_correction;
  return v_correction;
end;
$$;

revoke all on function public.approve_punch_as_is(uuid, text) from public, anon;
grant execute on function public.approve_punch_as_is(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Time off: HR decides requests too, and nobody decides their own.
-- ----------------------------------------------------------------------------

create or replace function private.time_off_team_visible(p_agency_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select private.has_permission(p_agency_id, 'hub.view_team'))
    and exists (
      select 1
      from public.memberships m
      where m.user_id = auth.uid()
        and m.agency_id = p_agency_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
        and (
          m.role_key in ('administrator', 'compliance_admin', 'program_manager', 'hr')
          or (
            m.role_key = 'house_manager'
            and p_site_id is not null
            and (m.site_id is null or m.site_id = p_site_id)
          )
        )
    );
$$;

create or replace function private.guard_own_time_off()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and new.staff_id = auth.uid()
     and new.status is distinct from old.status
     and new.status in ('approved', 'denied') then
    raise exception 'Someone else must decide your own time off.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists hr_time_off_requests_own on public.hr_time_off_requests;
create trigger hr_time_off_requests_own before update on public.hr_time_off_requests
for each row execute function private.guard_own_time_off();
