-- ============================================================================
-- D71 — GPS-locked clock-in (Josh, 2026-12-20, "Build it as designed"):
--   "The clock ins must be gps locked one can only sign in when at the house,
--    the program site is usually the actual address".
--
-- What this migration adds:
--   1. SITE PIN. sites gains latitude / longitude (the house pin),
--      geofence_radius_m (default 150 m, 50–1000), gps_required (the per-house
--      off switch, on by default — it only bites once a pin is set),
--      pin_source (geocoded | device | manual) and who/when set the pin.
--      Changed only by holders of timeclock.manage_remote_punch (the same
--      grantable permission that owns the house phone clock switch, D64
--      ripple) through public.set_site_gps_pin(); a BEFORE trigger refuses a
--      direct client write of the pin columns without it (sites_write is no
--      side door). Every change is in Activity (site.gps_pin_changed).
--   2. SERVER-SIDE ENFORCEMENT on hr_punches (BEFORE INSERT trigger
--      hr_punches_b_geofence). A phone / web punch (the signed-in person
--      punching for themselves, not the kiosk) sends punch_lat / punch_lng /
--      accuracy_m; the trigger computes the haversine distance to the
--      person's houses and stores distance_m + geofence_site_id. The client
--      can never set distance_m, geofence_site_id or the location flags.
--      punch_lat / punch_lng are write-only: the trigger judges them, moves
--      them to private.hr_punch_locations and blanks them, so no read of a
--      punch by anyone (table, function result, realtime) carries where a
--      person stood. The app reads the distance and the house.
--      Only a location that decided the punch is kept: usable (500 m or
--      better, a real place on the map) and every house locked. Anything else
--      is dropped, so "no location was shared" is true of the record too.
--        - Inside a locked house's radius (+ an accuracy allowance capped at
--          the radius): accepted.
--        - Clock-in (and a transfer, judged against its destination house)
--          outside: refused — "You look about X from {house}. Clock in when
--          you arrive at the house."
--        - Any punch with no fix (location denied / unavailable, malformed, or
--          accuracy worse than 500 m): accepted and flagged no_location. A phone that
--          cannot or may not share its location never blocks care work; the
--          manager sees it in the exception queue instead.
--        - Clock-out outside: accepted and stored, flagged outside_geofence.
--          Both flags reach the #495 exception queue as location exceptions.
--        - Android mock location (location_mock = true): accepted, flagged
--          mock_location — never a hard block.
--   3. EXEMPT: the kiosk (verification_method = 'kiosk_pin'), and every
--      punch written for someone else — manager add / edit, an approved
--      missed-punch report — which already carry their own audit trail; and
--      service-role / system writes (no auth.uid()).
--   4. NO PIN: a house with no pin, or with gps_required turned off, keeps
--      today's behaviour. A person checks against their home house plus
--      their active house-level assignments (the roster's rule); if any of
--      those houses is unlocked the punch cannot be judged: it is accepted
--      and nothing about its location is stored or flagged.
--      public.clock_location_required() tells the Time Clock screen whether
--      to ask for location at all.
--   5. EXCEPTION QUEUE. Three non-critical kinds join the #495 derivation:
--      away_from_house, no_location, mock_location (keys "<kind>:<punch id>").
--      The original derivation is kept verbatim as
--      private.derive_time_exceptions_core; private.derive_time_exceptions
--      now returns core + location rows, so the queue read, acknowledgment,
--      auto-resolve and the approval gate all see them unchanged. Non-critical
--      — a location exception never blocks timecard approval.
--      public.list_time_exceptions is wrapped the same way, to add the
--      distance and the punch kind to those rows.
--   6. AUDIT. A flagged punch writes timeclock.location_flagged to Activity
--      (distance and house, never coordinates), and the location columns and
--      flags cannot be changed after the punch is written.
--
-- Distance is plain haversine on double precision (mean Earth radius
-- 6,371,008.8 m) — no PostGIS dependency for a single point-to-point check at
-- house scale, where haversine error is centimetres.
--
-- Idempotent: if-not-exists DDL, create-or-replace functions, drop-if-exists
-- triggers / constraints, guarded rename.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. The house pin.
-- ----------------------------------------------------------------------------

alter table public.sites
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists geofence_radius_m integer not null default 150,
  add column if not exists gps_required boolean not null default true,
  add column if not exists pin_source text,
  add column if not exists pin_set_by uuid references public.profiles (id) on delete set null,
  add column if not exists pin_set_at timestamptz;

alter table public.sites drop constraint if exists sites_pin_pair;
alter table public.sites add constraint sites_pin_pair
  check ((latitude is null) = (longitude is null));
alter table public.sites drop constraint if exists sites_pin_range;
alter table public.sites add constraint sites_pin_range
  check ((latitude is null or latitude between -90 and 90)
     and (longitude is null or longitude between -180 and 180));
alter table public.sites drop constraint if exists sites_geofence_radius;
alter table public.sites add constraint sites_geofence_radius
  check (geofence_radius_m between 50 and 1000);
alter table public.sites drop constraint if exists sites_pin_source;
alter table public.sites add constraint sites_pin_source
  check (pin_source is null or pin_source in ('geocoded', 'device', 'manual'));

comment on column public.sites.latitude is
  'D71 house pin latitude (WGS84). With longitude, turns on the GPS clock-in lock when gps_required is on.';
comment on column public.sites.longitude is
  'D71 house pin longitude (WGS84).';
comment on column public.sites.geofence_radius_m is
  'D71: how far from the pin (metres) a phone clock-in counts as at the house. Default 150.';
comment on column public.sites.gps_required is
  'D71: per-house GPS lock switch. On by default; it only applies once the house has a pin.';
comment on column public.sites.pin_source is
  'D71: how the pin was set — geocoded (from the address), device (someone stood at the house), manual (typed).';

-- ----------------------------------------------------------------------------
-- 2. Where a phone punch was taken.
-- ----------------------------------------------------------------------------

alter table public.hr_punches
  add column if not exists punch_lat double precision,
  add column if not exists punch_lng double precision,
  add column if not exists accuracy_m double precision,
  add column if not exists distance_m integer,
  add column if not exists geofence_site_id uuid references public.sites (id) on delete set null,
  add column if not exists location_mock boolean not null default false;

alter table public.hr_punches drop constraint if exists hr_punches_location_range;
alter table public.hr_punches add constraint hr_punches_location_range
  check ((accuracy_m is null or accuracy_m >= 0)
     and (distance_m is null or distance_m >= 0));
-- Checked after the insert trigger has moved the coordinates out: a readable
-- punch row can never hold them, whatever wrote it.
alter table public.hr_punches drop constraint if exists hr_punches_no_coordinates;
alter table public.hr_punches add constraint hr_punches_no_coordinates
  check (punch_lat is null and punch_lng is null);

-- The coordinates themselves: evidence for a dispute, readable only by the
-- database owner. Same shape as private.hr_staff_ssn_last4 (T262): the private
-- schema is not served by the API, no app role holds a right on the table and
-- no function returns it. The key is checked at commit because the row is
-- written by the punch's own BEFORE INSERT trigger.
create table if not exists private.hr_punch_locations (
  punch_id uuid primary key references public.hr_punches (id) on delete cascade
    deferrable initially deferred,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180)
);
alter table private.hr_punch_locations enable row level security;
revoke all on table private.hr_punch_locations from public, anon, authenticated;
comment on table private.hr_punch_locations is
  'D71: the raw coordinates that decided a phone punch (usable fix, every house locked). Kept as evidence; no app role can read them and no function returns them.';

