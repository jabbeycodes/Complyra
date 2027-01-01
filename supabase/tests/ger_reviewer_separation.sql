-- The person who reported an event cannot approve or close it; overdue reports
-- tell the people who can act, the assigned owner included, and say so; a
-- Critical report missing details is not approved without a reason.
-- Two agencies: one with several managers, one with a single administrator.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7860000-0000-0000-0000-000000000001','Separation agency','SEPAA-MO','MO','active'),
 ('a7860000-0000-0000-0000-000000000002','One administrator agency','SEPAB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7860000-0000-0000-0000-000000000001','a7860000-0000-0000-0000-000000000001','Program'),
 ('b7860000-0000-0000-0000-000000000002','a7860000-0000-0000-0000-000000000002','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7860000-0000-0000-0000-000000000001','a7860000-0000-0000-0000-000000000001','b7860000-0000-0000-0000-000000000001','Home A'),
 ('c7860000-0000-0000-0000-000000000002','a7860000-0000-0000-0000-000000000001','b7860000-0000-0000-0000-000000000001','Home B'),
 ('c7860000-0000-0000-0000-000000000003','a7860000-0000-0000-0000-000000000002','b7860000-0000-0000-0000-000000000002','Home C');
insert into auth.users(id,email) values
 ('d7860000-0000-0000-0000-000000000001','sep-admin@example.invalid'),
 ('d7860000-0000-0000-0000-000000000002','sep-pm@example.invalid'),
 ('d7860000-0000-0000-0000-000000000003','sep-hm@example.invalid'),
 ('d7860000-0000-0000-0000-000000000004','sep-dsp@example.invalid'),
 ('d7860000-0000-0000-0000-000000000005','sep-pm-b@example.invalid'),
 ('d7860000-0000-0000-0000-000000000006','sep-solo@example.invalid'),
 ('d7860000-0000-0000-0000-000000000007','sep-solo-dsp@example.invalid');
update profiles set home_agency_id='a7860000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd7860000-%';
update profiles set home_agency_id='a7860000-0000-0000-0000-000000000002' where id in ('d7860000-0000-0000-0000-000000000006','d7860000-0000-0000-0000-000000000007');
update profiles set full_name='Admin One' where id='d7860000-0000-0000-0000-000000000001';
update profiles set full_name='Manager One' where id='d7860000-0000-0000-0000-000000000002';
update profiles set full_name='House One' where id='d7860000-0000-0000-0000-000000000003';
update profiles set full_name='Manager Away' where id='d7860000-0000-0000-0000-000000000005';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7860000-0000-0000-0000-000000000001','d7860000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a7860000-0000-0000-0000-000000000001','d7860000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a7860000-0000-0000-0000-000000000001','d7860000-0000-0000-0000-000000000003','manager','house_manager','c7860000-0000-0000-0000-000000000001'),
 ('a7860000-0000-0000-0000-000000000001','d7860000-0000-0000-0000-000000000004','dsp','dsp','c7860000-0000-0000-0000-000000000001'),
 ('a7860000-0000-0000-0000-000000000001','d7860000-0000-0000-0000-000000000005','manager','program_manager','c7860000-0000-0000-0000-000000000002'),
 ('a7860000-0000-0000-0000-000000000002','d7860000-0000-0000-0000-000000000006','administrator','administrator',null),
 ('a7860000-0000-0000-0000-000000000002','d7860000-0000-0000-0000-000000000007','dsp','dsp','c7860000-0000-0000-0000-000000000003');
select provision_agency_roles('a7860000-0000-0000-0000-000000000001');
select provision_agency_roles('a7860000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7860000-0000-0000-0000-000000000001','a7860000-0000-0000-0000-000000000001','c7860000-0000-0000-0000-000000000001','Person One','1980-01-01'),
 ('e7860000-0000-0000-0000-000000000002','a7860000-0000-0000-0000-000000000002','c7860000-0000-0000-0000-000000000003','Person Two','1980-01-01');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
$$;
create function pg_temp.names(p jsonb) returns text language sql as $$
  select string_agg(x->>'name', ', ' order by x->>'name') from jsonb_array_elements(p) x;
