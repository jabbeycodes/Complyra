-- AUDIT-1: the Activity log is an audit trail. Proves, reading every row
-- back: a self-recorded clock-in / clock-out writes an audit event
-- naming the staff member, the punch, and the punch time; a manager-added
-- punch is NOT double-audited by the clock trigger (its RPC writes its own
-- entry); a missed-punch report and its approval / denial are audited,
-- naming the staff member and the deciding manager; an approved report's
-- correction punches are not double-audited as raw clock events; a password
-- reset names the recipient as well as the requester and the reason; and
-- candidate intake entries carry a detail line instead of a bare heading.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('fa110000-0000-0000-0000-000000000001','Audit trail agency','AUD1-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('fa110000-0000-0000-0000-000000000002','fa110000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('fa110000-0000-0000-0000-000000000003','fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000002','Home A');
insert into auth.users(id,email) values
 ('fa110000-0000-0000-0000-000000000011','aud1-worker@example.invalid'),
 ('fa110000-0000-0000-0000-000000000012','aud1-manager@example.invalid');
update profiles set must_change_password=false,
  home_agency_id='fa110000-0000-0000-0000-000000000001',
  full_name='Test Worker' where id='fa110000-0000-0000-0000-000000000011';
update profiles set must_change_password=false,
  home_agency_id='fa110000-0000-0000-0000-000000000001',
  full_name='Test Manager' where id='fa110000-0000-0000-0000-000000000012';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000011','dsp','dsp','fa110000-0000-0000-0000-000000000003'),
 ('fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000012','hr','hr',null);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000011','hub.remote_punch','fa110000-0000-0000-0000-000000000012');
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('fa110000-0000-0000-0000-000000000004','fa110000-0000-0000-0000-000000000001','2026-09-13','2026-09-26','open');
-- A live session for the manager, so the password-reset guard accepts them.
insert into auth.sessions(id,user_id) values
 ('fa110000-0000-0000-0000-000000000021','fa110000-0000-0000-0000-000000000012');

-- 1. Self-recorded punches are audited with actor, target, and punch time.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa110000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_punches(id,agency_id,staff_id,kind,source,verification_method,punched_at)
    values ('fa110000-0000-0000-0000-000000000031','fa110000-0000-0000-0000-000000000001',
            'fa110000-0000-0000-0000-000000000011','in','hub','web','2026-09-15T13:00:00Z')$$,
  'A staff member clocks in from the hub');
select lives_ok(
  $$insert into hr_punches(id,agency_id,staff_id,kind,source,verification_method,punched_at)
    values ('fa110000-0000-0000-0000-000000000032','fa110000-0000-0000-0000-000000000001',
            'fa110000-0000-0000-0000-000000000011','out','hub','web','2026-09-15T21:00:00Z')$$,
  'The same staff member clocks out');
reset role;

select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_in'
             and target_type='hr_punch' and target_id='fa110000-0000-0000-0000-000000000031'),
  1, 'The clock-in wrote one audit entry against the punch');
select is((select actor_id from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_in'
             and target_id='fa110000-0000-0000-0000-000000000031'),
  'fa110000-0000-0000-0000-000000000011'::uuid, 'The clock-in entry is attributed to the staff member');
select ok((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_in'
             and target_id='fa110000-0000-0000-0000-000000000031') like 'Test Worker clocked in at %',
  'The clock-in detail names the staff member and the punch time');
select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_out'
             and target_id='fa110000-0000-0000-0000-000000000032'
             and actor_id='fa110000-0000-0000-0000-000000000011'),
  1, 'The clock-out wrote one attributed audit entry');
select ok((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_out'
             and target_id='fa110000-0000-0000-0000-000000000032') like 'Test Worker clocked out at %',
  'The clock-out detail names the staff member and the punch time');

-- 2. A kiosk punch is audited; a manager-source punch is not double-audited
--    (add_punch_for_staff writes its own timeclock.punch_added entry).
--    D59: the kiosk punch here is a clock-in; new break punches are refused
--    at the data layer (hr_punches_0_no_new_break).
insert into hr_punches(id,agency_id,site_id,staff_id,kind,source,verification_method,punched_at,created_by)
values ('fa110000-0000-0000-0000-000000000033','fa110000-0000-0000-0000-000000000001',
        'fa110000-0000-0000-0000-000000000003','fa110000-0000-0000-0000-000000000011','in','kiosk','kiosk_pin',
        '2026-09-17T13:00:00Z','fa110000-0000-0000-0000-000000000011'),
       ('fa110000-0000-0000-0000-000000000034','fa110000-0000-0000-0000-000000000001',
        'fa110000-0000-0000-0000-000000000003','fa110000-0000-0000-0000-000000000011','in','manager','web',
        '2026-09-14T13:00:00Z','fa110000-0000-0000-0000-000000000012');
select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.clock_in'
             and target_id='fa110000-0000-0000-0000-000000000033'),
  1, 'A kiosk punch wrote an audit entry');
