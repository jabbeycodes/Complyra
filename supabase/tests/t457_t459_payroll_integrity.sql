-- T457 / T459 (20261219235000_t457_t459_payroll_integrity.sql):
--   T457  the same time is approved in one pay period only; pay periods do
--         not overlap; existing double approvals are reported, never
--         rewritten.
--   T459  no decision before submission; no submission or decision in a pay
--         period that has not started; no submission or approval of a
--         timecard with no hours (approved paid leave counts as hours).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(33);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a4570000-0000-0000-0000-000000000001','Payroll integrity T457 agency','T457PAY-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4570000-0000-0000-0000-000000000001','a4570000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c4570000-0000-0000-0000-000000000001','a4570000-0000-0000-0000-000000000001','b4570000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d4570000-0000-0000-0000-000000000001','t457-staff-a@example.invalid'),
 ('d4570000-0000-0000-0000-000000000002','t457-staff-b@example.invalid'),
 ('d4570000-0000-0000-0000-000000000003','t457-staff-c@example.invalid'),
 ('d4570000-0000-0000-0000-000000000004','t457-pm@example.invalid'),
 ('d4570000-0000-0000-0000-000000000005','t457-hr@example.invalid');
update profiles set must_change_password=false, home_agency_id='a4570000-0000-0000-0000-000000000001'
 where id::text like 'd4570000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','dsp','dsp','c4570000-0000-0000-0000-000000000001'),
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000002','dsp','dsp','c4570000-0000-0000-0000-000000000001'),
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000003','dsp','dsp','c4570000-0000-0000-0000-000000000001'),
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000004','manager','program_manager',null),
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000005','hr','hr',null);

-- The legacy state Abbey found: two OPEN periods that overlap (Nov 8–14).
-- Seeded past the new overlap guard on purpose, as rows that predate it.
alter table hr_pay_periods disable trigger hr_pay_periods_no_overlap;
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e4570000-0000-0000-0000-000000000001','a4570000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open'),
 ('e4570000-0000-0000-0000-000000000002','a4570000-0000-0000-0000-000000000001','2026-11-08','2026-11-21','open');
alter table hr_pay_periods enable trigger hr_pay_periods_no_overlap;

-- Staff A worked Nov 3 (P1 only) and Nov 10 (both periods).
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f4570000-0000-0000-0000-000000000001','a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','in','2026-11-03T14:00:00Z','d4570000-0000-0000-0000-000000000001','web'),
 ('f4570000-0000-0000-0000-000000000002','a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','out','2026-11-03T22:00:00Z','d4570000-0000-0000-0000-000000000001','web'),
 ('f4570000-0000-0000-0000-000000000003','a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','in','2026-11-10T14:00:00Z','d4570000-0000-0000-0000-000000000001','web'),
 ('f4570000-0000-0000-0000-000000000004','a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','out','2026-11-10T22:00:00Z','d4570000-0000-0000-0000-000000000001','web');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e4570000-0000-0000-0000-000000000011','e4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000001','submitted',now()),
 ('e4570000-0000-0000-0000-000000000012','e4570000-0000-0000-0000-000000000002','d4570000-0000-0000-0000-000000000001','submitted',now());

-- ── T457: the same time is approved once ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=960,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000001,f4570000-0000-0000-0000-000000000002,f4570000-0000-0000-0000-000000000003,f4570000-0000-0000-0000-000000000004}'
  where id='e4570000-0000-0000-0000-000000000011'$$, 'The PM approves Staff A''s timecard in the first period');
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000003,f4570000-0000-0000-0000-000000000004}'
  where id='e4570000-0000-0000-0000-000000000012'$$,
  'P0001', 'Some of these hours are already approved in the pay period Nov 1 – Nov 14, 2026 (open). The same time can be approved in only one pay period.',
  'The same punches cannot be approved again in the overlapping period, and the refusal names that period');
select is((select status from hr_timecard_approvals where id='e4570000-0000-0000-0000-000000000012'), 'submitted',
  'The overlapping timecard stays submitted');
select is((select count(*)::int from audit_events where action='timecard.approved' and target_id='e4570000-0000-0000-0000-000000000012'), 0,
  'and no approval was logged for it');
select lives_ok($$update hr_timecard_approvals set status='changes_requested', note='Already approved in Nov 1 – 14'
  where id='e4570000-0000-0000-0000-000000000012'$$, 'It can still be returned for changes');
reset role;

