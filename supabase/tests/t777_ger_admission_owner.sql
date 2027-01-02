-- T777: the named ISP admission owner (default, ambiguous, none, changed), who
-- may own an event report follow-up, and the notice and audit entry each
-- assignment leaves. Two agencies; test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7770000-0000-0000-0000-000000000001','Handoff agency','HANDA-MO','MO','active'),
 ('a7770000-0000-0000-0000-000000000002','Other agency','HANDB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7770000-0000-0000-0000-000000000001','a7770000-0000-0000-0000-000000000001','Program'),
 ('b7770000-0000-0000-0000-000000000002','a7770000-0000-0000-0000-000000000002','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7770000-0000-0000-0000-000000000001','a7770000-0000-0000-0000-000000000001','b7770000-0000-0000-0000-000000000001','Home A'),
 ('c7770000-0000-0000-0000-000000000002','a7770000-0000-0000-0000-000000000001','b7770000-0000-0000-0000-000000000001','Home B'),
 ('c7770000-0000-0000-0000-000000000003','a7770000-0000-0000-0000-000000000002','b7770000-0000-0000-0000-000000000002','Home C');
insert into auth.users(id,email) values
 ('d7770000-0000-0000-0000-000000000001','ho-pm1@example.invalid'),
 ('d7770000-0000-0000-0000-000000000002','ho-pm2@example.invalid'),
 ('d7770000-0000-0000-0000-000000000003','ho-hma@example.invalid'),
 ('d7770000-0000-0000-0000-000000000004','ho-hmb@example.invalid'),
 ('d7770000-0000-0000-0000-000000000005','ho-dsp@example.invalid'),
 ('d7770000-0000-0000-0000-000000000006','ho-admin@example.invalid'),
 ('d7770000-0000-0000-0000-000000000007','ho-nurse@example.invalid'),
 ('d7770000-0000-0000-0000-000000000008','ho-auditor@example.invalid'),
 ('d7770000-0000-0000-0000-000000000009','ho-other@example.invalid'),
 ('d7770000-0000-0000-0000-00000000000a','ho-dsp2@example.invalid');
update profiles set home_agency_id='a7770000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd7770000-%';
update profiles set home_agency_id='a7770000-0000-0000-0000-000000000002' where id='d7770000-0000-0000-0000-000000000009';
update profiles set full_name='Manager One' where id='d7770000-0000-0000-0000-000000000001';
update profiles set full_name='Manager Two' where id='d7770000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000001','manager','program_manager',null),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000003','manager','house_manager','c7770000-0000-0000-0000-000000000001'),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000004','manager','house_manager','c7770000-0000-0000-0000-000000000002'),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000005','dsp','dsp','c7770000-0000-0000-0000-000000000001'),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-00000000000a','dsp','dsp','c7770000-0000-0000-0000-000000000001'),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000006','administrator','administrator',null),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000007','nurse','nurse','c7770000-0000-0000-0000-000000000002'),
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000008','auditor','auditor',null),
 ('a7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000009','manager','program_manager',null);
select provision_agency_roles('a7770000-0000-0000-0000-000000000001');
select provision_agency_roles('a7770000-0000-0000-0000-000000000002');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
$$;
create function pg_temp.owner_of(p_person uuid) returns uuid language sql as $$
  select (private.current_admission_owner('a7770000-0000-0000-0000-000000000001', p_person)).owner_user_id;
$$;

-- Default: exactly one program manager in the agency ------------------------
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7770000-0000-0000-0000-000000000001','a7770000-0000-0000-0000-000000000001','c7770000-0000-0000-0000-000000000001','Person One','1980-01-01');
select is(pg_temp.owner_of('e7770000-0000-0000-0000-000000000001'), 'd7770000-0000-0000-0000-000000000001'::uuid,
  'one program manager: they are the admission owner by default');
select is((select count(*)::int from notifications where type='admission.owner_assigned' and user_id='d7770000-0000-0000-0000-000000000001'
  and entity_id='e7770000-0000-0000-0000-000000000001'), 1, 'the default owner is notified');
select is((select count(*)::int from audit_events where action='individual.admission_owner_set' and target_id='e7770000-0000-0000-0000-000000000001'), 1,
  'the default is in the activity log');

-- Ambiguous: two program managers, neither placed at the home ----------------
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000002','manager','program_manager',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7770000-0000-0000-0000-000000000002','a7770000-0000-0000-0000-000000000001','c7770000-0000-0000-0000-000000000001','Person Two','1981-01-01');
select is(pg_temp.owner_of('e7770000-0000-0000-0000-000000000002'), null, 'two program managers: nobody is guessed');
select is((select count(*)::int from notifications where type='admission.owner_assigned' and entity_id='e7770000-0000-0000-0000-000000000002'), 0,
  'and nobody is told they own it');

