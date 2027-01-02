-- Issue #100: the result of an as-needed dose is kept on that dose, written
-- once, by someone who may record doses for that person. Who and when come
-- from the database.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a1010000-0000-0000-0000-000000000001','Prn agency','PRNRA-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1010000-0000-0000-0000-000000000001','a1010000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c1010000-0000-0000-0000-000000000001','a1010000-0000-0000-0000-000000000001','b1010000-0000-0000-0000-000000000001','Home A'),
 ('c1010000-0000-0000-0000-000000000002','a1010000-0000-0000-0000-000000000001','b1010000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d1010000-0000-0000-0000-000000000001','prnr-nurse@example.invalid'),
 ('d1010000-0000-0000-0000-000000000002','prnr-hm-b@example.invalid'),
 ('d1010000-0000-0000-0000-000000000003','prnr-auditor@example.invalid'),
 ('d1010000-0000-0000-0000-000000000004','prnr-dsp@example.invalid'),
 ('d1010000-0000-0000-0000-000000000005','prnr-admin@example.invalid');
update profiles set full_name='Test Nurse', must_change_password=false where id='d1010000-0000-0000-0000-000000000001';
update profiles set full_name='Other House', must_change_password=false where id='d1010000-0000-0000-0000-000000000002';
update profiles set full_name='Test Auditor', must_change_password=false where id='d1010000-0000-0000-0000-000000000003';
update profiles set full_name='Uncleared Staff', must_change_password=false where id='d1010000-0000-0000-0000-000000000004';
update profiles set full_name='Test Admin', must_change_password=false where id='d1010000-0000-0000-0000-000000000005';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000001','nurse','nurse','c1010000-0000-0000-0000-000000000001'),
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000002','manager','house_manager','c1010000-0000-0000-0000-000000000002'),
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000003','auditor','auditor',null),
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000004','dsp','dsp','c1010000-0000-0000-0000-000000000001'),
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000005','administrator','administrator',null);
select provision_agency_roles('a1010000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e1010000-0000-0000-0000-000000000001','a1010000-0000-0000-0000-000000000001','c1010000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a1010000-0000-0000-0000-000000000001','d1010000-0000-0000-0000-000000000004','e1010000-0000-0000-0000-000000000001','c1010000-0000-0000-0000-000000000001');
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f1010000-0000-0000-0000-000000000001','a1010000-0000-0000-0000-000000000001','e1010000-0000-0000-0000-000000000001','Prn Med','prn',0,20,current_date);
insert into prn_dose_logs(id,agency_id,medication_id,logged_on,logged_at,pills_used,remaining_after,logged_by,reason) values
 ('fa010000-0000-0000-0000-000000000001','a1010000-0000-0000-0000-000000000001','f1010000-0000-0000-0000-000000000001',current_date,now() - interval '3 hours',1,19,'Test Nurse','Headache'),
 ('fa010000-0000-0000-0000-000000000002','a1010000-0000-0000-0000-000000000001','f1010000-0000-0000-0000-000000000001',current_date,now() - interval '1 hour',1,18,'Test Nurse','Headache');

