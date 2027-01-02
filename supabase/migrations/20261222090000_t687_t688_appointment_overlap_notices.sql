-- T687 / T688 (scheduling D72 sim, 2026-12-22): appointments get the two
-- safeguards shifts got in 20261221100000_d72_shift_safeguards_notify.sql.
-- The client rules live in src/data/appointmentSafeguards.ts.
--
--  T687. One Individual is never saved into two visits at the same time
--        unless the scheduler confirmed it. The confirmation covers the
--        times it was given for: moving the visit asks again. The server
--        stamps who confirmed and when, and writes an audit event.
--  T688. Staff are told the moment a visit is scheduled, changed or
--        removed. The existing sweep then reminds them until it starts.
--        Both use private.appointment_audience, so they cannot disagree
--        about who may be told.
--
-- Additive. Apply before the app ships: the app sends overlap_confirmed_at
-- only for a confirmed overlap, so every other save works either way.

begin;

alter table public.appointments
  add column if not exists overlap_confirmed_at timestamptz,
  add column if not exists overlap_confirmed_by uuid references public.profiles (id) on delete set null;

-- A stored zone the server does not know is read as Central.
create or replace function private.appointment_zone(p_timezone text)
returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  perform now() at time zone p_timezone;
  return coalesce(p_timezone, 'America/Chicago');
exception when invalid_parameter_value then
  return 'America/Chicago';
end;
$$;

-- "Tue, Dec 22, 2026, 2:00 PM to 3:00 PM", on the visit's own clock. A zone
-- other than Central is named; labels match AGENCY_TIMEZONES in the app.
create or replace function private.appointment_when(p_row public.appointments)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select to_char(p_row.starts_on + p_row.start_time, 'Dy, Mon FMDD, YYYY, FMHH12:MI AM')
      || ' to ' || to_char(p_row.starts_on + p_row.end_time, 'FMHH12:MI AM')
      || case coalesce(nullif(p_row.timezone, ''), 'America/Chicago')
           when 'America/Chicago' then ''
           when 'America/New_York' then ' Eastern time'
           when 'America/Denver' then ' Mountain time'
           when 'America/Phoenix' then ' Arizona time'
           when 'America/Los_Angeles' then ' Pacific time'
           when 'America/Anchorage' then ' Alaska time'
           when 'Pacific/Honolulu' then ' Hawaii time'
           else ' ' || p_row.timezone
         end;
$$;

create or replace function private.appointment_line(p_row public.appointments)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select p_row.consultant || ' on ' || private.appointment_when(p_row) || '.'
      || case when btrim(p_row.visit_address) <> '' then ' Visit at ' || btrim(p_row.visit_address) || '.' else '' end;
$$;

revoke all on function private.appointment_zone(text) from public, anon, authenticated;
revoke all on function private.appointment_when(public.appointments) from public, anon, authenticated;
revoke all on function private.appointment_line(public.appointments) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- T687. Overlap guard.
-- ---------------------------------------------------------------------------

create or replace function private.appointment_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_fresh boolean;
  v_tz text;
  v_clash public.appointments;
begin
  if tg_op = 'UPDATE' then
    if new.individual_id = old.individual_id
       and new.starts_on = old.starts_on
       and new.start_time = old.start_time
       and new.end_time = old.end_time
       and new.timezone = old.timezone
       and not (old.deleted_at is not null and new.deleted_at is null) then
      -- Not moved: the recorded confirmation stays as the server wrote it.
      -- Only the foreign key's own "on delete set null" may clear the person.
      new.overlap_confirmed_at := old.overlap_confirmed_at;
      if pg_trigger_depth() <= 1 then
        new.overlap_confirmed_by := old.overlap_confirmed_by;
      end if;
      return new;
    end if;
    v_fresh := new.overlap_confirmed_at is not null
      and new.overlap_confirmed_at is distinct from old.overlap_confirmed_at;
  else
    v_fresh := new.overlap_confirmed_at is not null;
  end if;

  new.overlap_confirmed_at := null;
  new.overlap_confirmed_by := null;
  if new.deleted_at is not null then
    return new;
  end if;
  -- This runs before row-level security checks the write, so someone who
  -- may not read this Individual gets that refusal, not a visit's details.
  if auth.uid() is not null and not coalesce(private.can_read_individual(new.agency_id, new.individual_id), false) then
    return new;
  end if;

  -- Two saves at once for one Individual: the second waits, then sees the first.
  perform pg_advisory_xact_lock(hashtextextended('appointment_guard:' || new.individual_id::text, 0));
  v_tz := private.appointment_zone(new.timezone);
  select a.* into v_clash
  from public.appointments a
  where a.agency_id = new.agency_id
    and a.individual_id = new.individual_id
    and a.id <> new.id
    and a.deleted_at is null
    and a.starts_on between new.starts_on - 1 and new.starts_on + 1
    and (a.starts_on + a.start_time) at time zone private.appointment_zone(a.timezone)
        < (new.starts_on + new.end_time) at time zone v_tz
    and (a.starts_on + a.end_time) at time zone private.appointment_zone(a.timezone)
        > (new.starts_on + new.start_time) at time zone v_tz
  order by a.starts_on, a.start_time
  limit 1;
  if not found then
    return new;
  end if;
  if not v_fresh then
    raise exception 'This Individual already has an appointment then: % on %.',
      v_clash.consultant, private.appointment_when(v_clash)
      using errcode = '23P01';
  end if;
  new.overlap_confirmed_at := clock_timestamp();
  new.overlap_confirmed_by := auth.uid();
  return new;
