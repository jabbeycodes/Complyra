-- Records are corrected, voided or discontinued, never erased. Proves that a
-- DSP cannot erase a PRN log or drill, that a manager cannot erase a
-- medication and its MAR with it, that an administrator cannot erase a person
-- or a home, and that ordinary corrections and maintenance still work.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a8080000-0000-0000-0000-000000000001','Records agency','RECS-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b8080000-0000-0000-0000-000000000001','a8080000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c8080000-0000-0000-0000-000000000001','a8080000-0000-0000-0000-000000000001','b8080000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d8080000-0000-0000-0000-000000000001','rec-dsp@example.invalid'),
 ('d8080000-0000-0000-0000-000000000002','rec-hm@example.invalid'),
 ('d8080000-0000-0000-0000-000000000003','rec-admin@example.invalid');
update profiles set must_change_password=false, home_agency_id='a8080000-0000-0000-0000-000000000001'
 where id::text like 'd8080000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a8080000-0000-0000-0000-000000000001','d8080000-0000-0000-0000-000000000001','dsp','dsp','c8080000-0000-0000-0000-000000000001'),
 ('a8080000-0000-0000-0000-000000000001','d8080000-0000-0000-0000-000000000002','manager','house_manager','c8080000-0000-0000-0000-000000000001'),
 ('a8080000-0000-0000-0000-000000000001','d8080000-0000-0000-0000-000000000003','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e8080000-0000-0000-0000-000000000001','a8080000-0000-0000-0000-000000000001','c8080000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a8080000-0000-0000-0000-000000000001','d8080000-0000-0000-0000-000000000001','e8080000-0000-0000-0000-000000000001','c8080000-0000-0000-0000-000000000001');
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f8080000-0000-0000-0000-000000000001','a8080000-0000-0000-0000-000000000001','e8080000-0000-0000-0000-000000000001','PRN Med','prn',1,30,current_date);
insert into prn_dose_logs(id,agency_id,medication_id,logged_on,pills_used) values
 ('f8080000-0000-0000-0000-000000000011','a8080000-0000-0000-0000-000000000001','f8080000-0000-0000-0000-000000000001',current_date,1);
insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name) values
 ('a8080000-0000-0000-0000-000000000001','e8080000-0000-0000-0000-000000000001','f8080000-0000-0000-0000-000000000001',current_date,'08:00','refused','d8080000-0000-0000-0000-000000000002','Test HM');
insert into emergency_drills(id,agency_id,site_id,month_key,drill_type) values
 ('f8080000-0000-0000-0000-000000000021','a8080000-0000-0000-0000-000000000001','c8080000-0000-0000-0000-000000000001','2026-12','fire');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8080000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from prn_dose_logs where id='f8080000-0000-0000-0000-000000000011'), 1,
  'The DSP can see the PRN log, so a refusal below is not just an empty match');
select throws_ok($$delete from prn_dose_logs where id='f8080000-0000-0000-0000-000000000011'$$,
  '42501', null, 'A DSP cannot erase a PRN dose log');
select throws_ok($$delete from emergency_drills where id='f8080000-0000-0000-0000-000000000021'$$,
  '42501', null, 'A DSP cannot erase a drill record');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8080000-0000-0000-0000-000000000002"}',true);
select throws_ok($$delete from medications where id='f8080000-0000-0000-0000-000000000001'$$,
  '42501', null, 'A house manager cannot erase a medication');
select throws_ok($$delete from hr_punches$$,
  '42501', null, 'A house manager cannot erase time punches');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8080000-0000-0000-0000-000000000003"}',true);
select throws_ok($$delete from individuals where id='e8080000-0000-0000-0000-000000000001'$$,
  '42501', null, 'An administrator cannot erase a person');
select throws_ok($$delete from sites where id='c8080000-0000-0000-0000-000000000001'$$,
  '42501', null, 'An administrator cannot erase a home');
select throws_ok($$delete from shift_notes$$,
  '42501', null, 'An administrator cannot erase shift notes');
select lives_ok($$update sites set name='Home A renamed' where id='c8080000-0000-0000-0000-000000000001'$$,
  'An administrator can still correct a home');

reset role;
select is((select count(*)::int from med_dose_marks where medication_id='f8080000-0000-0000-0000-000000000001'), 1,
  'The MAR mark is still there');
-- Every table that would be erased by a cascade from a medication or a shift
-- note must be covered at the parent, so the parents may not regain DELETE.
select is((select count(*)::int
  from unnest(array['medications','shift_notes','individuals','sites','programs','isp_programs','documents','obligations']) t(n)
  cross join unnest(array['anon','authenticated']) r(role)
  where has_table_privilege(r.role, 'public.'||t.n, 'DELETE')
     or has_table_privilege(r.role, 'public.'||t.n, 'TRUNCATE')), 0,
  'No signed-in or anonymous role holds DELETE or TRUNCATE on a parent record');
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$delete from emergency_drills where id='f8080000-0000-0000-0000-000000000021'$$,
  'Service maintenance is unaffected');
select * from finish();
rollback;
