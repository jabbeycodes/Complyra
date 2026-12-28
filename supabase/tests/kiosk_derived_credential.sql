-- T262: the kiosk clock credential is employee number + SSN last 4, derived
-- from the staff record. Verification at the data layer, the same refusal for
-- an unknown number and a wrong last 4, the plain "HR needs to add it" answer,
-- lockout at 5 and its window, audit rows without the digits, the photo on
-- success, live values (a number edit and a last-4 correction each retire the
-- old pair at once), the HR-only seat, the clock pass that every kiosk punch
-- now needs (original timestamps kept inside its window), and the retirement
-- of the old PIN functions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(52);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2620000-0000-0000-0000-000000000001', 'Kiosk credential agency', 'KIOSKCRED-MO', 'MO', 'active'),
 ('a2620000-0000-0000-0000-000000000002', 'Other kiosk agency', 'KIOSKOTHER-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b2620000-0000-0000-0000-000000000001', 'a2620000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c2620000-0000-0000-0000-000000000001', 'a2620000-0000-0000-0000-000000000001', 'b2620000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d2620000-0000-0000-0000-000000000001', 'kc-hr@example.invalid'),
 ('d2620000-0000-0000-0000-000000000002', 'kc-sheet@example.invalid'),
 ('d2620000-0000-0000-0000-000000000003', 'kc-hrentry@example.invalid'),
 ('d2620000-0000-0000-0000-000000000004', 'kc-missing@example.invalid'),
 ('d2620000-0000-0000-0000-000000000005', 'kc-pm@example.invalid'),
 ('d2620000-0000-0000-0000-000000000006', 'kc-other-hr@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set home_agency_id = 'a2620000-0000-0000-0000-000000000001' where id::text like 'd2620000-%' and id <> 'd2620000-0000-0000-0000-000000000006';
update profiles set full_name = 'Sheet Person' where id = 'd2620000-0000-0000-0000-000000000002';
update profiles set full_name = 'Entry Person' where id = 'd2620000-0000-0000-0000-000000000003';
update profiles set full_name = 'Missing Person' where id = 'd2620000-0000-0000-0000-000000000004';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000001', 'hr', 'hr', null),
 ('a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c2620000-0000-0000-0000-000000000001'),
 ('a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c2620000-0000-0000-0000-000000000001'),
 ('a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000004', 'dsp', 'dsp', 'c2620000-0000-0000-0000-000000000001'),
 ('a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000005', 'manager', 'program_manager', null),
 ('a2620000-0000-0000-0000-000000000002', 'd2620000-0000-0000-0000-000000000006', 'hr', 'hr', null);
insert into hr_kiosk_tokens (id, agency_id, site_id, label, token_hash) values
 ('e2620000-0000-0000-0000-000000000001', 'a2620000-0000-0000-0000-000000000001', 'c2620000-0000-0000-0000-000000000001',
  'Front desk', encode(extensions.digest('kc-kiosk', 'sha256'), 'hex'));

-- A hired candidate's completed cover sheet carries the last 4 (T263).
insert into private.applicant_cover_sheets (id, agency_id, employee_id, ssn_last4) values
 ('f2620000-0000-0000-0000-000000000001', 'a2620000-0000-0000-0000-000000000001', 'd2620000-0000-0000-0000-000000000002', '6789');
update private.applicant_cover_sheets set section1_locked_at = now(), state = 'hr_prefilled' where id = 'f2620000-0000-0000-0000-000000000001';
update private.applicant_cover_sheets set section2_locked_at = now(), state = 'manager_completed' where id = 'f2620000-0000-0000-0000-000000000001';
update private.applicant_cover_sheets set signed_at = now(), state = 'candidate_signed' where id = 'f2620000-0000-0000-0000-000000000001';
update private.applicant_cover_sheets set completed_at = now() - interval '1 day', state = 'complete' where id = 'f2620000-0000-0000-0000-000000000001';

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.num(p_staff uuid) returns text language sql stable security definer as $$
  select employee_number::text from public.hr_staff_employee_numbers where staff_id = p_staff;
$$;
create function pg_temp.verify(p_number text, p_last4 text) returns jsonb language sql as $$
  select public.verify_kiosk_credential('kc-kiosk', p_number, p_last4);
$$;

-- ------------------------------------------------------- old PIN retired ---
select ok(to_regprocedure('public.verify_kiosk_pin(text, text, text)') is null,
  'The old kiosk PIN check is gone: issued PINs no longer clock anyone in');
select ok(to_regprocedure('public.submit_kiosk_punch(text, uuid, text, timestamptz, text, uuid, jsonb, text, uuid, boolean)') is null,
  'The token-only punch function (any staff id) is gone');
select ok(to_regclass('public.hr_clock_credentials') is not null,
  'The legacy credential table stays for what else reads it');

-- ------------------------------------------------------------ HR seat ---
select ok(not has_function_privilege('anon', 'public.clock_sign_in_manage(uuid, text, uuid, text)', 'EXECUTE'),
  'An anonymous client cannot reach the last-4 admin');
select ok(not has_table_privilege('authenticated', 'private.hr_staff_ssn_last4', 'SELECT'),
  'No app role can read the stored last 4');
select ok(not has_table_privilege('anon', 'private.hr_staff_ssn_last4', 'SELECT'),
  'The kiosk role cannot read the stored last 4');
select ok(not has_table_privilege('authenticated', 'private.hr_kiosk_clock_passes', 'SELECT'),
  'No app role can read clock passes');

set local role authenticated;
select pg_temp.as_user('d2620000-0000-0000-0000-000000000005');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'list') $$,
  '42501', null, 'A program manager (no HR seat) cannot list last-4 status');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000004', '2468') $$,
  '42501', null, 'A program manager cannot set a last 4');