-- One of the two is placed at Home B ----------------------------------------
update memberships set site_id='c7770000-0000-0000-0000-000000000002' where user_id='d7770000-0000-0000-0000-000000000002';
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7770000-0000-0000-0000-000000000003','a7770000-0000-0000-0000-000000000001','c7770000-0000-0000-0000-000000000002','Person Three','1982-01-01');
select is(pg_temp.owner_of('e7770000-0000-0000-0000-000000000003'), 'd7770000-0000-0000-0000-000000000002'::uuid,
  'the program manager placed at the home wins');
update memberships set site_id=null where user_id='d7770000-0000-0000-0000-000000000002';

-- None: an agency with no program manager ------------------------------------
update memberships set role='dsp', role_key='dsp' where user_id='d7770000-0000-0000-0000-000000000009';
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7770000-0000-0000-0000-000000000004','a7770000-0000-0000-0000-000000000002','c7770000-0000-0000-0000-000000000003','Person Four','1983-01-01');
select is((select count(*)::int from ownership_assignments where individual_id='e7770000-0000-0000-0000-000000000004'), 0,
  'no program manager: needs an owner');
update memberships set role='manager', role_key='program_manager' where user_id='d7770000-0000-0000-0000-000000000009';

-- Reading and choosing ------------------------------------------------------
select pg_temp.act_as('d7770000-0000-0000-0000-000000000006');
set local role authenticated;
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'owner', 'null'::jsonb, 'the chart reads "no owner", not an error');
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'suggested_user_id', 'null'::jsonb, 'nothing is suggested when it is ambiguous');
select is(jsonb_array_length(admission_owner('e7770000-0000-0000-0000-000000000002')->'candidates'), 3, 'both program managers and the administrator can be chosen');
select is(set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000002')->'owner'->>'name', 'Manager Two',
  'an administrator names the owner');
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'owner'->>'notified_at' is not null, true, 'the chart says when they were told');
select lives_ok($$select set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000002')$$, 'saving the same owner again is harmless');
select is((select count(*)::int from ownership_assignments where individual_id='e7770000-0000-0000-0000-000000000002'), 1, 'and records nothing twice');
select throws_ok($$select set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000005')$$,
  '42501', null, 'a DSP cannot be the owner');
select throws_ok($$select set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000009')$$,
  '42501', null, 'a program manager of another agency cannot be the owner');
select throws_ok($$insert into ownership_assignments(agency_id,individual_id,owner_user_id) values
  ('a7770000-0000-0000-0000-000000000001','e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000006')$$,
  '42501', null, 'nobody writes the record directly');

select pg_temp.act_as('d7770000-0000-0000-0000-000000000001');
select is(set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000001')->'owner'->>'name', 'Manager One',
  'a program manager changes the owner');
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'owner'->'notified_at', 'null'::jsonb, 'taking it on yourself sends no notice');

select pg_temp.act_as('d7770000-0000-0000-0000-000000000003');
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'owner'->>'name', 'Manager One', 'the house manager sees who owns it');
select is(admission_owner('e7770000-0000-0000-0000-000000000002')->'can_assign', 'false'::jsonb, 'but is not offered the choice');
select throws_ok($$select set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000002')$$,
  '42501', 'Only a program manager or administrator can choose the ISP admission owner.', 'and the database refuses it');
select throws_ok($$select admission_owner('e7770000-0000-0000-0000-000000000003')$$, '42501', null, 'nor can they read a person at another home');

select pg_temp.act_as('d7770000-0000-0000-0000-000000000009');
select throws_ok($$select admission_owner('e7770000-0000-0000-0000-000000000002')$$, '42501', null, 'another agency cannot read the owner');
select throws_ok($$select set_admission_owner('e7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000009')$$, '42501', null, 'or set it');
select is((select count(*)::int from ownership_assignments where agency_id='a7770000-0000-0000-0000-000000000001'), 0, 'or see the record');
reset role;
select is((select detail from audit_events where action='individual.admission_owner_set' and target_id='e7770000-0000-0000-0000-000000000002'
  and actor_id='d7770000-0000-0000-0000-000000000001'),
  'Manager One is now the ISP admission owner. Before: Manager Two.', 'the change is logged with the owner before it');
select is((select count(*)::int from audit_events where action in ('individual.admission_owner_set') and detail like '%Person%'), 0,
  'the log never names the Individual (T535)');

-- An owner who has left no longer counts.
update memberships set expires_on='2020-01-01' where user_id='d7770000-0000-0000-0000-000000000002';
select pg_temp.act_as('d7770000-0000-0000-0000-000000000006');
set local role authenticated;
select is(admission_owner('e7770000-0000-0000-0000-000000000003')->'owner'->'can_act', 'false'::jsonb, 'an owner whose access ended is flagged');
reset role;
update memberships set expires_on=null where user_id='d7770000-0000-0000-0000-000000000002';