end;
$$;

revoke all on function private.appointment_guard() from public, anon, authenticated;

drop trigger if exists appointments_guard on public.appointments;
create trigger appointments_guard
before insert or update on public.appointments
for each row execute function private.appointment_guard();

-- ---------------------------------------------------------------------------
-- Who is told about a visit. The rule is T652's: the home's house manager,
-- the person who scheduled it, and staff on a published shift at the home
-- during it, each an active member whose role or assignment covers this
-- Individual. For the notice sent on save, a visit nobody is scheduled to
-- work yet goes to the staff assigned to the home (or to the Individual).
-- ---------------------------------------------------------------------------

create or replace function private.appointment_audience(
  p_agency_id uuid,
  p_individual_id uuid,
  p_site_id uuid,
  p_created_by uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_today date,
  p_house_if_unstaffed boolean
)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct m.user_id
  from public.memberships m
  cross join lateral (
    select
      m.site_id is not distinct from p_site_id and p_site_id is not null as home,
      exists (
        select 1 from public.staff_assignments a
        where a.agency_id = p_agency_id and a.user_id = m.user_id
          and a.individual_id is null and a.site_id = p_site_id
          and a.starts_on <= p_today and (a.ends_on is null or a.ends_on >= p_today)
      ) as assigned_house,
      exists (
        select 1 from public.staff_assignments a
        where a.agency_id = p_agency_id and a.user_id = m.user_id and a.individual_id = p_individual_id
          and a.starts_on <= p_today and (a.ends_on is null or a.ends_on >= p_today)
      ) as assigned_person
  ) c
  where m.agency_id = p_agency_id
    and (m.expires_on is null or m.expires_on >= p_today)
    and (
      c.home
      or (m.role_key in ('dsp','nurse','house_manager') and (c.assigned_house or c.assigned_person))
      or m.role_key in ('administrator','compliance_admin','degreed_professional_manager','program_manager')
    )
    and (
      m.user_id = p_created_by
      or (m.role_key = 'house_manager' and (c.home or c.assigned_house))
      or exists (
        select 1 from public.hr_shifts h
        where h.agency_id = p_agency_id and h.site_id = p_site_id and h.staff_id = m.user_id
          and h.status = 'published' and h.starts_at < p_ends_at and h.ends_at > p_starts_at
      )
      or (
        p_house_if_unstaffed
        and m.role_key in ('dsp','nurse','house_manager')
        and (c.home or c.assigned_house or c.assigned_person)
        and not exists (
          select 1 from public.hr_shifts h
          where h.agency_id = p_agency_id and h.site_id = p_site_id and h.staff_id is not null
            and h.status = 'published' and h.starts_at < p_ends_at and h.ends_at > p_starts_at
        )
      )
    );
$$;