-- The shared demo sign-in (#720) is held per request, not per table, so a PRN result is
-- covered without a policy of its own. One request as the API makes it; always
-- undone; answers 'saved' or the code that refused it.
create function pg_temp.demo_request(p_user text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
  set local role authenticated;
  perform public.require_live_auth_session();
  execute p_sql;
  raise exception 'saved' using errcode = 'ZZ001';
exception when others then
  return case when sqlstate = 'ZZ001' then 'saved' else sqlstate end;
end;
$$;
select is(pg_temp.demo_request('d1010000-0000-0000-0000-000000000001', $q$select public.record_prn_result('fa010000-0000-0000-0000-000000000001','Better')$q$), 'saved', 'a nurse outside the demo records a result');
insert into private.demo_agencies (agency_id) values ('a1010000-0000-0000-0000-000000000001');
select is(pg_temp.demo_request('d1010000-0000-0000-0000-000000000001', $q$select public.record_prn_result('fa010000-0000-0000-0000-000000000001','Better')$q$), '25006', 'the same nurse in the shared demo cannot');
delete from private.demo_agencies where agency_id = 'a1010000-0000-0000-0000-000000000001';

select has_column('prn_dose_logs','result','a dose has a place for its result');
select ok(not has_function_privilege('anon','public.record_prn_result(uuid,text)','execute'), 'signed-out callers cannot write one');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1010000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok($$select record_prn_result('fa010000-0000-0000-0000-000000000001','Better')$$, '42501', null, 'an auditor cannot');
select set_config('request.jwt.claims', '{"sub":"d1010000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$select record_prn_result('fa010000-0000-0000-0000-000000000001','Better')$$, '42501', null, 'another home''s manager cannot');
select set_config('request.jwt.claims', '{"sub":"d1010000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select throws_like($$select record_prn_result('fa010000-0000-0000-0000-000000000001','Better')$$, '%training is cleared%', 'staff whose training is not cleared cannot');

select set_config('request.jwt.claims', '{"sub":"d1010000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_like($$select record_prn_result('fa010000-0000-0000-0000-000000000001','   ')$$, '%what you saw%', 'a blank result is refused');
select throws_like($$select record_prn_result('fa010000-0000-0000-0000-000000000001',repeat('x',501))$$, '%500%', 'and one that is too long');
select lives_ok($$select record_prn_result('fa010000-0000-0000-0000-000000000001','  Calmer after 20 minutes ')$$, 'the nurse records the older dose''s result');
select is((select result from prn_dose_logs where id='fa010000-0000-0000-0000-000000000001'), 'Calmer after 20 minutes', 'it is on that dose');
select is((select result_by_name from prn_dose_logs where id='fa010000-0000-0000-0000-000000000001'), 'Test Nurse', 'with the signed-in person''s name');
select ok((select result_at > now() - interval '1 minute' from prn_dose_logs where id='fa010000-0000-0000-0000-000000000001'), 'and the database''s time');
select is((select result from prn_dose_logs where id='fa010000-0000-0000-0000-000000000002'), null, 'the newer dose still waits');
select throws_like($$select record_prn_result('fa010000-0000-0000-0000-000000000001','Changed')$$, '%already on record%', 'a result is not written over');
select is((select count(*)::int from (select 1 from prn_dose_logs where id='fa010000-0000-0000-0000-000000000002') x), 1, 'the nurse can read the doses');
select throws_ok($$update prn_dose_logs set result='Typed straight in' where id='fa010000-0000-0000-0000-000000000002'$$, '42501', null, 'a result cannot be written past the function');
select throws_ok($$update prn_dose_logs set reason='Something else', result=null where id='fa010000-0000-0000-0000-000000000001'$$, '42501', null, 'nor a recorded dose rewritten');
select throws_ok($$insert into prn_dose_logs(agency_id,medication_id,logged_on,pills_used,result) values ('a1010000-0000-0000-0000-000000000001','f1010000-0000-0000-0000-000000000001',current_date,1,'Fine')$$, '42501', null, 'nor a dose added past the reason, count and training rules');
select lives_ok($$select record_prn_dose('f1010000-0000-0000-0000-000000000001',1,'Headache',null)$$, 'a dose is still logged the usual way');
reset role;
delete from prn_dose_logs where reason='Headache' and id::text not like 'fa01%';
select is((select count(*)::int from audit_events where target_id='f1010000-0000-0000-0000-000000000001' and action='medication.prn_effectiveness'), 0,
  'an older dose''s result does not close the newest dose''s reminder');

set local role authenticated;
select lives_ok($$select record_prn_result('fa010000-0000-0000-0000-000000000002','Better')$$, 'the newest dose''s result is recorded');
reset role;
select is((select count(*)::int from audit_events where target_id='f1010000-0000-0000-0000-000000000001' and action='medication.prn_effectiveness'), 1, 'and closes its reminder');

update prn_dose_logs set result=null, result_at=null, result_by_user_id=null, result_by_name=null where id='fa010000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims', '{"sub":"d1010000-0000-0000-0000-000000000005","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select discharge_individual('e1010000-0000-0000-0000-000000000001','moved_to_another_provider','Moved')$$, 'the person is discharged');
select throws_ok($$select record_prn_result('fa010000-0000-0000-0000-000000000002','Late')$$, '42501', null, 'a discharged person''s record is read-only');
reset role;
select * from finish();
rollback;
