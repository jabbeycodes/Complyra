-- AI processing of client documents is switched on by the platform operator
-- only. An agency administrator, who holds roles.manage, is refused.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id, name, agency_code, state_code, status) values
 ('a9090000-0000-0000-0000-000000000001','AI agency','AIGT-MO','MO','active');
insert into auth.users(id,email) values
 ('d9090000-0000-0000-0000-000000000001','ai-admin@example.invalid'),
 ('d9090000-0000-0000-0000-000000000002','ai-operator@example.invalid');
update profiles set must_change_password=false, home_agency_id='a9090000-0000-0000-0000-000000000001'
 where id::text like 'd9090000-%';
update profiles set platform_admin=true where id='d9090000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key) values
 ('a9090000-0000-0000-0000-000000000001','d9090000-0000-0000-0000-000000000001','administrator','administrator'),
 -- This RPC serves an operator signed in to the agency. Changing another
 -- agency goes through the operator RPCs of 20261204210000.
 ('a9090000-0000-0000-0000-000000000001','d9090000-0000-0000-0000-000000000002','administrator','administrator');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9090000-0000-0000-0000-000000000001"}',true);
select ok(private.has_permission('a9090000-0000-0000-0000-000000000001','roles.manage'),
  'The administrator holds roles.manage, which used to be enough');
select throws_ok($$select set_agency_ai_settings('a9090000-0000-0000-0000-000000000001', true, 'some-model')$$,
  'P0001', 'Only the Complyrer operator can manage AI settings.', 'An agency administrator cannot switch AI on');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9090000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select set_agency_ai_settings('a9090000-0000-0000-0000-000000000001', true, 'some-model')$$,
  'The platform operator can');
reset role;
select is((select ai_processing_enabled from agency_ai_settings where agency_id='a9090000-0000-0000-0000-000000000001'), true,
  'The setting is saved');
select ok(not has_function_privilege('anon','public.set_agency_ai_settings(uuid,boolean,text)','EXECUTE'),
  'Anonymous callers cannot reach it');
select * from finish();
rollback;
