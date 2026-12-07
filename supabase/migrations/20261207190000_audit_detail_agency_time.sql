-- ============================================================================
-- T1 (2026-12-06): audit detail text reads times on the AGENCY clock, named.
--
-- The Activity log showed punch and missed-punch times that disagreed with
-- the entry's own timestamp column:
--   * timeclock.punch_added / punch_edited printed the raw timestamptz
--     ("in punch added at 2026-12-07 01:50:00+00") — UTC, unlabelled.
--   * clock_in / clock_out / break and missed-punch reports formatted in
--     America/Chicago but with no zone label, so a reader whose device was in
--     another zone saw them an hour (or more) off the timestamp column, which
--     rendered in the device's zone.
-- The client now renders the timestamp column on the agency clock with the
-- zone named (src/data/agencyTime.ts formatAgencyDateTime). This migration
-- makes every punch / missed-punch detail writer format through ONE helper,
-- private.agency_time_text, on the same clock with the same label, e.g.
-- "Dec 6, 2026, 7:50 PM CST".
--
-- Zone rule: America/Chicago is the agency clock every "today" helper and SQL
-- sweep already uses (client AGENCY_TIME_ZONE). agencies.timezone (#358) is
-- not consulted yet — issue #363 tracks that wiring; this helper is the one
-- server-side place to switch when it lands.
--
-- add_punch_for_staff / edit_punch carry the actor + staff naming from the
-- H-C1 follow-up (PR #401) verbatim, plus the agency-clock time. Sequencing:
-- this version (20261207190000) sorts after #401's (20261206120000), so a
-- fresh replay ends on these bodies. On hosted, apply #401's migration BEFORE
-- this one (re-applying #401 after this would put raw UTC back in the text).
--
-- Idempotent: functions are "create or replace"; no triggers or tables change.
-- ============================================================================

create or replace function private.agency_time_text(
  p_at timestamptz,
  p_fmt text default 'Mon FMDD, YYYY, FMHH12:MI AM TZ'
)
returns text
language sql
stable
set timezone = 'America/Chicago'
set search_path = ''
as $$
  select to_char(p_at, p_fmt)
$$;

revoke all on function private.agency_time_text(timestamptz, text) from public;

comment on function private.agency_time_text(timestamptz, text) is
  'Formats an instant on the agency clock (America/Chicago) with its zone label. The one formatter every audit detail writer uses for times (T1).';

-- ----------------------------------------------------------------------------
-- 1. Self-recorded punches (hub + kiosk).
-- ----------------------------------------------------------------------------

create or replace function private.audit_hr_punch_clock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  staff_name text;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.staff_id,
    case new.kind
      when 'in' then 'timeclock.clock_in'
      when 'out' then 'timeclock.clock_out'
      when 'break_in' then 'timeclock.break_in'
      else 'timeclock.break_out'
    end,
    'hr_punch', new.id,
    format('%s %s at %s.', coalesce(staff_name, 'A staff member'),
      case new.kind
        when 'in' then 'clocked in'
        when 'out' then 'clocked out'
        when 'break_in' then 'started a break'
        else 'ended a break'
      end,
      private.agency_time_text(new.punched_at)),
    jsonb_build_object('staff_id', new.staff_id, 'kind', new.kind,
      'punched_at', new.punched_at, 'source', new.source));
  return null;
end;
$$;

revoke all on function private.audit_hr_punch_clock() from public;

-- ----------------------------------------------------------------------------
-- 2. Missed-punch reports.
-- ----------------------------------------------------------------------------

create or replace function private.audit_missed_punch_reported()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  staff_name text;
  claimed text;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  claimed := concat_ws(', ',
    case when new.claimed_in_at is not null
      then 'in ' || private.agency_time_text(new.claimed_in_at, 'FMHH12:MI AM TZ') end,
    case when new.claimed_out_at is not null
      then 'out ' || private.agency_time_text(new.claimed_out_at, 'FMHH12:MI AM TZ') end);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.staff_id, 'timeclock.missed_punch_reported',
    'hr_missed_punch_report', new.id,
    format('%s reported a missed punch for %s (%s). Reason: %s',
      coalesce(staff_name, 'A staff member'), new.work_date, claimed, new.reason),
    jsonb_build_object('staff_id', new.staff_id, 'work_date', new.work_date,
      'claimed_in_at', new.claimed_in_at, 'claimed_out_at', new.claimed_out_at));
  return null;
end;
$$;

revoke all on function private.audit_missed_punch_reported() from public;

-- ----------------------------------------------------------------------------
-- 3. Manager-added and manager-edited punches (naming from PR #401 kept).
-- ----------------------------------------------------------------------------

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
  v_actor_name text;
  v_staff_name text;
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

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = p_staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'timeclock.punch_added', 'hr_punch', v_punch.id,
    format('%s added a %s punch for %s at %s: %s',
      coalesce(v_actor_name, 'A manager'),
      case p_kind
        when 'in' then 'clock-in' when 'out' then 'clock-out'
        when 'break_in' then 'break-start' when 'break_out' then 'break-end'
        else p_kind end,
      coalesce(v_staff_name, 'a staff member'),
      private.agency_time_text(p_punched_at), v_reason),
    jsonb_build_object('staff_id', p_staff_id, 'staff_name', v_staff_name,
      'actor_name', v_actor_name, 'kind', p_kind, 'punched_at', p_punched_at));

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
  v_actor_name text;
  v_staff_name text;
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

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = v_punch.staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_punch.agency_id, auth.uid(), 'timeclock.punch_edited', 'hr_punch', v_punch.id,
    format('%s edited %s''s %s punch from %s to %s: %s',
      coalesce(v_actor_name, 'A manager'), coalesce(v_staff_name, 'a staff member'),
      case v_punch.kind
        when 'in' then 'clock-in' when 'out' then 'clock-out'
        when 'break_in' then 'break-start' when 'break_out' then 'break-end'
        else v_punch.kind end,
      private.agency_time_text(v_punch.punched_at),
      private.agency_time_text(p_punched_at), v_reason),
    jsonb_build_object('staff_id', v_punch.staff_id, 'staff_name', v_staff_name,
      'actor_name', v_actor_name,
      'from', jsonb_build_object('kind', v_punch.kind, 'punched_at', v_punch.punched_at),
      'to', jsonb_build_object('kind', p_kind, 'punched_at', p_punched_at)));

  select * into v_punch from public.hr_punches where id = p_punch_id;
  return v_punch;
end;
$$;

revoke all on function public.edit_punch(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.edit_punch(uuid, text, timestamptz, text) to authenticated;
