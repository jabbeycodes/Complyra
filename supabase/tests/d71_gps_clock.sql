-- D71 GPS-LOCKED CLOCK-IN (Josh, 2026-12-20): "The clock ins must be gps
-- locked one can only sign in when at the house". Proves, at the data layer:
-- a house with no pin keeps today's behaviour; only holders of
-- timeclock.manage_remote_punch set the pin (HR by default; a house manager
-- and a DSP are refused; a direct sites write is no side door), and every
-- change is audited; with a pin, a phone clock-in inside the radius is
-- accepted with the server-computed distance, outside is refused in plain
-- words, with no fix (location denied, unavailable, or accuracy worse than
-- 500 m) is accepted and flagged; nobody can erase that flag; the flag is in
-- the Activity log; another agency can neither read, set nor use any of it;
-- the client cannot forge the distance or the location flags; a clock-out away from the
-- house is accepted and flagged into the #495 exception queue (and can be
-- acknowledged); a mock location is flagged, not blocked; the kiosk and a
-- manager's punch for staff are exempt; the per-house lock can be turned off;
-- clock_location_required() answers the Time Clock screen; raw coordinates are
-- kept out of every row the app can read, for the person and the manager alike;
-- a location that did not decide the punch (worse than 500 m, not a place on the
-- map, or any of the person's houses not locked) is not kept at all, and a
-- malformed one never blocks a punch.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(87);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7100000-0000-0000-0000-000000000001','GPS clock agency','GPSC-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name,address) values
 ('c7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','b7100000-0000-0000-0000-000000000001','Home A','100 Main St'),
 ('c7100000-0000-0000-0000-000000000002','a7100000-0000-0000-0000-000000000001','b7100000-0000-0000-0000-000000000001','Home B','200 Oak St');
insert into auth.users(id,email) values
 ('d7100000-0000-0000-0000-000000000001','gps-dsp-a@example.invalid'),
 ('d7100000-0000-0000-0000-000000000002','gps-dsp-b@example.invalid'),
 ('d7100000-0000-0000-0000-000000000003','gps-hm-a@example.invalid'),
 ('d7100000-0000-0000-0000-000000000004','gps-hr@example.invalid'),
 ('d7100000-0000-0000-0000-000000000005','gps-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7100000-0000-0000-0000-000000000001'
 where id::text like 'd7100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','dsp','dsp','c7100000-0000-0000-0000-000000000001'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','dsp','dsp','c7100000-0000-0000-0000-000000000002'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000003','manager','house_manager','c7100000-0000-0000-0000-000000000001'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000004','hr','hr',null),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000005','manager','program_manager',null);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','hub.remote_punch','d7100000-0000-0000-0000-000000000004'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','hub.remote_punch','d7100000-0000-0000-0000-000000000004');

-- 1-2. No pin: today's behaviour.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is((select count(*)::int from list_site_gps_pins('a7100000-0000-0000-0000-000000000001')), 0, 'A DSP lists no pins');
select is(clock_location_required(), false, 'No pin: the Time Clock does not ask for location');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web')$$, 'No pin: a phone clock-in with no location is accepted');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
delete from hr_punches where agency_id='a7100000-0000-0000-0000-000000000001';