select pg_temp.as_user('d2620000-0000-0000-0000-000000000004');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000004', '2468') $$,
  '42501', null, 'A DSP cannot set their own last 4');
select pg_temp.as_user('d2620000-0000-0000-0000-000000000006');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'list') $$,
  '42501', null, 'HR of another agency cannot see this agency''s status');

select pg_temp.as_user('d2620000-0000-0000-0000-000000000001');
select is(
  (select e->>'last4Source' from jsonb_array_elements(clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'list')) e
    where e->>'staffId' = 'd2620000-0000-0000-0000-000000000002'),
  'cover_sheet', 'HR sees the hired candidate''s last 4 comes from the signed cover sheet');
select ok(
  (select e->'last4Source' = 'null'::jsonb from jsonb_array_elements(clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'list')) e
    where e->>'staffId' = 'd2620000-0000-0000-0000-000000000004'),
  'HR sees which staff are missing a last 4');
select ok(clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'list')::text not like '%6789%',
  'The HR list never carries the digits');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000003', '12a4') $$,
  '22023', null, 'Only 4 digits are accepted');
select throws_ok($$ select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000003', '0000') $$,
  '22023', null, '0000 is never a real SSN serial');
select is(clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000003', '2468')->>'last4Source',
  'hr', 'HR adds a last 4 where none exists');
select ok(clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000003', '2468')::text not like '%2468%',
  'Saving returns the status, not the digits');
reset role;

select is((select count(*)::int from audit_events where agency_id = 'a2620000-0000-0000-0000-000000000001'
    and action = 'employee.clock_ssn_last4_added' and target_id = 'd2620000-0000-0000-0000-000000000003'),
  1, 'Adding the last 4 is Activity-logged');
select is((select count(*)::int from audit_events where agency_id = 'a2620000-0000-0000-0000-000000000001'
    and action = 'employee.clock_ssn_last4_corrected' and target_id = 'd2620000-0000-0000-0000-000000000003'),
  1, 'Re-saving logs a correction');
select ok(not exists (select 1 from audit_events where agency_id = 'a2620000-0000-0000-0000-000000000001'
    and (detail like '%2468%' or metadata::text like '%2468%')),
  'Activity never carries the digits');

-- ------------------------------------------------------- verification ---
set local role anon;
select pg_temp.as_user(null);
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789')->>'ok', 'true',
  'The cover-sheet last 4 + employee number signs the staff member in');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789')->>'staff_id',
  'd2620000-0000-0000-0000-000000000002', 'and names the right person');
select ok(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789') ? 'photo_url',
  'Success returns the photo slot for the kiosk to show');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789')->>'display_name',
  'Sheet Person', 'and the name shown with it');
select ok((pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789') - 'pass' - 'pass_expires_at')::text not like '%6789%',
  'The answer never echoes the last 4');
select is(pg_temp.verify('0' || pg_temp.num('d2620000-0000-0000-0000-000000000003'), '2468')->>'ok', 'true',
  'An HR-entered last 4 signs the staff member in (leading zero ignored)');

select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111'),
  '{"ok": false, "reason": "bad_credential", "attempts_left": 4}'::jsonb, 'A wrong last 4 is refused');
select is(pg_temp.verify('77777', '1111'),
  '{"ok": false, "reason": "bad_credential", "attempts_left": 4}'::jsonb,
  'An unknown employee number gets the identical refusal');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000004'), '1234'),
  '{"ok": false, "reason": "credential_missing"}'::jsonb,
  'No last 4 on file: the kiosk is told HR needs to add it');
select is(public.verify_kiosk_credential('wrong-token', pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789')->>'reason',
  'bad_token', 'A bad kiosk token reveals nothing');

-- Lockout: 5 consecutive failures lock the number for 15 minutes.
select pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111');
select pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111')->>'attempts_left', '1',
  'Each wrong entry counts down');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111')->>'reason', 'locked',
  'The fifth wrong entry locks the number');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '2468')->>'reason', 'locked',
  'While locked, even the right last 4 is refused');
reset role;
select ok((select locked_until between now() + interval '14 minutes' and now() + interval '16 minutes'
    from private.hr_kiosk_credential_lockouts where agency_id = 'a2620000-0000-0000-0000-000000000001'
      and employee_number = pg_temp.num('d2620000-0000-0000-0000-000000000003')),
  'The lock lasts 15 minutes');