$$;
-- The clocks are written by a trigger, so time is moved by hand.
create function pg_temp.make_overdue(p_ger uuid) returns void language plpgsql as $$
begin
  alter table public.ger_reports disable trigger user;
  update public.ger_reports set submitted_at = now() - interval '9 days', approve_due_at = now() - interval '8 days',
    follow_up_due_at = now() - interval '7 days', close_due_at = now() - interval '6 days' where id = p_ger;
  alter table public.ger_reports enable trigger user;
end $$;

-- 1. The administrator reports, submits, and cannot decide their own ---------
select pg_temp.act_as('d7860000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,immediate_actions,witnesses,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7860000-0000-0000-0000-000000000001','a7860000-0000-0000-0000-000000000001','c7860000-0000-0000-0000-000000000001','e7860000-0000-0000-0000-000000000001','2026-12-20','Medication issue','Critical','Wrong dose.',' ','','Test Staff','Test Staff','2026-12-20','d7860000-0000-0000-0000-000000000001');
update ger_reports set status='submitted' where id='f7860000-0000-0000-0000-000000000001';
select throws_ok($$update ger_reports set status='approved', review_note='ok', reviewed_by_user_id='d7860000-0000-0000-0000-000000000001', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  '23514', 'You reported this event, so someone else has to approve it.', 'the reporter cannot approve, even as an administrator');
select throws_ok($$update ger_reports set resolution_status='resolved', closure_note='Done', resolved_by_user_id='d7860000-0000-0000-0000-000000000001', resolved_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  '23514', 'You reported this event, so someone else has to close it.', 'the reporter cannot close it');
select lives_ok($$update ger_reports set resolution_status='in_progress', investigation_notes='Called the nurse.' where id='f7860000-0000-0000-0000-000000000001'$$,
  'the reporter can still work the follow-up');
select is(pg_temp.names(ger_handoff('f7860000-0000-0000-0000-000000000001')->'approvers'), 'Manager Away, Manager One', 'the report names who can approve, without the reporter or the house manager');
select is(pg_temp.names(ger_handoff('f7860000-0000-0000-0000-000000000001')->'closers'), 'House One, Manager Away, Manager One', 'and who can close');
select lives_ok($$update ger_reports set status='returned', review_note='Adding details', reviewed_by_user_id='d7860000-0000-0000-0000-000000000001', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  'the reporter can take it back to correct it');
update ger_reports set status='submitted' where id='f7860000-0000-0000-0000-000000000001';

-- 2. Missing details on a Critical report -----------------------------------
select pg_temp.act_as('d7860000-0000-0000-0000-000000000002');
select throws_ok($$update ger_reports set status='approved', review_note=' ', reviewed_by_user_id='d7860000-0000-0000-0000-000000000002', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  '23514', 'This Critical report is incomplete: immediate actions and witnesses are missing. Return it, or say in the review note why it can be approved.',
  'an incomplete Critical report is not approved without a reason');
savepoint reasoned;
select lives_ok($$update ger_reports set status='approved', review_note='Nobody saw it; no first aid needed.', reviewed_by_user_id='d7860000-0000-0000-0000-000000000002', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  'someone else approves it with a reason on file');
select lives_ok($$update ger_reports set resolution_status='resolved', closure_note='Retrained.', resolved_by_user_id='d7860000-0000-0000-0000-000000000002', resolved_at=now() where id='f7860000-0000-0000-0000-000000000001'$$,
  'and closes it');
select pg_temp.act_as('d7860000-0000-0000-0000-000000000001');
select throws_ok($$update ger_reports set closure_note='Rewritten', resolved_by_user_id='d7860000-0000-0000-0000-000000000001' where id='f7860000-0000-0000-0000-000000000001'$$,
  '23514', 'You reported this event, so someone else has to close it.', 'the reporter cannot rewrite a closure someone else signed');
select lives_ok($$update ger_reports set resolution_status='in_progress' where id='f7860000-0000-0000-0000-000000000001'$$, 'but can reopen it');
rollback to savepoint reasoned;

