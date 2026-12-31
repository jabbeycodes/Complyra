-- GPS CLOCK-IN, the parts d71_gps_clock.sql does not reach: how far "at the
-- house" stretches, and transfers. Proves at the data layer: the allowance for
-- a rough location is its own accuracy and never more than the radius; a house
-- keeps the radius HR gave it; a transfer is judged against the house it goes
-- to, not the person's own; and a refused punch leaves no row.
-- Mirrors the pure rules in src/data/geofence.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7600000-0000-0000-0000-000000000001', 'GPS radius agency', 'GPSR-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b7600000-0000-0000-0000-000000000001', 'a7600000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c7600000-0000-0000-0000-000000000001', 'a7600000-0000-0000-0000-000000000001', 'b7600000-0000-0000-0000-000000000001', 'Home A'),
 ('c7600000-0000-0000-0000-000000000002', 'a7600000-0000-0000-0000-000000000001', 'b7600000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d7600000-0000-0000-0000-000000000001', 'gpsr-dsp@example.invalid'),
 ('d7600000-0000-0000-0000-000000000002', 'gpsr-hr@example.invalid');
update profiles set must_change_password = false, home_agency_id = 'a7600000-0000-0000-0000-000000000001' where id::text like 'd7600000-%';
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a7600000-0000-0000-0000-000000000001', 'd7600000-0000-0000-0000-000000000001', 'dsp', 'dsp', 'c7600000-0000-0000-0000-000000000001'),
 ('a7600000-0000-0000-0000-000000000001', 'd7600000-0000-0000-0000-000000000002', 'hr', 'hr', null);
insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by) values
 ('a7600000-0000-0000-0000-000000000001', 'd7600000-0000-0000-0000-000000000001', 'hub.remote_punch', 'd7600000-0000-0000-0000-000000000002');

-- Stand p_m metres due north of a house (one degree of latitude is 111,195 m).
create function pg_temp.punch(p_kind text, p_m double precision, p_accuracy double precision, p_note text, p_house int default 1, p_site uuid default null)
returns void language sql as $$
  insert into public.hr_punches (agency_id, site_id, staff_id, kind, source, created_by, verification_method, note, punch_lat, punch_lng, accuracy_m)
  values ('a7600000-0000-0000-0000-000000000001', p_site, 'd7600000-0000-0000-0000-000000000001', p_kind, 'hub',
    'd7600000-0000-0000-0000-000000000001', 'web', p_note,
    (case p_house when 1 then 38.627 else 38.727 end) + p_m / 111195.08, -90.1994, p_accuracy) $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d7600000-0000-0000-0000-000000000002"}', true);
select set_site_gps_pin('c7600000-0000-0000-0000-000000000001', 38.627, -90.1994, 100, true, 'manual');
select set_site_gps_pin('c7600000-0000-0000-0000-000000000002', 38.727, -90.1994, 300, true, 'manual');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d7600000-0000-0000-0000-000000000001"}', true);

-- Home A: a 100 m radius.
select lives_ok($$select pg_temp.punch('in', 99, 0, 'edge')$$, 'Just inside the radius, exact location: accepted');
select throws_ok($$select pg_temp.punch('in', 101, 0, 'past')$$, 'P0001', null, 'Just outside, exact location: refused');
select lives_ok($$select pg_temp.punch('in', 140, 50, 'rough')$$, 'Outside by less than the location''s own accuracy: accepted');
select throws_ok($$select pg_temp.punch('in', 160, 50, 'too rough')$$, 'P0001', null, 'Outside by more than its accuracy: refused');
select lives_ok($$select pg_temp.punch('in', 199, 400, 'capped in')$$, 'A very rough location stretches the house to twice its radius');
select throws_ok($$select pg_temp.punch('in', 201, 400, 'capped out')$$, 'P0001', null, 'and no further');
select is((select array_agg(note order by note) from hr_punches), array['capped in', 'edge', 'rough'], 'A refused clock-in leaves no punch');
select is((select distance_m from hr_punches where note = 'rough'), 140, 'The saved punch keeps the real distance');
select is((select exception_flags from hr_punches where note = 'capped in'), '{}'::text[], 'and an accepted one is not flagged');

-- A transfer goes to Home B (300 m), nowhere near the person's own Home A.
select lives_ok($$select pg_temp.punch('transfer', 250, 0, 'arrived', 2, 'c7600000-0000-0000-0000-000000000002')$$,
  'A transfer at the house it goes to is accepted, at that house''s own radius');
select is((select geofence_site_id from hr_punches where note = 'arrived'), 'c7600000-0000-0000-0000-000000000002'::uuid, 'and is checked against that house');
select throws_ok($$select pg_temp.punch('transfer', 0, 0, 'still at A', 1, 'c7600000-0000-0000-0000-000000000002')$$, 'P0001',
  'You look about 6.9 miles from Home B. Clock in when you arrive at the house.', 'A transfer made from the house being left is refused, naming the house it goes to');
select throws_ok($$select pg_temp.punch('in', 0, 0, 'wrong house', 2)$$, 'P0001', null, 'A clock-in at a house the person does not work at is refused');
select lives_ok($$select pg_temp.punch('out', 0, 0, 'left from B', 2)$$, 'Clocking out there is saved');
select is((select exception_flags from hr_punches where note = 'left from B'), '{outside_geofence}'::text[], 'and flagged for the manager');

select * from finish();
rollback;
