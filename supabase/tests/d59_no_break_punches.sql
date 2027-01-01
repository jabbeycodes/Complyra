-- D59 (founder ruling): there are no breaks in this product. PR #474 removed
-- BREAK / END BREAK from every kiosk surface; this proves the rule holds at
-- the DATA LAYER:
--   * submit_kiosk_punch refuses break_in / break_out in plain words, after
--     the token + clock-pass gate (so credential behaviour is unchanged);
--     in / out / transfer still succeed.
--   * The in-app Time Clock's direct insert, a reviewer's add_punch_for_staff,
--     edit_punch turning a punch into a break, and even the table owner are
--     all refused by hr_punches_0_no_new_break.
--   * A historical open break stays readable, can still have its time
--     corrected with its kind unchanged, and still closes on clock-out.
--   * Lockout and credential behaviour (verify_kiosk_credential) unchanged.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(23);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a5900000-0000-0000-0000-000000000001', 'No-break agency', 'D59NB-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b5900000-0000-0000-0000-000000000001', 'a5900000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c5900000-0000-0000-0000-000000000001', 'a5900000-0000-0000-0000-000000000001', 'b5900000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d5900000-0000-0000-0000-000000000001', 'd59-hr@example.invalid'),
 ('d5900000-0000-0000-0000-000000000002', 'd59-worker@example.invalid'),
 ('d5900000-0000-0000-0000-000000000003', 'd59-manager@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a5900000-0000-0000-0000-000000000001'
  where id::text like 'd5900000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000001', 'hr', 'hr', null),
 ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c5900000-0000-0000-0000-000000000001'),
 ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000003', 'manager', 'house_manager', 'c5900000-0000-0000-0000-000000000001');
insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by) values
 ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000002', 'hub.remote_punch', 'd5900000-0000-0000-0000-000000000003');
insert into hr_kiosk_tokens (id, agency_id, site_id, label, token_hash) values
 ('e5900000-0000-0000-0000-000000000001', 'a5900000-0000-0000-0000-000000000001', 'c5900000-0000-0000-0000-000000000001',
  'Front desk', encode(extensions.digest('d59-kiosk', 'sha256'), 'hex'));

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.num(p_staff uuid) returns text language sql stable security definer as $$
  select employee_number::text from public.hr_staff_employee_numbers where staff_id = p_staff;
$$;
create function pg_temp.kiosk_punch(p_kind text, p_at timestamptz) returns uuid language sql as $$
  select public.submit_kiosk_punch('d59-kiosk', current_setting('test.pass'), p_kind, p_at,
                                   null, null, null, null, null, false);
$$;

-- HR adds the worker's last 4 (T262 admin path).
set local role authenticated;
select pg_temp.as_user('d5900000-0000-0000-0000-000000000001');
select clock_sign_in_manage('a5900000-0000-0000-0000-000000000001', 'set', 'd5900000-0000-0000-0000-000000000002', '2468');
reset role;

-- HISTORY: an open break recorded before D59 (clocked in 3h ago, break
-- started 1h ago, never ended). Seeded with the guard off, as it was then.
alter table hr_punches disable trigger hr_punches_0_no_new_break;
insert into hr_punches (id, agency_id, site_id, staff_id, kind, punched_at, source, verification_method, created_by) values
 ('f5900000-0000-0000-0000-000000000001', 'a5900000-0000-0000-0000-000000000001', 'c5900000-0000-0000-0000-000000000001',
  'd5900000-0000-0000-0000-000000000002', 'in', now() - interval '3 hours', 'kiosk', 'kiosk_pin', 'd5900000-0000-0000-0000-000000000002'),
 ('f5900000-0000-0000-0000-000000000002', 'a5900000-0000-0000-0000-000000000001', 'c5900000-0000-0000-0000-000000000001',
  'd5900000-0000-0000-0000-000000000002', 'break_in', now() - interval '1 hour', 'kiosk', 'kiosk_pin', 'd5900000-0000-0000-0000-000000000002');
alter table hr_punches enable trigger hr_punches_0_no_new_break;

-- ---------------------------------------------------------------------------
-- 1. Kiosk: credential + lockout behaviour unchanged.
-- ---------------------------------------------------------------------------
set local role anon;
select is(public.verify_kiosk_credential('d59-kiosk', pg_temp.num('d5900000-0000-0000-0000-000000000002'), '1111')->>'attempts_left',
  '4', 'A wrong last 4 is still refused and counted (4 attempts left)');
select set_config('test.pass',
  public.verify_kiosk_credential('d59-kiosk', pg_temp.num('d5900000-0000-0000-0000-000000000002'), '2468')->>'pass', true);
select ok(length(current_setting('test.pass')) = 64, 'The right last 4 still issues a clock pass');

-- A break with no valid sign-in gets the sign-in refusal, not the break one:
-- the credential gate still runs first.
select throws_ok(
  $$select public.submit_kiosk_punch('d59-kiosk', 'not-a-pass', 'break_in', now(), null, null, null, null, null, false)$$,
  '28000', 'This kiosk sign-in is not valid. Sign in again with your employee number and last 4.',
  'A break with no clock pass is refused at the sign-in gate first');

-- ---------------------------------------------------------------------------
-- 2. Kiosk: break kinds refused, in / out / transfer succeed.
-- ---------------------------------------------------------------------------
select throws_ok($$select pg_temp.kiosk_punch('break_in', now())$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'submit_kiosk_punch refuses a break start');
select throws_ok($$select pg_temp.kiosk_punch('break_out', now())$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'submit_kiosk_punch refuses a break end (even with an open historical break)');
select throws_ok($$select pg_temp.kiosk_punch(null, now())$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'submit_kiosk_punch refuses a missing kind in plain words');

