-- Scheduling (sim 2026-12-23): a double booking could be saved by typing a
-- reason, and a shift that was already over could be changed silently.
-- Replaces three trigger functions from 20261221100000; the client half is
-- src/data/shiftSafeguards.ts and the stores in src/data/hrStore.ts.
--
--  1. Overlap: one person is never on two overlapping non-cancelled shifts,
--     drafts included, at any house. hr_shifts.overlap_reason no longer lets
--     one through and is no longer written; reasons already recorded stay
--     readable. Double bookings already saved are left as they are: they can
--     be cancelled or annotated, but not moved or published until they no
--     longer overlap.
--     The per-person advisory lock from 20261221100000 still serialises the
--     check. An exclusion constraint would refuse to build over the double
--     bookings saved before this rule, and would break a same-time swap.
--  2. Past shifts: once a shift has ended, a signed-in person changes who,
--     when, where or its status only with a freshly written
--     correction_reason, and cannot delete it. Nobody is written onto a past
--     shift without one either. Each correction is audited with the values
--     before and after. Notes stay editable (time-off coverage annotates past
--     shifts). Jobs with no signed-in user (seeds, sweeps) are not judged.
--  3. A correction sends no "You are scheduled" or "cancelled" notice.
--
-- Safe before and after the app ships: an older app that sends overlap_reason
-- is refused like any other double booking.

begin;

alter table public.hr_shifts
  add column if not exists correction_reason text,
  add column if not exists correction_reason_at timestamptz;

create or replace function private.hr_shift_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_moved boolean := true;
  v_corrects boolean;
  v_clash record;
begin
  if tg_op = 'DELETE' then
    -- Depth 1 is a direct delete; a parent row's cascade runs deeper.
    if auth.uid() is not null and old.ends_at <= now() and pg_trigger_depth() = 1 then
      raise exception 'This shift has already ended. It stays on the record and cannot be deleted.'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    new.acknowledged_at := null;
    new.overlap_reason := null;
    new.overlap_reason_at := null;
    v_corrects := auth.uid() is not null and new.staff_id is not null
      and new.status <> 'cancelled' and new.ends_at <= now();
  else
    -- Only acknowledge_shift may set the acknowledgement.
    if new.acknowledged_at is distinct from old.acknowledged_at
       and coalesce(current_setting('complyrer.shift_ack', true), '') <> 'on' then
      new.acknowledged_at := old.acknowledged_at;
    end if;
    -- What was recorded before this rule stays as it was.
    new.overlap_reason := old.overlap_reason;
    new.overlap_reason_at := old.overlap_reason_at;
    v_moved := new.staff_id is distinct from old.staff_id
      or new.starts_at <> old.starts_at
      or new.ends_at <> old.ends_at
      or new.site_id is distinct from old.site_id;
    -- A new time, house or person needs a fresh "Got it".
    if v_moved then
      new.acknowledged_at := null;
    end if;
    v_moved := v_moved or new.status is distinct from old.status;
    v_corrects := auth.uid() is not null and v_moved and least(old.ends_at, new.ends_at) <= now();
  end if;

  if v_corrects then
    -- One reason covers one correction: new words, or a new stamp.
    if nullif(btrim(coalesce(new.correction_reason, '')), '') is null
       or (tg_op = 'UPDATE'
           and new.correction_reason is not distinct from old.correction_reason
           and new.correction_reason_at is not distinct from old.correction_reason_at) then
      raise exception 'This shift has already ended. To correct the record, write the reason for the correction.'
        using errcode = '22023';
    end if;
    new.correction_reason := btrim(new.correction_reason);
    new.correction_reason_at := clock_timestamp();
  elsif tg_op = 'INSERT' then
    new.correction_reason := null;
    new.correction_reason_at := null;
  else
    -- A recorded reason cannot be reworded or cleared later.
    new.correction_reason := old.correction_reason;
    new.correction_reason_at := old.correction_reason_at;
  end if;

  if v_moved and new.status <> 'cancelled' and new.staff_id is not null then
    -- Serialise every check for this person: a concurrent overlapping
    -- write waits here, then its check sees the first one's row.
    perform pg_advisory_xact_lock(
      hashtextextended('hr_shift_guard:' || new.agency_id::text || ':' || new.staff_id::text, 0)
    );
    select s.starts_at, s.ends_at into v_clash
    from public.hr_shifts s
    where s.agency_id = new.agency_id
      and s.staff_id = new.staff_id
      and s.id <> new.id
      and s.status <> 'cancelled'
      and s.starts_at < new.ends_at
      and s.ends_at > new.starts_at
    order by s.starts_at
    limit 1;
    if found then
      raise exception 'This person already has an overlapping shift (%). One person cannot work two shifts at once: change the time or the person.',
        private.shift_when(v_clash.starts_at, v_clash.ends_at)
        using errcode = '23P01';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_guard() from public, anon, authenticated;

