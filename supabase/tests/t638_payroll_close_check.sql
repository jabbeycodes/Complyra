-- T638 / T639 (20261222010000_t638_t639_payroll_close_check.sql):
--   a pay period is not locked or exported past unfinished work without a
--   recorded reason; the database lists the same blockers the app shows;
--   pay dates follow the period.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(33);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a6380000-0000-0000-0000-000000000001','Payroll close check T638 agency','T638PAY-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6380000-0000-0000-0000-000000000001','a6380000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6380000-0000-0000-0000-000000000001','a6380000-0000-0000-0000-000000000001','b6380000-0000-0000-0000-000000000001','Home A'),
 ('c6380000-0000-0000-0000-000000000002','a6380000-0000-0000-0000-000000000001','b6380000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d6380000-0000-0000-0000-000000000001','t638-a@example.invalid'),
 ('d6380000-0000-0000-0000-000000000002','t638-b@example.invalid'),
 ('d6380000-0000-0000-0000-000000000003','t638-c@example.invalid'),
 ('d6380000-0000-0000-0000-000000000004','t638-d@example.invalid'),
 ('d6380000-0000-0000-0000-000000000005','t638-e@example.invalid'),
 ('d6380000-0000-0000-0000-000000000006','t638-hr@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6380000-0000-0000-0000-000000000001'
 where id::text like 'd6380000-%';
update profiles set full_name = case id
  when 'd6380000-0000-0000-0000-000000000001' then 'Staff Alpha'
  when 'd6380000-0000-0000-0000-000000000002' then 'Staff Bravo'
  when 'd6380000-0000-0000-0000-000000000003' then 'Staff Charlie'
  when 'd6380000-0000-0000-0000-000000000004' then 'Staff Delta'
  when 'd6380000-0000-0000-0000-000000000005' then 'Staff Echo'
  else 'HR Person' end
 where id::text like 'd6380000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','dsp','dsp','c6380000-0000-0000-0000-000000000001'),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000002','dsp','dsp','c6380000-0000-0000-0000-000000000001'),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000003','dsp','dsp','c6380000-0000-0000-0000-000000000001'),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000004','dsp','dsp','c6380000-0000-0000-0000-000000000001'),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000005','dsp','dsp','c6380000-0000-0000-0000-000000000002'),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000006','hr','hr',null);

-- P1 Nov 1–14 (ended, unfinished), P2 Nov 15–28 (ended, clean).
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e6380000-0000-0000-0000-000000000001','a6380000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open'),
 ('e6380000-0000-0000-0000-000000000002','a6380000-0000-0000-0000-000000000001','2026-11-15','2026-11-28','open');

insert into hr_staff_site_pay_rates(agency_id,staff_id,site_id,hourly_rate) values
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001',16.00),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000003','c6380000-0000-0000-0000-000000000001',17.00),
 ('a6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000005','c6380000-0000-0000-0000-000000000001',18.00);

insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 -- Alpha: an ordinary day at Home A in each period.
 ('f6380000-0000-0000-0000-000000000001','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','in','2026-11-03T14:00:00Z','d6380000-0000-0000-0000-000000000001','web'),
 ('f6380000-0000-0000-0000-000000000002','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','out','2026-11-03T22:00:00Z','d6380000-0000-0000-0000-000000000001','web'),
 ('f6380000-0000-0000-0000-000000000011','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','in','2026-11-17T14:00:00Z','d6380000-0000-0000-0000-000000000001','web'),
 ('f6380000-0000-0000-0000-000000000012','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','out','2026-11-17T22:00:00Z','d6380000-0000-0000-0000-000000000001','web'),
 -- Bravo: worked, submitted, not approved.
 ('f6380000-0000-0000-0000-000000000021','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000002','in','2026-11-04T14:00:00Z','d6380000-0000-0000-0000-000000000002','web'),
 ('f6380000-0000-0000-0000-000000000022','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000002','out','2026-11-04T22:00:00Z','d6380000-0000-0000-0000-000000000002','web'),
 -- Charlie: approved at 25 minutes, then changed.
 ('f6380000-0000-0000-0000-000000000031','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000003','in','2026-11-06T14:00:00Z','d6380000-0000-0000-0000-000000000003','web'),
 ('f6380000-0000-0000-0000-000000000032','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000003','out','2026-11-06T14:25:00Z','d6380000-0000-0000-0000-000000000003','web'),
 -- Delta: a missed clock-out paired 63.3 hours later, never submitted.
 ('f6380000-0000-0000-0000-000000000041','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000004','in','2026-11-05T14:00:00Z','d6380000-0000-0000-0000-000000000004','web'),
 ('f6380000-0000-0000-0000-000000000042','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000004','out','2026-11-08T05:18:00Z','d6380000-0000-0000-0000-000000000004','web'),
 -- Echo: approved hours at Home B, where Echo has no rate.
 ('f6380000-0000-0000-0000-000000000051','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000002','d6380000-0000-0000-0000-000000000005','in','2026-11-07T14:00:00Z','d6380000-0000-0000-0000-000000000005','web'),
 ('f6380000-0000-0000-0000-000000000052','a6380000-0000-0000-0000-000000000001','c6380000-0000-0000-0000-000000000002','d6380000-0000-0000-0000-000000000005','out','2026-11-07T22:00:00Z','d6380000-0000-0000-0000-000000000005','web');

insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e6380000-0000-0000-0000-000000000011','e6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000001','submitted',now()),
 ('e6380000-0000-0000-0000-000000000012','e6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000002','submitted',now()),
 ('e6380000-0000-0000-0000-000000000013','e6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000003','submitted',now()),
 ('e6380000-0000-0000-0000-000000000015','e6380000-0000-0000-0000-000000000001','d6380000-0000-0000-0000-000000000005','submitted',now()),
 ('e6380000-0000-0000-0000-000000000021','e6380000-0000-0000-0000-000000000002','d6380000-0000-0000-0000-000000000001','submitted',now());
update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids='{f6380000-0000-0000-0000-000000000001,f6380000-0000-0000-0000-000000000002}'
  where id='e6380000-0000-0000-0000-000000000011';
update hr_timecard_approvals set status='approved', approved_minutes=25,
  approved_punch_ids='{f6380000-0000-0000-0000-000000000031,f6380000-0000-0000-0000-000000000032}'
  where id='e6380000-0000-0000-0000-000000000013';
update hr_timecard_approvals set amendment_status='open', amendment_opened_at=now()
  where id='e6380000-0000-0000-0000-000000000013';
update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids='{f6380000-0000-0000-0000-000000000051,f6380000-0000-0000-0000-000000000052}'
  where id='e6380000-0000-0000-0000-000000000015';
update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids='{f6380000-0000-0000-0000-000000000011,f6380000-0000-0000-0000-000000000012}'
  where id='e6380000-0000-0000-0000-000000000021';

-- ── The check lists what is unfinished ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6380000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select is((select array_agg(code order by code) from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock')),
  array['blank_rate','changed','long_span','not_submitted','submitted'],
  'HR sees each unfinished item: submitted, changed since approval, not submitted, a 63-hour span and a blank rate');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock') where code='submitted'),
  'Staff Bravo''s timecard is submitted but not approved. Unapproved hours are left out of the export.',
  'The submitted card is named in plain words');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock') where code='changed'),
  'Staff Charlie''s timecard changed after it was approved. The export pays the 0.42 h that were approved, not the changes.',
  'The changed card says what the export pays');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock') where code='long_span'),
  'Staff Delta was clocked in for 63.30 h straight from Nov 5, 8:00 AM. Check for a missed clock-out before paying it.',
  'The 63-hour clock-in to clock-out is flagged as a likely missed clock-out');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock') where code='not_submitted'),
  'Staff Delta has time in this period but hasn''t submitted a timecard. Those hours are left out of the export.',
  'Time with no timecard is named');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock') where code='blank_rate'),
  'Staff Echo has approved hours at Home B with no pay rate on file. Those hours export with a blank pay rate.',
  'Approved hours at a house with no rate are named, with the house');
select is((select count(*)::int from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock')
  where staff_id='d6380000-0000-0000-0000-000000000001'), 0, 'A finished timecard with a rate raises nothing');
select is((select count(*)::int from pay_period_close_check('e6380000-0000-0000-0000-000000000002','lock')), 0,
  'A finished, ended period has no blockers');
reset role;

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6380000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select throws_ok($$select * from pay_period_close_check('e6380000-0000-0000-0000-000000000001','lock')$$,
  '42501', 'You don''t have permission to check this pay period.', 'A DSP cannot read the checklist');
reset role;

-- ── Lock: refused without a reason, recorded with one ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6380000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_like($$update hr_pay_periods set status='locked' where id='e6380000-0000-0000-0000-000000000001'$$,
  'This pay period isn''t ready to lock. Say why you are going ahead anyway, or fix these first: Staff Bravo''s timecard is submitted%',
  'Locking past unfinished items with no reason is refused, listing them');
