begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id,name,agency_code,state_code,status) values
 ('a5200000-0000-0000-0000-000000000001','Late agency','LATE-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b5200000-0000-0000-0000-000000000001','a5200000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c5200000-0000-0000-0000-000000000001','a5200000-0000-0000-0000-000000000001','b5200000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d5200000-0000-0000-0000-000000000001','la-dsp@example.invalid'),
 ('d5200000-0000-0000-0000-000000000002','la-pm@example.invalid'),
 ('d5200000-0000-0000-0000-000000000003','la-dsp2@example.invalid');
update profiles set home_agency_id='a5200000-0000-0000-0000-000000000001' where id::text like 'd5200000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001','dsp','dsp','c5200000-0000-0000-0000-000000000001'),
 ('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000003','dsp','dsp','c5200000-0000-0000-0000-000000000001');
insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method)
select 'a5200000-0000-0000-0000-000000000001','c5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001','in',
 ('2026-11-'||lpad(g::text,2,'0')||'T14:16:00Z')::timestamptz,'d5200000-0000-0000-0000-000000000001','web' from generate_series(1,12) g;

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
create function pg_temp.late(d int, mins int default 16) returns boolean language sql as $$
 select public.note_late_clock_in('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001',
  ('2026-11-'||lpad(d::text,2,'0')||'T14:16:00Z')::timestamptz - make_interval(mins=>mins),
  ('2026-11-'||lpad(d::text,2,'0')||'T14:16:00Z')::timestamptz, 'late-'||d) $$;
create function pg_temp.bal() returns int language sql as $$
 select public.lateness_balance('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001') $$;
select is(pg_temp.late(1,15), false, 'Exactly 15 minutes is not late');
select is(pg_temp.late(1), true, 'Past 15 minutes costs a point');
select is(pg_temp.late(1), false, 'The same clock-in is counted once');
select is(pg_temp.late(28), false, 'No point without a real clock-in');
select is(pg_temp.bal(), 1, 'The balance is kept');
select lives_ok($$select pg_temp.late(g) from generate_series(2,9) g$$, 'Nine late clock-ins');
select throws_ok($$insert into hr_lateness_events(agency_id,staff_id,kind,points,source_key) values ('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001','late_note',1,'x')$$, '42501', null, 'Nobody writes a point directly');
reset role; set local role service_role;
select is((select count(*)::int from notifications where type='accountability.writeup' and agency_id='a5200000-0000-0000-0000-000000000001'), 0, 'No write-up flag at -9');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select pg_temp.late(10);
select is(pg_temp.bal(), 10, 'Reaching the line does not clear the balance by itself');
reset role; set local role service_role;
select is((select count(*)::int from notifications where type='accountability.writeup' and agency_id='a5200000-0000-0000-0000-000000000001'), 2, 'The person and the program manager are told');
select is((select count(*)::int from hr_staff_corrective_actions where agency_id='a5200000-0000-0000-0000-000000000001'), 0, 'No write-up is issued automatically');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select pg_temp.bal()$$, '42501', null, 'A coworker cannot see it');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok($$insert into hr_staff_corrective_actions(agency_id,staff_id,action_date,issuer_id,issuer_name,level,description,expectations)
 values ('a5200000-0000-0000-0000-000000000001','d5200000-0000-0000-0000-000000000001',current_date,'d5200000-0000-0000-0000-000000000002','PM','Verbal warning','Late','Be on time')$$, 'A manager files the write-up');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is(pg_temp.bal(), 0, 'and the balance returns to 0');
reset role;
select * from finish();
rollback;