-- 3-8. Who sets the pin.
select is((select gps_required from sites where id='c7100000-0000-0000-0000-000000000001'), true, 'The GPS lock switch is on by default');
select is((select geofence_radius_m from sites where id='c7100000-0000-0000-0000-000000000001'), 150, 'The radius defaults to 150 m');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select set_site_gps_pin('c7100000-0000-0000-0000-000000000001', 38.627, -90.1994, 150, true, 'manual')$$, '42501', null, 'A house manager cannot set the pin by default');
select is((select count(*)::int from list_site_gps_pins('a7100000-0000-0000-0000-000000000001')), 0, 'A house manager without the permission lists no pins (geocode-address refuses them on this)');
reset role;
-- A program manager may write sites (sites_write) but does not hold the pin.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select throws_ok($$update sites set latitude = 38.627, longitude = -90.1994 where id='c7100000-0000-0000-0000-000000000001'$$, '42501', null, 'A direct sites write is no side door for the pin');
select is((select count(*)::int from list_site_gps_pins('a7100000-0000-0000-0000-000000000001')), 0, 'A program manager without the permission lists no pins');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select lives_ok($$select set_site_gps_pin('c7100000-0000-0000-0000-000000000001', 38.627, -90.1994, 150, true, 'geocoded')$$, 'HR sets the Home A pin');
select is((select count(*)::int from list_site_gps_pins('a7100000-0000-0000-0000-000000000001')), 2, 'HR lists every house pin');
reset role;
select is((select count(*)::int from audit_events where action='site.gps_pin_changed' and target_id='c7100000-0000-0000-0000-000000000001' and actor_id='d7100000-0000-0000-0000-000000000004'), 1, 'The pin change is audited with who made it');

-- 10-17. Home A staff, pinned and locked.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is(clock_location_required('a7100000-0000-0000-0000-000000000001'), true, 'Pinned: the Time Clock asks for location');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m,distance_m,exception_flags) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.6275,-90.1994,20,1,'{outside_geofence}')$$, 'Inside the radius: the clock-in is accepted');
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.6328,-90.1994,15)$$, 'P0001', 'You look about 0.4 miles from Home A. Clock in when you arrive at the house.', 'Outside: the clock-in is refused in plain words');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','no-fix')$$, 'Location denied: the phone clock-in is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','rough',38.7,-90.1994,650)$$, 'Accuracy worse than 500 m counts as no location, and is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','out','hub','d7100000-0000-0000-0000-000000000001','web',38.647,-90.1994,10)$$, 'Clock-out away from the house is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.627,-90.1994,5,true)$$, 'A mock location is not blocked');
-- Raw coordinates: judged, kept where the app cannot read, never handed back.
with p as (insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.6271,-90.1994,21) returning *)
select ok((select punch_lat is null and punch_lng is null and distance_m between 5 and 20 from p), 'The saved punch answers with the distance, not the coordinates');
select is((select count(*)::int from hr_punches where punch_lat is not null or punch_lng is not null), 0, 'The person cannot read coordinates back from their punches');
select throws_ok($$select * from private.hr_punch_locations$$, '42501', null, 'The person cannot read the coordinates table');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select ok((select count(*) > 0 and count(punch_lat) = 0 and count(punch_lng) = 0 from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and accuracy_m is not null), 'A manager reads those punches without coordinates');
select throws_ok($$select * from private.hr_punch_locations$$, '42501', null, 'A manager cannot read the coordinates table');
update hr_punches set punch_lat = 1, punch_lng = 1 where accuracy_m = 21;
select is((select punch_lat from hr_punches where accuracy_m = 21), null, 'An edit cannot write coordinates onto a punch');
reset role;
select is(has_table_privilege('anon', 'private.hr_punch_locations', 'select, insert, update, delete')
  or has_table_privilege('authenticated', 'private.hr_punch_locations', 'select, insert, update, delete'), false, 'No app role holds any right on the coordinates table');
select is((select format('%s %s', l.latitude, l.longitude) from private.hr_punch_locations l join hr_punches p on p.id = l.punch_id where p.accuracy_m = 20), '38.6275 -90.1994', 'The evidence is kept for that punch');
select is((select count(*)::int from private.hr_punch_locations), 4, 'One location per saved punch it decided; the refused and the rough clock-in left none');
select ok((select l.punch_id is null and p.accuracy_m is null from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id where p.note = 'rough'), 'A location worse than 500 m is not kept: the manager is told none was shared');
select lives_ok('set constraints all immediate', 'Every kept location belongs to a saved punch');
set constraints all deferred;
select ok((select distance_m between 50 and 60 and geofence_site_id='c7100000-0000-0000-0000-000000000001' and exception_flags = '{}'
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and accuracy_m = 20),
  'The server computed the distance and dropped the forged distance and flag');
