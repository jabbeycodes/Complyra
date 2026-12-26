-- Chart view audit (20261224100000_chart_view_audit.sql).
--   * opening a chart writes one 'view' row to phi_access_log for the caller
--   * nobody can write a view for someone else, or write / change / erase the
--     log directly
--   * one entry per viewer and person every 15 minutes
--   * agencies stay apart; only administrators and auditors read the history
--   * create / edit / delete logging, live on hosted since September, is now
--     built by the migrations too
-- Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id, name, agency_code, state_code, status) values
 ('a9100000-0000-0000-0000-000000000001', 'Chart view agency A', 'VIEWA-MO', 'MO', 'active'),
 ('a9100000-0000-0000-0000-000000000002', 'Chart view agency B', 'VIEWB-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b9100000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001', 'Program A'),
 ('b9100000-0000-0000-0000-000000000002', 'a9100000-0000-0000-0000-000000000002', 'Program B');
insert into sites (id, agency_id, program_id, name) values
 ('c9100000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001', 'b9100000-0000-0000-0000-000000000001', 'House One'),
 ('c9100000-0000-0000-0000-000000000002', 'a9100000-0000-0000-0000-000000000001', 'b9100000-0000-0000-0000-000000000001', 'House Two'),
 ('c9100000-0000-0000-0000-000000000003', 'a9100000-0000-0000-0000-000000000002', 'b9100000-0000-0000-0000-000000000002', 'House Three');
insert into auth.users (id, email) values
 ('d9100000-0000-0000-0000-000000000001', 'view-admin@example.invalid'),
 ('d9100000-0000-0000-0000-000000000002', 'view-dsp@example.invalid'),
 ('d9100000-0000-0000-0000-000000000003', 'view-dsp2@example.invalid'),
 ('d9100000-0000-0000-0000-000000000004', 'view-auditor@example.invalid'),
 ('d9100000-0000-0000-0000-000000000005', 'view-hm@example.invalid'),
 ('d9100000-0000-0000-0000-000000000006', 'view-other-admin@example.invalid');
update profiles set must_change_password = false, home_agency_id = 'a9100000-0000-0000-0000-000000000001' where id::text like 'd9100000-%';
update profiles set home_agency_id = 'a9100000-0000-0000-0000-000000000002' where id = 'd9100000-0000-0000-0000-000000000006';
update profiles set full_name = 'Staff Alpha' where id = 'd9100000-0000-0000-0000-000000000002';
update profiles set full_name = 'Staff Beta' where id = 'd9100000-0000-0000-0000-000000000003';
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c9100000-0000-0000-0000-000000000001'),
 ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c9100000-0000-0000-0000-000000000001'),
 ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000004', 'auditor', 'auditor', null),
 ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000005', 'manager', 'house_manager', 'c9100000-0000-0000-0000-000000000001'),
 ('a9100000-0000-0000-0000-000000000002', 'd9100000-0000-0000-0000-000000000006', 'administrator', 'administrator', null);
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e9100000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'Person One', '1980-01-01'),
 ('e9100000-0000-0000-0000-000000000002', 'a9100000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000002', 'Person Two', '1981-01-01'),
 ('e9100000-0000-0000-0000-000000000003', 'a9100000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000003', 'Person Three', '1982-01-01');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ---------------------------------------------- the log itself, from the repo
select has_table('public', 'phi_access_log', 'the access log is built by the migrations');
select is((select count(*)::int from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where p.proname = 'phi_audit_trigger' and not t.tgisinternal), 30,
  'all 30 record tables log creates, edits and deletes');
select is((select count(*)::int from phi_access_log where action = 'create' and record_type = 'individuals'
   and record_id = 'e9100000-0000-0000-0000-000000000001'), 1, 'adding a person is still logged');
select is_empty($$
  select t.tgrelid::regclass::text from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  where p.proname = 'phi_audit_trigger' and not t.tgisinternal
    and not exists (select 1 from pg_attribute a where a.attrelid = t.tgrelid and a.attname = 'agency_id' and not a.attisdropped)
$$, 'every logged table carries the agency the logger needs');

