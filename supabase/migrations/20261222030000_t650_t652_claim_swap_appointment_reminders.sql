-- T650 / T651 / T652 (sim 2026-12-21 evening, "Scheduling deeper FAIL").
--
--  T650. A posted open shift was invisible, with no reason, to anyone its
--        rules exclude. open_shift_eligibility tells the caller which open
--        postings at houses they can read they may take, and the plain
--        reason when they may not. open_shift_candidates tells the posting's
--        manager who can take it. Both reuse private.open_shift_blocker, the
--        same rule respond_open_shift enforces, so the words and the refusal
--        cannot disagree. Neither one changes who may take a shift.
--  T651. post_shift_swap_for lets a schedule manager post a swap for a staff
--        member in their scope. The swap still goes through the same
--        approval; who posted it is kept on the row and in the audit log.
--  T652. Appointments carry their reminder times, and a pg_cron sweep
--        queues the in-app reminders. Deduped per visit, time, kind, person.
--
-- Additive and safe to run before the app ships.

begin;

-- ---------------------------------------------------------------------------
-- T650. Eligibility, said plainly.
-- ---------------------------------------------------------------------------

create or replace function public.open_shift_eligibility()
returns table (
  shift jsonb,
  site_name text,
  blocker text,
  would_be_overtime boolean,
  week_hours numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    -- A posting the caller could not read before shows its time and house,
    -- never the manager's notes.
    case when private.can_see_open_shift(o) then to_jsonb(o)
         else to_jsonb(o) || '{"notes":""}'::jsonb end,
    s.name,
    b.blocker,
    coalesce(b.would_be_overtime, false),
    coalesce(b.week_hours, 0)
  from public.hr_open_shifts o
  join public.sites s on s.id = o.site_id
  cross join lateral private.open_shift_blocker(o, auth.uid()) b
  where o.status = 'open'
    and (o.kind = 'permanent' or o.starts_at > now())
    and private.has_permission(o.agency_id, 'hub.access')
    and (private.can_see_open_shift(o) or private.can_read_site(o.agency_id, o.site_id))
  order by o.starts_at nulls last, o.created_at;
$$;

revoke all on function public.open_shift_eligibility() from public, anon;
grant execute on function public.open_shift_eligibility() to authenticated;

create or replace function public.open_shift_candidates(p_open_shift_id uuid)
returns table (
  staff_id uuid,
  staff_name text,
  blocker text,
  would_be_overtime boolean,
  week_hours numeric
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.hr_open_shifts;
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  select * into v_row from public.hr_open_shifts where id = p_open_shift_id;
  if v_row.id is null or not private.can_manage_open_shift(v_row) then
    raise exception 'Only a manager of this posting can see who can take it.' using errcode = '42501';
  end if;
  return query
    select m.user_id, p.full_name, b.blocker,
           coalesce(b.would_be_overtime, false), coalesce(b.week_hours, 0)
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    cross join lateral private.open_shift_blocker(v_row, m.user_id) b
    where m.agency_id = v_row.agency_id
      and (m.expires_on is null or m.expires_on >= v_today)
      and m.user_id <> v_row.posted_by
      and coalesce(m.role_key, '') <> 'auditor'
      and (
        v_row.audience = 'agency'
        or b.trained
        or m.site_id = v_row.site_id
        or exists (
          select 1 from public.staff_assignments a
          where a.agency_id = v_row.agency_id and a.user_id = m.user_id
            and a.individual_id is null and a.site_id = v_row.site_id
            and a.starts_on <= v_today and (a.ends_on is null or a.ends_on >= v_today)
        )
      )
    order by (b.blocker is not null), b.would_be_overtime, p.full_name;
end;
$$;

revoke all on function public.open_shift_candidates(uuid) from public, anon;
grant execute on function public.open_shift_candidates(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- T651. A manager posts a swap for a staff member.
-- ---------------------------------------------------------------------------

alter table public.hr_shift_swaps
  add column if not exists posted_by uuid references public.profiles (id) on delete set null;

-- posted_by is a record of who acted: the server sets it, never the client.
create or replace function private.hr_shift_swap_posted_by()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.posted_by := auth.uid();
  elsif pg_trigger_depth() <= 1 then
    -- Only the foreign key's own "on delete set null" may clear it.
    new.posted_by := old.posted_by;
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_swap_posted_by() from public, anon, authenticated;

drop trigger if exists hr_shift_swaps_posted_by on public.hr_shift_swaps;
create trigger hr_shift_swaps_posted_by
before insert or update on public.hr_shift_swaps
for each row execute function private.hr_shift_swap_posted_by();

create or replace function public.post_shift_swap_for(
  p_staff_id uuid,
  p_offered_shift_id uuid,
  p_requested_shift_id uuid default null,
  p_target_staff_id uuid default null
)
returns setof public.hr_shift_swaps
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_offered public.hr_shifts;
  v_requested public.hr_shifts;
  v_swap public.hr_shift_swaps;
  v_actor text;
begin
  -- Held so two managers cannot post the same shift twice.
  select * into v_offered from public.hr_shifts where id = p_offered_shift_id for update;
  if v_offered.id is null
     or not private.has_permission(v_offered.agency_id, 'hub.manage_schedule')
     or not coalesce(
       (v_offered.site_id is not null and private.hr_scope_site(v_offered.agency_id, v_offered.site_id))
       or (v_offered.site_id is null and private.hr_scope_subject(v_offered.agency_id, p_staff_id)),
       false) then
    raise exception 'You can post a swap only for shifts at houses you schedule.' using errcode = '42501';
  end if;
  if p_staff_id is null or v_offered.staff_id is distinct from p_staff_id then
    raise exception 'That shift is not on this person''s schedule.' using errcode = 'P0001';
  end if;
  if v_offered.status <> 'published' or v_offered.starts_at <= now() then
    raise exception 'Only a published shift that has not started can be swapped.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.hr_shift_swaps w
    where w.offered_shift_id = v_offered.id and w.status = 'pending'
  ) then
    raise exception 'This shift is already offered for swap.' using errcode = 'P0001';
  end if;

  if p_target_staff_id is not null then
    if p_target_staff_id = p_staff_id then
      raise exception 'Choose a different person to take the shift.' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.memberships m
      where m.agency_id = v_offered.agency_id and m.user_id = p_target_staff_id
        and coalesce(m.role_key, '') <> 'auditor'
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    ) or not coalesce(private.hr_scope_subject(v_offered.agency_id, p_target_staff_id), false) then
      raise exception 'You can offer a swap only to staff you schedule.' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.hr_shifts s
      where s.agency_id = v_offered.agency_id and s.staff_id = p_target_staff_id
        and s.status <> 'cancelled' and s.id is distinct from p_requested_shift_id
        and s.starts_at < v_offered.ends_at and s.ends_at > v_offered.starts_at
    ) then
      raise exception 'The other person already works during this shift.' using errcode = 'P0001';
    end if;
  end if;

  if p_requested_shift_id is not null then
    select * into v_requested from public.hr_shifts
     where id = p_requested_shift_id and agency_id = v_offered.agency_id;
    if v_requested.id is null or p_target_staff_id is null
       or v_requested.staff_id is distinct from p_target_staff_id
       or v_requested.status <> 'published' or v_requested.starts_at <= now()
       or not coalesce(private.hr_scope_site(v_offered.agency_id, v_requested.site_id), false) then
      raise exception 'The shift asked for in exchange is not available.' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.hr_shifts s
      where s.agency_id = v_offered.agency_id and s.staff_id = p_staff_id
        and s.status <> 'cancelled' and s.id <> v_offered.id
        and s.starts_at < v_requested.ends_at and s.ends_at > v_requested.starts_at
    ) then
      raise exception 'The shift asked for in exchange overlaps one this person already works.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.hr_shift_swaps
    (agency_id, requester_id, offered_shift_id, requested_shift_id, target_staff_id, status)
  values (v_offered.agency_id, p_staff_id, v_offered.id, p_requested_shift_id, p_target_staff_id, 'pending')
  returning * into v_swap;

  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_offered.agency_id, auth.uid(), 'shift_swap.posted_for_staff', 'hr_shift_swap', v_swap.id,
    'Shift swap posted for a staff member: ' || private.shift_when(v_offered.starts_at, v_offered.ends_at)
      || private.shift_site_label(v_offered.site_id),
    jsonb_build_object('staff_id', p_staff_id, 'offered_shift_id', v_offered.id,
                       'requested_shift_id', p_requested_shift_id, 'target_staff_id', p_target_staff_id)
  );

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select v_offered.agency_id, n.user_id, 'hr.swap_requested', n.title, n.body,
         '/hub/schedule', 'hr_shift_swap', v_swap.id::text,
         'hr.swap_requested:' || v_swap.id || ':' || n.user_id
  from (values
    (p_staff_id, 'Your shift was offered for swap',
     coalesce(nullif(v_actor, ''), 'Your manager') || ' offered your shift '
       || private.shift_when(v_offered.starts_at, v_offered.ends_at) || private.shift_site_label(v_offered.site_id)
       || '. You still work it until the swap is approved.'),
    (p_target_staff_id, 'You were asked to take a shift',
     private.shift_when(v_offered.starts_at, v_offered.ends_at) || private.shift_site_label(v_offered.site_id)
       || '. It is not yours until the swap is approved.')
  ) as n(user_id, title, body)
  where n.user_id is not null and n.user_id is distinct from auth.uid()
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;

  return next v_swap;
