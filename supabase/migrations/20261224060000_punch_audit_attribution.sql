-- Punch audit attribution (H-C1 follow-up).
--
-- PR #400's add_punch_for_staff / edit_punch already write audit_events rows
-- (actor_id + target + timestamp), but the detail text named neither the
-- manager who made the change nor the staff member whose time changed, so
-- the Activity log showed an anonymous "timeclock punch edited". This
-- migration recreates both functions with the audit detail (and metadata)
-- naming the actor and the target, resolved from profiles at write time.
-- Times in the sentence are the home's local time, not UTC; the metadata keeps
-- the exact instants. Nothing else about the functions changes.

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
      to_char(p_punched_at at time zone 'America/Chicago', 'FMMon FMDD, YYYY FMHH12:MI AM'), v_reason),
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
      to_char(v_punch.punched_at at time zone 'America/Chicago', 'FMMon FMDD, YYYY FMHH12:MI AM'),
      to_char(p_punched_at at time zone 'America/Chicago', 'FMMon FMDD, YYYY FMHH12:MI AM'), v_reason),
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