-- Another severity, or details present: no reason asked.
select pg_temp.act_as('d7860000-0000-0000-0000-000000000004');
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7860000-0000-0000-0000-000000000002','a7860000-0000-0000-0000-000000000001','c7860000-0000-0000-0000-000000000001','e7860000-0000-0000-0000-000000000001','2026-12-20','Fall','Low','Slipped.','Test Staff','Test Staff','2026-12-20','d7860000-0000-0000-0000-000000000004');
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,immediate_actions,witnesses,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7860000-0000-0000-0000-000000000003','a7860000-0000-0000-0000-000000000001','c7860000-0000-0000-0000-000000000001','e7860000-0000-0000-0000-000000000001','2026-12-20','Fall','Critical','Slipped.','First aid.','None','Test Staff','Test Staff','2026-12-20','d7860000-0000-0000-0000-000000000004');
update ger_reports set status='submitted' where id in ('f7860000-0000-0000-0000-000000000002','f7860000-0000-0000-0000-000000000003');
select pg_temp.act_as('d7860000-0000-0000-0000-000000000001');
select lives_ok($$update ger_reports set status='approved', reviewed_by_user_id='d7860000-0000-0000-0000-000000000001', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000002'$$,
  'a Low report with blanks is approved as before');
select lives_ok($$update ger_reports set status='approved', reviewed_by_user_id='d7860000-0000-0000-0000-000000000001', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000003'$$,
  'a complete Critical report needs no reason');

-- 3. Overdue: nobody told, then told, by hand and by the sweep ----------------
select pg_temp.act_as('d7860000-0000-0000-0000-000000000003');
update ger_reports set assigned_manager_user_id='d7860000-0000-0000-0000-000000000005', resolution_status='unaddressed' where id='f7860000-0000-0000-0000-000000000001';
reset role;
select pg_temp.make_overdue('f7860000-0000-0000-0000-000000000001');
select pg_temp.act_as('d7860000-0000-0000-0000-000000000005');
set local role authenticated;
select is(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '[]'::jsonb, 'overdue, and the record says nobody has been told');
select is((ger_handoff('f7860000-0000-0000-0000-000000000001')->>'can_notify')::boolean, true, 'the assigned owner can act on it');
select lives_ok($$select notify_ger_overdue('f7860000-0000-0000-0000-000000000001')$$, 'the assigned owner notifies people now');
select is(pg_temp.names(jsonb_path_query_array(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '$[*] ? (@.kind == "approve")')),
  'Manager Away, Manager One', 'approval: people who can approve and the owner, never the reporter');
select is(pg_temp.names(jsonb_path_query_array(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '$[*] ? (@.kind == "close")')),
  'House One, Manager Away, Manager One', 'closing: people who can close it');
select is(pg_temp.names(jsonb_path_query_array(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '$[*] ? (@.kind == "follow_up")')),
  'Admin One, House One, Manager Away, Manager One', 'follow-up: the reporter may work it, so they are told too');
select isnt(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[])->0->>'sent_at', null, 'with the time');
reset role;
select is((select count(*)::int from audit_events where action='ger.overdue_notified' and target_id='f7860000-0000-0000-0000-000000000001'), 1, 'the notice is in the activity log');
select is((select count(*)::int from audit_events where action='ger.overdue_notified' and detail like '%Person%'), 0, 'which does not name the Individual');
create temp table before_sweep as select count(*)::int n from notifications where entity_id='f7860000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(private.sweep_event_deadlines('a7860000-0000-0000-0000-000000000001'), 3, 'the sweep finds the same three missed deadlines');
select is((select count(*)::int from notifications where entity_id='f7860000-0000-0000-0000-000000000001'), (select n from before_sweep), 'and tells nobody twice');

-- The sweep alone reaches an owner whose own home is another house.
select pg_temp.act_as('d7860000-0000-0000-0000-000000000004');
set local role authenticated;
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7860000-0000-0000-0000-000000000004','a7860000-0000-0000-0000-000000000001','c7860000-0000-0000-0000-000000000001','e7860000-0000-0000-0000-000000000001','2026-12-20','Fall','High','Slipped.','Test Staff','Test Staff','2026-12-20','d7860000-0000-0000-0000-000000000004');
update ger_reports set status='submitted' where id='f7860000-0000-0000-0000-000000000004';
select throws_ok($$select notify_ger_overdue('f7860000-0000-0000-0000-000000000004')$$, '42501', null, 'a DSP cannot send overdue notices');
select is(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '[]'::jsonb, 'or read who was told about someone else''s report');
select is((ger_handoff('f7860000-0000-0000-0000-000000000004')->>'can_notify')::boolean, false, 'and is not offered it');
select is(pg_temp.names(ger_handoff('f7860000-0000-0000-0000-000000000004')->'approvers'), 'Admin One, Manager Away, Manager One', 'but sees who can approve their report');
reset role;
select pg_temp.make_overdue('f7860000-0000-0000-0000-000000000004');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select private.sweep_event_deadlines('a7860000-0000-0000-0000-000000000001');
select is((select count(*)::int from notifications where entity_id='f7860000-0000-0000-0000-000000000004' and user_id='d7860000-0000-0000-0000-000000000005'), 0,
  'a manager placed at another home is not told about a report they do not own');
