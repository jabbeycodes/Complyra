-- Time exception system (20261218213000_time_exception_system.sql):
--   * defaults: HM / PM / HR / administrator hold timeclock.manage_exceptions,
--     a DSP does not;
--   * a new missed-punch report is routed to the house's own queue holder as
--     an action item (not broadcast agency-wide);
--   * scope = house assignment scope (the roster rule): the HM sees only
--     their house, the PM every house; an ungranted DSP is refused; the same
--     DSP granted the key sees exactly their house; a PM whose role copy
--     lacks the key is refused until granted — permission, not role, gates
--     the surface (T478 / T451);
--   * acknowledge-with-note: note required, not a report, not out of scope,
--     not your own; logged with actor and note;
--   * fixing the punch resolves the acknowledged exception (logged);
--   * approving a timecard with a pending critical exception needs an
--     override note, which is stored and logged; an acknowledged exception
--     does not block, and a note nobody needed is not stored;
--   * a missed-punch denial needs a note; approval creates the attributed
--     punch, the exceptions resolve, and the employee is told;
--   * an early clock-in matches the person's own nearest published shift, up
--     to 4 hours before it starts (same cases as timeExceptions.test.ts).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7e00000-0000-0000-0000-000000000001','Time exception agency','TEXC-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7e00000-0000-0000-0000-000000000001','a7e00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7e00000-0000-0000-0000-000000000001','a7e00000-0000-0000-0000-000000000001','b7e00000-0000-0000-0000-000000000001','Home A'),
 ('c7e00000-0000-0000-0000-000000000002','a7e00000-0000-0000-0000-000000000001','b7e00000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7e00000-0000-0000-0000-000000000001','texc-dsp-a@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000002','texc-dsp-b@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000003','texc-hm-a@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000004','texc-pm@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000005','texc-admin@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000006','texc-dsp-granted@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000007','texc-hr@example.invalid'),
 ('d7e00000-0000-0000-0000-000000000010','texc-dsp-reporter@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7e00000-0000-0000-0000-000000000001'
 where id::text like 'd7e00000-%';
update profiles set full_name='House Manager A' where id='d7e00000-0000-0000-0000-000000000003';
update profiles set full_name='Program Manager' where id='d7e00000-0000-0000-0000-000000000004';
update profiles set full_name='Staff Member One' where id='d7e00000-0000-0000-0000-000000000001';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000001','dsp','dsp','c7e00000-0000-0000-0000-000000000001'),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000002','dsp','dsp','c7e00000-0000-0000-0000-000000000002'),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000003','manager','house_manager','c7e00000-0000-0000-0000-000000000001'),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000004','manager','program_manager',null),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000005','administrator','administrator',null),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000006','dsp','dsp','c7e00000-0000-0000-0000-000000000001'),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000007','hr','hr',null),
 ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000010','dsp','dsp','c7e00000-0000-0000-0000-000000000001');
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e7e00000-0000-0000-0000-000000000001','a7e00000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e7e00000-0000-0000-0000-000000000011','e7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000001','submitted',now()),
 ('e7e00000-0000-0000-0000-000000000012','e7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000002','submitted',now());
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7e00000-0000-0000-0000-000000000021','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Day','2026-11-07T14:00:00Z','2026-11-07T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004');
-- Home A: staff one never clocked out (Nov 3); the HM's own stray clock-out
-- (Nov 8); the reporter clocked in Nov 6 and reports the missed clock-out.
-- Home B: a stray clock-out (Nov 5) and a late clock-in against the shift (Nov 7).
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f7e00000-0000-0000-0000-000000000001','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000001','in','2026-11-03T13:00:00Z','d7e00000-0000-0000-0000-000000000001','web'),
 ('f7e00000-0000-0000-0000-000000000002','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-05T22:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('f7e00000-0000-0000-0000-000000000003','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-07T14:20:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('f7e00000-0000-0000-0000-000000000004','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-07T22:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('f7e00000-0000-0000-0000-000000000005','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000003','out','2026-11-08T22:00:00Z','d7e00000-0000-0000-0000-000000000003','web'),
 ('f7e00000-0000-0000-0000-000000000006','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000010','in','2026-11-06T14:00:00Z','d7e00000-0000-0000-0000-000000000010','web');
insert into hr_missed_punch_reports(id,agency_id,staff_id,site_id,work_date,claimed_in_at,claimed_out_at,reason) values
 ('f7e00000-0000-0000-0000-000000000031','a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000010','c7e00000-0000-0000-0000-000000000001','2026-11-06',null,'2026-11-06T22:00:00Z','The kiosk froze at the end of my shift');

-- ── A. Defaults ──
select is((select count(*)::int from agency_roles
  where agency_id='a7e00000-0000-0000-0000-000000000001'
    and template_key in ('administrator','hr','program_manager','house_manager')
    and (permissions->>'timeclock.manage_exceptions')::boolean), 4,
  'Default: administrator, HR, PM and HM hold timeclock.manage_exceptions');
select is((select count(*)::int from agency_roles
  where agency_id='a7e00000-0000-0000-0000-000000000001'
    and template_key in ('dsp','nurse','auditor')
    and coalesce((permissions->>'timeclock.manage_exceptions')::boolean, false)), 0,
  'Default: no DSP, nurse or auditor copy holds it');

-- ── B. The report is an action item for the house's own manager ──
select is((select count(*)::int from notifications where agency_id='a7e00000-0000-0000-0000-000000000001'
  and type='hr.missed_punch_reported' and user_id='d7e00000-0000-0000-0000-000000000003'), 1,
  'The new report notifies the house manager of the report''s house');
select is((select count(*)::int from notifications where agency_id='a7e00000-0000-0000-0000-000000000001'
  and type='hr.missed_punch_reported' and user_id <> 'd7e00000-0000-0000-0000-000000000003'), 0,
  'and nobody else while the house has its own queue holder');

-- ── C. Scope: permission opens the queue, house scope decides the rows ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select is(jsonb_array_length(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived'), 4,
  'The HM sees the four Home A exceptions');
select is((select count(*)::int from jsonb_array_elements(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived') e
  where e->>'site_id' = 'c7e00000-0000-0000-0000-000000000002'), 0, 'and nothing from Home B');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select is(jsonb_array_length(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived'), 6,
  'The PM sees every house (six exceptions)');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_ok($$select list_time_exceptions('2026-11-01','2026-11-14')$$, '42501', null,
  'An ungranted DSP is refused the queue');
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
  ('a7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000006','timeclock.manage_exceptions','d7e00000-0000-0000-0000-000000000006')$$,
  '42501', null, 'and cannot grant it to themselves');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select lives_ok($$select set_pipeline_permission_grant('d7e00000-0000-0000-0000-000000000006','timeclock.manage_exceptions',true)$$,
  'An administrator grants the queue to the DSP');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select is(jsonb_array_length(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived'), 4,
  'The granted DSP sees exactly their house''s exceptions');
select is((select count(*)::int from jsonb_array_elements(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived') e
  where e->>'site_id' = 'c7e00000-0000-0000-0000-000000000002'), 0, 'and nothing outside it');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"timeclock.manage_exceptions": false}'::jsonb
 where agency_id='a7e00000-0000-0000-0000-000000000001' and template_key='program_manager';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$select list_time_exceptions('2026-11-01','2026-11-14')$$, '42501', null,
  'A PM whose role copy lacks the key is refused — the role alone opens nothing');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select lives_ok($$select set_pipeline_permission_grant('d7e00000-0000-0000-0000-000000000004','timeclock.manage_exceptions',true)$$,
  'An administrator grants it to that PM');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select is(jsonb_array_length(list_time_exceptions('2026-11-01','2026-11-14') -> 'derived'), 6,
  'The granted PM sees the PM''s own scope again');
reset role;

-- ── D. Acknowledge with a note ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select acknowledge_time_exception('missed_out:f7e00000-0000-0000-0000-000000000001', '   ')$$,
  'P0001', 'Add a note saying why you are acknowledging this exception.', 'A note is required');
select throws_ok($$select acknowledge_time_exception('report:f7e00000-0000-0000-0000-000000000031', 'Seen')$$,
  'P0001', 'A reported missed punch is approved or denied, not acknowledged.', 'A report is decided, not acknowledged');
select throws_ok($$select acknowledge_time_exception('missed_in:f7e00000-0000-0000-0000-000000000002', 'Not mine')$$,
  '42501', null, 'Another house''s exception is out of scope');
select throws_ok($$select acknowledge_time_exception('missed_in:f7e00000-0000-0000-0000-000000000005', 'My own')$$,
  'P0001', 'Someone else must acknowledge your own time exception.', 'Nobody acknowledges their own time');
select lives_ok($$select acknowledge_time_exception('missed_out:f7e00000-0000-0000-0000-000000000001', 'Shift log shows a 3 PM clock-out')$$,
  'The HM acknowledges a missed clock-out with a note');
select throws_ok($$select acknowledge_time_exception('missed_out:f7e00000-0000-0000-0000-000000000001', 'Again')$$,
  'P0001', 'This exception is no longer waiting. Reload the queue.', 'It cannot be acknowledged twice');
reset role;
select is((select count(*)::int from hr_time_exception_acks where exception_key='missed_out:f7e00000-0000-0000-0000-000000000001'
  and acknowledged_by='d7e00000-0000-0000-0000-000000000003' and note='Shift log shows a 3 PM clock-out' and resolved_at is null), 1,
  'The acknowledgment stores the actor and the note');
select is((select count(*)::int from audit_events where action='timeclock.exception_acknowledged'
  and actor_id='d7e00000-0000-0000-0000-000000000003'
  and detail = 'House Manager A acknowledged a missed clock-out for Staff Member One on Nov 03, 2026. Note: Shift log shows a 3 PM clock-out'), 1,
  'The acknowledgment is in the Activity log with actor, note and time');

-- ── E. Approval awareness ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$update hr_timecard_approvals set status='approved', approved_minutes=460,
  approved_punch_ids=(select array_agg(id) from hr_punches where staff_id='d7e00000-0000-0000-0000-000000000002')
  where id='e7e00000-0000-0000-0000-000000000012'$$,
  'P0001', 'This timecard still has critical time exceptions waiting. Add an override note to approve it anyway.',
  'A timecard with a pending critical exception is not approved without an override note');
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=460,
  approved_punch_ids=(select array_agg(id) from hr_punches where staff_id='d7e00000-0000-0000-0000-000000000002'),
  exception_override_note='  Checked the kiosk log; the stray clock-out is a test punch  '
  where id='e7e00000-0000-0000-0000-000000000012'$$, 'With an override note it is approved');
-- (T459: an approval carries the hours reviewed; 0.00 h is never approved.)
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=480,
  approved_punch_ids=(select array_agg(id) from hr_punches where staff_id='d7e00000-0000-0000-0000-000000000001'),
  exception_override_note='Not needed'
  where id='e7e00000-0000-0000-0000-000000000011'$$, 'An acknowledged critical exception does not block approval');
