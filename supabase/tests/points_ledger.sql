begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- The fixtures are older than the migration.
create or replace function private.lateness_started_at() returns timestamptz language sql immutable as $$select '2020-01-01'::timestamptz$$;

insert into agencies (id,name,agency_code,state_code,status) values ('a6100000-0000-0000-0000-000000000001','Ledger agency','LEDG-MO','MO','active'),
 ('a6100000-0000-0000-0000-000000000002','Other agency','LEDG2-MO','MO','active');
insert into programs (id,agency_id,name) values ('b6100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c6100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','b6100000-0000-0000-0000-000000000001','Cedar'),
 ('c6100000-0000-0000-0000-000000000002','a6100000-0000-0000-0000-000000000001','b6100000-0000-0000-0000-000000000001','Maple');
-- 1 DSP, 2 peer, 3 house manager, 4 other home's manager, 5 HR, 6 program manager, 7 outsider
insert into auth.users (id,email) select ('d6100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid, 'ledger'||n||'@example.invalid' from generate_series(1,7) n;
update profiles set must_change_password=false, full_name='Person '||right(id::text,1), home_agency_id='a6100000-0000-0000-0000-000000000001' where id::text like 'd6100000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id) values
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000001','dsp','dsp','c6100000-0000-0000-0000-000000000001'),
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000002','dsp','dsp','c6100000-0000-0000-0000-000000000001'),
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000003','manager','house_manager','c6100000-0000-0000-0000-000000000001'),
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000004','manager','house_manager','c6100000-0000-0000-0000-000000000002'),
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000005','hr','hr',null),
 ('a6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000006','manager','program_manager',null),
 ('a6100000-0000-0000-0000-000000000002','d6100000-0000-0000-0000-000000000007','dsp','dsp',null);
insert into individuals (id,agency_id,site_id,full_name,date_of_birth) values ('e6100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','c6100000-0000-0000-0000-000000000001','Ellis Hart','1990-01-01');
insert into medications (id,agency_id,individual_id,name) values ('f6100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','e6100000-0000-0000-0000-000000000001','Test tablet');
insert into isp_programs (id,agency_id,individual_id,plan_year,name,effective_on,expires_on) values ('76100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','e6100000-0000-0000-0000-000000000001','2026','Goal','2026-01-01','2027-01-01');
insert into rule_values (agency_id,key,value,reason,set_by_name,effective_from) values
 ('a6100000-0000-0000-0000-000000000001','accountability.writeup_threshold','3','test','Test',now()-interval '1 day'),
 ('a6100000-0000-0000-0000-000000000001','accountability.warning_levels','[2]','test','Test',now()-interval '1 day');

create function pg_temp.as_user(p uuid) returns void language plpgsql as $f$ begin
 perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p)::text, true); end $f$;
create function pg_temp.dose(p_date date, p_time text) returns void language sql as $f$
 insert into med_dose_marks (agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by_name)
 values ('a6100000-0000-0000-0000-000000000001','e6100000-0000-0000-0000-000000000001','f6100000-0000-0000-0000-000000000001',p_date,p_time,'given','x') $f$;
create function pg_temp.bal(p uuid) returns integer language sql as $f$ select private.lateness_balance('a6100000-0000-0000-0000-000000000001',p) $f$;

-- An import has no signed-in user and is never charged.
select pg_temp.dose('2026-09-01','08:00');
select is((select count(*) from lateness_events), 0::bigint, 'An import is not charged');

