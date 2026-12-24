-- T495 (20261218200000): staff sign-in lockout + administrator unlock, and the
-- open-time reset-link check. Proves: the lock status reads the person's own
-- buckets (account, username, email prefix) at the kiosk standard (5 / 15
-- minutes); only a caller whose role holds members.unlock_sign_in, in the
-- target's agency, with a live session, can read or clear it — and the
-- permission is grantable to another role; an unlock clears every bucket of
-- that person (never the shared network bucket) and writes an Activity entry
-- naming the actor; browsers cannot forge that entry; and a reset link is
-- reported usable until it is used, expired or replaced, without using it up.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('f4950000-0000-0000-0000-000000000001','Lockout agency','T495-MO','MO','active'),
 ('f4950000-0000-0000-0000-000000000002','Other agency','T495OTHER-MO','MO','active');
insert into auth.users(id,email) values
 ('f4950000-0000-0000-0000-000000000011','t495-worker@example.invalid'),
 ('f4950000-0000-0000-0000-000000000012','t495-hr@example.invalid'),
 ('f4950000-0000-0000-0000-000000000013','t495-pm@example.invalid'),
 ('f4950000-0000-0000-0000-000000000014','t495-outsider@example.invalid'),
 ('f4950000-0000-0000-0000-000000000015','t495-admin@example.invalid');
update profiles set must_change_password=false, home_agency_id='f4950000-0000-0000-0000-000000000001',
  full_name='Test Worker', username='test.worker' where id='f4950000-0000-0000-0000-000000000011';
update profiles set must_change_password=false, home_agency_id='f4950000-0000-0000-0000-000000000001',
  full_name='Test HR', username='test.hr' where id='f4950000-0000-0000-0000-000000000012';
update profiles set must_change_password=false, home_agency_id='f4950000-0000-0000-0000-000000000001',
  full_name='Test PM', username='test.pm' where id='f4950000-0000-0000-0000-000000000013';
update profiles set must_change_password=false, home_agency_id='f4950000-0000-0000-0000-000000000002',
  full_name='Test Outsider', username='test.outsider' where id='f4950000-0000-0000-0000-000000000014';
update profiles set must_change_password=false, home_agency_id='f4950000-0000-0000-0000-000000000001',
  full_name='Test Admin', username='test.admin' where id='f4950000-0000-0000-0000-000000000015';
insert into memberships(agency_id,user_id,role,role_key) values
 ('f4950000-0000-0000-0000-000000000001','f4950000-0000-0000-0000-000000000011','dsp','dsp'),
 ('f4950000-0000-0000-0000-000000000001','f4950000-0000-0000-0000-000000000012','hr','hr'),
 ('f4950000-0000-0000-0000-000000000001','f4950000-0000-0000-0000-000000000013','manager','program_manager'),
 ('f4950000-0000-0000-0000-000000000002','f4950000-0000-0000-0000-000000000014','administrator','administrator'),
 ('f4950000-0000-0000-0000-000000000001','f4950000-0000-0000-0000-000000000015','administrator','administrator');
insert into auth.sessions(id,user_id) values
 ('f4950000-0000-0000-0000-000000000022','f4950000-0000-0000-0000-000000000012'),
 ('f4950000-0000-0000-0000-000000000023','f4950000-0000-0000-0000-000000000013'),
 ('f4950000-0000-0000-0000-000000000024','f4950000-0000-0000-0000-000000000014'),
 ('f4950000-0000-0000-0000-000000000025','f4950000-0000-0000-0000-000000000015');

-- 1. The person's buckets: account, username, email prefix.
select is(private.sign_in_lock_keys('f4950000-0000-0000-0000-000000000011'),
  array['user:f4950000-0000-0000-0000-000000000011', 'acct:T495-MO:test.worker', 'acct:T495-MO:t495-worker'],
  'A person''s lock covers their account, their username, and their email prefix');

-- Five recent failures on the account bucket = locked; plus older and other
-- buckets that must behave correctly.
insert into private.sign_in_failures(throttle_key, failed_at)
select 'user:f4950000-0000-0000-0000-000000000011', now() - make_interval(mins => n) from generate_series(1, 5) n;
insert into private.sign_in_failures(throttle_key, failed_at) values
 ('user:f4950000-0000-0000-0000-000000000011', now() - interval '40 minutes'),
 ('acct:T495-MO:test.worker', now() - interval '2 minutes'),
 ('acct:T495-MO:t495-worker', now() - interval '2 minutes'),
 ('ip:203.0.113.77', now() - interval '2 minutes');

select is(public.sign_in_failure_count('user:f4950000-0000-0000-0000-000000000011', 15), 5,
  'The failure count reads only the 15-minute window');

-- 2. The administrator reads the lock.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000015","session_id":"f4950000-0000-0000-0000-000000000025"}',true);
set local role authenticated;
select is((select locked from staff_sign_in_lock_status('f4950000-0000-0000-0000-000000000011')), true,
  'Five failures in 15 minutes lock the account (the kiosk standard)');
select is((select recent_failures from staff_sign_in_lock_status('f4950000-0000-0000-0000-000000000011')), 5,
  'The status reports the failures in the window');
select ok((select locked_until between now() + interval '9 minutes' and now() + interval '11 minutes'
           from staff_sign_in_lock_status('f4950000-0000-0000-0000-000000000011')),
  'The lock lifts when the 5th most recent failure (5 minutes ago) leaves the window');