-- ---------------------------------------------- a view is recorded
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.9","user-agent":"Test browser"}', true);
set local role authenticated;
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select is(record_chart_view('e9100000-0000-0000-0000-000000000001', 'ios'), true, 'opening a chart writes an entry');
reset role;
select results_eq($$ select user_id, agency_id, individual_id, record_type, record_id, ip_address, user_agent
    from phi_access_log where action = 'view' $$,
  $$ values ('d9100000-0000-0000-0000-000000000002'::uuid, 'a9100000-0000-0000-0000-000000000001'::uuid,
     'e9100000-0000-0000-0000-000000000001'::uuid, 'individuals', 'e9100000-0000-0000-0000-000000000001', '203.0.113.9', 'Test browser') $$,
  'the entry names the caller, the person and the person''s own agency');
select is((select details from phi_access_log where action = 'view'), '{"source":"client","surface":"ios"}'::jsonb,
  'details hold the surface only, never chart content');

-- ---------------------------------------------- the 15-minute rule
set local role authenticated;
select is(record_chart_view('e9100000-0000-0000-0000-000000000001', 'web'), false, 'a reload within 15 minutes adds nothing');
select pg_temp.as_user('d9100000-0000-0000-0000-000000000003');
select is(record_chart_view('e9100000-0000-0000-0000-000000000001', 'web'), true, 'one person''s view never hides another person''s');
reset role;
select is((select count(*)::int from phi_access_log where action = 'view'), 2, 'two viewers, two entries');
update phi_access_log set created_at = now() - interval '14 minutes' where action = 'view' and user_id = 'd9100000-0000-0000-0000-000000000002';
set local role authenticated;
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select is(record_chart_view('e9100000-0000-0000-0000-000000000001'), false, 'still the same visit at 14 minutes');
reset role;
update phi_access_log set created_at = now() - interval '16 minutes' where action = 'view' and user_id = 'd9100000-0000-0000-0000-000000000002';
set local role authenticated;
select is(record_chart_view('e9100000-0000-0000-0000-000000000001', 'Person One has a private note'), true, 'a new entry after 15 minutes');
reset role;
select is((select details ->> 'surface' from phi_access_log where action = 'view'
   and user_id = 'd9100000-0000-0000-0000-000000000002' order by created_at desc limit 1), 'web',
  'free text sent as the surface is not stored');

-- ---------------------------------------------- no forging, no erasing
set local role authenticated;
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select throws_ok($$ insert into phi_access_log (agency_id, user_id, action, record_type, record_id, individual_id)
  values ('a9100000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000003', 'view', 'individuals',
          'e9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000001') $$,
  '42501', null, 'staff cannot write a view in someone else''s name');
select throws_ok($$ select log_phi_access('view', 'individuals', 'e9100000-0000-0000-0000-000000000001') $$,
  '42501', null, 'the older free-form writer is closed to staff');
select pg_temp.as_user('d9100000-0000-0000-0000-000000000001');
select throws_ok($$ update phi_access_log set user_id = 'd9100000-0000-0000-0000-000000000003' $$, '42501', null, 'an administrator cannot change an entry');
select throws_ok($$ delete from phi_access_log $$, '42501', null, 'an administrator cannot erase an entry');
reset role;
select ok(not has_table_privilege('authenticated', 'public.phi_access_log', 'truncate')
  and not has_table_privilege('anon', 'public.phi_access_log', 'select, insert, update, delete, truncate'),
  'no signed-in emptying of the log and no signed-out access at all');
select ok(not has_function_privilege('anon', 'public.record_chart_view(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.list_chart_views(uuid,text[],integer)', 'execute')
  and not has_function_privilege('anon', 'public.log_phi_access(text,text,text,uuid,text,text,jsonb,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.list_phi_access_log(uuid,text,text,text,timestamptz,timestamptz,integer,integer)', 'execute'),
  'signed-out callers can run none of it');

