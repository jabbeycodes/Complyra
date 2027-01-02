-- T119: activating a medication order schedules doses from the NEXT DUE DOSE
-- onward. Before this, the MAR derived every dose slot of the activation day
-- from med_inventory.dose_times, so a dose time that had already passed when
-- the order went live was back-filled and read overdue at once.
--
-- The first dose is worked out HERE, on the order's draft -> active flip, from
-- the database clock on the agency's day (America/Chicago, as every other
-- agency-day rule in this schema), so every client gets the same schedule:
--   * the order starts in the future (start_date after the agency's today):
--     the earliest dose time on the start date;
--   * otherwise the earliest dose time at or after the current agency minute
--     today (an order activated before today's first time keeps all of
--     today's doses);
--   * every time today has passed: the earliest dose time tomorrow;
--   * PRN / no dose times: nothing is scheduled -> null (no cutoff needed).
-- Readers treat a slot (agency day, HH:MM) before (first_dose_date,
-- first_dose_time) as not scheduled: never due, overdue, unmarked or
-- "no record". The TS twin is firstDueDose() / doseSlotScheduled() in
-- src/data/doseSchedule.ts.
--
-- Scope: activation only. Existing rows keep null (no cutoff), so already
-- active orders and later days' doses are unchanged, and no tenant data is
-- touched. Idempotent.

alter table public.med_inventory
  add column if not exists first_dose_date date,
  add column if not exists first_dose_time text;

comment on column public.med_inventory.first_dose_date is
  'T119: agency day of the activated order''s first scheduled dose; slots before (first_dose_date, first_dose_time) are not scheduled. Null = no cutoff.';
comment on column public.med_inventory.first_dose_time is
  'T119: HH:MM of the activated order''s first scheduled dose (agency clock).';

-- The next due dose for dose times activated at p_at (agency clock).
create or replace function private.med_first_due_dose(
  p_times text[],
  p_start_date date,
  p_at timestamptz,
  out first_date date,
  out first_time text
)
language plpgsql
stable
set search_path = public
as $$
declare
  v_local timestamp := p_at at time zone 'America/Chicago';
  v_today date := v_local::date;
  v_now_min integer := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
  v_times text[];
begin
  select coalesce(array_agg(t order by split_part(t, ':', 1)::integer * 60 + split_part(t, ':', 2)::integer), '{}')
    into v_times
  from (
    select distinct btrim(x) as t
    from unnest(coalesce(p_times, '{}'::text[])) as x
    where btrim(x) ~ '^[0-9]{1,2}:[0-9]{2}$'
  ) s;
  if cardinality(v_times) = 0 then
    return; -- PRN / no fixed times: nothing to schedule
  end if;
  if p_start_date is not null and p_start_date > v_today then
    first_date := p_start_date;
    first_time := v_times[1];
    return;
  end if;
  select t into first_time
  from unnest(v_times) with ordinality as u(t, n)
  where split_part(t, ':', 1)::integer * 60 + split_part(t, ':', 2)::integer >= v_now_min
  order by n
  limit 1;
  if first_time is not null then
    first_date := v_today;
  else
    first_date := v_today + 1;
    first_time := v_times[1];
  end if;
end;
$$;

-- Stamp the first dose on the order's draft -> active flip. Runs AFTER the
-- workflow guard has accepted the flip (which already requires the
-- med_inventory row to exist).
create or replace function private.medication_order_stamp_first_dose()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_first record;
begin
  if old.status = 'draft' and new.status = 'active' and new.medication_id is not null then
    select f.first_date, f.first_time
      into v_first
    from public.med_inventory i,
         lateral private.med_first_due_dose(i.dose_times, new.start_date, now()) f
    where i.medication_id = new.medication_id
      and i.agency_id = new.agency_id;
    perform set_config('complyrer.med_first_dose_stamp', 'on', true);
    update public.med_inventory i
       set first_dose_date = v_first.first_date,
           first_dose_time = v_first.first_time
     where i.medication_id = new.medication_id
       and i.agency_id = new.agency_id;
    perform set_config('complyrer.med_first_dose_stamp', 'off', true);
  end if;
  return null;
end;
$$;

drop trigger if exists medication_orders_stamp_first_dose on public.medication_orders;
create trigger medication_orders_stamp_first_dose
after update of status on public.medication_orders
for each row execute function private.medication_order_stamp_first_dose();

-- Only the activation stamp may set or change the first dose: a direct
-- med_inventory write cannot move it (it would hide doses from the overdue
-- checks) or invent one.
create or replace function private.med_inventory_first_dose_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('complyrer.med_first_dose_stamp', true), 'off') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.first_dose_date is not null or new.first_dose_time is not null then
      raise exception 'The first scheduled dose is set by order activation only.'
        using errcode = 'check_violation';
    end if;
  elsif (new.first_dose_date, new.first_dose_time)
        is distinct from (old.first_dose_date, old.first_dose_time) then
    raise exception 'The first scheduled dose is set by order activation only.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists med_inventory_first_dose_guard on public.med_inventory;
create trigger med_inventory_first_dose_guard
before insert or update on public.med_inventory
for each row execute function private.med_inventory_first_dose_guard();

revoke all on function private.med_first_due_dose(text[], date, timestamptz) from public;
revoke all on function private.medication_order_stamp_first_dose() from public;
revoke all on function private.med_inventory_first_dose_guard() from public;