select pg_temp.as_user('d6100000-0000-0000-0000-000000000001');
select pg_temp.dose((now() at time zone 'America/Chicago')::date + 1, '23:59');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 0, 'A dose that is not late costs nothing');
select pg_temp.dose('2026-09-02','08:00');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 1, 'A dose recorded days later costs a point');
select is((select count(*) from notifications where user_id='d6100000-0000-0000-0000-000000000001' and type='med.late_recording' and body like '%-1%'), 1::bigint, 'The staff member is told');
select is((select count(*) from notifications where body ilike '%tablet%'), 0::bigint, 'The notice names no medication');
select set_config('complyra.mar_correction_reason','Charted the wrong outcome',true); -- T616: corrections carry a reason
update med_dose_marks set status='missed' where dose_date='2026-09-02';
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 1, 'Changing the mark does not charge again');
select pg_temp.dose('2026-09-03','08:00');
select is((select count(*) from notifications where user_id='d6100000-0000-0000-0000-000000000001' and title='Lateness warning'), 1::bigint, 'Reaching a warning level warns once');
select pg_temp.dose('2026-09-04','08:00');
select is((select count(*) from lateness_writeups where user_id='d6100000-0000-0000-0000-000000000001' and status='flagged'), 1::bigint, 'The write-up line flags one write-up');
select is((select array_agg(right(user_id::text,1) order by user_id) from notifications where title='Write-up due'), array['1','3','6'], 'Staff, their house manager and the program manager are told');
select pg_temp.dose('2026-09-05','08:00');
select is((select count(*) from lateness_writeups where user_id='d6100000-0000-0000-0000-000000000001'), 1::bigint, 'A second flag is not opened while one is open');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 4, 'Being flagged does not reset the balance');

select pg_temp.as_user('d6100000-0000-0000-0000-000000000003');
set local role authenticated;
select lives_ok(format('select decide_lateness_writeup(%L,false,null,%L)', (select id from lateness_writeups where status='flagged'), 'New to the home'), 'The house manager can waive it');
reset role;
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 4, 'A waived write-up does not reset the balance');
select is((select count(*) from hr_staff_corrective_actions where staff_id='d6100000-0000-0000-0000-000000000001'), 0::bigint, 'A waived write-up is not on the staff record');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000001');
select pg_temp.dose('2026-09-06','08:00');
select is((select count(*) from lateness_writeups where status='flagged'), 1::bigint, 'The next late item flags a new write-up');

-- Who may see and decide.
set local role authenticated;
select is((select count(*) from lateness_events), 5::bigint, 'Staff see their own points');
select throws_ok(format('select decide_lateness_writeup(%L,false,null,%L)', (select id from lateness_writeups where status='flagged'), 'x'), 'You cannot decide this write-up.', 'Staff cannot decide their own write-up');
select throws_ok($$update lateness_events set points=0$$, '42501', null, 'Nobody edits the ledger directly');
select throws_ok(format('select private.remove_lateness(%L,null,%L)', (select id from lateness_events limit 1), 'x'), '42501', null, 'The internal functions are closed');
select lives_ok(format('select dispute_lateness_event(%L,%L)', (select id from lateness_events where source_key like '%2026-09-06%'), 'I was on leave'), 'Staff can dispute in time');
select throws_ok(format('select dispute_lateness_event(%L,%L)', (select id from lateness_events where source_key like '%2026-09-06%'), 'again'), 'This point has already been disputed or decided.', 'A point is disputed once');
reset role;
update lateness_events set dispute_until=now()-interval '1 minute' where source_key like '%2026-09-05%';
set local role authenticated;
select throws_ok(format('select dispute_lateness_event(%L,%L)', (select id from lateness_events where source_key like '%2026-09-05%'), 'late'), 'The time to dispute this point has passed.', 'A late dispute is refused');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000002');
select is((select count(*) from lateness_events), 0::bigint, 'A peer does not see the detail');
select is((select balance from lateness_balances('a6100000-0000-0000-0000-000000000001') where user_id='d6100000-0000-0000-0000-000000000001'), 5, 'A peer sees the balance');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000004');
select is((select count(*) from lateness_events), 0::bigint, 'Another home''s manager does not see the detail');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000007');
select throws_ok($$select * from lateness_balances('a6100000-0000-0000-0000-000000000001')$$, 'Not allowed', 'Another agency sees nothing');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000003');
select lives_ok(format('select decide_lateness_event(%L,true,%L)', (select id from lateness_events where source_key like '%2026-09-06%'), 'Leave confirmed'), 'The manager can remove a disputed point');
select lives_ok(format('select decide_lateness_writeup(%L,true,%L,%L,%L)', (select id from lateness_writeups where status='flagged'), 'Verbal warning', 'Four late items', 'Record doses on time'), 'The manager can issue it');
reset role;
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000001'), 0, 'Issuing resets the balance');
select is((select count(*) from hr_staff_corrective_actions where staff_id='d6100000-0000-0000-0000-000000000001' and issuer_id='d6100000-0000-0000-0000-000000000003' and ack_state='pending'), 1::bigint, 'The staff member has a record to sign');
select is((select count(*) from lateness_events where user_id='d6100000-0000-0000-0000-000000000001'), 5::bigint, 'History is kept');