-- Event report follow-up ----------------------------------------------------
select pg_temp.act_as('d7770000-0000-0000-0000-000000000005');
set local role authenticated;
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('f7770000-0000-0000-0000-000000000001','a7770000-0000-0000-0000-000000000001','c7770000-0000-0000-0000-000000000001','e7770000-0000-0000-0000-000000000002','2026-12-20','Fall','Low','Slipped.','Test Staff','Test Staff','2026-12-20','d7770000-0000-0000-0000-000000000005');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,assigned_manager_user_id) values
 ('a7770000-0000-0000-0000-000000000001','c7770000-0000-0000-0000-000000000001','e7770000-0000-0000-0000-000000000002','2026-12-20','Fall','Low','d7770000-0000-0000-0000-000000000005','d7770000-0000-0000-0000-000000000001')$$,
  '23514', null, 'a draft cannot arrive already assigned');
update ger_reports set status='submitted' where id='f7770000-0000-0000-0000-000000000001';

select pg_temp.act_as('d7770000-0000-0000-0000-000000000003');
select is((select array_agg(c->>'user_id' order by c->>'user_id') from jsonb_array_elements(ger_handoff('f7770000-0000-0000-0000-000000000001')->'candidates') c),
  array['d7770000-0000-0000-0000-000000000001','d7770000-0000-0000-0000-000000000002','d7770000-0000-0000-0000-000000000003','d7770000-0000-0000-0000-000000000006','d7770000-0000-0000-0000-000000000007'],
  'the picker offers both program managers, this home''s manager, the administrator and the nurse');
select is(ger_handoff('f7770000-0000-0000-0000-000000000001')->'admission_owner'->>'name', 'Manager One', 'the report names the admission owner');
select throws_ok($$update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-00000000000a' where id='f7770000-0000-0000-0000-000000000001'$$,
  '42501', null, 'a DSP cannot own a follow-up');
select throws_ok($$update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-000000000004' where id='f7770000-0000-0000-0000-000000000001'$$,
  '42501', null, 'nor can another home''s house manager');
select throws_ok($$update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-000000000008' where id='f7770000-0000-0000-0000-000000000001'$$,
  '42501', null, 'nor an auditor');
select throws_ok($$update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-000000000009' where id='f7770000-0000-0000-0000-000000000001'$$,
  '42501', null, 'nor a program manager of another agency');
select lives_ok($$update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-000000000001', resolution_due_on='2026-12-28' where id='f7770000-0000-0000-0000-000000000001'$$,
  'a program manager can');
select is(ger_handoff('f7770000-0000-0000-0000-000000000001')->'assignments'->0->>'notified_at' is not null, true, 'the report shows they were told, and when');
select lives_ok($$update ger_reports set resolution_status='in_progress', assigned_manager_user_id='d7770000-0000-0000-0000-000000000001' where id='f7770000-0000-0000-0000-000000000001'$$,
  'saving the rest of the follow-up keeps the owner');
reset role;
select is((select count(*)::int from notifications where entity_id='f7770000-0000-0000-0000-000000000001' and user_id='d7770000-0000-0000-0000-000000000001'
  and title='Event follow-up assigned to you'), 1, 'the new owner has exactly one notice');
select is((select detail from audit_events where action='ger.assigned' and target_id='f7770000-0000-0000-0000-000000000001'),
  'Event follow-up assigned to Manager One', 'the assignment is in the activity log');

select pg_temp.act_as('d7770000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from notifications where title='Event follow-up assigned to you'), 1, 'the new owner can read their notice');
update ger_reports set assigned_manager_user_id=null where id='f7770000-0000-0000-0000-000000000001';
select is(jsonb_array_length(ger_handoff('f7770000-0000-0000-0000-000000000001')->'assignments'), 2, 'putting it back to unassigned is recorded too');

-- Who may read the handoff.
select pg_temp.act_as('d7770000-0000-0000-0000-000000000005');
select is(ger_handoff('f7770000-0000-0000-0000-000000000001')->'candidates', '[]'::jsonb, 'the reporter sees progress but no picker');
select is((select count(*)::int from ownership_assignments where ger_report_id is not null), 0, 'report rows are never read from the table directly');
select pg_temp.act_as('d7770000-0000-0000-0000-00000000000a');
select throws_ok($$select ger_handoff('f7770000-0000-0000-0000-000000000001')$$, '42501', null, 'another DSP cannot read it');
select pg_temp.act_as('d7770000-0000-0000-0000-000000000009');
select throws_ok($$select ger_handoff('f7770000-0000-0000-0000-000000000001')$$, '42501', null, 'another agency cannot read it');
update ger_reports set assigned_manager_user_id='d7770000-0000-0000-0000-000000000009' where id='f7770000-0000-0000-0000-000000000001';
reset role;
select is((select assigned_manager_user_id from ger_reports where id='f7770000-0000-0000-0000-000000000001'), null, 'or assign it');

select * from finish();
rollback;