select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001'
             and action in ('timeclock.clock_in','timeclock.clock_out','timeclock.break_in','timeclock.break_out')
             and target_id='fa110000-0000-0000-0000-000000000034'),
  0, 'A manager-added punch gets no second entry from the clock trigger');

-- 3. The missed-punch lifecycle is audited end to end.
insert into hr_missed_punch_reports(id,agency_id,staff_id,site_id,work_date,claimed_in_at,claimed_out_at,reason) values
 ('fa110000-0000-0000-0000-000000000041','fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000011',null,
  '2026-09-15','2026-09-15T13:00:00Z','2026-09-15T21:00:00Z','Forgot to clock in'),
 ('fa110000-0000-0000-0000-000000000042','fa110000-0000-0000-0000-000000000001','fa110000-0000-0000-0000-000000000011',null,
  '2026-09-16','2026-09-16T13:00:00Z',null,'Forgot again');
select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_reported'
             and target_id='fa110000-0000-0000-0000-000000000041'),
  1, 'Filing a missed-punch report wrote an audit entry');
select ok((select actor_id='fa110000-0000-0000-0000-000000000011'::uuid
             and detail like 'Test Worker reported a missed punch for 2026-09-15%'
           from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_reported'
             and target_id='fa110000-0000-0000-0000-000000000041'),
  'The report entry names the staff member, the date, and the claimed times');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa110000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok($$select decide_missed_punch_report('fa110000-0000-0000-0000-000000000041', true, 'Confirmed on camera')$$,
  'The manager approves the missed-punch report');
select lives_ok($$select decide_missed_punch_report('fa110000-0000-0000-0000-000000000042', false, 'No shift that day')$$,
  'The manager denies the second report');
reset role;

select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_approved'
             and target_id='fa110000-0000-0000-0000-000000000041'),
  1, 'The approval wrote an audit entry');
select ok((select actor_id='fa110000-0000-0000-0000-000000000012'::uuid
           from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_approved'
             and target_id='fa110000-0000-0000-0000-000000000041'),
  'The approval entry is attributed to the deciding manager');
select ok((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_approved'
             and target_id='fa110000-0000-0000-0000-000000000041')
           like 'Test Manager approved Test Worker''s missed-punch report for 2026-09-15.%',
  'The approval detail names the manager and the staff member');
select ok((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_approved'
             and target_id='fa110000-0000-0000-0000-000000000041') like '%Note: Confirmed on camera%',
  'The approval detail carries the review note');
select is((select count(*)::int from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001'
             and action in ('timeclock.clock_in','timeclock.clock_out','timeclock.break_in','timeclock.break_out')
             and target_id in (select id from hr_punches where agency_id='fa110000-0000-0000-0000-000000000001' and source='correction')),
  0, 'The approved report''s correction punches are not double-audited as raw clock events');
select ok((select actor_id='fa110000-0000-0000-0000-000000000012'::uuid
           from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_denied'
             and target_id='fa110000-0000-0000-0000-000000000042'),
  'The denial wrote an audit entry attributed to the manager');

-- 4. A password reset names the recipient.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa110000-0000-0000-0000-000000000012","session_id":"fa110000-0000-0000-0000-000000000021"}',true);
set local role authenticated;
select lives_ok($$select issue_staff_password_reset('fa110000-0000-0000-0000-000000000011', 'Forgot password', true)$$,
  'The manager issues a password reset for the staff member');
reset role;
select is((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='member.password_reset'
             and target_id='fa110000-0000-0000-0000-000000000011'),
  'Test Manager requested a password reset for Test Worker. Reason: Forgot password',
  'The reset entry names the requester, the recipient, and the reason');
select is((select metadata->>'target_name' from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='member.password_reset'
             and target_id='fa110000-0000-0000-0000-000000000011'),
  'Test Worker', 'The reset metadata records the recipient name');

-- 5. Candidate intake entries carry a detail line.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa110000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
do $$ begin
  perform set_config('test.aud1_link',
    candidate_intake_manage('fa110000-0000-0000-0000-000000000001','create',null,
      '{"days":3,"retention_days":30,"fields":{"name":"required"}}')::text, true);
end $$;
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$ begin
  perform candidate_intake_public(current_setting('test.aud1_link')::jsonb->>'token', '{"name":"Applicant"}');
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa110000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
do $$ begin
  perform candidate_intake_manage('fa110000-0000-0000-0000-000000000001','note',
    (current_setting('test.aud1_link')::jsonb->>'id')::uuid, '{"note":"Called to confirm the start date"}');
end $$;
reset role;
select ok((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='candidate.create')
           like 'Intake link created (expires in 3 days%',
  'Creating an intake link writes a detail line');
select is((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='candidate.submitted'),
  'Application submitted by Applicant.', 'A submitted application names the applicant in the detail');
select is((select detail from audit_events
           where agency_id='fa110000-0000-0000-0000-000000000001' and action='candidate.note'),
  'HR note added to the application for Applicant.', 'An HR note entry names the candidate it concerns');

select * from finish();
rollback;
