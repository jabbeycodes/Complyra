-- Follow-up from PR #580: nobody is put on a shift during their approved time
-- off by a write that skips the screens. Until now only open-shift claims
-- (private.open_shift_blocker) refused it in the database; a direct insert,
-- a reassignment, a publish and a shift swap all went through.
-- Double bookings are already refused by private.hr_shift_guard
-- (20261224110000), which this file does not touch.
--
--  1. A write that puts someone on a shift (new, reassigned, moved, published,
--     restored, swapped; drafts included) is refused when the shift touches a
--     day of their approved time off, unless it carries a written reason in
--     hr_shifts.time_off_reason. The days are counted as the staff pickers
--     count them (src/data/shiftEligibility.ts): agency clock, and a shift
--     that ends at midnight does not touch the next day.
--  2. A reason covers one person and one time. It is stamped here, audited as
--     shift.time_off_override, dropped when the person or time changes, and
--     cannot be reworded or cleared.
--  3. Not asked: notes, cancelling, taking someone off, and a shift that is
--     over once saved (its own correction reason covers it). Training
--     clearance stays advice on the screens and is not judged here.
--
-- The refusal runs AFTER the row is written, so row-level security has already
-- turned away anyone who may not write this schedule: a DSP or another agency
-- never learns from the message that someone is off.
--
-- An app from before this change writes its reason into the notes only, so its
-- override is refused until the page is reloaded. Everything else it does works.

begin;

alter table public.hr_shifts
  add column if not exists time_off_reason text,
  add column if not exists time_off_reason_at timestamptz;

create or replace function private.hr_shift_time_off_reason()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text := nullif(btrim(coalesce(new.time_off_reason, '')), '');
begin
  -- On an update the reason is new when its words or its stamp are.
  if v_reason is not null
     and (tg_op = 'INSERT'
          or new.time_off_reason is distinct from old.time_off_reason
          or new.time_off_reason_at is distinct from old.time_off_reason_at) then
    new.time_off_reason := v_reason;
    new.time_off_reason_at := clock_timestamp();
  elsif tg_op = 'INSERT'
     or new.staff_id is distinct from old.staff_id
     or new.starts_at <> old.starts_at
     or new.ends_at <> old.ends_at then
    new.time_off_reason := null;
    new.time_off_reason_at := null;
  else
    new.time_off_reason := old.time_off_reason;
    new.time_off_reason_at := old.time_off_reason_at;
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_time_off_reason() from public, anon, authenticated;

drop trigger if exists hr_shifts_time_off_reason on public.hr_shifts;
create trigger hr_shifts_time_off_reason
before insert or update on public.hr_shifts
for each row execute function private.hr_shift_time_off_reason();

create or replace function private.hr_shift_time_off_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_first date := (new.starts_at at time zone 'America/Chicago')::date;
  v_last date := ((new.ends_at - interval '1 minute') at time zone 'America/Chicago')::date;
begin
  if new.staff_id is null or new.status = 'cancelled' or new.ends_at <= now() then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and new.staff_id is not distinct from old.staff_id
     and new.starts_at = old.starts_at
     and new.ends_at = old.ends_at
     and new.site_id is not distinct from old.site_id
     and new.status = old.status then
    return null;
  end if;

  -- Wait for a decision being made on this time off right now, and hold off
  -- the next one until this shift is saved, so the two cannot miss each other.
  perform 1 from public.hr_time_off_requests t
  where t.agency_id = new.agency_id and t.staff_id = new.staff_id
    and t.status in ('pending', 'approved')
    and t.starts_on <= v_last and t.ends_on >= v_first
  for share;

  if not exists (
    select 1 from public.hr_time_off_requests t
    where t.agency_id = new.agency_id and t.staff_id = new.staff_id
      and t.status = 'approved'
      and t.starts_on <= v_last and t.ends_on >= v_first
  ) then
    return null;
  end if;

  if new.time_off_reason is null then
    raise exception 'This person has approved time off then. Write the reason they are working it, or choose someone else.'
      using errcode = '22023';
  end if;

  if tg_op = 'INSERT' or new.time_off_reason_at is distinct from old.time_off_reason_at then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.time_off_override', 'hr_shift', new.id,
      'Scheduled on approved time off: ' || private.shift_when(new.starts_at, new.ends_at)
        || private.shift_site_label(new.site_id) || '. Reason: ' || new.time_off_reason,
      jsonb_build_object('reason', new.time_off_reason, 'staff_id', new.staff_id, 'site_id', new.site_id,
                         'status', new.status, 'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  end if;
  return null;
end;
$$;

revoke all on function private.hr_shift_time_off_guard() from public, anon, authenticated;

drop trigger if exists hr_shifts_time_off_guard on public.hr_shifts;
create trigger hr_shifts_time_off_guard
after insert or update on public.hr_shifts
for each row execute function private.hr_shift_time_off_guard();

commit;
