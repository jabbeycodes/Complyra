-- Payroll approval integrity (T108 / T109 / T110 / T111):
-- per-timecard attributed decisions, a trace for every decision, HR reads the
-- workforce Activity log through a grantable capability, and an approved
-- timecard is settled.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a9e10000-0000-0000-0000-000000000001','Payroll integrity agency','PAYINT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9e10000-0000-0000-0000-000000000001','a9e10000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c9e10000-0000-0000-0000-000000000001','a9e10000-0000-0000-0000-000000000001','b9e10000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d9e10000-0000-0000-0000-000000000001','pi-person-a@example.invalid'),
 ('d9e10000-0000-0000-0000-000000000002','pi-person-b@example.invalid'),
 ('d9e10000-0000-0000-0000-000000000003','pi-hr@example.invalid'),
 ('d9e10000-0000-0000-0000-000000000004','pi-admin@example.invalid');
update profiles set home_agency_id='a9e10000-0000-0000-0000-000000000001' where id::text like 'd9e10000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000001','dsp','dsp','c9e10000-0000-0000-0000-000000000001'),
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','dsp','dsp','c9e10000-0000-0000-0000-000000000001'),
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000003','hr','hr',null),
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000004','administrator','administrator',null);
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e9e10000-0000-0000-0000-000000000001','a9e10000-0000-0000-0000-000000000001','2026-12-04','2026-12-17','open');
-- T459: a timecard with no hours is never approved, so person A worked a shift.
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f9e10000-0000-0000-0000-000000000001','a9e10000-0000-0000-0000-000000000001','c9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000001','in','2026-12-08T14:00:00Z','d9e10000-0000-0000-0000-000000000001','web'),
 ('f9e10000-0000-0000-0000-000000000002','a9e10000-0000-0000-0000-000000000001','c9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000001','out','2026-12-08T22:00:00Z','d9e10000-0000-0000-0000-000000000001','web');
-- Both people submit (as the service role here, so the trigger records the
-- submission with the owner as the actor).
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e9e10000-0000-0000-0000-000000000011','e9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000001','submitted',now()),
 ('e9e10000-0000-0000-0000-000000000012','e9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','submitted',now());
-- Two Activity-log rows written by someone else: one workforce, one care.
insert into audit_events(agency_id,actor_id,action,target_type,detail) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','timeclock.clock_in','hr_punch','Clocked in at Home A.'),
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','individual.photo_added','individual','Photo added to a care record.');

select is((select count(*)::int from hr_timecard_events where approval_id='e9e10000-0000-0000-0000-000000000011' and event='submitted'
  and actor_id='d9e10000-0000-0000-0000-000000000001'), 1, 'A submission is recorded on that timecard''s history');
select is((select count(*)::int from audit_events where action='timecard.submitted' and target_id='e9e10000-0000-0000-0000-000000000011'), 1,
  'and in the Activity log');

-- HR decides the two timecards.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9e10000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
-- (T136: an approval names the punches and hours reviewed.)
select lives_ok($$update hr_timecard_approvals set status='approved', note='  Hours match  ', approved_minutes=480,
  approved_punch_ids='{f9e10000-0000-0000-0000-000000000001,f9e10000-0000-0000-0000-000000000002}' where id='e9e10000-0000-0000-0000-000000000011'$$, 'HR approves one timecard with a note');
select lives_ok($$update hr_timecard_approvals set status='changes_requested', note='Missing Tuesday clock-out' where id='e9e10000-0000-0000-0000-000000000012'$$, 'HR returns the other with its own note');
select is((select note from hr_timecard_approvals where id='e9e10000-0000-0000-0000-000000000011'), 'Hours match', 'T108: the note is stored on that timecard (trimmed)');
select is((select note from hr_timecard_approvals where id='e9e10000-0000-0000-0000-000000000012'), 'Missing Tuesday clock-out', 'T108: the other timecard keeps its own note');
select is((select decided_by from hr_timecard_approvals where id='e9e10000-0000-0000-0000-000000000011'), 'd9e10000-0000-0000-0000-000000000003'::uuid, 'T109: the approver is recorded');
select ok((select decided_at is not null and abs(extract(epoch from now()-decided_at)) < 60 from hr_timecard_approvals where id='e9e10000-0000-0000-0000-000000000011'), 'T109: at the server''s time');
select is((select count(*)::int from hr_timecard_events where approval_id='e9e10000-0000-0000-0000-000000000011' and event='approved'
  and actor_id='d9e10000-0000-0000-0000-000000000003' and note='Hours match'), 1, 'T109: the approval is on the timecard''s history, attributed');
