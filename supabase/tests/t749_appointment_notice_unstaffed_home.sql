-- T749 (20261223093000_t749_appointment_notice_unstaffed_home.sql): a visit at
-- a home with no staff still reaches someone, and never the person saving it.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7490000-0000-0000-0000-000000000001','Visit agency','T749-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7490000-0000-0000-0000-000000000001','a7490000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7490000-0000-0000-0000-000000000001','a7490000-0000-0000-0000-000000000001','b7490000-0000-0000-0000-000000000001','Staffed home'),
 ('c7490000-0000-0000-0000-000000000002','a7490000-0000-0000-0000-000000000001','b7490000-0000-0000-0000-000000000001','Empty home');
insert into auth.users(id,email) values
 ('d7490000-0000-0000-0000-000000000001','t749-admin@example.invalid'),
 ('d7490000-0000-0000-0000-000000000002','t749-pm@example.invalid'),
 ('d7490000-0000-0000-0000-000000000003','t749-pm-left@example.invalid'),
 ('d7490000-0000-0000-0000-000000000004','t749-hm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7490000-0000-0000-0000-000000000001'
 where id::text like 'd7490000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on) values
 ('a7490000-0000-0000-0000-000000000001','d7490000-0000-0000-0000-000000000001','administrator','administrator',null,null),
 ('a7490000-0000-0000-0000-000000000001','d7490000-0000-0000-0000-000000000002','manager','program_manager',null,null),
 ('a7490000-0000-0000-0000-000000000001','d7490000-0000-0000-0000-000000000003','manager','program_manager',null,current_date - 2),
 ('a7490000-0000-0000-0000-000000000001','d7490000-0000-0000-0000-000000000004','manager','house_manager','c7490000-0000-0000-0000-000000000001',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7490000-0000-0000-0000-000000000001','a7490000-0000-0000-0000-000000000001','c7490000-0000-0000-0000-000000000001','Individual A','1980-01-01'),
 ('e7490000-0000-0000-0000-000000000002','a7490000-0000-0000-0000-000000000001','c7490000-0000-0000-0000-000000000002','Individual B','1980-01-01');
create temp view told as
 select entity_id::uuid as visit, user_id, type, body, deep_link from notifications
 where agency_id='a7490000-0000-0000-0000-000000000001' and type like 'appointment.%';

-- ── The administrator saves an overlap at the empty home (the failed retest) ──
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7490000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by) values
 ('97490000-0000-0000-0000-000000000001','a7490000-0000-0000-0000-000000000001','e7490000-0000-0000-0000-000000000002','2099-03-10','14:00','15:00','Dr. First','d7490000-0000-0000-0000-000000000001')$$,
  'The administrator schedules a visit');
select throws_ok($$insert into appointments(agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by) values
 ('a7490000-0000-0000-0000-000000000001','e7490000-0000-0000-0000-000000000002','2099-03-10','14:30','15:30','Dr. Second','d7490000-0000-0000-0000-000000000001')$$,
  '23P01', null, 'An overlap still needs a yes');
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by,overlap_confirmed_at) values
 ('97490000-0000-0000-0000-000000000002','a7490000-0000-0000-0000-000000000001','e7490000-0000-0000-0000-000000000002','2099-03-10','14:30','15:30','Dr. Second','d7490000-0000-0000-0000-000000000001',now())$$,
  'Saved anyway');
select is((select count(*)::int from notifications where type like 'appointment.%' and user_id='d7490000-0000-0000-0000-000000000001'), 0,
  'Nothing on the bell of the person who saved it');
-- The second account, reading through row-level security as the app does.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7490000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from notifications where type='appointment.scheduled' and user_id='d7490000-0000-0000-0000-000000000002'), 2,
  'The program manager''s bell has both visits');
reset role;
select results_eq($$select user_id from told where visit='97490000-0000-0000-0000-000000000002'$$,
  $$values ('d7490000-0000-0000-0000-000000000002'::uuid)$$, 'Only the program manager: not the actor, not someone whose access ended, not another home');
select is((select body from told where visit='97490000-0000-0000-0000-000000000002'),
  'Individual B sees Dr. Second on Tue, Mar 10, 2099, 2:30 PM to 3:30 PM. No one else at the home could be told.', 'It says why they were told');
select is((select deep_link from told where visit='97490000-0000-0000-0000-000000000002'),
  '/plans/e7490000-0000-0000-0000-000000000002#chart-appointments', 'It opens the chart''s appointments');

-- ── Changed and removed ──
set local role authenticated;
select lives_ok($$update appointments set starts_on='2099-03-20' where id='97490000-0000-0000-0000-000000000002'$$, 'The program manager moves it');
reset role;
select results_eq($$select user_id, body like '%could be told.' from told where visit='97490000-0000-0000-0000-000000000002' and type='appointment.changed'$$,
  $$values ('d7490000-0000-0000-0000-000000000001'::uuid, false)$$, 'The scheduler is told of someone else''s change, so no fallback');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7490000-0000-0000-0000-000000000001"}',true);
select lives_ok($$update appointments set deleted_at=now() where id='97490000-0000-0000-0000-000000000002'$$, 'The administrator removes it');
reset role;
select results_eq($$select user_id from told where visit='97490000-0000-0000-0000-000000000002' and type='appointment.cancelled'$$,
  $$values ('d7490000-0000-0000-0000-000000000002'::uuid)$$, 'Removing it tells the program manager');

-- ── A program manager who schedules is not the one told ──
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7490000-0000-0000-0000-000000000002"}',true);
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by) values
 ('97490000-0000-0000-0000-000000000003','a7490000-0000-0000-0000-000000000001','e7490000-0000-0000-0000-000000000002','2099-04-10','09:00','10:00','Dr. Third','d7490000-0000-0000-0000-000000000002')$$,
  'The program manager schedules one');
reset role;
select results_eq($$select user_id from told where visit='97490000-0000-0000-0000-000000000003'$$,
  $$values ('d7490000-0000-0000-0000-000000000001'::uuid)$$, 'The administrator is told, not the program manager');

-- ── A staffed home is unchanged ──
set local role authenticated;
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by) values
 ('97490000-0000-0000-0000-000000000004','a7490000-0000-0000-0000-000000000001','e7490000-0000-0000-0000-000000000001','2099-04-10','09:00','10:00','Dr. Fourth','d7490000-0000-0000-0000-000000000002')$$,
  'A visit at the staffed home');
reset role;
select results_eq($$select user_id from told where visit='97490000-0000-0000-0000-000000000004'$$,
  $$values ('d7490000-0000-0000-0000-000000000004'::uuid)$$, 'Only the house manager is told');

select * from finish();
rollback;
