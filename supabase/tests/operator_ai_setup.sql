begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a5000000-0000-0000-0000-000000000001','AI agency A','AIA-MO','MO','active'),
 ('a5000000-0000-0000-0000-000000000002','AI agency B','AIB-MO','MO','active');
insert into auth.users(id,email) values
 ('d5000000-0000-0000-0000-000000000001','ai-admin@example.invalid'),
 ('d5000000-0000-0000-0000-000000000002','ai-operator@example.invalid'),
 ('d5000000-0000-0000-0000-000000000003','ai-operator-new@example.invalid');
update profiles set must_change_password=false, home_agency_id='a5000000-0000-0000-0000-000000000001'
 where id in ('d5000000-0000-0000-0000-000000000001','d5000000-0000-0000-0000-000000000002');
update profiles set platform_admin=true where id in ('d5000000-0000-0000-0000-000000000002','d5000000-0000-0000-0000-000000000003');
update profiles set must_change_password=true where id='d5000000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a5000000-0000-0000-0000-000000000001','d5000000-0000-0000-0000-000000000001','administrator','administrator',null);

select is((select file_size_limit from storage.buckets where id = 'agency-documents'), 15728640::bigint,
  'Chart PDFs may be 15 MB, like a PCSP sent for extraction');

set local role authenticated;

-- ---------------- Agency administrator: no access ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5000000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select operator_ai_setup()$$, '42501', null, 'An agency administrator cannot read the AI setup');
select throws_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000001', true, null, true)$$,
  '42501', null, 'An agency administrator cannot turn AI on');
select throws_ok($$select operator_set_platform_ai('gemini-2.5-pro')$$, '42501', null, 'An agency administrator cannot change the default model');
select throws_ok($$select * from platform_ai_settings$$, '42501', null, 'Platform AI settings are not readable directly');
select is((select count(*)::int from ai_settings_changes), 0, 'The change history is not readable by an agency');

-- ---------------- Operator who must still change their password ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5000000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select operator_ai_setup()$$, '42501', null, 'An operator with a required password change is refused');

-- ---------------- Operator ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5000000-0000-0000-0000-000000000002"}',true);
select ok((select jsonb_array_length(operator_ai_setup()->'agencies') >= 2), 'The operator sees every agency');
select is((select a->>'enabled' from jsonb_array_elements(operator_ai_setup()->'agencies') a
  where a->>'agency_id'='a5000000-0000-0000-0000-000000000002'), 'false', 'An agency with no row counts as off');

select throws_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000002', true, null, false)$$,
  '22023', null, 'Turning AI on without confirming the agreements is refused');
select lives_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000002', true, '  ', true)$$,
  'The operator turns AI on for another agency after confirming');
select ok((select (b.a->>'enabled')::boolean and b.a->>'authorization_confirmed_at' is not null
   and b.a->>'authorization_confirmed_by_name' is not distinct from (select full_name from profiles where id='d5000000-0000-0000-0000-000000000002')
   and b.a->'model' = 'null'::jsonb from (select a from jsonb_array_elements(operator_ai_setup()->'agencies') a where a->>'agency_id'='a5000000-0000-0000-0000-000000000002') b),
  'Turning on records who confirmed, and a blank model means the platform default');
select is((select a->>'effective_model' from jsonb_array_elements(operator_ai_setup()->'agencies') a
  where a->>'agency_id'='a5000000-0000-0000-0000-000000000002'),
  (operator_ai_setup()->'platform'->>'default_model'), 'The agency uses the platform default model');

select lives_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000002', true, 'gemini-2.5-pro', false)$$,
  'Changing the model while AI stays on needs no new confirmation');
select is((select b.a->>'model' from (select a from jsonb_array_elements(operator_ai_setup()->'agencies') a where a->>'agency_id'='a5000000-0000-0000-0000-000000000002') b),
  'gemini-2.5-pro', 'The agency model is saved');
select throws_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000002', true, 'bad model; drop', false)$$,
  '22023', null, 'A malformed model name is refused');

select lives_ok($$select operator_set_agency_ai('a5000000-0000-0000-0000-000000000002', false, 'gemini-2.5-pro', false)$$,
  'The operator turns AI off');
select ok((select not (b.a->>'enabled')::boolean and b.a->>'authorization_confirmed_at' is not null from (select a from jsonb_array_elements(operator_ai_setup()->'agencies') a where a->>'agency_id'='a5000000-0000-0000-0000-000000000002') b),
  'Turning off keeps the record of the earlier confirmation');

select lives_ok($$select operator_set_platform_ai('gemini-2.5-pro')$$, 'The operator changes the default model');
select is((operator_ai_setup()->'platform'->>'default_model'), 'gemini-2.5-pro', 'The default model is saved');
select is((select count(*)::int from ai_settings_changes
  where agency_id='a5000000-0000-0000-0000-000000000002' or agency_id is null), 4,
  'Every change is in the history');

select * from finish();
rollback;