select is((select count(*)::int from hr_timecard_events where approval_id='e9e10000-0000-0000-0000-000000000012' and note='Hours match'), 0,
  'T108: a note never appears on another person''s timecard');
select is((select count(*)::int from audit_events where action='timecard.approved' and target_id='e9e10000-0000-0000-0000-000000000011'
  and actor_id='d9e10000-0000-0000-0000-000000000003' and detail like '%approved. Note: Hours match'), 1, 'T109: the approval is in the Activity log');
select is((select count(*)::int from audit_events where action='timecard.changes_requested' and target_id='e9e10000-0000-0000-0000-000000000012'), 1,
  'T109: so is the request for changes');

-- T111: an approved timecard is settled.
select throws_ok($$update hr_timecard_approvals set status='changes_requested', note='With a reason' where id='e9e10000-0000-0000-0000-000000000011'$$,
  'P0001', 'This timecard is already approved. An approved timecard cannot be decided again.', 'T111: Request changes is refused on an approved timecard');
select throws_ok($$update hr_timecard_approvals set status='approved', note='Overwrite' where id='e9e10000-0000-0000-0000-000000000011'$$,
  'P0001', null, 'T111: a second approval cannot overwrite the first');
select throws_ok($$update hr_timecard_approvals set note='Edited later' where id='e9e10000-0000-0000-0000-000000000011'$$,
  'P0001', null, 'T111: nor can the note be edited afterwards');

-- The trace cannot be forged or edited from the browser.
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type,detail) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000003','timecard.approved','hr_timecard_approval','forged')$$,
  '42501', null, 'A browser cannot write a timecard Activity-log entry');
select throws_ok($$insert into hr_timecard_events(agency_id,approval_id,pay_period_id,staff_id,event) values
 ('a9e10000-0000-0000-0000-000000000001','e9e10000-0000-0000-0000-000000000012','e9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','approved')$$,
  '42501', null, 'nor a timecard history entry');

-- T110: HR reads workforce events written by others. D50 (2026-12-10): the
-- HR role now reads the FULL feed, care-record events included (the
-- workforce-only slice for non-HR grantees is pinned in
-- hr_full_activity_feed.sql).
select is((select count(*)::int from audit_events where action='timeclock.clock_in' and agency_id='a9e10000-0000-0000-0000-000000000001'), 1,
  'T110: HR reads workforce events written by others');
select is((select count(*)::int from audit_events where action='individual.photo_added' and agency_id='a9e10000-0000-0000-0000-000000000001'), 1,
  'D50: the HR role reads the full feed, care-record events included');
-- HR holds hub.manage_pay_settings, which used to cover every grant row.
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000002','activity.read','d9e10000-0000-0000-0000-000000000003')$$,
  '42501', null, 'T110: only an administrator grants Activity-log access');
reset role;

-- The timecard owner sees their own history, not someone else's.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9e10000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is((select count(*)::int from hr_timecard_events where pay_period_id='e9e10000-0000-0000-0000-000000000001'), 2,
  'The owner reads their own timecard''s history (submitted + approved)');
select is((select count(*)::int from audit_events where action='timeclock.clock_in' and agency_id='a9e10000-0000-0000-0000-000000000001'), 0,
  'T110: a role without the capability reads no one else''s workforce events');
reset role;

-- Without the capability, HR loses the feed...
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"activity.read":false}'::jsonb
where agency_id='a9e10000-0000-0000-0000-000000000001' and template_key='hr';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9e10000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where action='timeclock.clock_in' and agency_id='a9e10000-0000-0000-0000-000000000001'), 0,
  'T110: with activity.read turned off for the role, HR reads none of it');
reset role;

-- ...and an administrator can grant it back to that one person.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9e10000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000003','activity.read','d9e10000-0000-0000-0000-000000000003')$$,
  '42501', null, 'A grant must be recorded as granted by the administrator who made it');
select lives_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a9e10000-0000-0000-0000-000000000001','d9e10000-0000-0000-0000-000000000003','activity.read','d9e10000-0000-0000-0000-000000000004')$$,
  'An administrator grants Activity-log access to one person');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9e10000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where action='timeclock.clock_in' and agency_id='a9e10000-0000-0000-0000-000000000001'), 1,
  'T110: the per-person grant opens the workforce slice again');
select is((select count(*)::int from audit_events where action='individual.photo_added' and agency_id='a9e10000-0000-0000-0000-000000000001'), 1,
  'D50: HR holding the capability (here per person) reads the full feed again');
reset role;

-- History rows cannot be rewritten, even by the service role.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$update hr_timecard_events set note='rewritten' where approval_id='e9e10000-0000-0000-0000-000000000011'$$,
  'P0001', 'Timecard history is append-only.', 'Timecard history is append-only');

select * from finish();
rollback;
