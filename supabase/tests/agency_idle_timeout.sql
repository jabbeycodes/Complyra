begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4100000-0000-0000-0000-000000000001','Idle policy agency','IDLEPOL-MO','MO','active'),
 ('a4100000-0000-0000-0000-000000000002','Other policy agency','IDLEALT-MO','MO','active');
insert into auth.users(id,email) values
 ('d4100000-0000-0000-0000-000000000001','idle-admin@example.invalid'),
 ('d4100000-0000-0000-0000-000000000002','idle-staff@example.invalid');
insert into memberships(agency_id,user_id,role,role_key) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','administrator','administrator'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','manager','house_manager');
insert into agency_idle_timeout values ('a4100000-0000-0000-0000-000000000002', 45);

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$ insert into agency_idle_timeout values ('a4100000-0000-0000-0000-000000000001', 5) $$,
  'An administrator configures the agency idle timeout');
select throws_ok($$ update agency_idle_timeout set timeout_minutes = 4 $$, '23514', null,
  'The database enforces the minimum timeout');
select lives_ok($$ insert into agency_idle_timeout values ('a4100000-0000-0000-0000-000000000001', null)
  on conflict (agency_id) do update set timeout_minutes = excluded.timeout_minutes $$,
  'An administrator can explicitly disable timeout using the same upsert as the app');
select throws_ok($$ insert into agency_idle_timeout values ('a4100000-0000-0000-0000-000000000002', null)
  on conflict (agency_id) do update set timeout_minutes = excluded.timeout_minutes $$,
  '42501', null, 'An administrator cannot change another agency policy');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000002"}',true);
select results_eq($$ select timeout_minutes from agency_idle_timeout $$, $$ values (null::integer) $$,
  'Staff read their agency policy only, including explicit disable');
select throws_ok($$ insert into agency_idle_timeout values ('a4100000-0000-0000-0000-000000000001', null)
  on conflict (agency_id) do update set timeout_minutes = excluded.timeout_minutes $$,
  '42501', null, 'Staff cannot write their agency timeout');
select is_empty($$ update agency_idle_timeout set timeout_minutes = 10 returning agency_id $$,
  'Staff cannot update the policy directly');

set local role anon;
select throws_ok($$ select * from agency_idle_timeout $$, '42501', null,
  'Unauthenticated clients cannot read the policy');
select * from finish();
rollback;