select pg_temp.act_as('d7860000-0000-0000-0000-000000000003');
set local role authenticated;
update ger_reports set assigned_manager_user_id='d7860000-0000-0000-0000-000000000005' where id='f7860000-0000-0000-0000-000000000004';
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select private.sweep_event_deadlines('a7860000-0000-0000-0000-000000000001');
select is((select count(*)::int from notifications where entity_id='f7860000-0000-0000-0000-000000000004' and user_id='d7860000-0000-0000-0000-000000000005' and dedupe_key like 'incident.deadline:%'), 3,
  'once they own it, they are');

-- 4. One administrator, nobody else ------------------------------------------
select pg_temp.act_as('d7860000-0000-0000-0000-000000000006');
set local role authenticated;
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,immediate_actions,witnesses,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7860000-0000-0000-0000-000000000005','a7860000-0000-0000-0000-000000000002','c7860000-0000-0000-0000-000000000003','e7860000-0000-0000-0000-000000000002','2026-12-20','Fall','Critical','Slipped.','First aid.','None','Test Staff','Test Staff','2026-12-20','d7860000-0000-0000-0000-000000000006');
update ger_reports set status='submitted' where id='f7860000-0000-0000-0000-000000000005';
select throws_ok($$update ger_reports set status='approved', reviewed_by_user_id='d7860000-0000-0000-0000-000000000006', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000005'$$,
  '23514', 'You reported this event, so someone else has to approve it.', 'a sole administrator is refused too');
select is(ger_handoff('f7860000-0000-0000-0000-000000000005')->'approvers', '[]'::jsonb, 'and the report shows that nobody else can');
reset role;
select pg_temp.make_overdue('f7860000-0000-0000-0000-000000000005');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select private.sweep_event_deadlines('a7860000-0000-0000-0000-000000000002');
select is((select title from notifications where entity_id='f7860000-0000-0000-0000-000000000005' and dedupe_key like '%:approve:%'),
  'Event approval overdue: nobody else can approve it', 'they are told why it is stuck');
select ok((select body like '%Give another person the administrator or program manager role%' from notifications where entity_id='f7860000-0000-0000-0000-000000000005' and dedupe_key like '%:approve:%'),
  'and what to do about it');
insert into auth.users(id,email) values ('d7860000-0000-0000-0000-000000000008','sep-second@example.invalid');
update profiles set home_agency_id='a7860000-0000-0000-0000-000000000002', active=true, must_change_password=false, full_name='Second Admin' where id='d7860000-0000-0000-0000-000000000008';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7860000-0000-0000-0000-000000000002','d7860000-0000-0000-0000-000000000008','manager','program_manager',null);
select private.sweep_event_deadlines('a7860000-0000-0000-0000-000000000002');
select is((select count(*)::int from notifications where entity_id='f7860000-0000-0000-0000-000000000005' and user_id='d7860000-0000-0000-0000-000000000008' and dedupe_key like 'incident.deadline:%'), 3,
  'a second approver is told as soon as there is one');
select pg_temp.act_as('d7860000-0000-0000-0000-000000000008');
set local role authenticated;
select lives_ok($$update ger_reports set status='approved', reviewed_by_user_id='d7860000-0000-0000-0000-000000000008', reviewed_at=now() where id='f7860000-0000-0000-0000-000000000005'$$,
  'and can approve it');

-- Other agencies.
select is(ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[]), '[]'::jsonb, 'another agency cannot read who was told');
select throws_ok($$select notify_ger_overdue('f7860000-0000-0000-0000-000000000001')$$, '42501', null, 'or send notices');
set local role anon;
select throws_ok($$select ger_overdue_notices(array['f7860000-0000-0000-0000-000000000001']::uuid[])$$, '42501', null, 'signed out, nothing');
reset role;

select * from finish();
rollback;