revoke all on function private.appointment_audience(uuid, uuid, uuid, uuid, timestamptz, timestamptz, date, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- T688. The notice sent on save, and the overlap audit event.
-- ---------------------------------------------------------------------------

create or replace function private.appointment_after_write()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text;
  v_title text;
  v_body text;
  v_name text;
  v_site uuid;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_new_ends timestamptz := (new.starts_on + new.end_time) at time zone private.appointment_zone(new.timezone);
  v_old_ends timestamptz;
begin
  if new.overlap_confirmed_at is not null
     and (tg_op = 'INSERT' or new.overlap_confirmed_at is distinct from old.overlap_confirmed_at) then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'appointment.overlap_confirmed', 'appointment', new.id,
      'Saved at the same time as another appointment: ' || private.appointment_line(new),
      jsonb_build_object('individual_id', new.individual_id)
    );
  end if;

  if tg_op = 'INSERT' then
    if new.deleted_at is not null then return new; end if;
    v_type := 'appointment.scheduled';
  else
    v_old_ends := (old.starts_on + old.end_time) at time zone private.appointment_zone(old.timezone);
    if old.deleted_at is null and new.deleted_at is not null then
      v_type := 'appointment.cancelled';
    elsif old.deleted_at is not null and new.deleted_at is null then
      v_type := 'appointment.scheduled';
    elsif new.deleted_at is null and (
      new.starts_on <> old.starts_on or new.start_time <> old.start_time or new.end_time <> old.end_time
      or new.timezone <> old.timezone or new.consultant <> old.consultant
      or btrim(new.visit_address) <> btrim(old.visit_address)
    ) then
      v_type := 'appointment.changed';
    else
      return new;
    end if;
  end if;
  -- Nothing to act on once the visit is over or written up.
  if new.completed_at is not null or greatest(v_new_ends, v_old_ends) <= now() then
    return new;
  end if;

  select i.full_name, i.site_id into v_name, v_site
  from public.individuals i
  where i.id = new.individual_id and i.agency_id = new.agency_id and i.status = 'active';
  if not found then return new; end if;

  if v_type = 'appointment.scheduled' then
    v_title := 'New appointment';
    v_body := v_name || ' sees ' || private.appointment_line(new);
  elsif v_type = 'appointment.changed' then
    v_title := 'Appointment changed';
    v_body := v_name || ' now sees ' || private.appointment_line(new) || ' Before: ' || private.appointment_line(old);
  else
    v_title := 'Appointment cancelled';
    v_body := v_name || ' no longer sees ' || new.consultant || ' on ' || private.appointment_when(new) || '.';
  end if;

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select new.agency_id, t.user_id, v_type, v_title, v_body,
         '/plans/' || new.individual_id || '#chart-appointments', 'appointment', new.id::text,
         v_type || ':' || new.id || ':' || t.user_id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint
  from (
    select u.user_id
    from private.appointment_audience(
      new.agency_id, new.individual_id, v_site, new.created_by,
      (new.starts_on + new.start_time) at time zone private.appointment_zone(new.timezone), v_new_ends,
      v_today, true) as u(user_id)
    union
    -- A moved visit: whoever was on shift for the old time is told too.
    select u.user_id
    from private.appointment_audience(
      new.agency_id, new.individual_id, v_site, new.created_by,
      (old.starts_on + old.start_time) at time zone private.appointment_zone(old.timezone), v_old_ends,
      v_today, true) as u(user_id)
    where v_type = 'appointment.changed'
  ) t
  where t.user_id is distinct from auth.uid()
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  return new;
end;
$$;

revoke all on function private.appointment_after_write() from public, anon, authenticated;

drop trigger if exists appointments_after_write on public.appointments;
create trigger appointments_after_write
after insert or update on public.appointments
for each row execute function private.appointment_after_write();

-- ---------------------------------------------------------------------------
-- The T652 sweep, unchanged but for reading the shared audience.
-- ---------------------------------------------------------------------------

create or replace function private.sweep_appointment_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows integer;
  v_today date := (p_now at time zone 'America/Chicago')::date;
begin
  with visits as (
    select a.id, a.agency_id, a.individual_id, a.created_by, a.consultant,
           a.visit_address, a.reminders, i.site_id, i.full_name, z.tz,
           (a.starts_on + a.start_time) at time zone z.tz as starts_at,
           (a.starts_on + a.end_time) at time zone z.tz as ends_at
    from public.appointments a
    join public.agencies g on g.id = a.agency_id and g.status = 'active'
    join public.individuals i on i.id = a.individual_id and i.agency_id = a.agency_id and i.status = 'active'
    -- A stored zone the server does not know must not stop the sweep.
    cross join lateral (select private.appointment_zone(a.timezone) as tz) z
    where a.deleted_at is null and a.completed_at is null
      and a.starts_on between v_today - 1 and v_today + 4
  ),
  due as (
    select v.*, k.kind
    from visits v
    cross join lateral (values
      ('three_days', v.starts_at - interval '72 hours', v.starts_at - interval '24 hours'),
      ('day_before', v.starts_at - interval '24 hours', v.starts_at - interval '3 hours'),
      ('two_hours',  v.starts_at - interval '2 hours',  v.starts_at)
    ) as k(kind, opens_at, closes_at)
    where k.kind = any(v.reminders) and p_now >= k.opens_at and p_now < k.closes_at
  )
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select d.agency_id, u.user_id, 'appointment.reminder',
         case
           when d.kind = 'two_hours' then 'Appointment within 2 hours'
           when (d.starts_at at time zone d.tz)::date = (p_now at time zone d.tz)::date then 'Appointment today'
           when (d.starts_at at time zone d.tz)::date = (p_now at time zone d.tz)::date + 1 then 'Appointment tomorrow'
           else 'Appointment coming up'
         end,
         d.full_name || ' sees ' || d.consultant || ' on '
           || to_char(d.starts_at at time zone d.tz, 'Dy, Mon FMDD') || ' at '
           || to_char(d.starts_at at time zone d.tz, 'FMHH12:MI AM') || '.'
           || case when btrim(d.visit_address) <> '' then ' Visit at ' || btrim(d.visit_address) || '.' else '' end,
         '/plans/' || d.individual_id || '#chart-appointments', 'appointment', d.id::text,
         'appointment_reminder:' || d.id || ':' || d.kind || ':' || extract(epoch from d.starts_at)::bigint || ':' || u.user_id
  from due d
  cross join lateral private.appointment_audience(
    d.agency_id, d.individual_id, d.site_id, d.created_by, d.starts_at, d.ends_at, v_today, false) as u(user_id)
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke all on function private.sweep_appointment_reminders(timestamptz) from public, anon, authenticated;

commit;