update private.hr_kiosk_credential_lockouts set locked_until = now() - interval '1 second'
  where agency_id = 'a2620000-0000-0000-0000-000000000001';
set local role anon;
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '1111')->>'attempts_left', '4',
  'After the window the count starts over');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000003'), '2468')->>'ok', 'true',
  'and the right pair signs in again');
reset role;

select ok(exists (select 1 from hr_kiosk_audit where agency_id = 'a2620000-0000-0000-0000-000000000001'
    and event = 'credential_failed' and employee_id_number = '77777' and token_id = 'e2620000-0000-0000-0000-000000000001'),
  'A failed attempt is logged with the number attempted and the kiosk');
select ok(exists (select 1 from hr_kiosk_audit where event = 'credential_locked'
    and employee_id_number = pg_temp.num('d2620000-0000-0000-0000-000000000003')),
  'The lock is logged');
select ok(exists (select 1 from hr_kiosk_audit where event = 'credential_missing'
    and employee_id_number = pg_temp.num('d2620000-0000-0000-0000-000000000004')),
  'A missing last 4 is logged');
select ok(not exists (select 1 from hr_kiosk_audit where agency_id = 'a2620000-0000-0000-0000-000000000001'
    and (coalesce(detail, '') ~ '(6789|2468|1111|1234)' or coalesce(employee_id_number, '') ~ '(6789|2468|1111|1234)')),
  'No audit row carries a last 4, right or wrong');

-- ------------------------------------------------------ live values ---
-- An HR correction overrides the older cover-sheet value at once.
set local role authenticated;
select pg_temp.as_user('d2620000-0000-0000-0000-000000000001');
select clock_sign_in_manage('a2620000-0000-0000-0000-000000000001', 'set', 'd2620000-0000-0000-0000-000000000002', '1357');
reset role;
set local role anon;
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '6789')->>'reason', 'bad_credential',
  'A corrected last 4 retires the old pair immediately');
select is(pg_temp.verify(pg_temp.num('d2620000-0000-0000-0000-000000000002'), '1357')->>'ok', 'true',
  'and the corrected pair works');
reset role;

-- An employee-number edit (Pay settings) retires the old number at once.
select set_config('test.old_number', pg_temp.num('d2620000-0000-0000-0000-000000000003'), true);
update hr_staff_employee_numbers set employee_number = 4321 where staff_id = 'd2620000-0000-0000-0000-000000000003';
set local role anon;
select is(pg_temp.verify(current_setting('test.old_number'), '2468')->>'reason', 'bad_credential',
  'The old employee number stops working the moment it changes');
select is(pg_temp.verify('4321', '2468')->>'ok', 'true', 'and the new number works');

-- ------------------------------------------------------ punch + pass ---
-- The sign-in happened 40 minutes ago; its punches were queued offline and
-- reach the server now (the pass window is moved back to simulate it).
select set_config('test.pass', pg_temp.verify('4321', '2468')->>'pass', true);
reset role;
update private.hr_kiosk_clock_passes
  set issued_at = now() - interval '40 minutes', expires_at = now() - interval '25 minutes'
  where staff_id = 'd2620000-0000-0000-0000-000000000003';
set local role anon;
select isnt(public.submit_kiosk_punch('kc-kiosk', current_setting('test.pass'), 'in', now() - interval '38 minutes', null, null, null, null, null, true),
  null, 'A verified sign-in clocks the person in through the kiosk punch path, synced later');
select isnt(public.submit_kiosk_punch('kc-kiosk', current_setting('test.pass'), 'out', now() - interval '27 minutes', null, null, null, null, null, true),
  null, 'and clocks them out inside the same sign-in');
select throws_ok(format($$ select public.submit_kiosk_punch('kc-kiosk', %L, 'in', now(), null, null, null, null, null, false) $$,
  current_setting('test.pass')),
  '28000', null, 'A punch time outside the sign-in window is refused');
select throws_ok($$ select public.submit_kiosk_punch('kc-kiosk', 'not-a-pass', 'in', now(), null, null, null, null, null, false) $$,
  '28000', null, 'A kiosk token alone can no longer punch anyone');
select throws_ok(format($$ select public.submit_kiosk_punch('kc-kiosk', %L, 'in', now() + interval '1 hour', null, null, null, null, null, false) $$,
  pg_temp.verify('4321', '2468')->>'pass'),
  'P0001', null, 'A punch cannot be in the future');
reset role;
select is((select punched_at from hr_punches where staff_id = 'd2620000-0000-0000-0000-000000000003' and kind = 'in'),
  now() - interval '38 minutes', 'An offline punch keeps its original timestamp');
select is((select count(*)::int from hr_punches where staff_id = 'd2620000-0000-0000-0000-000000000003'
    and verification_method = 'kiosk_pin' and source = 'kiosk' and offline and created_by = staff_id),
  2, 'Both punches are offline kiosk punches recorded by the verified person');

select * from finish();
rollback;