drop trigger if exists hr_shifts_guard on public.hr_shifts;
create trigger hr_shifts_guard
before insert or update or delete on public.hr_shifts
for each row execute function private.hr_shift_guard();

create or replace function private.hr_shift_notify()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old_visible boolean := false;
  v_new_visible boolean := false;
begin
  -- approve_shift_swap moves both shifts in one transaction and sends each
  -- person one "swap approved" notice (hr_shift_swaps_notify), so the
  -- per-row cancel + schedule pair is not sent for its writes.
  if tg_op = 'UPDATE' and coalesce(current_setting('complyrer.shift_swap', true), '') <> '' then
    return new;
  end if;
  -- A corrected past shift is a change to the record: nobody is told they
  -- "are scheduled" for, or "do not work", a shift that is already over.
  if (tg_op = 'INSERT' and new.correction_reason_at is not null)
     or (tg_op = 'UPDATE' and new.correction_reason_at is distinct from old.correction_reason_at) then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    v_old_visible := old.status = 'published' and old.staff_id is not null;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new_visible := new.status = 'published' and new.staff_id is not null;
  end if;

  -- The person it was published to loses it: cancelled for them.
  if v_old_visible and (not v_new_visible or new.staff_id is distinct from old.staff_id) then
    perform private.notify_shift_staff(
      old, old.staff_id, 'hr.shift_cancelled', 'Your shift was cancelled',
      private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id)
        || ' is no longer on your schedule. You do not work it.'
    );
  end if;

  if v_new_visible and (not v_old_visible or new.staff_id is distinct from old.staff_id) then
    perform private.notify_shift_staff(
      new, new.staff_id, 'hr.shift_scheduled', 'You are scheduled',
      private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || '. Open it to see the details and tap Got it.'
    );
  elsif v_new_visible and v_old_visible
        and (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at
             or new.site_id is distinct from old.site_id) then
    perform private.notify_shift_staff(
      new, new.staff_id, 'hr.shift_changed', 'Your shift changed',
      'Now ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || '. It was ' || private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id)
        || '. Open it and tap Got it.'
    );
  end if;

  return coalesce(new, old);
end;
$$;

revoke all on function private.hr_shift_notify() from public, anon, authenticated;

create or replace function private.hr_shift_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      old.agency_id, auth.uid(), 'shift.deleted', 'hr_shift', old.id,
      'Shift deleted: ' || private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id),
      jsonb_build_object('staff_id', old.staff_id, 'site_id', old.site_id, 'status', old.status,
                         'starts_at', old.starts_at, 'ends_at', old.ends_at, 'title', old.title)
    );
    return old;
  end if;
  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.cancelled', 'hr_shift', new.id,
      'Shift cancelled: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id),
      jsonb_build_object('staff_id', old.staff_id, 'site_id', new.site_id, 'previous_status', old.status,
                         'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  end if;
  if new.correction_reason_at is not null
     and (tg_op = 'INSERT' or new.correction_reason_at is distinct from old.correction_reason_at) then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.corrected', 'hr_shift', new.id,
      'Past shift corrected: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || '. Reason: ' || new.correction_reason,
      jsonb_build_object(
        'reason', new.correction_reason,
        'before', case when tg_op = 'UPDATE' then jsonb_build_object(
          'staff_id', old.staff_id, 'site_id', old.site_id, 'status', old.status,
          'starts_at', old.starts_at, 'ends_at', old.ends_at) end,
        'after', jsonb_build_object(
          'staff_id', new.staff_id, 'site_id', new.site_id, 'status', new.status,
          'starts_at', new.starts_at, 'ends_at', new.ends_at))
    );
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_audit() from public, anon, authenticated;

commit;
