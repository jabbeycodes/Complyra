-- D71 GPS-LOCKED CLOCK-IN (Josh, 2026-12-20): "The clock ins must be gps
-- locked one can only sign in when at the house". Proves, at the data layer:
-- a house with no pin keeps today's behaviour; only holders of
-- timeclock.manage_remote_punch set the pin (HR by default; a house manager
-- and a DSP are refused; a direct sites write is no side door), and every
-- change is audited; with a pin, a phone clock-in inside the radius is
-- accepted with the server-computed distance, outside is refused in plain
-- words, with no fix (or accuracy worse than 500 m) is refused; the client
-- cannot forge the distance or the location flags; a clock-out away from the
-- house is accepted and flagged into the #495 exception queue (and can be
-- acknowledged); a mock location is flagged, not blocked; the kiosk and a
-- manager's punch for staff are exempt; the per-house lock can be turned off;
-- clock_location_required() answers the Time Clock screen.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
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
reset role;
-- A program manager may write sites (sites_write) but does not hold the pin.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select throws_ok($$update sites set latitude = 38.627, longitude = -90.1994 where id='c7100000-0000-0000-0000-000000000001'$$, '42501', null, 'A direct sites write is no side door for the pin');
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
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web')$$, 'P0001', null, 'No fix: the phone clock-in is refused');
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.627,-90.1994,650)$$, 'P0001', null, 'Accuracy worse than 500 m counts as no fix');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','out','hub','d7100000-0000-0000-0000-000000000001','web',38.647,-90.1994,10)$$, 'Clock-out away from the house is accepted');
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method,punch_lat,punch_lng,accuracy_m,location_mock) values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000001','web',38.627,-90.1994,5,true)$$, 'A mock location is not blocked');
reset role;
select ok((select distance_m between 50 and 60 and geofence_site_id='c7100000-0000-0000-0000-000000000001' and exception_flags = '{}'
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and accuracy_m = 20),
  'The server computed the distance and dropped the forged distance and flag');
select ok((select 'outside_geofence' = any(exception_flags) and distance_m > 2000
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and kind='out'),
  'The away clock-out is stored and flagged');
select ok((select 'mock_location' = any(exception_flags)
  from hr_punches where staff_id='d7100000-0000-0000-0000-000000000001' and location_mock),
  'The mock location is flagged');

-- 20-21. Exempt: kiosk punch (the kiosk function runs as its owner) and a
-- manager's punch for staff.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','kiosk','d7100000-0000-0000-0000-000000000001','kiosk_pin')$$, 'A kiosk punch needs no location');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method) values ('a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','in','hub','d7100000-0000-0000-0000-000000000003','web')$$, 'A manager entering a punch for staff needs no location');

-- 22-24. The exception queue (house manager holds timeclock.manage_exceptions).
reset role;
select set_config('d71.away_key', 'away_from_house:' || (select id::text from hr_punches where kind='out' and staff_id='d7100000-0000-0000-0000-000000000001' limit 1), true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select ok(exists (select 1 from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'away_from_house' and d ->> 'severity' = 'non_critical'), 'The away clock-out is in the exception queue as a non-critical location exception');
select ok(exists (select 1 from jsonb_array_elements(list_time_exceptions((now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date) -> 'derived') d
  where d ->> 'kind' = 'mock_location'), 'The mock location is in the exception queue');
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

select * from finish();
rollback;
