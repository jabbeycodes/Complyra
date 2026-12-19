-- D64 (20261217140000_d64_payroll_powers.sql; closes T428, folds in T443):
-- the Program Manager keeps timecard approval; creating, locking, reopening
-- and exporting pay periods, and pay settings / pay rates, are HR +
-- Administrator by default and grantable per person.
--   * a PM still approves a timecard;
--   * an ungranted PM is refused at the data layer on every path — direct
--     inserts / updates of hr_pay_periods, date changes, deletes, pay-rate
--     writes and reads, the export's employee-number RPC, and self-granting;
--   * an administrator grants the powers (logged) and the PM succeeds;
--   * revoking refuses again;
--   * a reopen without a reason is refused; with one, it is stamped and
--     Activity-logged with the actor and the reason;
--   * HR and the administrator are unchanged; a DSP is refused; server-stamped
--     columns cannot be forged; Activity entries cannot be forged.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a64d0000-0000-0000-0000-000000000001','Payroll powers agency','D64PAY-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b64d0000-0000-0000-0000-000000000001','a64d0000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c64d0000-0000-0000-0000-000000000001','a64d0000-0000-0000-0000-000000000001','b64d0000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d64d0000-0000-0000-0000-000000000001','d64-dsp@example.invalid'),
 ('d64d0000-0000-0000-0000-000000000002','d64-pm@example.invalid'),
 ('d64d0000-0000-0000-0000-000000000003','d64-hr@example.invalid'),
 ('d64d0000-0000-0000-0000-000000000004','d64-admin@example.invalid');
update profiles set must_change_password=false, home_agency_id='a64d0000-0000-0000-0000-000000000001'
 where id::text like 'd64d0000-%';
update profiles set full_name='Program Manager One' where id='d64d0000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','dsp','dsp','c64d0000-0000-0000-0000-000000000001'),
 ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000003','hr','hr',null),
 ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000004','administrator','administrator',null);
-- P1 open, P2 locked, P3 exported (seeded by the service role: no actor).
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e64d0000-0000-0000-0000-000000000001','a64d0000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open'),
 ('e64d0000-0000-0000-0000-000000000002','a64d0000-0000-0000-0000-000000000001','2026-11-15','2026-11-28','locked'),
 ('e64d0000-0000-0000-0000-000000000003','a64d0000-0000-0000-0000-000000000001','2026-10-18','2026-10-31','exported');
-- T459: the timecard has a worked shift (a 0.00 h timecard is never approved).
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f64d0000-0000-0000-0000-0000000000a1','a64d0000-0000-0000-0000-000000000001','c64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','in','2026-11-03T14:00:00Z','d64d0000-0000-0000-0000-000000000001','web'),
 ('f64d0000-0000-0000-0000-0000000000a2','a64d0000-0000-0000-0000-000000000001','c64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','out','2026-11-03T22:00:00Z','d64d0000-0000-0000-0000-000000000001','web');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e64d0000-0000-0000-0000-000000000011','e64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','submitted',now());
insert into hr_staff_site_pay_rates(agency_id,staff_id,site_id,hourly_rate) values
 ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','c64d0000-0000-0000-0000-000000000001',18.50);

-- 1-4. Seeded defaults (a new agency's role copies).
select is((select (permissions->>'payroll.lock_period')::boolean from agency_roles
  where agency_id='a64d0000-0000-0000-0000-000000000001' and template_key='program_manager'), false,
  'Default: the PM role does not hold payroll.lock_period');
select is((select (permissions->>'hub.manage_pay_settings')::boolean from agency_roles
  where agency_id='a64d0000-0000-0000-0000-000000000001' and template_key='program_manager'), false,
  'Default: the PM role no longer holds pay settings');
select is((select (permissions->>'hub.review_timecards')::boolean from agency_roles
  where agency_id='a64d0000-0000-0000-0000-000000000001' and template_key='program_manager'), true,
  'Default: the PM role keeps timecard approval');
select is((select count(*)::int from agency_roles
  where agency_id='a64d0000-0000-0000-0000-000000000001' and template_key in ('hr','administrator')
    and (permissions->>'payroll.create_period')::boolean and (permissions->>'payroll.lock_period')::boolean
    and (permissions->>'payroll.reopen_period')::boolean and (permissions->>'payroll.export')::boolean
    and (permissions->>'hub.manage_pay_settings')::boolean), 2,
  'Default: HR and the administrator hold all five');

-- ── The PM, ungranted ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 5. Timecard approval is unchanged.
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=480, approved_punch_ids='{f64d0000-0000-0000-0000-0000000000a1,f64d0000-0000-0000-0000-0000000000a2}'
  where id='e64d0000-0000-0000-0000-000000000011'$$, 'The PM still approves a timecard');