select ok((select 'outside_geofence' = any(exception_flags) and distance_m > 2000
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and kind='out'),
  'The away clock-out is stored and flagged');
select ok((select 'mock_location' = any(exception_flags)
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and location_mock),
  'The mock location is flagged');

select is((select count(*)::int from hr_punches where note in ('no-fix','rough')
  and exception_flags = '{no_location}' and distance_m is null
  and geofence_site_id='c7100000-0000-0000-0000-000000000001'), 2,
  'Both clock-ins without a location are flagged, against the house');
-- The flags are evidence: an edit cannot erase them, or add one.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
update hr_punches set exception_flags = '{}', note = 'edited' where note = 'no-fix';
update hr_punches set exception_flags = '{no_location}', note = 'edited-2' where accuracy_m = 20;
reset role;
select is((select exception_flags from hr_punches where note='edited'), '{no_location}'::text[], 'A manager edit cannot erase the no-location flag');
select is((select exception_flags from hr_punches where note='edited-2'), '{}'::text[], 'A manager edit cannot add one');
-- Activity log: distance and house, never coordinates.
select is((select count(*)::int from audit_events where action='timeclock.location_flagged' and actor_id='d7100000-0000-0000-0000-000000000001'), 4,
  'Each flagged punch is in the Activity log, and an ordinary one is not');
select ok(exists (select 1 from audit_events where action='timeclock.location_flagged' and detail like '%clocked in with no location shared (Home A).'),
  'The log says the clock-in had no location');
select ok(exists (select 1 from audit_events where action='timeclock.location_flagged' and detail like '%clocked out about 1.4 miles from Home A.'),
  'The log says how far away the clock-out was');
select ok(not exists (select 1 from audit_events where action='timeclock.location_flagged' and (metadata::text ~ 'lat|lng' or detail ~ '38\.6')),
  'The log carries no raw coordinates');

-- 20-21. Exempt: kiosk punch (the kiosk function runs as its owner) and a
-- manager's punch for staff.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','kiosk','d7100000-0000-0000-0000-000000000001','kiosk_pin')$$, 'A kiosk punch needs no location');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000003','web')$$, 'A manager entering a punch for staff needs no location');

reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000003','web','for-staff',38.627,-90.1994,5);
reset role;
select ok((select p.punch_lat is null and l.punch_id is null from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id where p.note = 'for-staff'), 'Coordinates sent with a punch for someone else are dropped');

-- 22-24. The exception queue (house manager holds timeclock.manage_exceptions).
reset role;
select set_config('d71.away_key', 'away_from_house:' || (select id::text from hr_punches where kind='out' and staff_id='d7100000-0000-0000-0000-000000000001' limit 1), true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select ok(exists (select 1 from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'away_from_house' and d ->> 'severity' = 'non_critical'), 'The away clock-out is in the exception queue as a non-critical location exception');
select ok(exists (select 1 from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'mock_location'), 'The mock location is in the exception queue');
select is((select d ->> 'punch_kind' || ' ' || (d ->> 'distance_m') from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'away_from_house'), 'out 2224', 'The queue gives the manager the distance and which punch it was');
select is((select count(*)::int from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'no_location' and d ->> 'punch_kind' = 'in'), 2, 'Clock-ins with no location are in the queue');
select lives_ok($$select acknowledge_time_exception(current_setting('d71.away_key'), 'Pharmacy run for the house')$$, 'A manager acknowledges the location exception with a note');
reset role;

-- 25-26. Home B staff (no pin) are untouched.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is(clock_location_required(), false, 'Home B (no pin): no location asked');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','in','hub','d7100000-0000-0000-0000-000000000002','web')$$, 'Home B staff clock in as today');
reset role;

-- 27-28. The per-house lock turns off.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select lives_ok($$select set_site_gps_pin('c7100000-0000-0000-0000-000000000001', 38.627, -90.1994, 150, false, 'geocoded')$$, 'HR turns the Home A lock off');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is(clock_location_required(), false, 'Lock off: the Time Clock does not ask for location');
reset role;

-- A location that did not decide the punch is not kept: no coordinates, no
-- distance, no checked house, no accuracy and no location flag.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','lock-off',38.6271,-90.1994,10,true)$$, 'Lock off: a clock-in that sends a location anyway is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','out','hub','d7100000-0000-0000-0000-000000000001','web','lock-off-out',38.7,-90.1994,10,true)$$, 'Lock off: so is a clock-out far from the house');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','in','hub','d7100000-0000-0000-0000-000000000002','web','no-pin',38.7,-90.1994,10,true)$$, 'No pin: a clock-in that sends a location anyway is accepted');
reset role;
select is((select count(*)::int from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id
  where p.note in ('lock-off','lock-off-out','no-pin') and l.punch_id is null and p.exception_flags = '{}' and p.distance_m is null
    and p.geofence_site_id is null and p.accuracy_m is null and not p.location_mock), 3, 'Lock off or no pin: nothing about the location is kept or flagged');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select set_site_gps_pin('c7100000-0000-0000-0000-000000000001', 38.627, -90.1994, 150, true, 'geocoded');
