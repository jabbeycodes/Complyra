-- A2: the kiosk reads a person's punch state from the server-confirmed record
-- through public.kiosk_punch_state (a sessionless kiosk gets zero rows from
-- hr_punches). Gate = active token + a clock pass issued on that token; the
-- staff member comes from the pass; only that person's own punches return.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2650000-0000-0000-0000-000000000001', 'Kiosk state agency', 'KIOSKSTATE-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b2650000-0000-0000-0000-000000000001', 'a2650000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c2650000-0000-0000-0000-000000000001', 'a2650000-0000-0000-0000-000000000001', 'b2650000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d2650000-0000-0000-0000-000000000001', 'ks-hr@example.invalid'),
 ('d2650000-0000-0000-0000-000000000002', 'ks-worker@example.invalid'),
 ('d2650000-0000-0000-0000-000000000003', 'ks-other@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set home_agency_id = 'a2650000-0000-0000-0000-000000000001' where id::text like 'd2650000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000001', 'hr', 'hr', null),
 ('a2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c2650000-0000-0000-0000-000000000001'),
 ('a2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c2650000-0000-0000-0000-000000000001');
insert into hr_kiosk_tokens (id, agency_id, site_id, label, token_hash) values
 ('e2650000-0000-0000-0000-000000000001', 'a2650000-0000-0000-0000-000000000001', 'c2650000-0000-0000-0000-000000000001',
  'Front desk', encode(extensions.digest('ks-kiosk', 'sha256'), 'hex'));

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.num(p_staff uuid) returns text language sql stable security definer as $$
  select employee_number::text from public.hr_staff_employee_numbers where staff_id = p_staff;
$$;

-- HR adds the last 4 for the worker (T262 admin path).
set local role authenticated;
select pg_temp.as_user('d2650000-0000-0000-0000-000000000001');
select clock_sign_in_manage('a2650000-0000-0000-0000-000000000001', 'set', 'd2650000-0000-0000-0000-000000000002', '1357');
reset role;

select ok(has_function_privilege('anon', 'public.kiosk_punch_state(text, text)', 'EXECUTE'),
  'A sessionless kiosk can ask for its signed-in person''s state');

-- The worker clocked in 20 minutes ago; another worker has an open punch too.
insert into hr_punches (agency_id, site_id, staff_id, kind, punched_at, source, created_by) values
 ('a2650000-0000-0000-0000-000000000001', 'c2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000002',
  'in', now() - interval '20 minutes', 'kiosk', 'd2650000-0000-0000-0000-000000000002'),
 ('a2650000-0000-0000-0000-000000000001', 'c2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000003',
  'in', now() - interval '30 minutes', 'kiosk', 'd2650000-0000-0000-0000-000000000003'),
 ('a2650000-0000-0000-0000-000000000001', 'c2650000-0000-0000-0000-000000000001', 'd2650000-0000-0000-0000-000000000002',
  'out', now() - interval '10 days', 'kiosk', 'd2650000-0000-0000-0000-000000000002');

set local role anon;
select set_config('test.pass',
  public.verify_kiosk_credential('ks-kiosk', pg_temp.num('d2650000-0000-0000-0000-000000000002'), '1357')->>'pass', true);
select set_config('test.state', public.kiosk_punch_state('ks-kiosk', current_setting('test.pass'))::text, true);
select is(current_setting('test.state')::jsonb->>'ok', 'true', 'A valid token + pass gets the state');
select is(current_setting('test.state')::jsonb->>'staff_id', 'd2650000-0000-0000-0000-000000000002',
  'The person comes from the pass');
select is(jsonb_array_length(current_setting('test.state')::jsonb->'punches'), 1,
  'Only that person''s punches inside the 8-day window come back');
select is(current_setting('test.state')::jsonb->'punches'->0->>'kind', 'in',
  'The server-confirmed clock-in is there for the kiosk to honour');
select ok((current_setting('test.state')::jsonb->'punches'->0->>'punched_at')::timestamptz = now() - interval '20 minutes',
  'with its original time');
select ok(current_setting('test.state')::jsonb::text not like '%d2650000-0000-0000-0000-000000000003%',
  'No other staff member''s data is returned');

select is(public.kiosk_punch_state('ks-kiosk', 'not-a-pass')->>'reason', 'bad_pass',
  'A kiosk token alone cannot read anyone''s punches');
select is(public.kiosk_punch_state('wrong-kiosk', current_setting('test.pass'))->>'reason', 'bad_token',
  'A pass is useless without its kiosk token');
reset role;

-- A pass older than the 7-day sync window is refused, like submit_kiosk_punch.
update private.hr_kiosk_clock_passes
  set issued_at = now() - interval '8 days', expires_at = now() - interval '8 days' + interval '15 minutes'
  where staff_id = 'd2650000-0000-0000-0000-000000000002';
set local role anon;
select is(public.kiosk_punch_state('ks-kiosk', current_setting('test.pass'))->>'reason', 'bad_pass',
  'A pass past the 7-day sync window is refused');
reset role;

-- A revoked token stops answering.
update hr_kiosk_tokens set revoked_at = now(), active = false where id = 'e2650000-0000-0000-0000-000000000001';
set local role anon;
select is(public.kiosk_punch_state('ks-kiosk', current_setting('test.pass'))->>'reason', 'bad_token',
  'A revoked kiosk token stops answering');
reset role;

select * from finish();
rollback;
