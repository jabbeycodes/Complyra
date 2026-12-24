-- T749 (PR #540 retest, 2026-12-23): a visit saved for someone whose home has
-- no house manager, no assigned staff and no published shift told nobody. The
-- audience was only the scheduler, who is never sent their own change, and the
-- save said nothing about it.
--
-- When the save notice would reach no one, the agency's program managers and
-- administrators are told instead, still never the person who saved it. This is
-- the rule private.training_sheet_signed and private.notify_missed_punch_reported
-- already follow. Homes with someone to tell are unchanged.
--
-- Replaces one function from 20261222090000; the overlap guard, the audience
-- rule and the reminder sweep are not touched. Safe before or after the app.

begin;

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
  v_sent integer := 0;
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
  get diagnostics v_sent = row_count;

  -- T749: no one but the person saving would have heard, so the agency's
  -- managers do. They can already open every chart in the agency.
  if v_sent = 0 then
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select new.agency_id, m.user_id, v_type, v_title, v_body || ' No one else at the home could be told.',
           '/plans/' || new.individual_id || '#chart-appointments', 'appointment', new.id::text,
           v_type || ':' || new.id || ':' || m.user_id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    from (
      select distinct x.user_id
      from public.memberships x
      where x.agency_id = new.agency_id
        and x.role_key in ('program_manager', 'administrator')
        and (x.expires_on is null or x.expires_on >= v_today)
        and x.user_id is distinct from auth.uid()
    ) m
    on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.appointment_after_write() from public, anon, authenticated;

commit;