reset role;
select is((select exception_override_note from hr_timecard_approvals where id='e7e00000-0000-0000-0000-000000000012'),
  'Checked the kiosk log; the stray clock-out is a test punch', 'The override note is stored with the approval');
select is((select count(*)::int from audit_events where action='timecard.exception_override'
  and actor_id='d7e00000-0000-0000-0000-000000000004' and target_id='e7e00000-0000-0000-0000-000000000012'
  and detail like '%with 1 critical time exception still waiting. Override note: Checked the kiosk log; the stray clock-out is a test punch'), 1,
  'The override is in the Activity log with the approver');
select ok((select exception_override_note is null from hr_timecard_approvals where id='e7e00000-0000-0000-0000-000000000011')
  and not exists (select 1 from audit_events where action='timecard.exception_override' and target_id='e7e00000-0000-0000-0000-000000000011'),
  'A note nobody needed is neither stored nor logged');

-- ── F. Fixing the punch resolves the exception ──
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method,source) values
 ('f7e00000-0000-0000-0000-000000000007','a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000001','out','2026-11-03T21:00:00Z','d7e00000-0000-0000-0000-000000000003','web','manager');
select ok((select resolved_at is not null and resolved_by='d7e00000-0000-0000-0000-000000000003' and resolution_note like 'the punch was fixed%'
  from hr_time_exception_acks where exception_key='missed_out:f7e00000-0000-0000-0000-000000000001'),
  'Adding the missing clock-out resolves the acknowledged exception, attributed');
