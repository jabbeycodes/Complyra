-- PUBLIC DEMO: the sign-in page publishes the Evergreen staff password, so
-- those accounts can read the demo agency and change nothing. Tester accounts
-- (username qa.*), every other agency and the platform owner are untouched.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('ad000000-0000-0000-0000-000000000001','Shared demo','RODEMO-MO','MO','active'),
 ('ad000000-0000-0000-0000-000000000002','Ordinary agency','ROREAL-MO','MO','active');
insert into programs (id, agency_id, name) values
 ('bd000000-0000-0000-0000-000000000001','ad000000-0000-0000-0000-000000000001','Program'),
 ('bd000000-0000-0000-0000-000000000002','ad000000-0000-0000-0000-000000000002','Program');
insert into sites (id, agency_id, program_id, name) values
 ('cd000000-0000-0000-0000-000000000001','ad000000-0000-0000-0000-000000000001','bd000000-0000-0000-0000-000000000001','Demo house'),
 ('cd000000-0000-0000-0000-000000000002','ad000000-0000-0000-0000-000000000002','bd000000-0000-0000-0000-000000000002','Real house');
insert into auth.users (id, email, encrypted_password) values
 ('dd000000-0000-0000-0000-000000000001','ro-demo@example.invalid','published'),
 ('dd000000-0000-0000-0000-000000000002','ro-tester@example.invalid','private'),
 ('dd000000-0000-0000-0000-000000000003','ro-real@example.invalid','private'),
 ('dd000000-0000-0000-0000-000000000004','ro-owner@example.invalid','private'),
 ('dd000000-0000-0000-0000-000000000005','ro-nohome@example.invalid','published');
update profiles set must_change_password = false, home_agency_id = 'ad000000-0000-0000-0000-000000000001',
  username = case right(id::text, 1) when '1' then 'demo.admin' when '2' then 'qa.tester' when '4' then 'ro.owner' else 'demo.extra' || right(id::text, 1) end
 where id::text like 'dd000000-%';
update profiles set home_agency_id = 'ad000000-0000-0000-0000-000000000002' where id = 'dd000000-0000-0000-0000-000000000003';
update profiles set home_agency_id = null where id = 'dd000000-0000-0000-0000-000000000005';
update profiles set platform_admin = true where id = 'dd000000-0000-0000-0000-000000000004';
insert into memberships (agency_id, user_id, role, role_key)
select case right(id::text, 1) when '3' then 'ad000000-0000-0000-0000-000000000002'::uuid else 'ad000000-0000-0000-0000-000000000001'::uuid end,
  id, 'administrator', 'administrator' from auth.users where id::text like 'dd000000-%';

-- What the migration does for EVERGREEN-MO.
do $$ begin
  if to_regclass('private.demo_agencies') is not null then
    insert into private.demo_agencies (agency_id) values ('ad000000-0000-0000-0000-000000000001');
  end if;
end $$;

-- One API request: PostgREST sets the role and the claims, runs the request
-- hook, then the statement, in one transaction. Always undone; returns 'saved'
-- or the SQLSTATE that refused it.
create function pg_temp.request(p_user text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', 'dd000000-0000-0000-0000-00000000000' || p_user)::text, true);
  set local role authenticated;
  perform public.require_live_auth_session();
  execute p_sql;
  raise exception 'saved' using errcode = 'ZZ001';
exception when others then
  return case when sqlstate = 'ZZ001' then 'saved' else sqlstate end;
end;
$$;
create function pg_temp.rename(p_site text) returns text language sql as $$
  select format('update public.sites set name = %L where id = %L', 'Changed', 'cd000000-0000-0000-0000-00000000000' || p_site);
$$;
create function pg_temp.add_file(p_agency text) returns text language sql as $$
  select format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'agency-assets',
    'agency/ad000000-0000-0000-0000-00000000000' || p_agency || '/file.png');
$$;
-- A privileged function that writes, as about 300 in this schema do, and one
-- that tries to turn saving back on first.
create function public.ro_test_write() returns void language sql security definer set search_path = ''
as $$ update public.sites set name = 'Changed' where id = 'cd000000-0000-0000-0000-000000000001' $$;
create function public.ro_test_reopen() returns void language plpgsql security definer set search_path = ''
as $$ begin perform set_config('transaction_read_only', 'off', true); perform public.ro_test_write(); end $$;
grant execute on function public.ro_test_write(), public.ro_test_reopen() to authenticated;

