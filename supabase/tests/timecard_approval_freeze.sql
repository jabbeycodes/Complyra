-- Timecard approval freeze + amendments (T136): an approval covers exactly
-- the punches and hours that were reviewed; a punch after approval never
-- touches the approved record, it opens an amendment that needs re-submission
-- and re-approval, and every step is on the timecard's history and in the
-- Activity log (which HR and administrators read).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a1360000-0000-0000-0000-000000000001','Timecard freeze agency','TCFRZ-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1360000-0000-0000-0000-000000000001','a1360000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c1360000-0000-0000-0000-000000000001','a1360000-0000-0000-0000-000000000001','b1360000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d1360000-0000-0000-0000-000000000001','tf-owner@example.invalid'),
 ('d1360000-0000-0000-0000-000000000002','tf-other@example.invalid'),
 ('d1360000-0000-0000-0000-000000000003','tf-hr@example.invalid'),
 ('d1360000-0000-0000-0000-000000000004','tf-admin@example.invalid');
update profiles set home_agency_id='a1360000-0000-0000-0000-000000000001' where id::text like 'd1360000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','dsp','dsp','c1360000-0000-0000-0000-000000000001'),
 ('a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000002','dsp','dsp','c1360000-0000-0000-0000-000000000001'),
 ('a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000003','hr','hr',null),
 ('a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000004','administrator','administrator',null);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','hub.remote_punch','d1360000-0000-0000-0000-000000000004');
-- An open period around today, so a live clock-in (stamped now()) lands in it.
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e1360000-0000-0000-0000-000000000001','a1360000-0000-0000-0000-000000000001',
  (now() at time zone 'America/Chicago')::date - 3, (now() at time zone 'America/Chicago')::date + 3, 'open');
-- Three minutes worked, then submitted.
insert into hr_punches(id,agency_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('e1360000-0000-0000-0000-000000000021','a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','in',now() - interval '3 hours','d1360000-0000-0000-0000-000000000001','web'),
 ('e1360000-0000-0000-0000-000000000022','a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','out',now() - interval '3 hours' + interval '3 minutes','d1360000-0000-0000-0000-000000000001','web');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e1360000-0000-0000-0000-000000000011','e1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','submitted',now());

-- 1. Approval freezes what was reviewed.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='approved', note='ok' where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'Approving a timecard records the punches you reviewed. Reload the timecard and approve it again.',
  'An approval must name the punches that were reviewed');
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=3,
  approved_punch_ids='{e1360000-0000-0000-0000-000000000021}' where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'This timecard changed while you were reviewing it. Reload it and review the hours again.',
  'A review that misses a punch in the period is refused');
select lives_ok($$update hr_timecard_approvals set status='approved', note='Hours match', approved_minutes=3,
  approved_punch_ids='{e1360000-0000-0000-0000-000000000021,e1360000-0000-0000-0000-000000000022}'
  where id='e1360000-0000-0000-0000-000000000011'$$, 'HR approves exactly the punches and hours reviewed');