-- ---------------------------------------------- only charts you can open
set local role authenticated;
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select throws_ok($$ select record_chart_view('e9100000-0000-0000-0000-000000000002') $$, 'P0002', null, 'no entry for a person at another house');
select throws_ok($$ select record_chart_view('e9100000-0000-0000-0000-000000000003') $$, 'P0002', null, 'no entry for a person at another agency');
select throws_ok($$ select record_chart_view('e9100000-0000-0000-0000-0000000000ff') $$, 'P0002', null, 'an unknown person gets the same answer');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$ select record_chart_view('e9100000-0000-0000-0000-000000000001') $$, '42501', null, 'no entry without a signed-in person');
reset role;
select is((select count(*)::int from phi_access_log where action = 'view'), 3, 'none of the refused calls left an entry');

-- ---------------------------------------------- who reads the history
set local role authenticated;
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select is((select count(*)::int from phi_access_log), 0, 'a DSP reads nothing from the log');
select throws_ok($$ select * from list_chart_views('a9100000-0000-0000-0000-000000000001') $$, '42501', null, 'a DSP cannot list chart views');
select is((select count(*)::int from list_phi_access_log()), 0, 'nor through the older reader');
select pg_temp.as_user('d9100000-0000-0000-0000-000000000005');
select throws_ok($$ select * from list_chart_views('a9100000-0000-0000-0000-000000000001') $$, '42501', null, 'a house manager cannot either');

select pg_temp.as_user('d9100000-0000-0000-0000-000000000001');
select results_eq($$ select viewer_name, individual_name, surface from list_chart_views('a9100000-0000-0000-0000-000000000001', array['beta']) $$,
  $$ values ('Staff Beta', 'Person One', 'web') $$, 'an administrator finds who opened a chart by staff name');
select is((select count(*)::int from list_chart_views('a9100000-0000-0000-0000-000000000001', array['person', 'one'])), 3, 'and by the person''s name');
select is((select count(*)::int from list_chart_views('a9100000-0000-0000-0000-000000000001', array['%'])), 0, 'a wildcard is only a character');
select is((select count(*)::int from list_chart_views('a9100000-0000-0000-0000-000000000001', null, 1)), 1, 'the limit holds');
select pg_temp.as_user('d9100000-0000-0000-0000-000000000004');
select is((select count(*)::int from list_chart_views('a9100000-0000-0000-0000-000000000001')), 3, 'an auditor reads the same history');

-- ---------------------------------------------- agencies stay apart
select pg_temp.as_user('d9100000-0000-0000-0000-000000000006');
select throws_ok($$ select * from list_chart_views('a9100000-0000-0000-0000-000000000001') $$, '42501', null, 'another agency''s administrator cannot list them');
select is((select count(*)::int from phi_access_log where agency_id = 'a9100000-0000-0000-0000-000000000001'), 0, 'or read them from the table');
select is(record_chart_view('e9100000-0000-0000-0000-000000000003'), true, 'their own people are logged');
select is((select count(*)::int from list_chart_views('a9100000-0000-0000-0000-000000000002')), 1, 'in their own agency''s history');

-- ---------------------------------------------- edits, and archived charts
select pg_temp.as_user('d9100000-0000-0000-0000-000000000001');
update individuals set full_name = 'Person One B' where id = 'e9100000-0000-0000-0000-000000000001';
select is((select user_id from phi_access_log where action = 'update' and record_type = 'individuals'
   and record_id = 'e9100000-0000-0000-0000-000000000001' order by created_at desc limit 1),
  'd9100000-0000-0000-0000-000000000001'::uuid, 'an edit is still logged with its editor');
select lives_ok($$ select discharge_individual('e9100000-0000-0000-0000-000000000001', 'moved_to_another_provider', 'Moved near family') $$, 'the person is discharged');
select is(record_chart_view('e9100000-0000-0000-0000-000000000001'), true, 'opening an archived chart is recorded too');
select pg_temp.as_user('d9100000-0000-0000-0000-000000000002');
select throws_ok($$ select record_chart_view('e9100000-0000-0000-0000-000000000001') $$, 'P0002', null, 'house staff no longer open it');

select * from finish();
rollback;