-- ── T457: pay periods do not overlap ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on) values ('a4570000-0000-0000-0000-000000000001','2026-11-12','2026-11-25')$$,
  '23P01', 'These dates overlap the pay period Nov 1 – Nov 14, 2026 (open). Pay periods can''t overlap, so the same time is never approved or paid twice.',
  'HR cannot create a period that overlaps another, and the refusal names it');
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on) values ('a4570000-0000-0000-0000-000000000001','2026-11-21','2026-11-21')$$,
  '23P01', null, 'A one-day overlap on the last day is refused (dates are inclusive)');
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on) values ('a4570000-0000-0000-0000-000000000001','2026-10-01','2026-12-31')$$,
  '23P01', null, 'A period that swallows others is refused');
select lives_ok($$insert into hr_pay_periods(id,agency_id,starts_on,ends_on) values ('e4570000-0000-0000-0000-000000000003','a4570000-0000-0000-0000-000000000001','2026-11-22','2026-12-05')$$,
  'An adjacent period is created');
select throws_ok($$update hr_pay_periods set starts_on='2026-11-20' where id='e4570000-0000-0000-0000-000000000003'$$,
  '23P01', null, 'Moving a period''s dates onto another period is refused');
select is((select count(*)::int from hr_pay_periods where id in ('e4570000-0000-0000-0000-000000000001','e4570000-0000-0000-0000-000000000002')), 2,
  'The periods that already overlapped are kept as they were');
reset role;

-- A different agency's dates never conflict.
insert into agencies (id,name,agency_code,state_code,status) values
 ('a4570000-0000-0000-0000-000000000002','Payroll integrity T457 other agency','T457OTH-MO','MO','active');
select lives_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on) values ('a4570000-0000-0000-0000-000000000002','2026-11-01','2026-11-14')$$,
  'Another agency may use the same dates');

-- ── T457: an existing double approval is reported, not rewritten ──
-- Abbey's fixture: approved twice before this guard existed (service role).
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update hr_timecard_approvals set status='submitted' where id='e4570000-0000-0000-0000-000000000012';
update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000003,f4570000-0000-0000-0000-000000000004}'
  where id='e4570000-0000-0000-0000-000000000012';

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select is((select count(*)::int from list_timecard_double_approvals()), 1, 'The PM sees one double approval');
select ok((select staff_id = 'd4570000-0000-0000-0000-000000000001' and pay_period_id = 'e4570000-0000-0000-0000-000000000001'
    and other_pay_period_id = 'e4570000-0000-0000-0000-000000000002' and shared_punches = 2
  from list_timecard_double_approvals()), 'naming the person, both periods and the shared punches');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is((select count(*)::int from list_timecard_double_approvals()), 0, 'A DSP sees no one''s double approvals');
reset role;
select is((select count(*)::int from hr_timecard_approvals where staff_id='d4570000-0000-0000-0000-000000000001' and status='approved'
  and approved_minutes in (960, 480)), 2, 'Both approvals are left exactly as recorded');

-- ── T459: state gates ──
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- P4 is current, P3 starts in the future.
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e4570000-0000-0000-0000-000000000004','a4570000-0000-0000-0000-000000000001',current_date-3,current_date+10,'open'),
 ('e4570000-0000-0000-0000-000000000005','a4570000-0000-0000-0000-000000000001',current_date+20,current_date+33,'open');
-- Staff C has a clock-in today and nothing else.
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f4570000-0000-0000-0000-000000000031','a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000003','in',now() - interval '1 hour','d4570000-0000-0000-0000-000000000003','web');
-- Not-submitted (pending) rows, as the app leaves them.
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status) values
 ('e4570000-0000-0000-0000-000000000041','e4570000-0000-0000-0000-000000000005','d4570000-0000-0000-0000-000000000003','pending'),
 ('e4570000-0000-0000-0000-000000000042','e4570000-0000-0000-0000-000000000004','d4570000-0000-0000-0000-000000000003','pending');

-- The owner.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select throws_ok($$insert into hr_timecard_approvals(pay_period_id,staff_id,status,submitted_at)
  values ('e4570000-0000-0000-0000-000000000005','d4570000-0000-0000-0000-000000000002','submitted',now())$$,
  'P0001', format('This pay period hasn''t started yet. It starts %s. Timecards can be submitted and decided once it starts.',
    to_char(current_date+20, 'FMMon FMDD, YYYY')),
  'A timecard in a period that has not started cannot be submitted');
select throws_ok($$insert into hr_timecard_approvals(pay_period_id,staff_id,status,submitted_at)
  values ('e4570000-0000-0000-0000-000000000004','d4570000-0000-0000-0000-000000000002','submitted',now())$$,
  'P0001', 'There are no hours on this timecard to submit.', 'A timecard with no hours cannot be submitted');
reset role;

-- The PM on not-submitted, future and empty timecards.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=0, approved_punch_ids='{}'
  where id='e4570000-0000-0000-0000-000000000041'$$,
  'P0001', null, 'A future, not-submitted timecard cannot be approved');