-- 6-10. Pay periods, direct table writes.
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on,status)
  values ('a64d0000-0000-0000-0000-000000000001','2026-11-29','2026-12-12','open')$$,
  '42501', 'You don''t have permission to create pay periods.', 'An ungranted PM cannot create a pay period');
select throws_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000001'$$,
  '42501', 'You don''t have permission to lock pay periods.', 'nor lock one');
select throws_ok($$update hr_pay_periods set status='open', reopen_reason='Needs a fix' where id='e64d0000-0000-0000-0000-000000000002'$$,
  '42501', 'You don''t have permission to reopen pay periods.', 'nor reopen one, even with a reason');
select throws_ok($$update hr_pay_periods set status='exported' where id='e64d0000-0000-0000-0000-000000000002'$$,
  '42501', 'You don''t have permission to export payroll.', 'nor mark one exported');
select throws_ok($$update hr_pay_periods set ends_on='2026-11-13' where id='e64d0000-0000-0000-0000-000000000001'$$,
  '42501', 'You don''t have permission to change pay period dates.', 'nor change an open period''s dates');
-- 11. Deleting is not a side door.
select lives_ok($$delete from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000002'$$,
  'A PM''s delete of a pay period raises nothing');
select is((select status from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000002'), 'locked',
  'A delete removes nothing, and the locked period stays locked');
-- 12-14. Pay rates and the export's employee numbers.
select throws_ok($$insert into hr_staff_site_pay_rates(agency_id,staff_id,site_id,hourly_rate)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000003','c64d0000-0000-0000-0000-000000000001',21)$$,
  '42501', null, 'An ungranted PM cannot set a pay rate');
select is((select count(*)::int from hr_staff_site_pay_rates where agency_id='a64d0000-0000-0000-0000-000000000001'), 0,
  'nor read other people''s pay rates');
select throws_ok($$select * from ensure_staff_employee_numbers('a64d0000-0000-0000-0000-000000000001',
  array['d64d0000-0000-0000-0000-000000000001']::uuid[])$$,
  '42501', null, 'nor run the export''s employee-number step');
-- 15-16. No self-granting.
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000002','payroll.lock_period','d64d0000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A PM cannot write a payroll grant row for themselves');
select throws_ok($$select set_pipeline_permission_grant('d64d0000-0000-0000-0000-000000000002','payroll.lock_period',true)$$,
  'P0001', 'Only an administrator can change access.', 'nor grant one through the grant RPC');
reset role;

-- ── An administrator grants the PM all five ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 17-18.
select lives_ok($$select set_pipeline_permission_grant('d64d0000-0000-0000-0000-000000000002', k, true)
  from unnest(array['payroll.create_period','payroll.lock_period','payroll.reopen_period','payroll.export','hub.manage_pay_settings']) k$$,
  'An administrator grants the PM the five payroll powers');
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000001','payroll.export','d64d0000-0000-0000-0000-000000000004')$$,
  '42501', null, 'A payroll grant row is written only through the logged grant RPC');
reset role;
-- 19.
select is((select count(*)::int from audit_events where action='access.permission_granted'
  and target_id='d64d0000-0000-0000-0000-000000000002' and actor_id='d64d0000-0000-0000-0000-000000000004'
  and metadata->>'permission_key' in ('payroll.create_period','payroll.lock_period','payroll.reopen_period','payroll.export','hub.manage_pay_settings')), 5,
  'Each grant is Activity-logged with the administrator as actor');

-- ── The granted PM ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 20-21. Create.
select lives_ok($$insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status)
  values ('e64d0000-0000-0000-0000-000000000004','a64d0000-0000-0000-0000-000000000001','2026-11-29','2026-12-12','open')$$,
  'A granted PM creates a pay period');