select is((select count(*)::int from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','d7e00000-0000-0000-0000-000000000001')), 0,
  'The exception is no longer derived');
select is((select count(*)::int from audit_events where action='timeclock.exception_resolved'
  and actor_id='d7e00000-0000-0000-0000-000000000003'), 1, 'The resolution is in the Activity log');

-- ── G. The missed-punch report ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7e00000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select decide_missed_punch_report('f7e00000-0000-0000-0000-000000000031', false, '  ')$$,
  'P0001', 'Add a note the employee will see before you deny their report.', 'A denial needs a note the employee can read');
select throws_ok($$update hr_missed_punch_reports set status='denied', reviewed_by='d7e00000-0000-0000-0000-000000000003', reviewed_at=now()
  where id='f7e00000-0000-0000-0000-000000000031'$$,
  'P0001', 'Add a note the employee will see before you deny their report.', 'including a direct write');
select lives_ok($$select decide_missed_punch_report('f7e00000-0000-0000-0000-000000000031', true, 'Confirmed with the house log')$$,
  'The HM approves the report');
reset role;
select is((select count(*)::int from hr_punches where staff_id='d7e00000-0000-0000-0000-000000000010'
  and kind='out' and punched_at='2026-11-06T22:00:00Z' and source='correction' and created_by='d7e00000-0000-0000-0000-000000000003'), 1,
  'Approval creates the clock-out, attributed to the approver');