select is((select status from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'), 'open', 'The period stays open');
select throws_like($$update hr_pay_periods set status='locked', close_override_note='   ' where id='e6380000-0000-0000-0000-000000000001'$$,
  'This pay period isn''t ready to lock.%', 'A blank reason is no reason');
select lives_ok($$update hr_pay_periods set status='locked', close_override_note='Payroll is due today; Bravo and Delta are paid next period.'
  where id='e6380000-0000-0000-0000-000000000001'$$, 'With a reason, HR may lock anyway');
select is((select status from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'), 'locked', 'The period is locked');
select ok((select lock_override_reason = 'Payroll is due today; Bravo and Delta are paid next period.'
    and lock_override_by = 'd6380000-0000-0000-0000-000000000006' and lock_override_at is not null
    and array_length(lock_override_blockers, 1) = 5 and close_override_note is null
  from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'),
  'The reason, who, when and the five items it covered are stored; the typed note is not kept');
reset role;
select ok((select count(*) = 1 from audit_events where action='payroll.period_close_override'
    and target_id='e6380000-0000-0000-0000-000000000001' and metadata->>'stage'='lock'
    and detail like 'HR Person locked the pay period 2026-11-01 to 2026-11-14 with 5 unfinished item(s). Reason: Payroll is due today%'),
  'The Activity log names who locked anyway, how many items, and why');

-- ── Export: the same, at the export stage ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6380000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_like($$update hr_pay_periods set status='exported' where id='e6380000-0000-0000-0000-000000000001'$$,
  'This pay period isn''t ready to export.%', 'Exporting past unfinished items with no reason is refused');
select lives_ok($$update hr_pay_periods set status='exported', close_override_note='Exporting approved hours only, as agreed.'
  where id='e6380000-0000-0000-0000-000000000001'$$, 'With a reason, HR may export anyway');
select ok((select status = 'exported' and export_override_reason = 'Exporting approved hours only, as agreed.'
    and array_length(export_override_blockers, 1) = 5
  from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'), 'The export decision is stored');
select lives_ok($$update hr_pay_periods set status='open', reopen_reason='Paying Bravo now.' where id='e6380000-0000-0000-0000-000000000001'$$,
  'The period can be reopened');
select ok((select lock_override_reason is null and export_override_reason is null and lock_override_blockers is null
  from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'), 'A reopen clears the last close decision');

-- ── A finished period locks and exports with no reason ──
select lives_ok($$update hr_pay_periods set status='locked' where id='e6380000-0000-0000-0000-000000000002'$$,
  'A finished period locks with no reason asked');
select lives_ok($$update hr_pay_periods set status='exported' where id='e6380000-0000-0000-0000-000000000002'$$,
  'and exports with no reason asked');
select ok((select lock_override_reason is null and export_override_reason is null
  from hr_pay_periods where id='e6380000-0000-0000-0000-000000000002'), 'No override is recorded for it');

-- The stored decision cannot be forged.
update hr_pay_periods set lock_override_reason='forged', lock_override_blockers='{x}'
  where id='e6380000-0000-0000-0000-000000000001';
select ok((select lock_override_reason is null and lock_override_blockers is null
  from hr_pay_periods where id='e6380000-0000-0000-0000-000000000001'), 'A client write to the stored decision is ignored');
reset role;

-- ── Not started, not ended, overlapping ──
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e6380000-0000-0000-0000-000000000004','a6380000-0000-0000-0000-000000000001',current_date-3,current_date+10,'open'),
 ('e6380000-0000-0000-0000-000000000005','a6380000-0000-0000-0000-000000000001',current_date+20,current_date+33,'open');
alter table hr_pay_periods disable trigger hr_pay_periods_no_overlap;
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e6380000-0000-0000-0000-000000000006','a6380000-0000-0000-0000-000000000001','2026-10-01','2026-10-14','open'),
 ('e6380000-0000-0000-0000-000000000007','a6380000-0000-0000-0000-000000000001','2026-10-10','2026-10-23','open');
alter table hr_pay_periods enable trigger hr_pay_periods_no_overlap;

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6380000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_ok($$update hr_pay_periods set status='locked', close_override_note='Early' where id='e6380000-0000-0000-0000-000000000005'$$,
  'P0001', 'This period hasn''t started yet, so there is nothing to lock.', 'A period that has not started cannot be locked, even with a reason');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000004','lock') where code='not_ended'),
  format('This period hasn''t ended yet (it ends %s). Locking it now stops anyone adding time for the rest of it.',
    to_char(current_date+10, 'FMMon FMDD, YYYY')),
  'A period still running says when it ends');
select is((select count(*)::int from pay_period_close_check('e6380000-0000-0000-0000-000000000004','export') where code='not_ended'), 0,
  'The not-ended item belongs to the lock step only');
select is((select message from pay_period_close_check('e6380000-0000-0000-0000-000000000006','lock') where code='overlap'),
  'This period overlaps the pay period Oct 10 – Oct 23, 2026 (open). Hours on the days they share could be paid twice.',
  'An overlapping period is named');

-- ── T639: pay dates ──
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on,pay_date) values ('a6380000-0000-0000-0000-000000000001','2026-11-29','2026-12-12','2026-12-10')$$,
  'P0001', 'The pay date can''t be before the period''s last day.', 'A pay date before the period ends is refused');
select lives_ok($$insert into hr_pay_periods(id,agency_id,starts_on,ends_on,pay_date) values ('e6380000-0000-0000-0000-000000000008','a6380000-0000-0000-0000-000000000001','2026-11-29','2026-12-12','2026-12-18')$$,
  'A period is created with its pay date');
select throws_ok($$update hr_pay_periods set pay_date='2027-02-01' where id='e6380000-0000-0000-0000-000000000008'$$,
  'P0001', 'Pick a pay date within 31 days of the period''s last day.', 'A pay date long after the period is refused');
select throws_ok($$update hr_pay_periods set pay_date='2026-11-20' where id='e6380000-0000-0000-0000-000000000002'$$,
  'P0001', 'Only an open pay period''s pay date can change. Reopen it first.', 'A closed period''s pay date cannot change');
reset role;

select * from finish();
rollback;