select is((select created_by from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000004'),
  'd64d0000-0000-0000-0000-000000000002'::uuid, 'and is recorded as its creator');
-- 22-23. Lock.
select lives_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000001'$$,
  'A granted PM locks a period');
select is((select locked_by from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000001'),
  'd64d0000-0000-0000-0000-000000000002'::uuid, 'and the server stamps who locked it');
-- 24-27. Reopen: a reason is required.
select throws_ok($$update hr_pay_periods set status='open' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'P0001', 'Say why this pay period is being reopened.', 'A reopen without a reason is refused');
select throws_ok($$update hr_pay_periods set status='open', reopen_reason='   ' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'P0001', 'Say why this pay period is being reopened.', 'and a blank reason is no reason');
select lives_ok($$update hr_pay_periods set status='open', reopen_reason='  Missed overtime correction  ' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'A granted PM reopens a locked period with a reason');
select ok((select reopen_reason = 'Missed overtime correction' and reopened_by = 'd64d0000-0000-0000-0000-000000000002'
  and reopened_at is not null and locked_by is null from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000002'),
  'The reason (trimmed), who reopened it and when are stored');
-- 28-29. Export.
select lives_ok($$update hr_pay_periods set status='exported' where id='e64d0000-0000-0000-0000-000000000001'$$,
  'A granted PM exports a locked period');
select throws_ok($$update hr_pay_periods set status='exported' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'P0001', 'Lock the pay period before exporting it.', 'An open period is locked before it is exported');
-- 30-32. Pay settings and the export's data.
select lives_ok($$insert into hr_staff_site_pay_rates(agency_id,staff_id,site_id,hourly_rate)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000003','c64d0000-0000-0000-0000-000000000001',21)$$,
  'A PM granted pay settings sets a pay rate');
select is((select count(*)::int from hr_staff_site_pay_rates where agency_id='a64d0000-0000-0000-0000-000000000001'), 2,
  'and reads the agency''s pay rates');
select lives_ok($$select * from ensure_staff_employee_numbers('a64d0000-0000-0000-0000-000000000001',
  array['d64d0000-0000-0000-0000-000000000001']::uuid[])$$,
  'A PM granted export runs the export''s employee-number step');
reset role;

-- 33-35. The Activity log (read as the owner).
select is((select count(*)::int from audit_events where action='payroll.period_status'
  and target_id='e64d0000-0000-0000-0000-000000000002' and actor_id='d64d0000-0000-0000-0000-000000000002'
  and metadata->>'from'='locked' and metadata->>'to'='open' and metadata->>'reason'='Missed overtime correction'
  and detail like 'Program Manager One reopened the pay period 2026-11-15 to 2026-11-28 (locked to open). Reason: Missed overtime correction'), 1,
  'The reopen is Activity-logged with the actor and the reason');
select is((select count(*)::int from audit_events where action='payroll.period_created'
  and target_id='e64d0000-0000-0000-0000-000000000004' and actor_id='d64d0000-0000-0000-0000-000000000002'), 1,
  'Creating a period is Activity-logged with the actor');
select is((select count(*)::int from audit_events where action='payroll.period_status'
  and target_id='e64d0000-0000-0000-0000-000000000001' and actor_id='d64d0000-0000-0000-0000-000000000002'), 2,
  'So are the lock and the export');

-- ── The administrator revokes all five ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 36.
select lives_ok($$select set_pipeline_permission_grant('d64d0000-0000-0000-0000-000000000002', k, false)
  from unnest(array['payroll.create_period','payroll.lock_period','payroll.reopen_period','payroll.export','hub.manage_pay_settings']) k$$,
  'An administrator revokes the five payroll powers');
reset role;
-- 37.
select is((select count(*)::int from audit_events where action='access.permission_revoked'
  and target_id='d64d0000-0000-0000-0000-000000000002'), 5, 'Each revoke is Activity-logged');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 38-42.
select throws_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000002'$$,
  '42501', 'You don''t have permission to lock pay periods.', 'After the revoke the PM cannot lock');
select throws_ok($$update hr_pay_periods set status='open', reopen_reason='Again' where id='e64d0000-0000-0000-0000-000000000001'$$,
  '42501', 'You don''t have permission to reopen pay periods.', 'nor reopen');
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on,status)
  values ('a64d0000-0000-0000-0000-000000000001','2026-12-13','2026-12-26','open')$$,
  '42501', 'You don''t have permission to create pay periods.', 'nor create');