select is((select approved_minutes from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 3, 'The approved hours are recorded');
select is((select cardinality(approved_punch_ids) from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 2, 'and the covered punch set');
select is((select jsonb_array_length(approved_punches) from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 2, 'and the server''s snapshot of those punches');
select is((select minutes from hr_timecard_events where approval_id='e1360000-0000-0000-0000-000000000011' and event='approved'), 3,
  'The history records what the approval covered');
select is((select count(*)::int from audit_events where action='timecard.approved' and target_id='e1360000-0000-0000-0000-000000000011'
  and detail like '%, 0.05 h: approved. Note: Hours match'), 1, 'The approval is in the Activity log with its hours and note');
reset role;

-- 2. T136: the owner clocks in after the approval.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(id,agency_id,staff_id,kind,created_by,verification_method) values
 ('e1360000-0000-0000-0000-000000000023','a1360000-0000-0000-0000-000000000001','d1360000-0000-0000-0000-000000000001','in','d1360000-0000-0000-0000-000000000001','web')$$,
 'A live clock-in after approval is still recorded');
select is((select approved_minutes from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 3,
  'T136: the approved hours do not change');
select is((select cardinality(approved_punch_ids) from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 2,
  'T136: the covered punch set does not absorb the new punch');
select ok((select a.decided_by = 'd1360000-0000-0000-0000-000000000003' and a.note = 'Hours match'
  and a.decided_at = (select e.created_at from hr_timecard_events e where e.approval_id = a.id and e.event = 'approved')
  from hr_timecard_approvals a where a.id='e1360000-0000-0000-0000-000000000011'), 'T136: the approver, time and note are the original ones');
select is((select amendment_status from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 'open',
  'T136: the timecard shows it changed since approval');
select is((select count(*)::int from hr_timecard_events where approval_id='e1360000-0000-0000-0000-000000000011' and event='amended'
  and actor_id='d1360000-0000-0000-0000-000000000001' and detail like 'Changed since approval: a clock-in at % was recorded.'), 1,
  'T136: the change is on the timecard''s history, attributed');
reset role;
set local role service_role;
select is((select count(*)::int from audit_events where action='timecard.amended' and target_id='e1360000-0000-0000-0000-000000000011'
  and actor_id='d1360000-0000-0000-0000-000000000001'), 1, 'T136: and in the Activity log');
reset role;

-- 3. Direct writes cannot alter the approved record.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set approved_minutes=6 where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'This timecard changed since it was approved. It must be re-submitted before it can be approved again.',
  'The approved hours cannot be rewritten');
select throws_ok($$update hr_timecard_approvals set amendment_status=null, approved_minutes=3,
  approved_punch_ids='{e1360000-0000-0000-0000-000000000021,e1360000-0000-0000-0000-000000000022,e1360000-0000-0000-0000-000000000023}'
  where id='e1360000-0000-0000-0000-000000000011'$$, 'P0001', null, 'nor re-approved before it is re-submitted');
select throws_ok($$update hr_timecard_approvals set amendment_status='submitted' where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'Only the person whose timecard it is can re-submit it.', 'A reviewer cannot re-submit on the owner''s behalf');
reset role;

-- 4. Re-submission, return, re-submission, re-approval.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$update hr_timecard_approvals set amendment_status='submitted' where id='e1360000-0000-0000-0000-000000000011'$$,
  'The owner re-submits the changed timecard');
select throws_ok($$update hr_timecard_approvals set amendment_status=null, approved_minutes=6 where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'Someone else must decide your own timecard.', 'The owner cannot approve their own changes');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set amendment_status='open', amendment_note=' ' where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'Say what needs to change before returning the timecard.', 'Returning the changes needs a reason');
select lives_ok($$update hr_timecard_approvals set amendment_status='open', amendment_note='Close the open clock-in'
  where id='e1360000-0000-0000-0000-000000000011'$$, 'HR returns the changes with a reason');
select is((select approved_minutes from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 3,
  'Returned: the approved hours stay as they were');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$update hr_timecard_approvals set amendment_status='submitted' where id='e1360000-0000-0000-0000-000000000011'$$,
  'The owner re-submits again');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set amendment_status=null, approved_minutes=3,
  approved_punch_ids='{e1360000-0000-0000-0000-000000000021,e1360000-0000-0000-0000-000000000022}'
  where id='e1360000-0000-0000-0000-000000000011'$$,
  'P0001', 'This timecard changed while you were reviewing it. Reload it and review the hours again.',
  'A re-approval must cover the new punch');
select lives_ok($$update hr_timecard_approvals set amendment_status=null, note='With the open clock-in', approved_minutes=3,
  approved_punch_ids='{e1360000-0000-0000-0000-000000000021,e1360000-0000-0000-0000-000000000022,e1360000-0000-0000-0000-000000000023}'
  where id='e1360000-0000-0000-0000-000000000011'$$, 'HR re-approves the changed timecard');
select ok((select amendment_status is null and cardinality(approved_punch_ids) = 3 and note = 'With the open clock-in'
  and decided_by = 'd1360000-0000-0000-0000-000000000003'
  from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 'The re-approval covers the changed punch set');
select is((select array_agg(event order by event) from hr_timecard_events where approval_id='e1360000-0000-0000-0000-000000000011'),
  array['amended','amendment_returned','approved','reapproved','resubmitted','resubmitted','submitted'],
  'Every step is on the timecard''s history');
reset role;
set local role service_role;
select is((select array_agg(action order by action) from audit_events where target_id='e1360000-0000-0000-0000-000000000011'),
  array['timecard.amended','timecard.amendment_returned','timecard.approved','timecard.reapproved','timecard.resubmitted','timecard.resubmitted','timecard.submitted'],
  'and in the Activity log');
reset role;

-- 5. The approval is in the Activity log for HR and administrators, found by "timecard".
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where agency_id='a1360000-0000-0000-0000-000000000001'
  and action='timecard.approved' and detail ilike '%timecard%'), 1, 'HR reads the approval and finds it searching "timecard"');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where agency_id='a1360000-0000-0000-0000-000000000001'
  and action='timecard.approved' and detail ilike '%timecard%'), 1, 'An administrator reads it too');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where agency_id='a1360000-0000-0000-0000-000000000001' and action like 'timecard.%'), 0,
  'Another staff member reads none of it');
reset role;

-- 6. A manager's edit of a covered punch is diverted; locked periods still refuse.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select lives_ok($$update hr_punches set punched_at = punched_at - interval '15 minutes' where id='e1360000-0000-0000-0000-000000000021'$$,
  'A reviewer''s edit of a covered punch is recorded');
select is((select amendment_status from hr_timecard_approvals where id='e1360000-0000-0000-0000-000000000011'), 'open',
  'as an amendment');
select ok((select (e->>'punched_at')::timestamptz = now() - interval '3 hours'
  from hr_timecard_approvals a, jsonb_array_elements(a.approved_punches) e
  where a.id='e1360000-0000-0000-0000-000000000011' and e->>'id'='e1360000-0000-0000-0000-000000000021'),
  'and the approval''s snapshot keeps the reviewed time');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update hr_pay_periods set status='locked' where id='e1360000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1360000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$update hr_punches set punched_at = punched_at - interval '5 minutes' where id='e1360000-0000-0000-0000-000000000022'$$,
  'P0001', 'This pay period is locked. Reopen it first.', 'A locked period still refuses a change');
reset role;

select * from finish();
rollback;
