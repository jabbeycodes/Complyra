-- The operator's agency list: operator only, and it tells customers from the
-- public demo and Complyrer's own agency.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status, email, phone, created_at) values
 ('a3200000-0000-0000-0000-000000000001','Directory customer','DIRCUST-MO','MO','pending','apply@example.invalid','555-0100','2026-09-01T15:00:00Z'),
 ('a3200000-0000-0000-0000-000000000002','Directory demo','DIRDEMO-MO','MO','active',null,null,'2026-09-02T15:00:00Z');
insert into private.demo_agencies (agency_id) values ('a3200000-0000-0000-0000-000000000002');
insert into auth.users (id, email) values
 ('d3200000-0000-0000-0000-000000000001','directory-admin@example.invalid'),
 ('d3200000-0000-0000-0000-000000000002','directory-operator@example.invalid'),
 ('d3200000-0000-0000-0000-000000000003','directory-former@example.invalid');
update profiles set must_change_password = false, active = true where id::text like 'd3200000-%';
update profiles set platform_admin = true where id::text like 'd3200000-%' and email <> 'directory-admin@example.invalid';
update profiles set active = false where email = 'directory-former@example.invalid';
insert into memberships (agency_id, user_id, role, role_key) values
 ('a3200000-0000-0000-0000-000000000001','d3200000-0000-0000-0000-000000000001','administrator','administrator');

select ok(not has_function_privilege('anon', 'public.operator_directory()', 'execute'), 'signed-out callers cannot list agencies');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3200000-0000-0000-0000-000000000001"}', true);
select throws_ok('select * from operator_directory()', '42501', 'Operator access required.', 'an agency administrator cannot');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3200000-0000-0000-0000-000000000003"}', true);
select throws_ok('select * from operator_directory()', '42501', 'Operator access required.', 'nor a deactivated operator');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3200000-0000-0000-0000-000000000002"}', true);
select results_eq($$select name, agency_code, state_code, provisioned_by, status, email, phone, created_at from operator_directory() where id = 'a3200000-0000-0000-0000-000000000001'$$,
  $$values ('Directory customer','DIRCUST-MO','MO','self','pending','apply@example.invalid','555-0100','2026-09-01T15:00:00Z'::timestamptz)$$, 'the operator sees each agency as stored');
select is((select kind from operator_directory() where agency_code = 'DIRCUST-MO'), 'customer', 'an ordinary agency is a customer');
select is((select kind from operator_directory() where agency_code = 'DIRDEMO-MO'), 'demo', 'the public demo is not');
select is((select kind from operator_directory() where id = '00000000-0000-4000-8000-000000000090'), 'internal', 'nor is Complyrer''s own agency');
select is((select count(*)::int from operator_directory()), (select count(*)::int from agencies), 'no agency is left out');
select results_eq('select name from operator_directory()', 'select name from operator_directory() order by name, id', 'sorted by name');
select * from finish();
rollback;
