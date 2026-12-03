begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4000000-0000-0000-0000-000000000001','Guard agency','GUARDS-MO','MO','active');
insert into auth.users(id,email) values
 ('d4000000-0000-0000-0000-000000000001','guard-admin@example.invalid'),
 ('d4000000-0000-0000-0000-000000000002','guard-hm@example.invalid');
update profiles set must_change_password=false,home_agency_id='a4000000-0000-0000-0000-000000000001'
 where id::text like 'd4000000-%';
insert into memberships(agency_id,user_id,role,role_key) values
 ('a4000000-0000-0000-0000-000000000001','d4000000-0000-0000-0000-000000000001','administrator','administrator'),
 ('a4000000-0000-0000-0000-000000000001','d4000000-0000-0000-0000-000000000002','manager','house_manager');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4000000-0000-0000-0000-000000000001"}',true);

select lives_ok($$ select save_consent_types('a4000000-0000-0000-0000-000000000001',
  '[{"id":"medication","label":"Medication administration","required":true,"medication":true}]'::jsonb) $$,
  'An administrator configures consent types');
select throws_ok($$ select save_consent_types('a4000000-0000-0000-0000-000000000001',
  '[{"id":"photo","label":"Photo","required":true,"medication":false}]'::jsonb) $$,
  null, 'Keep the medication administration consent type.', 'The medication consent type cannot be removed');

select throws_ok($$ update agency_roles set permissions = permissions || '{"roles.manage":false}'
  where agency_id='a4000000-0000-0000-0000-000000000001' and template_key='administrator' $$,
  '42501', null, 'The administrator role cannot lose role management');
select throws_ok($$ update agency_roles set template_key='auditor'
  where agency_id='a4000000-0000-0000-0000-000000000001' and template_key='administrator' $$,
  '42501', null, 'A role keeps its template');
select lives_ok($$ update agency_roles set permissions = permissions || '{"messages.use":false}'
  where agency_id='a4000000-0000-0000-0000-000000000001' and template_key='administrator' $$,
  'Other permissions stay editable');
select throws_ok($$ insert into agency_signature_settings(agency_id,allow_draw,allow_type,allow_upload)
  values('a4000000-0000-0000-0000-000000000001',false,false,false) $$,
  '23514', null, 'At least one signature method stays on');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4000000-0000-0000-0000-000000000002"}',true);
select throws_ok($$ select save_consent_types('a4000000-0000-0000-0000-000000000001',
  '[{"id":"medication","label":"Medication administration","required":true,"medication":true}]'::jsonb) $$,
  '42501', null, 'A house manager still cannot');

select * from finish();
rollback;
