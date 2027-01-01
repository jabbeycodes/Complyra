-- Settled time stays settled, and nobody decides their own.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a5100000-0000-0000-0000-000000000001','Timecard agency','HRTC-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b5100000-0000-0000-0000-000000000001','a5100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c5100000-0000-0000-0000-000000000001','a5100000-0000-0000-0000-000000000001','b5100000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d5100000-0000-0000-0000-000000000001','tc-dsp@example.invalid'),
 ('d5100000-0000-0000-0000-000000000002','tc-pm@example.invalid'),
 ('d5100000-0000-0000-0000-000000000003','tc-hr@example.invalid');
update profiles set home_agency_id='a5100000-0000-0000-0000-000000000001' where id::text like 'd5100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','dsp','dsp','c5100000-0000-0000-0000-000000000001'),
 ('a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000003','hr','hr',null);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','hub.remote_punch','d5100000-0000-0000-0000-000000000002');
insert into hr_kiosk_tokens(agency_id,site_id,label,token_hash,created_by) values
 ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','Front desk',encode(extensions.digest('tc-kiosk','sha256'),'hex'),'d5100000-0000-0000-0000-000000000002');
-- T262: a kiosk punch needs a clock pass from a verified sign-in. These two
-- stand in for sign-ins on the days the kiosk punches below are dated.
insert into private.hr_kiosk_clock_passes(pass_hash,agency_id,site_id,token_id,staff_id,issued_at,expires_at)
select encode(extensions.digest(x.pass,'sha256'),'hex'), t.agency_id, t.site_id, t.id,
       'd5100000-0000-0000-0000-000000000001', x.at, x.at + interval '15 minutes'
from hr_kiosk_tokens t,
     (values ('tc-pass-2', (current_date-2)::timestamptz), ('tc-pass-4', (current_date-4)::timestamptz)) x(pass, at)
where t.token_hash = encode(extensions.digest('tc-kiosk','sha256'),'hex');
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e5100000-0000-0000-0000-000000000001','a5100000-0000-0000-0000-000000000001','2026-09-13','2026-09-26','open'),
 ('e5100000-0000-0000-0000-000000000002','a5100000-0000-0000-0000-000000000001',current_date-30,current_date+30,'locked');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status) values
 ('e5100000-0000-0000-0000-000000000011','e5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','submitted'),
 ('e5100000-0000-0000-0000-000000000012','e5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000002','submitted');
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('e5100000-0000-0000-0000-000000000021','a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in','2026-09-14T13:00:00Z','d5100000-0000-0000-0000-000000000001','web'),
 ('e5100000-0000-0000-0000-000000000022','a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000002','in','2026-09-14T13:00:00Z','d5100000-0000-0000-0000-000000000002','web');
insert into hr_punch_corrections(id,punch_id,staff_id,requested_kind,requested_at,reason) values
 ('e5100000-0000-0000-0000-000000000031','e5100000-0000-0000-0000-000000000021','d5100000-0000-0000-0000-000000000001','in','2026-09-14T12:45:00Z','Kiosk was busy'),
 ('e5100000-0000-0000-0000-000000000032','e5100000-0000-0000-0000-000000000022','d5100000-0000-0000-0000-000000000002','in','2026-09-14T12:00:00Z','Mine'),
 ('e5100000-0000-0000-0000-000000000033','e5100000-0000-0000-0000-000000000021','d5100000-0000-0000-0000-000000000001','in','2026-09-14T11:00:00Z','Second');
insert into hr_missed_punch_reports(id,agency_id,staff_id,site_id,work_date,claimed_in_at,claimed_out_at,reason) values
 ('e5100000-0000-0000-0000-000000000041','a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001',null,'2026-09-15','2026-09-15T13:00:00Z','2026-09-15T21:00:00Z','Forgot'),
 ('e5100000-0000-0000-0000-000000000042','a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000002',null,'2026-09-15','2026-09-15T13:00:00Z',null,'Mine'),
 ('e5100000-0000-0000-0000-000000000043','a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001',null,current_date,now(),null,'In the locked period');

-- HR: reads, decides, schedules.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select is((select count(*)::int from hr_punches), 2, 'HR reads everyone''s punches');
select lives_ok($$insert into hr_shifts(agency_id,site_id,title,starts_at,ends_at,status,created_by) values
 ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','Night','2026-09-15T03:30:00Z','2026-09-15T11:30:00Z','published','d5100000-0000-0000-0000-000000000003')$$,
 'HR sets a shift');