select throws_ok($$insert into hr_staff_site_pay_rates(agency_id,staff_id,site_id,hourly_rate)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000002','c64d0000-0000-0000-0000-000000000001',30)$$,
  '42501', null, 'nor set a pay rate');
select lives_ok($$update hr_staff_site_pay_rates set hourly_rate=99 where agency_id='a64d0000-0000-0000-0000-000000000001'$$,
  'An update the PM can no longer see changes nothing');
reset role;
-- 43.
select is((select count(*)::int from hr_staff_site_pay_rates where hourly_rate=99), 0,
  'No pay rate changed after the revoke');

-- ── HR, unchanged ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
-- 44-50.
select lives_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'HR locks a period');
select throws_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000001'$$,
  'P0001', 'An exported pay period can only be reopened.', 'An exported period cannot be quietly re-locked');
select throws_ok($$update hr_pay_periods set status='open' where id='e64d0000-0000-0000-0000-000000000001'$$,
  'P0001', 'Say why this pay period is being reopened.', 'HR also needs a reason to reopen an exported period');
select lives_ok($$update hr_pay_periods set status='open', reopen_reason='Processor rejected the file' where id='e64d0000-0000-0000-0000-000000000001'$$,
  'HR reopens an exported period with a reason');
select lives_ok($$update hr_pay_periods set status='exported' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'HR exports a locked period');
select lives_ok($$update hr_pay_periods set status='exported' where id='e64d0000-0000-0000-0000-000000000002'$$,
  'HR exports it again');
select lives_ok($$update hr_pay_periods set locked_by='d64d0000-0000-0000-0000-000000000001', reopen_reason='forged',
  created_by='d64d0000-0000-0000-0000-000000000001' where id='e64d0000-0000-0000-0000-000000000004'$$,
  'An update naming other people saves');
-- 51.
select ok((select locked_by is null and reopen_reason is null and created_by='d64d0000-0000-0000-0000-000000000002'
  from hr_pay_periods where id='e64d0000-0000-0000-0000-000000000004'),
  'but server-stamped columns keep their stored values');
-- 52.
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type,detail)
  values ('a64d0000-0000-0000-0000-000000000001','d64d0000-0000-0000-0000-000000000003','payroll.period_status','hr_pay_period','forged')$$,
  '42501', null, 'A browser cannot write a pay-period Activity entry');
reset role;
-- 53-54.
select is((select count(*)::int from audit_events where action='payroll.period_status'
  and target_id='e64d0000-0000-0000-0000-000000000001' and actor_id='d64d0000-0000-0000-0000-000000000003'
  and metadata->>'reason'='Processor rejected the file' and metadata->>'from'='exported'), 1,
  'HR''s reopen of an exported period is logged with its reason');
select is((select count(*)::int from audit_events where action='payroll.period_reexported'
  and target_id='e64d0000-0000-0000-0000-000000000002'), 1, 'An export of an exported period is logged');

-- ── The administrator, unchanged ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 55-56.
select lives_ok($$insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status)
  values ('e64d0000-0000-0000-0000-000000000005','a64d0000-0000-0000-0000-000000000001','2026-12-13','2026-12-26','open')$$,
  'The administrator creates a period');
select throws_ok($$insert into hr_pay_periods(agency_id,starts_on,ends_on,status)
  values ('a64d0000-0000-0000-0000-000000000001','2027-01-10','2027-01-23','locked')$$,
  'P0001', 'A new pay period starts open.', 'A period cannot be created already locked');
reset role;

-- ── A DSP ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64d0000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
-- 57-58.
select throws_ok($$update hr_pay_periods set status='locked' where id='e64d0000-0000-0000-0000-000000000005'$$,
  '42501', 'You don''t have permission to lock pay periods.', 'A DSP cannot lock a period');
select throws_ok($$update hr_pay_periods set starts_on=starts_on where id='e64d0000-0000-0000-0000-000000000005'$$,
  '42501', 'You don''t have permission to change pay periods.', 'nor make any other change to one');
reset role;

select * from finish();
rollback;
