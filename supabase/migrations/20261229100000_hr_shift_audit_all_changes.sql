-- X7 (d), review follow-up: every scheduling change is audited in the same
-- transaction as the change itself.
--
-- Until now hr_shifts_audit (20261224110000) wrote only shift.deleted,
-- shift.cancelled and shift.corrected. Adds, changes, publishes, bulk fills
-- and copies were logged by a separate client call after the save, which
-- could fail and leave a schedule change with no Activity entry. This
-- replaces private.hr_shift_audit() with the same body plus three more
-- actions, so the row change and its audit row commit or roll back together:
--
--   shift.created    a row is inserted (one entry per row, so "fill the
--                    usual hours" and "use last week" log each shift)
--   shift.published  a draft ('scheduled') becomes 'published'
--   shift.updated    who, when, where or status changed in any other way
--
-- A statement that already writes shift.cancelled or shift.corrected is not
-- also logged as created/published/updated. Notes, acknowledgement and
-- reason-only edits are not schedule changes and stay unlogged. An approved
-- swap logs one change per shift (see approve_shift_swap below).
--
-- Open-shift postings live in hr_open_shifts (post_open_shift inserts them),
-- so a new trigger there writes open_shift.posted.
--
-- The client no longer writes any of these rows (api.recordScheduleActivity
-- is removed). The local demo store mirrors this function in
-- src/data/localShiftAudit.ts.

begin;

-- " for <name>" on an assigned shift, " (open shift)" on an unassigned row.
create or replace function private.shift_staff_label(p_staff_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_staff_id is null then ' (open shift)'
    else coalesce((select ' for ' || p.full_name from public.profiles p where p.id = p_staff_id), '')
  end;
$$;

revoke all on function private.shift_staff_label(uuid) from public, anon, authenticated;

create or replace function private.hr_shift_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_logged boolean := false;
  v_before_staff uuid;
  v_swap_requester uuid;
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
    v_logged := true;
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
    v_logged := true;
  end if;

  if v_logged then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_before_staff := old.staff_id;
    -- An exchange releases the offered shift before assigning it, inside
    -- approve_shift_swap. Nobody ever sees it unassigned, so that step is not
    -- a change: the assignment is logged, from the person who offered it.
    if new.staff_id is distinct from old.staff_id
       and coalesce(current_setting('complyrer.shift_swap', true), '') <> '' then
      select w.requester_id into v_swap_requester
        from public.hr_shift_swaps w
       where w.id::text = current_setting('complyrer.shift_swap', true)
         and w.agency_id = new.agency_id and w.status = 'pending'
         and w.offered_shift_id = new.id;
      if found and new.staff_id is null then
        return new;
      end if;
      v_before_staff := coalesce(old.staff_id, v_swap_requester);
    end if;
  end if;

  if tg_op = 'INSERT' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.created', 'hr_shift', new.id,
      'Shift added: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || private.shift_staff_label(new.staff_id)
        || case when new.status = 'scheduled' then ' (draft)' else '' end,
      jsonb_build_object('staff_id', new.staff_id, 'site_id', new.site_id, 'status', new.status,
                         'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  elsif old.status = 'scheduled' and new.status = 'published' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.published', 'hr_shift', new.id,
      'Shift published: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || private.shift_staff_label(new.staff_id),
      jsonb_build_object('staff_id', new.staff_id, 'site_id', new.site_id, 'status', new.status,
                         'previous_status', old.status, 'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  elsif new.staff_id is distinct from old.staff_id
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.site_id is distinct from old.site_id
     or new.status is distinct from old.status then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.updated', 'hr_shift', new.id,
      'Shift changed: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || private.shift_staff_label(new.staff_id),
      jsonb_build_object(
        'staff_id', new.staff_id, 'site_id', new.site_id, 'status', new.status,
        'starts_at', new.starts_at, 'ends_at', new.ends_at,
        'before', jsonb_build_object(
          'staff_id', v_before_staff, 'site_id', old.site_id, 'status', old.status,
          'starts_at', old.starts_at, 'ends_at', old.ends_at))
    );
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_audit() from public, anon, authenticated;

-- The trigger itself is unchanged (after insert or update or delete, for
-- each row); recreated so this file stands on its own.
drop trigger if exists hr_shifts_audit on public.hr_shifts;
create trigger hr_shifts_audit
after insert or update or delete on public.hr_shifts
for each row execute function private.hr_shift_audit();

-- Open-shift postings (hr_open_shifts, written by post_open_shift).
create or replace function private.hr_open_shift_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    new.agency_id, auth.uid(), 'open_shift.posted', 'hr_open_shift', new.id,
    'Open shift posted: '
      || case when new.kind = 'temporary' and new.starts_at is not null and new.ends_at is not null
           then private.shift_when(new.starts_at, new.ends_at)
           else new.title || ' (recurring)' end
      || private.shift_site_label(new.site_id),
    jsonb_build_object('site_id', new.site_id, 'kind', new.kind, 'audience', new.audience,
                       'slots', new.slots, 'pickup_mode', new.pickup_mode,
                       'starts_at', new.starts_at, 'ends_at', new.ends_at)
  );
  return new;
end;
$$;

revoke all on function private.hr_open_shift_audit() from public, anon, authenticated;

drop trigger if exists hr_open_shifts_audit on public.hr_open_shifts;
create trigger hr_open_shifts_audit
after insert on public.hr_open_shifts
for each row execute function private.hr_open_shift_audit();

commit;