select lives_ok($$update hr_punch_corrections set status='approved' where id='e5100000-0000-0000-0000-000000000031'$$, 'HR approves a correction');
select is((select punched_at from hr_punches where id='e5100000-0000-0000-0000-000000000021'), '2026-09-14T12:45:00Z'::timestamptz, 'An approved correction changes the punch');
select is((select original_at from hr_punch_corrections where id='e5100000-0000-0000-0000-000000000031'), '2026-09-14T13:00:00Z'::timestamptz, 'The first time is kept');
select throws_ok($$update hr_punch_corrections set status='denied' where id='e5100000-0000-0000-0000-000000000031'$$, 'P0001', null, 'A decided correction is final');
select lives_ok($$select decide_missed_punch_report('e5100000-0000-0000-0000-000000000041', true, 'Confirmed')$$, 'HR approves a missed punch with no site');
select is((select count(*)::int from hr_punches where staff_id='d5100000-0000-0000-0000-000000000001' and source='correction'), 2, 'Both punches are written');
select throws_ok($$select decide_missed_punch_report('e5100000-0000-0000-0000-000000000041', true)$$, 'P0001', null, 'It cannot be approved twice');
select throws_ok($$select decide_missed_punch_report('e5100000-0000-0000-0000-000000000043', true)$$, 'P0001', null, 'A locked period refuses a missed punch');
select is((select status from hr_missed_punch_reports where id='e5100000-0000-0000-0000-000000000043'), 'pending', 'and the report is still waiting');
select lives_ok($$select request_punch_correction('e5100000-0000-0000-0000-000000000021','in','2026-09-14T12:50:00Z','Flagged')$$, 'HR flags someone''s punch');
select is((select staff_id from hr_punch_corrections where reason='Flagged'), 'd5100000-0000-0000-0000-000000000001'::uuid, 'as a request on that person''s time');
select is((select (approve_punch_as_is('e5100000-0000-0000-0000-000000000021','Looked right')).status), 'approved', 'HR approves a punch as-is');
select is((select punched_at from hr_punches where id='e5100000-0000-0000-0000-000000000021'), '2026-09-14T12:45:00Z'::timestamptz, 'and the punch does not change');
-- Time exception system (20261218213000): the Sep 14 clock-in plus the
-- approved missed punch's Sep 15 clock-in leave a double clock-in — a pending
-- critical exception — so the approval carries an explicit override note.
-- (T459: the approval carries the hours reviewed — the Sep 15 missed-punch
-- shift; a 0.00 h timecard is never approved.)
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids=(select array_agg(id) from hr_punches where staff_id='d5100000-0000-0000-0000-000000000001'
    and punched_at >= '2026-09-13T05:00:00Z' and punched_at < '2026-09-27T05:00:00Z'),
  exception_override_note='Double clock-in checked against the house log'
  where id='e5100000-0000-0000-0000-000000000011'$$, 'HR approves a timecard (naming the punches reviewed)');
select is((select decided_by from hr_timecard_approvals where id='e5100000-0000-0000-0000-000000000011'), 'd5100000-0000-0000-0000-000000000003'::uuid, 'The server records who decided');
-- T136: approved time is no longer refused or absorbed — a change becomes an
-- amendment and the approval keeps its own snapshot.
select lives_ok($$update hr_punches set punched_at='2026-09-14T12:30:00Z' where id='e5100000-0000-0000-0000-000000000021'$$, 'A change to approved time is recorded');
select is((select amendment_status from hr_timecard_approvals where id='e5100000-0000-0000-0000-000000000011'), 'open', 'as an amendment to the approved timecard');
select ok((select (e->>'punched_at')::timestamptz = '2026-09-14T12:45:00Z'::timestamptz
  from hr_timecard_approvals a, jsonb_array_elements(a.approved_punches) e
  where a.id='e5100000-0000-0000-0000-000000000011' and e->>'id'='e5100000-0000-0000-0000-000000000021'), 'while the approval keeps the reviewed time');
select lives_ok($$update hr_punch_corrections set status='approved' where id='e5100000-0000-0000-0000-000000000033'$$, 'A correction to approved time is an amendment too');
select throws_ok($$update hr_timecard_approvals set status='changes_requested' where id='e5100000-0000-0000-0000-000000000011'$$, 'P0001', null, 'An approved card is settled: it cannot be returned for changes (T111)');
reset role;