select is((select count(*)::int from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','d7e00000-0000-0000-0000-000000000010')), 0,
  'The report and the missed clock-out both resolve');
select is((select count(*)::int from notifications where type='hr.missed_punch_decided'
  and user_id='d7e00000-0000-0000-0000-000000000010' and body like '%is now on your timecard%'), 1,
  'The employee is told the decision');

-- ── H. An early clock-in matches the nearest own published shift ──
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-11-17T14:00:00Z','2026-11-17T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-11-20T14:00:00Z','2026-11-20T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-11-23T14:00:00Z','2026-11-23T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-11-29T14:00:00Z','2026-11-29T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-11-20T06:00:00Z','2026-11-20T14:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002',null,'Early match','2026-11-26T14:00:00Z','2026-11-26T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','Early match','2026-12-02T14:00:00Z','2026-12-02T22:00:00Z','published','d7e00000-0000-0000-0000-000000000004'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000006','Early match',now() - interval '8 hours',now() - interval '30 minutes','published','d7e00000-0000-0000-0000-000000000004');
insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-17T13:58:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-20T13:58:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-20T22:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-23T12:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-23T13:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-26T13:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-26T15:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-11-29T10:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-11-29T22:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','in','2026-12-02T09:59:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000002','d7e00000-0000-0000-0000-000000000002','out','2026-12-02T22:00:00Z','d7e00000-0000-0000-0000-000000000002','web'),
 ('a7e00000-0000-0000-0000-000000000001','c7e00000-0000-0000-0000-000000000001','d7e00000-0000-0000-0000-000000000006','in',now() - interval '8 hours 2 minutes','d7e00000-0000-0000-0000-000000000006','web');
select is((select count(*)::int from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001',
    (now() at time zone 'America/Chicago')::date - 1, (now() at time zone 'America/Chicago')::date, 'd7e00000-0000-0000-0000-000000000006')
  where ex_kind='missed_out' and ex_shift_ends_at = now() - interval '30 minutes'), 1,
  'Two minutes early and never closed: missed 15 minutes after the shift, not 16 hours after the clock-in');
select is((select ex_shift_ends_at from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-17','2026-11-17','d7e00000-0000-0000-0000-000000000002')
  where ex_kind='missed_out'), '2026-11-17T22:00:00Z'::timestamptz, 'The missed clock-out names the shift it was early for');
select is((select coalesce(string_agg(ex_kind, ',' order by ex_kind), '') from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-20','2026-11-20','d7e00000-0000-0000-0000-000000000002')), '',
  'Early for the second of two back-to-back shifts is not late for the first');
select is((select coalesce(string_agg(ex_kind, ',' order by ex_kind), '') from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-23','2026-11-23','d7e00000-0000-0000-0000-000000000002')), '',
  'Time closed before the shift began is not an early clock-out from it');
select is((select coalesce(string_agg(ex_kind, ',' order by ex_kind), '') from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-26','2026-11-26','d7e00000-0000-0000-0000-000000000002')), '',
  'An unassigned shift is never matched before it starts');
select is((select coalesce(string_agg(ex_kind, ',' order by ex_kind), '') from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-11-29','2026-11-29','d7e00000-0000-0000-0000-000000000002')), 'over_schedule',
  'Four hours before the start still matches');
select is((select coalesce(string_agg(ex_kind, ',' order by ex_kind), '') from private.derive_time_exceptions('a7e00000-0000-0000-0000-000000000001','2026-12-02','2026-12-02','d7e00000-0000-0000-0000-000000000002')), '',
  'A minute more does not');

select * from finish();
rollback;