select lives_ok($$select pg_temp.kiosk_punch('transfer', now() - interval '1 minute')$$,
  'A kiosk transfer still succeeds');
select lives_ok($$select pg_temp.kiosk_punch('out', now())$$,
  'A kiosk clock-out still succeeds over the historical open break');
reset role;

select is((select count(*)::int from hr_punches
           where staff_id = 'd5900000-0000-0000-0000-000000000002' and kind in ('break_in', 'break_out')),
  1, 'No break punch was written; only the historical one exists');

-- The historical open break closed on clock-out: the server-confirmed record
-- the kiosk reads has the break followed by the clock-out, and the break row
-- itself is untouched.
set local role anon;
select set_config('test.state', public.kiosk_punch_state('d59-kiosk', current_setting('test.pass'))::text, true);
reset role;
select is(
  (select string_agg(e->>'kind', ',' order by ord)
   from jsonb_array_elements(current_setting('test.state')::jsonb->'punches') with ordinality as t(e, ord)),
  'in,break_in,transfer,out',
  'The kiosk state shows the historical break followed by the closing clock-out');
select is((select kind || '@' || (punched_at = now() - interval '1 hour')::text from hr_punches
           where id = 'f5900000-0000-0000-0000-000000000002'),
  'break_in@true', 'The historical break record is unchanged and readable');

set local role anon;
select lives_ok($$select pg_temp.kiosk_punch('in', now() + interval '1 minute')$$,
  'A kiosk clock-in still succeeds');
reset role;

-- A refused break did not touch the lockout count (only the one wrong entry).
select is((select failed_attempts from private.hr_kiosk_credential_lockouts
           where agency_id = 'a5900000-0000-0000-0000-000000000001'
             and employee_number = pg_temp.num('d5900000-0000-0000-0000-000000000002')),
  null::integer, 'A correct sign-in still clears the failure count; refused breaks add nothing');

-- Lockout still locks after 5 wrong entries.
set local role anon;
select public.verify_kiosk_credential('d59-kiosk', pg_temp.num('d5900000-0000-0000-0000-000000000002'), '1111')
  from generate_series(1, 4);
select is(public.verify_kiosk_credential('d59-kiosk', pg_temp.num('d5900000-0000-0000-0000-000000000002'), '1111')->>'reason',
  'locked', 'Five wrong entries still lock the number');
reset role;

-- ---------------------------------------------------------------------------
-- 3. In-app Time Clock (direct insert under hr_punches_insert_remote).
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user('d5900000-0000-0000-0000-000000000002');
select throws_ok(
  $$insert into hr_punches (agency_id, staff_id, kind, source, verification_method, created_by)
    values ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000002',
            'break_in', 'hub', 'web', 'd5900000-0000-0000-0000-000000000002')$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'The in-app Time Clock cannot write a break start');
select throws_ok(
  $$insert into hr_punches (agency_id, staff_id, kind, source, verification_method, created_by)
    values ('a5900000-0000-0000-0000-000000000001', 'd5900000-0000-0000-0000-000000000002',
            'break_out', 'hub', 'web', 'd5900000-0000-0000-0000-000000000002')$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'The in-app Time Clock cannot write a break end');
select lives_ok(
  $$insert into hr_punches (id, agency_id, staff_id, kind, source, verification_method, created_by)
    values ('f5900000-0000-0000-0000-000000000003', 'a5900000-0000-0000-0000-000000000001',
            'd5900000-0000-0000-0000-000000000002', 'out', 'hub', 'web', 'd5900000-0000-0000-0000-000000000002')$$,
  'The in-app Time Clock still writes a clock-out');
reset role;

-- ---------------------------------------------------------------------------
-- 4. Manager paths.
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user('d5900000-0000-0000-0000-000000000003');
select throws_ok(
  $$select add_punch_for_staff('d5900000-0000-0000-0000-000000000002', 'break_in', now() - interval '30 minutes', 'Lunch')$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'A manager cannot add a break punch');
select lives_ok(
  $$select add_punch_for_staff('d5900000-0000-0000-0000-000000000002', 'in', now() - interval '5 hours', 'Kiosk was down')$$,
  'A manager still adds a clock-in');
select throws_ok(
  $$select edit_punch('f5900000-0000-0000-0000-000000000001', 'break_out', now() - interval '3 hours', 'Make it a break')$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'A manager cannot turn a punch into a break');
select lives_ok(
  $$select edit_punch('f5900000-0000-0000-0000-000000000002', 'break_in', now() - interval '50 minutes', 'Break began later')$$,
  'A manager can still correct a historical break''s time (kind unchanged)');
reset role;
select is((select kind || '@' || (punched_at = now() - interval '50 minutes')::text from hr_punches
           where id = 'f5900000-0000-0000-0000-000000000002'),
  'break_in@true', 'The historical break keeps its kind with the corrected time');

-- ---------------------------------------------------------------------------
-- 5. The table owner / service role is bound too.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into hr_punches (agency_id, site_id, staff_id, kind, punched_at, source, verification_method, created_by)
    values ('a5900000-0000-0000-0000-000000000001', 'c5900000-0000-0000-0000-000000000001',
            'd5900000-0000-0000-0000-000000000002', 'break_in', now(), 'kiosk', 'kiosk_pin',
            'd5900000-0000-0000-0000-000000000002')$$,
  'P0001', 'There are no break punches. Clock in, clock out, or transfer instead.',
  'Even the table owner cannot write a new break punch');

select * from finish();
rollback;