-- Clock-in. The shift is seed data: a signed-in person would need a reason to
-- write someone onto a shift that has ended.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('96100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','c6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000002','Day','2026-09-10 13:00+00','2026-09-10 21:00+00','published','d6100000-0000-0000-0000-000000000003');
insert into hr_punches (id,agency_id,site_id,staff_id,kind,punched_at,source,created_by,verification_method) values
 ('86100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','c6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000002','in','2026-09-10 13:20+00','kiosk','d6100000-0000-0000-0000-000000000002','kiosk_pin');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000002'), 1, 'Clocking in 20 minutes late costs a point');
insert into hr_punches (agency_id,site_id,staff_id,kind,punched_at,source,created_by,verification_method) values
 ('a6100000-0000-0000-0000-000000000001','c6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000002','out','2026-09-10 16:00+00','kiosk','d6100000-0000-0000-0000-000000000002','kiosk_pin'),
 ('a6100000-0000-0000-0000-000000000001','c6100000-0000-0000-0000-000000000001','d6100000-0000-0000-0000-000000000002','in','2026-09-10 16:30+00','kiosk','d6100000-0000-0000-0000-000000000002','kiosk_pin');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000002'), 1, 'Coming back in the same shift is not charged');
select pg_temp.as_user('d6100000-0000-0000-0000-000000000003');
update hr_punches set punched_at='2026-09-10 13:05+00' where id='86100000-0000-0000-0000-000000000001';
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000002'), 0, 'A corrected timecard removes the point');

-- Notes.
select pg_temp.as_user('d6100000-0000-0000-0000-000000000002');
insert into shift_notes (agency_id,individual_id,program_id,note_date,shift,summary,staff_name,staff_user_id)
 values ('a6100000-0000-0000-0000-000000000001','e6100000-0000-0000-0000-000000000001','76100000-0000-0000-0000-000000000001','2026-09-12','Day','Supported the goal.','x','d6100000-0000-0000-0000-000000000002');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000002'), 1, 'A note saved days later costs one point');

-- Managers above house manager are not charged by default.
select pg_temp.as_user('d6100000-0000-0000-0000-000000000006');
select pg_temp.dose('2026-09-07','08:00');
select is(pg_temp.bal('d6100000-0000-0000-0000-000000000006'), 0, 'A program manager filling in is not charged');

insert into site_facts (site_id,agency_id,facts) values ('c6100000-0000-0000-0000-000000000001','a6100000-0000-0000-0000-000000000001','{"dayShiftStart":"08:00","eveningShiftStart":"16:00","overnightShiftStart":"00:00"}');
select is(private.lateness_block_end('c6100000-0000-0000-0000-000000000001','2026-09-12','overnight'), '2026-09-13 08:00'::timestamp at time zone 'America/Chicago', 'A midnight start still ends the next morning');
select is(private.lateness_block_end(null,'2026-09-12','overnight'), '2026-09-13 06:00'::timestamp at time zone 'America/Chicago', 'Overnight ends the next morning');

select * from finish();
rollback;