-- 3. Who may not.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000013","session_id":"f4950000-0000-0000-0000-000000000023"}',true);
select throws_ok($$select * from staff_sign_in_lock_status('f4950000-0000-0000-0000-000000000011')$$,
  '42501', null, 'A Program Manager does not hold members.unlock_sign_in by default');
select throws_ok($$select unlock_staff_sign_in('f4950000-0000-0000-0000-000000000011')$$,
  '42501', null, 'A Program Manager cannot unlock by default');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000014","session_id":"f4950000-0000-0000-0000-000000000024"}',true);
select throws_ok($$select unlock_staff_sign_in('f4950000-0000-0000-0000-000000000011')$$,
  '42501', null, 'Another agency''s administrator cannot unlock this person');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000012"}',true);
select throws_ok($$select unlock_staff_sign_in('f4950000-0000-0000-0000-000000000011')$$,
  '42501', null, 'An unlock needs a live session');

-- 4. HR unlocks (default holder); every personal bucket clears, the network one stays.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000012","session_id":"f4950000-0000-0000-0000-000000000022"}',true);
select lives_ok($$select unlock_staff_sign_in('f4950000-0000-0000-0000-000000000011')$$,
  'HR unlocks the staff member''s sign-in');
select is((select locked from staff_sign_in_lock_status('f4950000-0000-0000-0000-000000000011')), false,
  'After the unlock the account is not locked');
reset role;
select is((select count(*)::int from private.sign_in_failures
           where throttle_key in ('user:f4950000-0000-0000-0000-000000000011',
             'acct:T495-MO:test.worker', 'acct:T495-MO:t495-worker')), 0,
  'The unlock clears the account, username and email-prefix buckets');
select is((select count(*)::int from private.sign_in_failures where throttle_key = 'ip:203.0.113.77'), 1,
  'The shared network bucket is not cleared');
select is((select detail from audit_events
           where agency_id='f4950000-0000-0000-0000-000000000001' and action='member.sign_in_unlocked'
             and target_id='f4950000-0000-0000-0000-000000000011'),
  'Test HR unlocked sign-in for Test Worker.', 'The Activity entry names the actor and the person');
select is((select actor_id from audit_events
           where agency_id='f4950000-0000-0000-0000-000000000001' and action='member.sign_in_unlocked'),
  'f4950000-0000-0000-0000-000000000012'::uuid, 'The Activity entry is attributed to the actor');

-- 5. The permission is grantable to another role.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"members.unlock_sign_in": true}'::jsonb
 where agency_id='f4950000-0000-0000-0000-000000000001' and template_key='program_manager';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000013","session_id":"f4950000-0000-0000-0000-000000000023"}',true);
set local role authenticated;
select lives_ok($$select unlock_staff_sign_in('f4950000-0000-0000-0000-000000000011')$$,
  'Once the agency switches the permission on for Program Managers, a PM can unlock');

-- 6. Browsers cannot forge an unlock entry.
select throws_ok($$insert into audit_events(agency_id, actor_id, action, target_type, target_id, detail)
  values ('f4950000-0000-0000-0000-000000000001','f4950000-0000-0000-0000-000000000013',
    'member.sign_in_unlocked','profile','f4950000-0000-0000-0000-000000000011','Forged')$$,
  '42501', null, 'A browser cannot write a member.sign_in_unlocked entry');
reset role;

-- 7. Privileges.
select ok(not has_function_privilege('anon', 'public.unlock_staff_sign_in(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.staff_sign_in_lock_status(uuid)', 'execute'),
  'Signed-out callers cannot read or clear a lock');
select ok(not has_function_privilege('authenticated', 'public.sign_in_failure_count(text,int)', 'execute')
      and not has_function_privilege('anon', 'public.sign_in_failure_count(text,int)', 'execute')
      and not has_function_privilege('authenticated', 'public.password_recovery_link_usable(text)', 'execute')
      and not has_function_privilege('anon', 'public.password_recovery_link_usable(text)', 'execute'),
  'The throttle count and the link check are server-only');

-- 8. The open-time reset-link check never uses the link up.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000015","session_id":"f4950000-0000-0000-0000-000000000025"}',true);
set local role authenticated;
do $$ begin
  perform set_config('test.t495_token',
    issue_staff_password_reset('f4950000-0000-0000-0000-000000000011', 'Locked out', true), true);
end $$;
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(password_recovery_link_usable(current_setting('test.t495_token'))
      and password_recovery_link_usable(current_setting('test.t495_token')),
  'An exact, fresh link is usable — and checking it twice does not use it up');
select ok(not password_recovery_link_usable(left(current_setting('test.t495_token'), 56))
      and not password_recovery_link_usable(repeat('0', 64))
      and not password_recovery_link_usable(null),
  'A cut-short, unknown or missing token is not usable');
select is(redeem_password_recovery(current_setting('test.t495_token'), 'FreshChoice!8'), 'Test Admin',
  'The exact token completes the reset after being checked');
select ok(not password_recovery_link_usable(current_setting('test.t495_token')),
  'A used link is reported unusable');

-- Expired: issue again and age it.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f4950000-0000-0000-0000-000000000015","session_id":"f4950000-0000-0000-0000-000000000025"}',true);
set local role authenticated;
do $$ begin
  perform set_config('test.t495_token2',
    issue_staff_password_reset('f4950000-0000-0000-0000-000000000011', 'Locked out again', true), true);
end $$;
reset role;
update private.password_recovery_links set expires_at = now() - interval '1 minute'
 where user_id = 'f4950000-0000-0000-0000-000000000011';
select ok(not password_recovery_link_usable(current_setting('test.t495_token2')),
  'An expired link is reported unusable');

select * from finish();
rollback;