-- 1. The published sign-in reads, and every kind of write is refused.
select is(pg_temp.request('1', 'do $x$ begin if (select count(*) from public.sites) <> 1 then raise exception ''no rows''; end if; end $x$'), 'saved', 'the demo sign-in still reads its agency');
select is(pg_temp.request('1', pg_temp.rename('1')), '25006', 'a demo table write is refused');
select is(pg_temp.request('1', pg_temp.rename('2')), '25006', 'refused out loud even when no row would match');
select is(pg_temp.request('1', 'delete from public.sites'), '25006', 'a demo delete is refused');
select is(pg_temp.request('1', 'select public.ro_test_write()'), '25006', 'a privileged function cannot write for it');
select isnt(pg_temp.request('1', 'select public.ro_test_reopen()'), 'saved', 'nor turn saving back on');
select is(pg_temp.request('5', pg_temp.rename('1')), '25006', 'a demo member with no home agency is refused too');

-- 2. Files go to Storage, which does not run the request hook.
create function pg_temp.storage_request(p_user text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', 'dd000000-0000-0000-0000-00000000000' || p_user)::text, true);
  set local role authenticated;
  execute p_sql;
  raise exception 'saved' using errcode = 'ZZ001';
exception when others then
  return case when sqlstate = 'ZZ001' then 'saved' else sqlstate end;
end;
$$;
select is(pg_temp.storage_request('1', pg_temp.add_file('1')), 'P0001', 'a demo file upload is refused');
select is(pg_temp.storage_request('2', pg_temp.add_file('1')), 'saved', 'a tester can add a file');
select is(pg_temp.storage_request('3', pg_temp.add_file('2')), 'saved', 'another agency can add a file');
select is(pg_temp.storage_request('3', pg_temp.add_file('1')), '42501', 'and still cannot reach the demo agency');
insert into storage.objects (bucket_id, name) values ('agency-assets', 'agency/ad000000-0000-0000-0000-000000000001/kept.png');
select is(pg_temp.storage_request('1', $$update storage.objects set metadata = '{}' where name like 'agency/ad000000-%'$$), 'P0001', 'a demo file replacement is refused');

-- 3. The Auth server changes sign-ins without the hook or the policies.
select throws_ok($$update auth.users set encrypted_password = 'visitor' where id = 'dd000000-0000-0000-0000-000000000001'$$, '25006', null, 'nobody changes the demo password');
select throws_ok($$update auth.users set email = 'visitor@example.test' where id = 'dd000000-0000-0000-0000-000000000001'$$, '25006', null, 'nobody changes the demo email');
select lives_ok($$update auth.users set last_sign_in_at = now() where id = 'dd000000-0000-0000-0000-000000000001'$$, 'the demo can still sign in');
select lives_ok($$update auth.users set encrypted_password = 'next' where id in ('dd000000-0000-0000-0000-000000000002','dd000000-0000-0000-0000-000000000003')$$, 'other people can change their own');

-- 4. Everyone else is as before, and gains nothing.
select is(pg_temp.request('2', pg_temp.rename('1')), 'saved', 'a tester account saves in the demo agency');
select is(pg_temp.request('3', pg_temp.rename('2')), 'saved', 'another agency saves its own records');
select is(pg_temp.request('4', 'select public.ro_test_write()'), 'saved', 'the platform owner is not held');
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select lives_ok('select public.require_live_auth_session()', 'a signed-out request still runs the hook');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select lives_ok('select public.require_live_auth_session()', 'so does a server job');
select lives_ok($$update public.sites set name = 'Demo house' where id = 'cd000000-0000-0000-0000-000000000001'$$, 'and it can still save');
reset role;

-- 5. The owner opens the demo to refresh it; it closes by itself.
do $$ begin
  if to_regclass('private.demo_agencies') is not null then
    update private.demo_agencies set writes_open_until = now() + interval '1 hour' where agency_id = 'ad000000-0000-0000-0000-000000000001';
  end if;
end $$;
select is(pg_temp.request('1', pg_temp.rename('1')), 'saved', 'open until the time the owner set');
do $$ begin
  if to_regclass('private.demo_agencies') is not null then
    update private.demo_agencies set writes_open_until = now() - interval '1 second' where agency_id = 'ad000000-0000-0000-0000-000000000001';
  end if;
end $$;
select is(pg_temp.request('1', pg_temp.rename('1')), '25006', 'then closed again');
select is(pg_temp.request('2', 'update private.demo_agencies set writes_open_until = now()'), '42501', 'nobody opens it from the app');

select * from finish();
rollback;