reset role;
-- Home A locked, Home B with no pin: they may be at Home B, so it cannot be judged.
insert into staff_assignments(agency_id,user_id,site_id,starts_on) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000002','2026-01-01');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','mixed-inside',38.6271,-90.1994,10,true)$$, 'One locked house and one not: a clock-in at the locked house is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','mixed-away',38.7,-90.1994,10,false)$$, 'One locked house and one not: a clock-in away from it is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','mixed-none',null,null,null,false)$$, 'One locked house and one not: a clock-in with no location is accepted');
reset role;
select is((select count(*)::int from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id
  where p.note in ('mixed-inside','mixed-away','mixed-none') and l.punch_id is null and p.exception_flags = '{}' and p.distance_m is null
    and p.geofence_site_id is null and p.accuracy_m is null and not p.location_mock), 3, 'One locked house and one not: nothing about the location is kept or flagged');
delete from staff_assignments where user_id='d7100000-0000-0000-0000-000000000001' and agency_id='a7100000-0000-0000-0000-000000000001';

-- A location that is not a place on the map is no location: never an error.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-lat',91,-90.1994,10,false)$$, 'All locked, a latitude past the pole: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-lng',38.627,-181,10,false)$$, 'All locked, a longitude off the map: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-nan','NaN',-90.1994,10,false)$$, 'All locked, a latitude that is not a number: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-inf',38.627,'Infinity',10,false)$$, 'All locked, an infinite longitude: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-neg',38.627,-90.1994,-1,false)$$, 'All locked, a negative accuracy: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-acc-nan',38.627,-90.1994,'NaN',false)$$, 'All locked, an accuracy that is not a number: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-acc-none',38.627,-90.1994,null,false)$$, 'All locked, no accuracy: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','bad-half',38.627,null,10,false)$$, 'All locked, half a position: the clock-in is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','out','hub','d7100000-0000-0000-0000-000000000001','web','bad-out',-91,-90.1994,-5,false)$$, 'All locked, a bad position: the clock-out is saved');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','poor-mock',38.627,-90.1994,501,true)$$, 'All locked, a rough simulated position: the clock-in is saved');
reset role;
select is((select count(*)::int from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id
  where p.note like 'bad-%' and l.punch_id is null and p.exception_flags = '{no_location}' and p.distance_m is null
    and p.accuracy_m is null and p.geofence_site_id='c7100000-0000-0000-0000-000000000001'), 9, 'Each is flagged as no location, and nothing it sent is kept');
