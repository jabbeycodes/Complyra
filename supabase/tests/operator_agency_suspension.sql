-- Suspending an agency shuts out staff who are already signed in, everywhere,
-- and reactivating it gives everything back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(37);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- 1 suspended later, 2 stays open, 3 still waiting for review.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a3300000-0000-0000-0000-000000000001','Paused agency','PAUSED-MO','MO','active'),
 ('a3300000-0000-0000-0000-000000000002','Open agency','OPENAG-MO','MO','active'),
 ('a3300000-0000-0000-0000-000000000003','Waiting agency','WAITAG-MO','MO','pending');
insert into programs (id, agency_id, name) values ('b3300000-0000-0000-0000-000000000001','a3300000-0000-0000-0000-000000000001','Program');
insert into sites (id, agency_id, program_id, name) values ('c3300000-0000-0000-0000-000000000001','a3300000-0000-0000-0000-000000000001','b3300000-0000-0000-0000-000000000001','Kept house');
-- 1 administrator of the paused agency, 2 operator, 3 administrator elsewhere, 4 member of both.
insert into auth.users (id, email) values
 ('d3300000-0000-0000-0000-000000000001','pause-admin@example.invalid'),
 ('d3300000-0000-0000-0000-000000000002','pause-operator@example.invalid'),
 ('d3300000-0000-0000-0000-000000000003','pause-other@example.invalid'),
 ('d3300000-0000-0000-0000-000000000004','pause-both@example.invalid');
update profiles set must_change_password = false, active = true, home_agency_id = 'a3300000-0000-0000-0000-000000000001' where id::text like 'd3300000-%';
update profiles set platform_admin = true where id = 'd3300000-0000-0000-0000-000000000002';
insert into memberships (agency_id, user_id, role, role_key) values
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','administrator','administrator'),
 ('a3300000-0000-0000-0000-000000000002','d3300000-0000-0000-0000-000000000003','administrator','administrator'),
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000004','administrator','administrator'),
 ('a3300000-0000-0000-0000-000000000002','d3300000-0000-0000-0000-000000000004','administrator','administrator');
insert into storage.objects (bucket_id, name) values ('agency-assets', 'agency/a3300000-0000-0000-0000-000000000001/logo.png');

-- One API request: PostgREST sets the role, the claims and the path, runs the
-- request hook, then the statement, in one transaction. Always undone;
-- returns 'done' or the SQLSTATE that refused it.
create function pg_temp.request(p_user text, p_sql text, p_path text default '/sites') returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', 'd3300000-0000-0000-0000-00000000000' || p_user)::text, true);
  perform set_config('request.path', p_path, true);
  set local role authenticated;
  perform public.require_live_auth_session();
  execute p_sql;
  raise exception 'done' using errcode = 'ZZ001';
exception when others then
  return case when sqlstate = 'ZZ001' then 'done' else sqlstate end;
end;
$$;
-- Storage and has_agency(), which do not pass the hook.
create function pg_temp.as_user(p_user text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', 'd3300000-0000-0000-0000-00000000000' || p_user)::text, true);
  set local role authenticated;
  execute p_sql into v;
  reset role;
  return v;
exception when others then
  return sqlstate;
end;
$$;
create function pg_temp.switch(p_user text, p_agency text, p_status text, p_reason text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', 'd3300000-0000-0000-0000-00000000000' || p_user)::text, true);
  set local role authenticated;
  perform public.operator_set_agency_access(p_agency::uuid, p_status, p_reason);
  reset role;
  return 'done';
exception when others then
  return sqlerrm;
end;
$$;
-- Stands for the functions that write past RLS and check only a role.
create function public.pause_test_write() returns void language plpgsql security definer set search_path = ''
as $$ begin
  if not private.role_key_in('a3300000-0000-0000-0000-000000000001', array['administrator']) then raise exception 'no'; end if;
  update public.sites set name = 'Changed' where id = 'c3300000-0000-0000-0000-000000000001';
end $$;
grant execute on function public.pause_test_write() to authenticated;
create function pg_temp.read_house() returns text language sql as $$
  select $q$do $x$ begin if not exists (select 1 from public.sites where name = 'Kept house') then raise exception 'no rows'; end if; end $x$ $q$;
$$;
create function pg_temp.see_file() returns text language sql as $$
  select $q$select count(*) from storage.objects where name like 'agency/a3300000-%'$q$;
$$;
create function pg_temp.add_file() returns text language sql as $$
  select $q$insert into storage.objects (bucket_id, name) values ('agency-assets', 'agency/a3300000-0000-0000-0000-000000000001/new.png') returning 'saved'$q$;
$$;

-- 1. Who can, and when.
select ok(not has_function_privilege('anon', 'public.operator_set_agency_access(uuid,text,text)', 'execute'), 'signed-out callers cannot suspend');
select is(pg_temp.switch('1','a3300000-0000-0000-0000-000000000001','suspended','Mine'), 'Operator access required.', 'nor can an agency administrator');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','suspended','  '), 'Add a reason of up to 1,000 characters.', 'a reason is required');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','rejected','No'), 'Choose suspend or reactivate.', 'only suspend or reactivate');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000003','suspended','Early'), 'Only an approved agency can be suspended.', 'a waiting application is reviewed instead');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000003','active','Skip review'), 'Only an approved agency can be suspended.', 'and cannot be let in this way');
select is(pg_temp.switch('2','00000000-0000-4000-8000-000000000090','suspended','Oops'), 'Complyrer''s own agency cannot be suspended.', 'the operator cannot lock itself out');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','active','Again'), 'This agency is already active.', 'an active agency cannot be reactivated');

