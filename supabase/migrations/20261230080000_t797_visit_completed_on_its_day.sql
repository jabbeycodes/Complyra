-- T797: a visit is completed on its own day or later, never before it.
--
-- The Completed list held visits dated weeks ahead. Staff had signed the
-- consultation form early, and nothing compared the visit's date with the
-- day it was completed. The app now refuses this; these triggers hold the
-- same line for any signed-in write that skips the app.
--
-- - Completing: the visit's date may not be after today, on the visit's clock.
-- - Moving a completed visit: not past the day it was completed.
-- - Signing the consultation form: the same as completing.
--
-- Rows already completed early are left as they are and stay editable, so
-- staff can correct the date. Seeds and backfills (no signed-in person) are
-- not checked. Triggers only: no policy, grant or row changes.

create or replace function private.appointment_visit_day_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_zone text;
  v_completed_on date;
begin
  if auth.uid() is null or new.completed_at is null then
    return new;
  end if;
  v_zone := private.appointment_zone(new.timezone);

  if tg_op = 'INSERT' or new.completed_at is distinct from old.completed_at then
    -- The server's day, not the time the browser sent.
    if new.starts_on > (now() at time zone v_zone)::date then
      raise exception 'This visit is on %. It can be completed from that day. If it already happened, its date needs correcting first.',
        to_char(new.starts_on, 'FMMonth FMDD, YYYY')
        using errcode = '23514';
    end if;
  elsif new.starts_on is distinct from old.starts_on then
    v_completed_on := (new.completed_at at time zone v_zone)::date;
    if new.starts_on > v_completed_on then
      raise exception 'This visit was completed on %, so its date cannot be later than that. Add a new appointment for the next visit.',
        to_char(v_completed_on, 'FMMonth FMDD, YYYY')
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.consultation_sign_day_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_visit record;
begin
  if auth.uid() is null or new.status is distinct from 'signed' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'signed' then
    return new;
  end if;
  -- This runs before row-level security checks the write, so someone who may
  -- not read this Individual gets that refusal, not the visit's date.
  if not coalesce(private.can_read_individual(new.agency_id, new.individual_id), false) then
    return new;
  end if;
  select a.starts_on, a.timezone, a.completed_at
    into v_visit
    from public.appointments a
   where a.id = new.appointment_id
     and a.agency_id = new.agency_id
     and a.individual_id = new.individual_id;
  if found
     and v_visit.completed_at is null
     and v_visit.starts_on > (now() at time zone private.appointment_zone(v_visit.timezone))::date then
    raise exception 'This visit is on %. It can be completed from that day. If it already happened, its date needs correcting first.',
      to_char(v_visit.starts_on, 'FMMonth FMDD, YYYY')
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.appointment_visit_day_guard() from public, anon, authenticated;
revoke all on function private.consultation_sign_day_guard() from public, anon, authenticated;

drop trigger if exists appointments_visit_day_guard on public.appointments;
create trigger appointments_visit_day_guard
before insert or update of starts_on, completed_at on public.appointments
for each row execute function private.appointment_visit_day_guard();

drop trigger if exists appointment_consultations_sign_day_guard on public.appointment_consultations;
create trigger appointment_consultations_sign_day_guard
before insert or update of status on public.appointment_consultations
for each row execute function private.consultation_sign_day_guard();