comment on column public.hr_punches.punch_lat is
  'D71: write-only. The phone sends its latitude here; the insert trigger moves it to private.hr_punch_locations when it decided the punch and drops it otherwise, so it always reads null.';
comment on column public.hr_punches.punch_lng is
  'D71: write-only, like punch_lat.';
comment on column public.hr_punches.accuracy_m is
  'D71: the reported accuracy (metres) of the location that decided the punch. Worse than 500 m counts as no location and is not kept.';
comment on column public.hr_punches.distance_m is
  'D71: server-computed haversine distance (metres) from the punch to geofence_site_id''s pin. Never client-written.';
comment on column public.hr_punches.geofence_site_id is
  'D71: the house the punch was checked against (the matched house, or the nearest locked one).';
comment on column public.hr_punches.location_mock is
  'D71: the device reported a mock (simulated) location. Flagged as an exception, never blocked.';

-- ----------------------------------------------------------------------------
-- 3. Distance helpers.
-- ----------------------------------------------------------------------------

create or replace function private.haversine_m(
  p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
parallel safe
as $$
  select 2 * 6371008.8 * asin(least(1.0, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;
grant execute on function private.haversine_m(double precision, double precision, double precision, double precision) to authenticated;

-- "900 feet", "0.4 miles", "12 miles" — US words for a plain sentence.
-- numeric round() (half away from zero) so the TS mirror matches exactly.
-- Mirror: describeDistance in src/data/geofence.ts.
create or replace function private.describe_distance(p_meters double precision)
returns text
language sql
immutable
as $$
  select case
    when p_meters is null then 'an unknown distance'
    when p_meters * 3.28084 < 1000 then
      greatest(50, round((p_meters * 3.28084 / 50)::numeric) * 50)::int::text || ' feet'
    when p_meters / 1609.344 < 9.95 then
      case when round((p_meters / 1609.344)::numeric, 1) = 1.0 then '1 mile'
           else to_char(round((p_meters / 1609.344)::numeric, 1), 'FM990.0') || ' miles' end
    else round((p_meters / 1609.344)::numeric)::int::text || ' miles'
  end;
$$;

-- The plain refusal. Mirror: geofenceOutsideMessage in src/data/geofence.ts.
create or replace function private.geofence_outside_message(p_meters double precision, p_house text)
returns text
language sql
immutable
as $$
  select format('You look about %s from %s. Clock in when you arrive at the house.',
    private.describe_distance(p_meters), coalesce(nullif(btrim(p_house), ''), 'the house'));
$$;

-- ----------------------------------------------------------------------------
-- 4. Which houses a person's phone punch is checked against.
--    p_site_id set (a transfer's destination) = that house only. Otherwise
--    the membership home house plus active HOUSE-level assignments (D68: a
--    person-level assignment never opens a house). locked = pinned and
--    gps_required.
-- ----------------------------------------------------------------------------

create or replace function private.clock_geofence_houses(
  p_agency_id uuid, p_user_id uuid, p_site_id uuid default null
)
returns table (
  site_id uuid,
  site_name text,
  latitude double precision,
  longitude double precision,
  radius_m integer,
  locked boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with candidate as (
    select p_site_id as id where p_site_id is not null
    union
    select m.site_id
    from public.memberships m
    where p_site_id is null
      and m.agency_id = p_agency_id and m.user_id = p_user_id and m.site_id is not null
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    union
    select a.site_id
    from public.staff_assignments a
    where p_site_id is null
      and a.agency_id = p_agency_id and a.user_id = p_user_id
      and a.individual_id is null and a.site_id is not null
      and a.starts_on <= (now() at time zone 'America/Chicago')::date
      and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
  )
  select s.id, s.name, s.latitude, s.longitude, s.geofence_radius_m,
    (s.latitude is not null and s.longitude is not null and s.gps_required)
  from candidate c
  join public.sites s on s.id = c.id and s.agency_id = p_agency_id;
$$;
revoke all on function private.clock_geofence_houses(uuid, uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. The enforcement trigger.
-- ----------------------------------------------------------------------------

create or replace function private.enforce_punch_geofence()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lat double precision := new.punch_lat;
  v_lng double precision := new.punch_lng;
  v_accuracy double precision := new.accuracy_m;
  v_mock boolean := coalesce(new.location_mock, false);
  v_is_in boolean;
  v_has_fix boolean;
  v_any_locked boolean := false;
  v_any_unlocked boolean := false;
  v_best_site uuid;
  v_best_name text;
  v_best_d double precision;
  v_best_inside boolean := false;
  v_d double precision;
  v_inside boolean;
  h record;
begin
  -- Server-owned: no client sets the distance, the checked house or a
  -- location flag.
  new.exception_flags := array(
    select f from unnest(coalesce(new.exception_flags, '{}'::text[])) f
    where f not in ('outside_geofence', 'no_location', 'mock_location')
  );
  new.distance_m := null;
  new.geofence_site_id := null;
  -- Coordinates never stay on the readable row, whoever wrote it. The other
  -- location facts are put back below only if they decide the punch.
  new.punch_lat := null;
  new.punch_lng := null;
  new.accuracy_m := null;
  new.location_mock := false;

  -- Exempt: the kiosk, a punch written for someone else (manager add /
  -- edit, an approved missed-punch report — each with its own audit trail),
  -- and service-role / system writes.
  if auth.uid() is null
     or new.verification_method = 'kiosk_pin'
     or new.staff_id is distinct from auth.uid() then
    return new;
  end if;
  if new.kind not in ('in', 'out', 'transfer') then
    return new; -- historical break kinds are refused by hr_punches_0_no_new_break
  end if;

  v_is_in := new.kind in ('in', 'transfer');
  -- Missing, out of range, NaN or infinite: no fix, never an error. (NaN sorts
  -- above every number, so "between" is false for it.)
  -- Mirror: hasUsableFix in src/data/geofence.ts.
  v_has_fix := coalesce(v_lat between -90 and 90 and v_lng between -180 and 180
    and v_accuracy between 0 and 500, false);

  for h in
    select * from private.clock_geofence_houses(
      new.agency_id, new.staff_id,
      case when new.kind = 'transfer' then new.site_id end
    )
  loop
    if not h.locked then
      v_any_unlocked := true;
      continue;
    end if;
    v_any_locked := true;
    if v_has_fix then
      v_d := private.haversine_m(v_lat, v_lng, h.latitude, h.longitude);
      v_inside := v_d <= h.radius_m + least(v_accuracy, h.radius_m::double precision);
      if v_best_site is null
         or (v_inside and not v_best_inside)
         or (v_inside = v_best_inside and v_d < v_best_d) then
        v_best_site := h.site_id;
        v_best_name := h.site_name;
        v_best_d := v_d;
        v_best_inside := v_inside;
      end if;
    elsif v_best_site is null or h.site_name < v_best_name then
      v_best_site := h.site_id;
      v_best_name := h.site_name;
    end if;
  end loop;

  -- No pin anywhere this person works, or they may be at a house that has no
  -- pin (or has the lock off): the punch cannot be judged. Today's behaviour,
  -- and nothing about the location is kept.
  if v_any_unlocked or not v_any_locked then
    return new;
  end if;

  if v_is_in and v_has_fix and not v_best_inside then
    raise exception '%', private.geofence_outside_message(v_best_d, v_best_name) using errcode = 'P0001';
  end if;

  -- From here the punch was judged and is being saved.
  new.geofence_site_id := v_best_site;
  if v_mock then
    new.location_mock := true;
    new.exception_flags := array_append(new.exception_flags, 'mock_location');
  end if;

  if not v_has_fix then
    -- Saved without a location, and flagged for the manager.
    new.exception_flags := array_append(new.exception_flags, 'no_location');
    return new;
  end if;

  new.accuracy_m := v_accuracy;
  new.distance_m := round(v_best_d::numeric)::integer;
  insert into private.hr_punch_locations (punch_id, latitude, longitude)
  values (new.id, v_lat, v_lng);
  if not v_best_inside then
    -- A clock-out away from the house.
    new.exception_flags := array_append(new.exception_flags, 'outside_geofence');
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_punch_geofence() from public;

drop trigger if exists hr_punches_b_geofence on public.hr_punches;
create trigger hr_punches_b_geofence before insert on public.hr_punches
for each row execute function private.enforce_punch_geofence();

-- The location columns are evidence of where a punch was taken: they never
-- change after the punch is written (a manager edit changes the time, not
-- where the phone was). The location flags are frozen with them, so an edit
-- cannot quietly take a punch out of the exception queue; other flags still
-- change.
create or replace function private.freeze_punch_location()
returns trigger
language plpgsql
as $$
begin
  new.punch_lat := old.punch_lat;
  new.punch_lng := old.punch_lng;
  new.accuracy_m := old.accuracy_m;
  new.distance_m := old.distance_m;
  new.geofence_site_id := old.geofence_site_id;
  new.location_mock := old.location_mock;
  new.exception_flags := array(
    select f from unnest(coalesce(new.exception_flags, '{}'::text[])) f
    where f not in ('outside_geofence', 'no_location', 'mock_location')
  ) || array(
    select f from unnest(coalesce(old.exception_flags, '{}'::text[])) f
    where f in ('outside_geofence', 'no_location', 'mock_location')
  );
  return new;
end;
$$;
revoke all on function private.freeze_punch_location() from public;

drop trigger if exists hr_punches_b_geofence_frozen on public.hr_punches;
create trigger hr_punches_b_geofence_frozen before update on public.hr_punches
for each row execute function private.freeze_punch_location();

-- A flagged punch is in Activity with the distance and the house. The clock-in
-- itself is already there (hr_punches_audit_clock), so an ordinary punch adds
-- nothing. No coordinates: Activity has a wider audience than the punch row.
create or replace function private.audit_punch_location()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff text;
  v_house text;
  v_where text;
begin
  select nullif(btrim(full_name), '') into v_staff from public.profiles where id = new.staff_id;
  select nullif(btrim(name), '') into v_house from public.sites where id = new.geofence_site_id;
  v_where := case
    when 'no_location' = any(new.exception_flags)
      then format('with no location shared (%s)', coalesce(v_house, 'no house set'))
    when new.distance_m is not null
      then format('about %s from %s', private.describe_distance(new.distance_m), coalesce(v_house, 'the house'))
    else 'from a phone'
  end;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.staff_id, 'timeclock.location_flagged', 'hr_punch', new.id,
    format('%s %s %s%s.', coalesce(v_staff, 'A staff member'),
      case new.kind when 'in' then 'clocked in' when 'out' then 'clocked out' else 'transferred' end,
      v_where,
      case when 'mock_location' = any(new.exception_flags) then ' (simulated location)' else '' end),
    jsonb_build_object('staff_id', new.staff_id, 'kind', new.kind, 'site_id', new.geofence_site_id,
      'distance_m', new.distance_m, 'flags', to_jsonb(new.exception_flags)));
  return null;
end;
$$;
revoke all on function private.audit_punch_location() from public;

drop trigger if exists hr_punches_audit_location on public.hr_punches;
create trigger hr_punches_audit_location after insert on public.hr_punches
for each row when (new.exception_flags && array['outside_geofence', 'no_location', 'mock_location']::text[])
execute function private.audit_punch_location();

-- ----------------------------------------------------------------------------
-- 6. For the Time Clock screen: ask for location only when it decides the
--    punch (every house the person works at is locked).
-- ----------------------------------------------------------------------------

create or replace function public.clock_location_required(p_agency_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with agency as (
    select coalesce(p_agency_id, (select p.home_agency_id from public.profiles p where p.id = auth.uid())) as id
  ), houses as (
    select h.locked
    from agency a, private.clock_geofence_houses(a.id, auth.uid(), null) h
    where auth.uid() is not null and a.id is not null
  )
  select coalesce(bool_or(locked), false) and coalesce(bool_and(locked), false) from houses;
$$;
revoke all on function public.clock_location_required(uuid) from public, anon;
grant execute on function public.clock_location_required(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Admin: list and set house pins (timeclock.manage_remote_punch).
-- ----------------------------------------------------------------------------

create or replace function public.list_site_gps_pins(p_agency_id uuid)
returns table (
  id uuid,
  name text,
  address text,
  city text,
  zip text,
  state_code text,
  latitude double precision,
  longitude double precision,
  geofence_radius_m integer,
  gps_required boolean,
  pin_source text,
  pin_set_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_agency_id is null or not private.has_permission(p_agency_id, 'timeclock.manage_remote_punch') then
    return;
  end if;
  return query
    select s.id, s.name, s.address,
      nullif(btrim(sf.facts ->> 'city'), ''), nullif(btrim(sf.facts ->> 'zip'), ''),
      ag.state_code,
      s.latitude, s.longitude, s.geofence_radius_m, s.gps_required, s.pin_source, s.pin_set_at
    from public.sites s
    join public.agencies ag on ag.id = s.agency_id
    left join public.site_facts sf on sf.site_id = s.id
    where s.agency_id = p_agency_id
    order by s.name;
end;
$$;
revoke all on function public.list_site_gps_pins(uuid) from public, anon;
grant execute on function public.list_site_gps_pins(uuid) to authenticated;

create or replace function public.set_site_gps_pin(
  p_site_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_radius_m integer default 150,
  p_gps_required boolean default true,
  p_source text default 'manual'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
begin
  select agency_id into v_agency from public.sites where id = p_site_id;
  if v_agency is null or not private.has_permission(v_agency, 'timeclock.manage_remote_punch') then
    raise exception 'You don''t have permission to change the house pin.' using errcode = '42501';
  end if;
  if (p_latitude is null) <> (p_longitude is null) then
    raise exception 'Enter both numbers of the pin, or clear both.' using errcode = 'P0001';
  end if;
  if p_latitude is not null and (p_latitude not between -90 and 90 or p_longitude not between -180 and 180) then
    raise exception 'That pin is not a place on the map. Check the numbers.' using errcode = 'P0001';
  end if;
  if coalesce(p_radius_m, 150) not between 50 and 1000 then
    raise exception 'Pick a distance between 50 and 1000 meters.' using errcode = 'P0001';
  end if;
  if p_latitude is not null and coalesce(p_source, 'manual') not in ('geocoded', 'device', 'manual') then
    raise exception 'Unknown pin source.' using errcode = 'P0001';
  end if;
  update public.sites
  set latitude = p_latitude,
      longitude = p_longitude,
      geofence_radius_m = coalesce(p_radius_m, 150),
      gps_required = coalesce(p_gps_required, true),
      pin_source = case when p_latitude is null then null else coalesce(p_source, 'manual') end,
      pin_set_by = auth.uid(),
      pin_set_at = now()
  where id = p_site_id;
end;
$$;
revoke all on function public.set_site_gps_pin(uuid, double precision, double precision, integer, boolean, text) from public, anon;
grant execute on function public.set_site_gps_pin(uuid, double precision, double precision, integer, boolean, text) to authenticated;

-- sites_write is no side door for the pin.
create or replace function private.guard_site_gps_pin()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null or current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if (new.latitude is not null or new.longitude is not null or new.gps_required is distinct from true
        or new.geofence_radius_m is distinct from 150)
       and not private.has_permission(new.agency_id, 'timeclock.manage_remote_punch') then
      raise exception 'You don''t have permission to change the house pin.' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.latitude, new.longitude, new.geofence_radius_m, new.gps_required, new.pin_source)
       is distinct from (old.latitude, old.longitude, old.geofence_radius_m, old.gps_required, old.pin_source)
     and not private.has_permission(new.agency_id, 'timeclock.manage_remote_punch') then
    raise exception 'You don''t have permission to change the house pin.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists sites_guard_gps_pin on public.sites;
create trigger sites_guard_gps_pin
before insert or update of latitude, longitude, geofence_radius_m, gps_required, pin_source on public.sites
for each row execute function private.guard_site_gps_pin();

create or replace function private.audit_site_gps_pin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_detail text;
begin
  if (new.latitude, new.longitude, new.geofence_radius_m, new.gps_required)
     is not distinct from (old.latitude, old.longitude, old.geofence_radius_m, old.gps_required) then
    return new;
  end if;
  v_detail := case
    when new.latitude is null and old.latitude is not null then 'House pin cleared for ' || new.name
    when new.latitude is null then 'GPS clock-in settings changed for ' || new.name
    when old.latitude is null then format('House pin set for %s (%s m)', new.name, new.geofence_radius_m)
    else format('House pin changed for %s (%s m)', new.name, new.geofence_radius_m)
  end || case when new.gps_required then '' else ' — GPS lock is off' end;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    new.agency_id, auth.uid(), 'site.gps_pin_changed', 'site', new.id, v_detail,
    jsonb_build_object(
      'latitude', new.latitude, 'longitude', new.longitude,
      'radius_m', new.geofence_radius_m, 'gps_required', new.gps_required,
      'source', new.pin_source,
      'previous', jsonb_build_object('latitude', old.latitude, 'longitude', old.longitude,
        'radius_m', old.geofence_radius_m, 'gps_required', old.gps_required))
  );
  return new;
end;
$$;

drop trigger if exists sites_audit_gps_pin on public.sites;
create trigger sites_audit_gps_pin
after update of latitude, longitude, geofence_radius_m, gps_required on public.sites
for each row execute function private.audit_site_gps_pin();

-- ----------------------------------------------------------------------------
-- 8. The #495 exception queue: location exceptions.
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('private.derive_time_exceptions_core(uuid, date, date, uuid)') is null then
    alter function private.derive_time_exceptions(uuid, date, date, uuid)
      rename to derive_time_exceptions_core;
  end if;
end
$$;
revoke all on function private.derive_time_exceptions_core(uuid, date, date, uuid) from public, anon, authenticated;

create or replace function private.derive_time_exceptions(
  p_agency_id uuid, p_from date, p_to date, p_staff_id uuid default null
)
returns table (
  ex_key text,
  ex_kind text,
  ex_severity text,
  ex_staff_id uuid,
  ex_site_id uuid,
  ex_work_date date,
  ex_at timestamptz,
  ex_punch_id uuid,
  ex_report_id uuid,
  ex_punch_at timestamptz,
  ex_shift_starts_at timestamptz,
  ex_shift_ends_at timestamptz,
  ex_worked_minutes integer,
  ex_scheduled_minutes integer
)
language sql
stable
security definer
set search_path = public
as $$
  select * from private.derive_time_exceptions_core(p_agency_id, p_from, p_to, p_staff_id)
  union all
  select
    k.kind || ':' || hp.id::text, k.kind, 'non_critical'::text,
    hp.staff_id, coalesce(hp.site_id, hp.geofence_site_id),
    (hp.punched_at at time zone 'America/Chicago')::date,
    hp.punched_at, hp.id, null::uuid, hp.punched_at,
    null::timestamptz, null::timestamptz, null::integer, null::integer
  from public.hr_punches hp
  cross join lateral (
    select 'away_from_house'::text as kind where 'outside_geofence' = any(hp.exception_flags)
    union all
    select 'no_location'::text where 'no_location' = any(hp.exception_flags)
    union all
    select 'mock_location'::text where 'mock_location' = any(hp.exception_flags)
  ) k
  where hp.agency_id = p_agency_id
    and (p_staff_id is null or hp.staff_id = p_staff_id)
    and hp.punched_at >= ((p_from)::timestamp at time zone 'America/Chicago')
    and hp.punched_at < ((p_to + 1)::timestamp at time zone 'America/Chicago')
    and hp.exception_flags && array['outside_geofence', 'no_location', 'mock_location']::text[];
$$;
revoke all on function private.derive_time_exceptions(uuid, date, date, uuid) from public, anon, authenticated;

-- The queue read, with where the punch was taken. The scope checks stay in the
-- original function, untouched: this only adds the distance and the punch kind
-- to the location rows it already decided the caller may see.
do $$
begin
  if to_regprocedure('private.list_time_exceptions_core(date, date)') is null then
    alter function public.list_time_exceptions(date, date) rename to list_time_exceptions_core;
    alter function public.list_time_exceptions_core(date, date) set schema private;
  end if;
end
$$;
revoke all on function private.list_time_exceptions_core(date, date) from public, anon, authenticated;

create or replace function public.list_time_exceptions(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select core.payload || jsonb_build_object('derived', coalesce((
    select jsonb_agg(
      case when d.e ->> 'kind' in ('away_from_house', 'no_location', 'mock_location')
        then d.e || jsonb_build_object('punch_kind', hp.kind, 'distance_m', hp.distance_m)
        else d.e end
      order by d.n)
    from jsonb_array_elements(core.payload -> 'derived') with ordinality as d(e, n)
    left join public.hr_punches hp on hp.id = (d.e ->> 'punch_id')::uuid
  ), '[]'::jsonb))
  from (select private.list_time_exceptions_core(p_from, p_to) as payload) core;
$$;
revoke all on function public.list_time_exceptions(date, date) from public, anon;
grant execute on function public.list_time_exceptions(date, date) to authenticated;

alter table public.hr_time_exception_acks drop constraint if exists hr_time_exception_acks_kind;
alter table public.hr_time_exception_acks add constraint hr_time_exception_acks_kind check (kind in (
  'missed_out', 'missed_in', 'extra_in', 'late_in', 'early_out',
  'over_schedule', 'offline_punch', 'auto_clockout',
  'away_from_house', 'no_location', 'mock_location'));

create or replace function private.time_exception_label(p_kind text)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'missed_out' then 'a missed clock-out'
    when 'missed_in' then 'a missed clock-in'
    when 'extra_in' then 'a double clock-in'
    when 'reported_missed_punch' then 'a reported missed punch'
    when 'late_in' then 'a late clock-in'
    when 'early_out' then 'an early clock-out'
    when 'over_schedule' then 'time worked past the schedule'
    when 'offline_punch' then 'a punch recorded offline'
    when 'auto_clockout' then 'a clock-out set by the system'
    when 'away_from_house' then 'a clock-out away from the house'
    when 'no_location' then 'a punch with no location'
    when 'mock_location' then 'a punch from a simulated location'
    else 'a time exception'
  end;
$$;

-- ----------------------------------------------------------------------------
-- 9. Guardrail.
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regprocedure('private.derive_time_exceptions_core(uuid, date, date, uuid)') is null
     or to_regprocedure('private.derive_time_exceptions(uuid, date, date, uuid)') is null
     or to_regprocedure('private.list_time_exceptions_core(date, date)') is null
     or to_regprocedure('public.list_time_exceptions(date, date)') is null then
    raise exception 'D71 guard: the exception derivation is missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'hr_punches_b_geofence'
                 and tgrelid = 'public.hr_punches'::regclass) then
    raise exception 'D71 guard: hr_punches_b_geofence is missing';
  end if;
end
$$;

commit;