-- 2. Before.
select is(pg_temp.request('1', pg_temp.read_house()), 'done', 'staff read their agency');
select is(pg_temp.request('1', 'select public.pause_test_write()'), 'done', 'and save');
select is(pg_temp.as_user('1', pg_temp.see_file()), '1', 'and see its files');
select is(pg_temp.as_user('1', 'select private.has_agency(''a3300000-0000-0000-0000-000000000001'')'), 'true', 'and count as members');

-- 3. Suspended, with the same sign-in.
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','suspended',' Contract ended '), 'done', 'the operator suspends');
select is(pg_temp.as_user('1', 'select private.has_agency(''a3300000-0000-0000-0000-000000000001'')'), 'false', 'membership no longer counts');
select is(pg_temp.request('1', 'select count(*) from public.sites'), 'PT403', 'every read is refused');
select is(pg_temp.request('1', 'update public.sites set name = ''Changed'''), 'PT403', 'and every write');
select is(pg_temp.request('1', 'select public.pause_test_write()', '/rpc/pause_test_write'), 'PT403', 'and functions that check only a role');
select is(pg_temp.request('1', 'select public.demo_writes_locked()', '/rpc/demo_writes_locked'), 'PT403', 'and the question edge functions ask first');
select is(pg_temp.request('1', 'select public.login_context()', '/rpc/login_context'), 'done', 'the sign-in lookup still answers');
select is(pg_temp.as_user('1', 'select public.login_context()->''agency''->>''status'''), 'suspended', 'and says why');
select is(pg_temp.as_user('1', pg_temp.see_file()), '0', 'files are out of sight');
select is(pg_temp.as_user('1', pg_temp.add_file()), '42501', 'and none can be added');
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','suspended','Second tab'), 'This agency is already suspended.', 'a second tab cannot suspend twice');
select throws_ok($$do $x$ begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3300000-0000-0000-0000-000000000002"}', true);
  perform public.operator_transition_agency('a3300000-0000-0000-0000-000000000001', 'active', 'Stale approve'); end $x$ $$,
  'P0001', 'This agency has already been approved.', 'a stale Approve cannot reactivate');

-- 4. Nobody else is affected.
select is(pg_temp.request('3', 'select count(*) from public.sites'), 'done', 'another agency works as before');
select is(pg_temp.request('2', 'select count(*) from public.agencies'), 'done', 'so does the operator');
select is(pg_temp.request('4', 'select count(*) from public.sites'), 'done', 'someone who also works elsewhere keeps that job');
select is(pg_temp.as_user('4', 'select private.has_agency(''a3300000-0000-0000-0000-000000000001'')'), 'false', 'but not the suspended one');
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select lives_ok('select public.require_live_auth_session()', 'signed-out pages and house clocks still run the hook');
reset role;

-- 5. Reactivated: same sign-in, same records.
select is(pg_temp.switch('2','a3300000-0000-0000-0000-000000000001','active','Renewed'), 'done', 'the operator reactivates');
select is(pg_temp.request('1', pg_temp.read_house()), 'done', 'staff read the same records');
select is(pg_temp.request('1', 'select public.pause_test_write()'), 'done', 'and save again');
select is(pg_temp.as_user('1', pg_temp.see_file()), '1', 'and see their files');
select is(pg_temp.as_user('1', pg_temp.add_file()), 'saved', 'and add files');

-- 6. On record.
reset role;
select results_eq($$select actor_id, from_status, to_status, reason from operator_agency_lifecycle where agency_id = 'a3300000-0000-0000-0000-000000000001' order by to_status desc$$,
  $$values ('d3300000-0000-0000-0000-000000000002'::uuid,'active','suspended','Contract ended'), ('d3300000-0000-0000-0000-000000000002'::uuid,'suspended','active','Renewed')$$, 'who, from, to and why, both times');
select results_eq($$select detail from audit_events where action = 'agency.status' and agency_id = 'a3300000-0000-0000-0000-000000000001' order by detail desc$$,
  $$values ('Paused agency suspended: Contract ended'), ('Paused agency reactivated: Renewed')$$, 'and in the agency''s own Activity log');
select is((select count(*)::int from agencies where status = 'active' and not active), 0, 'no agency is shut off while shown as active');
select * from finish();
rollback;