select throws_ok($$update hr_timecard_approvals set status='changes_requested', note='x'
  where id='e4570000-0000-0000-0000-000000000041'$$,
  'P0001', null, 'nor returned for changes');
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=60,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000031}' where id='e4570000-0000-0000-0000-000000000042'$$,
  'P0001', 'This timecard hasn''t been submitted yet. It can be approved or returned once it is submitted.',
  'A current timecard that is not submitted cannot be approved');
select throws_ok($$update hr_timecard_approvals set status='changes_requested', note='x' where id='e4570000-0000-0000-0000-000000000042'$$,
  'P0001', 'This timecard hasn''t been submitted yet. It can be approved or returned once it is submitted.',
  'nor returned for changes');
reset role;

-- Staff C submits (a punch exists), and the PM may not approve 0.00 h.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select lives_ok($$update hr_timecard_approvals set status='submitted', submitted_at=now() where id='e4570000-0000-0000-0000-000000000042'$$,
  'A timecard with a punch is submitted');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=0,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000031}' where id='e4570000-0000-0000-0000-000000000042'$$,
  'P0001', 'This timecard has 0.00 hours, so there is nothing to approve.', 'A 0.00 h timecard is not approved');
select lives_ok($$update hr_timecard_approvals set status='changes_requested', note='Missing clock-out'
  where id='e4570000-0000-0000-0000-000000000042'$$, 'It can be returned for changes');
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=60,
  approved_punch_ids='{f4570000-0000-0000-0000-000000000031}' where id='e4570000-0000-0000-0000-000000000042'$$,
  'P0001', 'This timecard hasn''t been submitted yet. It can be approved or returned once it is submitted.',
  'A returned timecard is approved only after it is submitted again');
select throws_ok($$insert into hr_timecard_approvals(pay_period_id,staff_id,status,approved_minutes,approved_punch_ids)
  values ('e4570000-0000-0000-0000-000000000004','d4570000-0000-0000-0000-000000000001','approved',0,'{}')$$,
  'P0001', null, 'A reviewer cannot create an approved timecard nobody submitted');
reset role;

-- Approved paid leave counts as hours: a leave-only timecard is submitted
-- and approved (its leave must reach the export).
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_time_off_requests(agency_id,site_id,staff_id,kind,starts_on,ends_on,reason,status,decided_by,decided_at) values
 ('a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000002','pto',
  current_date-1,current_date-1,'Family','approved','d4570000-0000-0000-0000-000000000005',now());
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok($$insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at)
  values ('e4570000-0000-0000-0000-000000000043','e4570000-0000-0000-0000-000000000004','d4570000-0000-0000-0000-000000000002','submitted',now())$$,
  'A timecard with only approved paid leave is submitted');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=0, approved_punch_ids='{}'
  where id='e4570000-0000-0000-0000-000000000043'$$, 'and approved');
reset role;

-- Unpaid leave is not hours.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into auth.users(id,email) values ('d4570000-0000-0000-0000-000000000006','t457-staff-d@example.invalid');
update profiles set must_change_password=false, home_agency_id='a4570000-0000-0000-0000-000000000001' where id='d4570000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000006','dsp','dsp','c4570000-0000-0000-0000-000000000001');
insert into hr_time_off_requests(agency_id,site_id,staff_id,kind,starts_on,ends_on,reason,status,decided_by,decided_at) values
 ('a4570000-0000-0000-0000-000000000001','c4570000-0000-0000-0000-000000000001','d4570000-0000-0000-0000-000000000006','unpaid',
  current_date-1,current_date-1,'Personal','approved','d4570000-0000-0000-0000-000000000005',now());
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4570000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_ok($$insert into hr_timecard_approvals(pay_period_id,staff_id,status,submitted_at)
  values ('e4570000-0000-0000-0000-000000000004','d4570000-0000-0000-0000-000000000006','submitted',now())$$,
  'P0001', 'There are no hours on this timecard to submit.', 'Unpaid leave alone is not hours to submit');
reset role;

-- The service role (seeds, scheduled jobs) is not restricted by the state
-- gate, but the overlap rule protects every writer.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=0, approved_punch_ids='{}'
  where id='e4570000-0000-0000-0000-000000000041'$$, 'The service role is not held by the state gate');
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on) values ('a4570000-0000-0000-0000-000000000001','2026-11-05','2026-11-06')$$,
  '23P01', null, 'but cannot create an overlapping period either');

-- The trigger order the gate relies on: it runs after the freeze guard.
select ok((select array_agg(tgname::text order by tgname) from pg_trigger
  where tgrelid='public.hr_timecard_approvals'::regclass and not tgisinternal and tgname like 'hr_timecard_approvals_%')
  @> array['hr_timecard_approvals_guard','hr_timecard_approvals_state_gate'], 'The state gate trigger is installed beside the guard');

select * from finish();
rollback;