-- The employee.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='submitted' where id='e5100000-0000-0000-0000-000000000011'$$, 'P0001', null, 'An approved card cannot be resubmitted');
select throws_ok($$insert into hr_timecard_approvals(pay_period_id,staff_id,status) values ('e5100000-0000-0000-0000-000000000002','d5100000-0000-0000-0000-000000000001','submitted')$$, 'P0001', null, 'A locked period takes no new submission');
select lives_ok($$insert into hr_punches(id,agency_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('e5100000-0000-0000-0000-000000000023','a5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in','2026-09-20T13:00:00Z','d5100000-0000-0000-0000-000000000001','web')$$,
 'A live clock-in saves even when the period is locked');
select ok((select abs(extract(epoch from now()-punched_at)) < 60 from hr_punches where id='e5100000-0000-0000-0000-000000000023'), 'at the server''s time');
reset role;

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$select request_punch_correction('e5100000-0000-0000-0000-000000000022','in',now(),'Not mine')$$, '42501', null, 'An employee cannot ask to change someone else''s punch');
reset role;

-- "Kiosk" is a claim only the kiosk function may make.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in',current_date-3,'d5100000-0000-0000-0000-000000000001','kiosk_pin')$$, '42501', null, 'An employee cannot backdate a kiosk-marked punch into a locked period');
select lives_ok($$select submit_kiosk_punch('tc-kiosk','tc-pass-2','in',current_date-2,null,null,null,null,null,true)$$, 'A signed-in kiosk with a valid token still clocks in');
select throws_ok($$select submit_kiosk_punch('wrong','tc-pass-2','in',current_date-2,null,null,null,null,null,true)$$, 'P0001', null, 'but not with a wrong token');
reset role;
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
select lives_ok($$select submit_kiosk_punch('tc-kiosk','tc-pass-4','in',current_date-4,null,null,null,null,null,true)$$, 'A signed-out kiosk clocks in');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in',current_date-3,'d5100000-0000-0000-0000-000000000003','kiosk_pin')$$, '42501', null, 'A reviewer cannot write a kiosk-marked punch');
select throws_ok($$update hr_punches set note='x' where staff_id='d5100000-0000-0000-0000-000000000001' and punched_at=current_date-4$$, 'P0001', null, 'A kiosk punch in a locked period cannot be edited');
reset role;
-- Even where the row policies would allow it, the trigger refuses.
create policy zz_open_insert on hr_punches for insert to authenticated with check (true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in',current_date-3,'d5100000-0000-0000-0000-000000000003','kiosk_pin')$$, '42501', 'Only the kiosk can record a kiosk punch.', 'The guard does not depend on the row policies');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values ('a5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','d5100000-0000-0000-0000-000000000001','in',current_date-3,'d5100000-0000-0000-0000-000000000001','kiosk_pin')$$, '42501', 'Only the kiosk can record a kiosk punch.', 'for the employee either');
reset role;
drop policy zz_open_insert on hr_punches;
select is((select count(*)::int from hr_punches where verification_method='kiosk_pin' and agency_id='a5100000-0000-0000-0000-000000000001'), 2, 'Only the two real kiosk punches exist');
-- An open period, so the relabel is refused for what it is.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_punches set verification_method='kiosk_pin' where staff_id='d5100000-0000-0000-0000-000000000001' and punched_at='2026-09-15T13:00:00Z'$$, '42501', null, 'A reviewer cannot relabel a punch as a kiosk punch');
reset role;

-- A reviewer's own time.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='approved' where id='e5100000-0000-0000-0000-000000000012'$$, 'P0001', null, 'A reviewer cannot approve their own timecard');
select throws_ok($$update hr_punch_corrections set status='approved' where id='e5100000-0000-0000-0000-000000000032'$$, 'P0001', null, 'nor their own correction');
select throws_ok($$select decide_missed_punch_report('e5100000-0000-0000-0000-000000000042', true)$$, 'P0001', null, 'nor their own missed punch');
select throws_ok($$select approve_punch_as_is('e5100000-0000-0000-0000-000000000022','Mine')$$, 'P0001', null, 'nor approve their own punch as-is');
select throws_ok($$update hr_punches set note='x' where id='e5100000-0000-0000-0000-000000000022'$$, 'P0001', null, 'nor edit their own punch');
reset role;
-- D64: reopening is HR's by default (payroll.reopen_period), with a reason.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
update hr_pay_periods set status='open', reopen_reason='Late correction' where id='e5100000-0000-0000-0000-000000000002';
reset role;
set local role service_role;
select is((select count(*)::int from audit_events where action='payroll.period_status' and target_id='e5100000-0000-0000-0000-000000000002'), 1, 'Reopening a period is recorded');
reset role;
select * from finish();
rollback;
