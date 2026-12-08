begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a3100000-0000-0000-0000-000000000001','Settings agency','SETT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b3100000-0000-0000-0000-000000000001','a3100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c3100000-0000-0000-0000-000000000001','a3100000-0000-0000-0000-000000000001','b3100000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d3100000-0000-0000-0000-000000000001','settings-admin@example.invalid'),
 ('d3100000-0000-0000-0000-000000000002','settings-dsp@example.invalid'),
 ('d3100000-0000-0000-0000-000000000003','settings-pm@example.invalid'),
 ('d3100000-0000-0000-0000-000000000004','settings-hm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a3100000-0000-0000-0000-000000000001'
 where id::text like 'd3100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000002','dsp','dsp','c3100000-0000-0000-0000-000000000001'),
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000003','manager','program_manager',null),
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000004','manager','house_manager','c3100000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e3100000-0000-0000-0000-000000000001','a3100000-0000-0000-0000-000000000001','c3100000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000002','e3100000-0000-0000-0000-000000000001','c3100000-0000-0000-0000-000000000001');

select is(private.rule_number('a3100000-0000-0000-0000-000000000001', null, 'documentation.note_grace_minutes'), 30::numeric,
  'Note grace defaults to 30 minutes');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','events.high_approve_hours','8','Agency policy')$$,
  'Administrator changes an event deadline');
select lives_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','monthly.provider_summary_due_day','5','Contract')$$,
  'Administrator changes the summary due day');
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','monthly.provider_summary_due_day','31','Too late')$$,
  'P0001',null,'A due day every month has is required');
select lives_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','cutover.appointments_date','""','Not decided')$$,
  'A cutover date can be cleared');
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','cutover.vitals_source','"paper"','Plan')$$,
  'P0001',null,'A choice outside the list is rejected');
select lives_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','cutover.vitals_date','"2027-01-15"','Plan')$$,
  'Administrator saves a cutover date');
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','cutover.vitals_date','"2027-02-30"','Plan')$$,
  'P0001','Vitals: cutover date must be a calendar date.','An impossible date is rejected');
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','documentation.note_grace_minutes','90','Long')$$,
  'P0001',null,'Note grace stays within 60 minutes');
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','medication.window_after_minutes','90','Mine')$$,
  '42501','This setting is locked by Complyrer.','Locked rules stay locked');

-- The author tries to bring their own clocks; the database sets them.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select set_rule_value('a3100000-0000-0000-0000-000000000001','events.high_approve_hours','100','Mine')$$,
  '42501',null,'Staff cannot change deadlines');
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id,submitted_at,approve_due_at)
 values ('f3100000-0000-0000-0000-000000000001','a3100000-0000-0000-0000-000000000001','c3100000-0000-0000-0000-000000000001','e3100000-0000-0000-0000-000000000001','2026-12-01','Fall','High','Slipped.','D','D','2026-12-01','d3100000-0000-0000-0000-000000000002','2020-01-01','2099-01-01');
select is((select approve_due_at from ger_reports where id='f3100000-0000-0000-0000-000000000001'), null::timestamptz, 'A draft has no clock');
update ger_reports set status='submitted', close_due_at='2099-01-01' where id='f3100000-0000-0000-0000-000000000001';
select is((select approve_due_at - submitted_at from ger_reports where id='f3100000-0000-0000-0000-000000000001'), interval '8 hours',
  'The agency deadline is stamped at submission');
select is((select extract(epoch from close_due_at - submitted_at)/86400 from ger_reports where id='f3100000-0000-0000-0000-000000000001'), 5::numeric,
  'A writer cannot move a clock');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000003"}',true);
update ger_reports set resolution_status='in_progress' where id='f3100000-0000-0000-0000-000000000001';
select isnt((select follow_up_started_at from ger_reports where id='f3100000-0000-0000-0000-000000000001'), null::timestamptz,
  'Starting follow-up is timed');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000001"}',true);
select set_rule_value('a3100000-0000-0000-0000-000000000001','events.high_approve_hours','100','Later change');
select is((select approve_due_at - submitted_at from ger_reports where id='f3100000-0000-0000-0000-000000000001'), interval '8 hours',
  'A later change leaves submitted reports alone');

-- Severity cannot change once submitted, so its clocks cannot go stale.
select throws_ok($$update ger_reports set severity='Low' where id='f3100000-0000-0000-0000-000000000001'$$,
  '23514','A submitted event report can no longer be edited.','A submitted report keeps its severity');

-- Returned, re-graded and resubmitted: new severity, first submission time.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000002"}',true);
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id)
 values ('f3100000-0000-0000-0000-000000000002','a3100000-0000-0000-0000-000000000001','c3100000-0000-0000-0000-000000000001','e3100000-0000-0000-0000-000000000001','2026-12-01','Fall','High','Slipped.','D','D','2026-12-01','d3100000-0000-0000-0000-000000000002');
update ger_reports set status='submitted' where id='f3100000-0000-0000-0000-000000000002';
create temp table first_submit as select submitted_at from ger_reports where id='f3100000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000003"}',true);
update ger_reports set status='returned', reviewed_by_user_id='d3100000-0000-0000-0000-000000000003', reviewed_at=now(), review_note='Re-grade'
 where id='f3100000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000002"}',true);
update ger_reports set severity='Critical' where id='f3100000-0000-0000-0000-000000000002';
select is((select approve_due_at - submitted_at from ger_reports where id='f3100000-0000-0000-0000-000000000002'), interval '12 hours',
  'Changing severity on a returned report recalculates its clocks');
update ger_reports set status='submitted' where id='f3100000-0000-0000-0000-000000000002';
select is((select submitted_at from ger_reports where id='f3100000-0000-0000-0000-000000000002'), (select submitted_at from first_submit),
  'Resubmitting keeps the first submission time');
select is((select extract(epoch from close_due_at - submitted_at)/86400 from ger_reports where id='f3100000-0000-0000-0000-000000000002'),
  (select (platform_default #>> '{}')::numeric from rule_definitions where key='events.critical_close_days'),
  'The new severity sets every clock');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(private.sweep_event_deadlines('a3100000-0000-0000-0000-000000000001', now() + interval '7 hours'), 0, 'Nothing is overdue yet');
select is(private.sweep_event_deadlines('a3100000-0000-0000-0000-000000000001', now() + interval '9 hours'), 1, 'The missed approval is found');
select private.sweep_event_deadlines('a3100000-0000-0000-0000-000000000001', now() + interval '10 hours');
select is((select count(*)::int from notifications where agency_id='a3100000-0000-0000-0000-000000000001' and user_id='d3100000-0000-0000-0000-000000000003' and dedupe_key like 'incident.deadline:%'), 1,
  'The program manager is told once');
select is((select count(*)::int from notifications where agency_id='a3100000-0000-0000-0000-000000000001' and user_id='d3100000-0000-0000-0000-000000000004' and dedupe_key like 'incident.deadline:%:approve:%'), 0,
  'The house manager, who cannot approve, is not sent approval notices');
select is((select count(*)::int from notifications where agency_id='a3100000-0000-0000-0000-000000000001' and user_id='d3100000-0000-0000-0000-000000000002' and dedupe_key like 'incident.deadline:%'), 0,
  'Direct support staff are not sent manager notices');

select * from finish();
rollback;