end;
$$;

revoke all on function public.post_shift_swap_for(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.post_shift_swap_for(uuid, uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- T652. Appointment reminders.
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column if not exists reminders text[] not null
    default '{three_days,day_before,two_hours}';

alter table public.appointments drop constraint if exists appointments_reminders_known;
alter table public.appointments add constraint appointments_reminders_known
  check (reminders <@ array['three_days','day_before','two_hours']::text[]);

create index if not exists appointments_reminder_sweep_idx
  on public.appointments (starts_on)
  where deleted_at is null and completed_at is null;

-- Who is reminded: the home's house manager, the person who scheduled the
-- visit, and staff on a published shift at the home during it. Everyone
-- must be an active member whose role or assignment covers this Individual
-- (the notice names them), as private.can_read_individual requires.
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
  with zones as materialized (
    select name from pg_timezone_names
  ),
  visits as (
    select a.id, a.agency_id, a.individual_id, a.created_by, a.consultant, a.specialty,
           a.visit_address, a.reminders, i.site_id, i.full_name, z.tz,
           (a.starts_on + a.start_time) at time zone z.tz as starts_at,
           (a.starts_on + a.end_time) at time zone z.tz as ends_at
    from public.appointments a
    join public.agencies g on g.id = a.agency_id and g.status = 'active'
    join public.individuals i on i.id = a.individual_id and i.agency_id = a.agency_id and i.status = 'active'
    -- A stored zone the server does not know must not stop the sweep.
    cross join lateral (
      select case when a.timezone in (select name from zones) then a.timezone else 'America/Chicago' end as tz
    ) z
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
  select distinct d.agency_id, m.user_id, 'appointment.reminder',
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
         'appointment_reminder:' || d.id || ':' || d.kind || ':' || extract(epoch from d.starts_at)::bigint || ':' || m.user_id
  from due d
  join public.memberships m on m.agency_id = d.agency_id
    and (m.expires_on is null or m.expires_on >= v_today)
  cross join lateral (
    select
      m.site_id is not distinct from d.site_id and d.site_id is not null as home,
      exists (
        select 1 from public.staff_assignments a
        where a.agency_id = d.agency_id and a.user_id = m.user_id
          and a.individual_id is null and a.site_id = d.site_id
          and a.starts_on <= v_today and (a.ends_on is null or a.ends_on >= v_today)
      ) as assigned_house,
      exists (
        select 1 from public.staff_assignments a
        where a.agency_id = d.agency_id and a.user_id = m.user_id and a.individual_id = d.individual_id
          and a.starts_on <= v_today and (a.ends_on is null or a.ends_on >= v_today)
      ) as assigned_person
  ) c
  where (
      c.home
      or (m.role_key in ('dsp','nurse','house_manager') and (c.assigned_house or c.assigned_person))
      or m.role_key in ('administrator','compliance_admin','degreed_professional_manager','program_manager')
    )
    and (
      m.user_id = d.created_by
      or (m.role_key = 'house_manager' and (c.home or c.assigned_house))
      or exists (
        select 1 from public.hr_shifts h
        where h.agency_id = d.agency_id and h.site_id = d.site_id and h.staff_id = m.user_id
          and h.status = 'published' and h.starts_at < d.ends_at and h.ends_at > d.starts_at
      )
    )
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke all on function private.sweep_appointment_reminders(timestamptz) from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('appointment-reminders', '*/15 * * * *', 'select private.sweep_appointment_reminders()');
  end if;
end $$;

commit;