select ok((select l.punch_id is null and p.accuracy_m is null and p.exception_flags = '{mock_location,no_location}'
  from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id where p.note = 'poor-mock'), 'A rough simulated position keeps both flags and no coordinates');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web','edge-500',38.627,-90.1994,500,false)$$, 'Accuracy of exactly 500 m is a usable location');
reset role;
select ok((select l.punch_id is not null and p.exception_flags = '{}' and p.accuracy_m = 500 from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id where p.note = 'edge-500'), 'It decided the punch, so it is kept');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,note,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000003','web','staff-for-staff',91,-90.1994,-1,true)$$, 'A manager punch for staff with a bad position is saved');
reset role;
select is((select count(*)::int from hr_punches p left join private.hr_punch_locations l on l.punch_id = p.id
  where p.note in ('staff-for-staff') and l.punch_id is null and p.exception_flags = '{}' and p.distance_m is null
    and p.geofence_site_id is null and p.accuracy_m is null and not p.location_mock), 1, 'And keeps nothing about it');
select lives_ok('set constraints all immediate', 'Every kept location still belongs to a saved punch');
set constraints all deferred;

-- Agency isolation. Olive is an HR user, and Otto a house manager, of
-- another agency.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id, name, agency_code, state_code, status) values
 ('a7100000-0000-0000-0000-000000000009','Other agency','GPSX-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7100000-0000-0000-0000-000000000009','a7100000-0000-0000-0000-000000000009','Program');
insert into sites(id,agency_id,program_id,name,address) values
 ('c7100000-0000-0000-0000-000000000009','a7100000-0000-0000-0000-000000000009','b7100000-0000-0000-0000-000000000009','Other home','9 Elm St');
insert into auth.users(id,email) values
 ('d7100000-0000-0000-0000-000000000008','gps-other-hr@example.invalid'),
 ('d7100000-0000-0000-0000-000000000009','gps-other-hm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7100000-0000-0000-0000-000000000009'
 where id in ('d7100000-0000-0000-0000-000000000008','d7100000-0000-0000-0000-000000000009');
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7100000-0000-0000-0000-000000000009','d7100000-0000-0000-0000-000000000008','hr','hr',null),
 ('a7100000-0000-0000-0000-000000000009','d7100000-0000-0000-0000-000000000009','manager','house_manager','c7100000-0000-0000-0000-000000000009');
update sites set gps_required = true where id = 'c7100000-0000-0000-0000-000000000001';

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000008"}',true);
set local role authenticated;
select is((select count(*)::int from list_site_gps_pins('a7100000-0000-0000-0000-000000000001')), 0, 'Another agency''s HR lists no pins here');
select throws_ok($$select set_site_gps_pin('c7100000-0000-0000-0000-000000000001', 1, 1, 150, true, 'manual')$$, '42501', null, 'Another agency''s HR cannot move a pin here');
select is(clock_location_required('a7100000-0000-0000-0000-000000000001'), false, 'Another agency''s user learns nothing about the lock here');
select is((select count(*)::int from sites where id='c7100000-0000-0000-0000-000000000001'), 0, 'Another agency''s HR cannot read the house or its pin');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000009"}',true);
select is((select count(*)::int from hr_punches where agency_id='a7100000-0000-0000-0000-000000000001'), 0, 'Another agency''s manager reads no punch location');
select is((select count(*)::int from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived')), 0, 'Another agency''s manager sees none of these location exceptions');
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000009','in','hub','d7100000-0000-0000-0000-000000000009','web')$$, '42501', null, 'Another agency''s user cannot punch into this one');
select throws_ok($$select private.list_time_exceptions_core((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date)$$, '42501', null, 'The inner queue read is not callable from the app');
reset role;

select is(has_function_privilege('anon', 'public.list_time_exceptions(date,date)', 'execute'), false, 'A signed-out caller cannot read the queue');

delete from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and accuracy_m = 20;
select is((select count(*)::int from private.hr_punch_locations), 4, 'Deleting a punch deletes its location');

select * from finish();
rollback;
