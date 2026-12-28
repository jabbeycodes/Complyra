-- T664: staff account deactivation / reactivation. Proves: deactivating ends
-- sign-in on the server (banned login, no sessions, dead bearer token, no
-- password-reset or kiosk way back in), keeps every record under the person's
-- name, frees their future shifts, and is reversible; only a holder of
-- members.deactivate with a live session in the same agency can do it, never
-- to themselves, never to an administrator unless they are one, never to the
-- last administrator or the platform owner, never to someone still working at
-- another agency (an ended membership there does not count); and both actions
-- are Activity-logged and unforgeable.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(76);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('f6640000-0000-0000-0000-000000000001','Leaver agency','T664-MO','MO','active'),
 ('f6640000-0000-0000-0000-000000000002','Other agency','T664OTHER-MO','MO','active');
insert into programs (id, agency_id, name) values
 ('f6640000-0000-0000-0000-0000000000a1','f6640000-0000-0000-0000-000000000001','Homes');
insert into sites (id, agency_id, program_id, name, address) values
 ('f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000a1','Test House','1 Test St');
insert into auth.users(id,email,encrypted_password)
select ('f6640000-0000-0000-0000-0000000000' || n)::uuid, 't664-' || n || '@example.invalid', 'hash'
from unnest(array['11','12','13','14','15','16','17']) n;
update profiles p set must_change_password=false, home_agency_id=v.agency::uuid, full_name=v.name, username=v.username
from (values
 ('f6640000-0000-0000-0000-000000000011','f6640000-0000-0000-0000-000000000001','Test Worker','t664.worker'),
 ('f6640000-0000-0000-0000-000000000012','f6640000-0000-0000-0000-000000000001','Test HR','t664.hr'),
 ('f6640000-0000-0000-0000-000000000013','f6640000-0000-0000-0000-000000000001','Test PM','t664.pm'),
 ('f6640000-0000-0000-0000-000000000014','f6640000-0000-0000-0000-000000000002','Test Outsider','t664.outsider'),
 ('f6640000-0000-0000-0000-000000000015','f6640000-0000-0000-0000-000000000001','Test Admin','t664.admin'),
 ('f6640000-0000-0000-0000-000000000016','f6640000-0000-0000-0000-000000000001','Second Admin','t664.admin2'),
 ('f6640000-0000-0000-0000-000000000017','f6640000-0000-0000-0000-000000000001','Not Started','t664.pending')
) v(id, agency, name, username) where p.id = v.id::uuid;
update profiles set active=false where id='f6640000-0000-0000-0000-000000000017';
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on) values
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000011','dsp','dsp','f6640000-0000-0000-0000-0000000000b1','2099-01-01'),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000012','hr','hr',null,null),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000013','manager','program_manager',null,null),
 ('f6640000-0000-0000-0000-000000000002','f6640000-0000-0000-0000-000000000014','administrator','administrator',null,null),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000015','administrator','administrator',null,null),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000016','administrator','administrator',null,null),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000017','dsp','dsp','f6640000-0000-0000-0000-0000000000b1',null);
insert into auth.sessions(id,user_id)
select ('f6640000-0000-0000-0000-0000000001' || n)::uuid, ('f6640000-0000-0000-0000-0000000000' || n)::uuid
from unnest(array['11','12','13','14','15','16']) n;
insert into auth.refresh_tokens(token,user_id,session_id) values
 ('t664-refresh','f6640000-0000-0000-0000-000000000011','f6640000-0000-0000-0000-000000000111');
insert into private.password_recovery_links values
 ('f6640000-0000-0000-0000-000000000011','f6640000-0000-0000-0000-000000000001','self',
  extensions.digest(repeat('a',64),'sha256'),'You','t664-11@example.invalid', now() + interval '1 hour');
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f6640000-0000-0000-0000-0000000000c1','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000011','Past',now()-interval '3 days',now()-interval '3 days'+interval '8 hours','published','f6640000-0000-0000-0000-000000000015'),
 ('f6640000-0000-0000-0000-0000000000c2','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000011','Tomorrow',now()+interval '1 day',now()+interval '1 day 8 hours','published','f6640000-0000-0000-0000-000000000015'),
 ('f6640000-0000-0000-0000-0000000000c3','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000011','Draft',now()+interval '2 days',now()+interval '2 days 8 hours','scheduled','f6640000-0000-0000-0000-000000000015');
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by) values
 ('f6640000-0000-0000-0000-0000000000d1','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000011','in',now()-interval '3 days','f6640000-0000-0000-0000-000000000011');
insert into hr_staffing_patterns(id,agency_id,site_id,staff_id,days,windows,weekly_hours,effective_from,created_by) values
 ('f6640000-0000-0000-0000-0000000000e1','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000011','{1}','[]',8,current_date-30,'f6640000-0000-0000-0000-000000000015');
insert into hr_kiosk_tokens(id,agency_id,site_id,label,token_hash,created_by) values
 ('f6640000-0000-0000-0000-0000000000f1','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','Tablet',encode(extensions.digest('t664-kiosk','sha256'),'hex'),'f6640000-0000-0000-0000-000000000015');
insert into private.hr_kiosk_clock_passes(pass_hash,agency_id,site_id,token_id,staff_id,issued_at,expires_at) values
 (encode(extensions.digest('t664-pass','sha256'),'hex'),'f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-0000000000f1','f6640000-0000-0000-0000-000000000011',now()-interval '30 minutes',now()+interval '30 minutes');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated',
    'sub','f6640000-0000-0000-0000-0000000000' || p_user,
    'session_id','f6640000-0000-0000-0000-0000000001' || p_user)::text, true);
$$;

-- 1. Who may not.
select pg_temp.act_as('13'); set local role authenticated;
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','Left',true)$$,
  '42501', null, 'A Program Manager does not hold members.deactivate by default');
select throws_ok($$select staff_account_status('f6640000-0000-0000-0000-000000000011')$$,
  '42501', null, 'Nor can they read the account history');
select pg_temp.act_as('11');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000012','No',true)$$,
  '42501', null, 'A DSP cannot deactivate anyone');
select pg_temp.act_as('14');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','Left',true)$$,
  '42501', null, 'Another agency''s administrator cannot reach this person');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f6640000-0000-0000-0000-000000000012"}',true);
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','Left',true)$$,
  '42501', null, 'It needs a live session');

-- 2. HR: guards.
select pg_temp.act_as('12');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000012','Me',true)$$,
  'P0001', 'You cannot deactivate your own account. Ask another administrator.', 'Nobody locks themselves out');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000015','Left',true)$$,
  'P0001', 'Only an administrator can deactivate or reactivate an administrator.', 'HR cannot remove an administrator');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','  ',true)$$,
  '22023', null, 'A reason is required');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','Left',false)$$,
  '22023', null, 'It must be confirmed');
select is(staff_account_status('f6640000-0000-0000-0000-000000000011') ->> 'upcomingShifts', '2',
  'The confirmation can name how many upcoming shifts lose their person');
select is(staff_account_status('f6640000-0000-0000-0000-000000000011') ->> 'status', 'active', 'Status reads active');
select is(staff_account_status('f6640000-0000-0000-0000-000000000017') ->> 'status', 'not_started',
  'Someone who has not set up sign-in is not called deactivated');
select is(staff_account_status('f6640000-0000-0000-0000-000000000015') ->> 'blocked',
  'Only an administrator can deactivate or reactivate an administrator.', 'The screen can say why it is unavailable');

-- 3. Deactivate.
select is(deactivate_staff('f6640000-0000-0000-0000-000000000011','Resigned',true) ->> 'releasedShifts', '2',
  'HR deactivates the worker and both upcoming shifts open up');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000011','Again',true)$$,
  'P0001', 'This account is already deactivated.', 'It cannot be done twice');
reset role;
select is((select active from profiles where id='f6640000-0000-0000-0000-000000000011'), false, 'The account is inactive');
select isnt((select deactivated_at from profiles where id='f6640000-0000-0000-0000-000000000011'), null, 'and marked deactivated');
select ok((select banned_until > now() + interval '10 years' from auth.users where id='f6640000-0000-0000-0000-000000000011'),
  'The auth server refuses the login itself, not only our sign-in function');
select is((select count(*)::int from auth.sessions where user_id='f6640000-0000-0000-0000-000000000011'), 0, 'Every session ends');
select is((select count(*)::int from auth.refresh_tokens where user_id='f6640000-0000-0000-0000-000000000011'), 0, 'No refresh token survives');
select is((select count(*)::int from private.password_recovery_links where user_id='f6640000-0000-0000-0000-000000000011'), 0,
  'An unused reset link stops working');
select is((select count(*)::int from sign_in_resolve('T664-MO','t664.worker')), 0, 'Sign-in no longer resolves the username');
select ok((select expires_on < (now() at time zone 'America/Chicago')::date from memberships
  where user_id='f6640000-0000-0000-0000-000000000011'), 'Their agency access is ended, so every roster rule drops them');
select ok((select expires_at <= now() from private.hr_kiosk_clock_passes
  where staff_id='f6640000-0000-0000-0000-000000000011'), 'A kiosk sign-in already open stops now');

-- 4. The old bearer token is dead on the next request.
select pg_temp.act_as('11'); set local role authenticated;
select throws_ok($$select require_live_auth_session()$$, 'PT401', null, 'A token already in the browser is refused');
select is((select count(*)::int from sites), 0, 'and reads nothing');
reset role;

-- 4b. T717: a Program Manager reads who is deactivated (the Staff filter and its counts), and changes nothing.
select pg_temp.act_as('13'); set local role authenticated;
select is((select count(*)::int from memberships m join profiles p on p.id = m.user_id
  where m.user_id='f6640000-0000-0000-0000-000000000011' and p.deactivated_at is not null), 1,
  'A Program Manager can see that the account is deactivated');
select throws_ok($$select reactivate_staff('f6640000-0000-0000-0000-000000000011','Back',true)$$,
  '42501', null, 'but cannot reactivate it');
reset role;

-- 5. Records stay.
select is((select staff_id from hr_punches where id='f6640000-0000-0000-0000-0000000000d1'),
  'f6640000-0000-0000-0000-000000000011'::uuid, 'Punches stay under their name');
select is((select staff_id from hr_shifts where id='f6640000-0000-0000-0000-0000000000c1'),
  'f6640000-0000-0000-0000-000000000011'::uuid, 'Worked shifts stay under their name');
select is((select full_name from profiles where id='f6640000-0000-0000-0000-000000000011'), 'Test Worker', 'Their name stays');
select is((select count(*)::int from hr_shifts where staff_id is null and agency_id='f6640000-0000-0000-0000-000000000001'), 2,
  'Upcoming shifts are open, not deleted');
select is((select active from hr_staffing_patterns where id='f6640000-0000-0000-0000-0000000000e1'), false,
  'Their weekly pattern stops counting as coverage');

-- 6. Nobody can schedule them, or switch them back on around the function.
select throws_ok($$update hr_shifts set staff_id='f6640000-0000-0000-0000-000000000011' where id='f6640000-0000-0000-0000-0000000000c2'$$,
  'P0001', null, 'A deactivated person cannot be put on an upcoming shift');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$update profiles set active=true where id='f6640000-0000-0000-0000-000000000011'$$,
  '42501', null, 'No other path can turn the account back on');

-- 7. Activity.
select is((select detail from audit_events where action='member.deactivated' and target_id='f6640000-0000-0000-0000-000000000011'),
  'Test HR deactivated Test Worker''s account. Sign-in is off. 2 upcoming shifts are now open.',
  'The Activity entry names who, whom and what changed');
select is((select actor_id from audit_events where action='member.deactivated' and target_id='f6640000-0000-0000-0000-000000000011'),
  'f6640000-0000-0000-0000-000000000012'::uuid, 'and is attributed to the actor');
select ok((select detail || metadata::text not like '%Resigned%' from audit_events
  where action='member.deactivated' and target_id='f6640000-0000-0000-0000-000000000011'),
  'The reason is not published to the whole Activity log');
select pg_temp.act_as('12'); set local role authenticated;
select is(staff_account_status('f6640000-0000-0000-0000-000000000011') #>> '{history,0,reason}', 'Resigned',
  'People who manage accounts can read the reason');
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type) values
  ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000012','member.deactivated','profile')$$,
  '42501', null, 'A browser cannot forge the entry');

-- 8. Reactivate.
select lives_ok($$select reactivate_staff('f6640000-0000-0000-0000-000000000011','Rehired',true)$$, 'HR reactivates the worker');
reset role;
select ok((select active and deactivated_at is null from profiles where id='f6640000-0000-0000-0000-000000000011'), 'The account is active');
select is((select banned_until from auth.users where id='f6640000-0000-0000-0000-000000000011'), null, 'The login is allowed again');
select is((select expires_on from memberships where user_id='f6640000-0000-0000-0000-000000000011'), '2099-01-01'::date,
  'Their own access end date comes back');
select is((select active from hr_staffing_patterns where id='f6640000-0000-0000-0000-0000000000e1'), true, 'Their weekly pattern comes back');
select is((select count(*)::int from audit_events where action='member.reactivated' and target_id='f6640000-0000-0000-0000-000000000011'), 1,
  'Reactivation is logged');
select pg_temp.act_as('11'); set local role authenticated;
select throws_ok($$select require_live_auth_session()$$, 'PT401', null, 'The old token stays dead after reactivation');

-- 9. Administrators, and the last one.
select pg_temp.act_as('15');
select lives_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000016','Left',true)$$,
  'An administrator can deactivate another administrator');
reset role;
update agency_roles set permissions = permissions || '{"members.deactivate":true}'
  where agency_id='f6640000-0000-0000-0000-000000000001' and template_key='program_manager';
select is(private.staff_deactivation_block('f6640000-0000-0000-0000-000000000001',
  'f6640000-0000-0000-0000-000000000012','f6640000-0000-0000-0000-000000000015'),
  'Only an administrator can deactivate or reactivate an administrator.', 'HR still cannot reach the one left');
select is(private.staff_deactivation_block('f6640000-0000-0000-0000-000000000001',
  'f6640000-0000-0000-0000-000000000016','f6640000-0000-0000-0000-000000000015'),
  'This is the agency''s only administrator. Give someone else the administrator role first.',
  'The last working administrator cannot be deactivated, even by one whose own access just ended');

-- 10. The permission can be given to another role; someone not started can be stopped before they begin.
select pg_temp.act_as('13'); set local role authenticated;
select lives_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000017','Never started',true)$$,
  'A role given members.deactivate can use it');
reset role;
select is((select detail from audit_events where action='member.deactivated' and target_id='f6640000-0000-0000-0000-000000000017'),
  'Test PM deactivated Not Started''s account. Sign-in is off.', 'With no upcoming shifts the entry does not mention any');
select pg_temp.act_as('13'); set local role authenticated;
select reactivate_staff('f6640000-0000-0000-0000-000000000017','Mistake',true);
reset role;
select is((select active from profiles where id='f6640000-0000-0000-0000-000000000017'), false,
  'Reactivating them goes back to not started; it does not skip setup');
select is((select count(*)::int from memberships where user_id='f6640000-0000-0000-0000-000000000016'), 1,
  'A deactivated administrator keeps their membership row');
-- 11. Another agency on the same sign-in: only work still in effect there counts.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Chicago')::date $$;
insert into auth.users(id,email,encrypted_password)
select ('f6640000-0000-0000-0000-0000000000' || n)::uuid, 't664-' || n || '@example.invalid', 'hash'
from unnest(array['18','19','20']) n;
select set_config('complyra.allow_identity_update', 'on', true);
update profiles p set must_change_password=false, home_agency_id='f6640000-0000-0000-0000-000000000001',
  full_name=v.name, username=v.username, platform_admin=v.owner
from (values
 ('f6640000-0000-0000-0000-000000000018','Works At Both','t664.both',false),
 ('f6640000-0000-0000-0000-000000000019','Left The Other','t664.left',false),
 ('f6640000-0000-0000-0000-000000000020','Platform Owner','t664.owner',true)
) v(id, name, username, owner) where p.id = v.id::uuid;
select set_config('complyra.allow_identity_update', 'off', true);
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on) values
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000018','dsp','dsp','f6640000-0000-0000-0000-0000000000b1',null),
 ('f6640000-0000-0000-0000-000000000002','f6640000-0000-0000-0000-000000000018','hr','hr',null,null),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000019','dsp','dsp','f6640000-0000-0000-0000-0000000000b1',null),
 ('f6640000-0000-0000-0000-000000000002','f6640000-0000-0000-0000-000000000019','hr','hr',null,pg_temp.today() - 1),
 ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-000000000020','hr','hr',null,null);
insert into auth.sessions(id,user_id) values
 ('f6640000-0000-0000-0000-000000000119','f6640000-0000-0000-0000-000000000019');
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f6640000-0000-0000-0000-0000000000c4','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000019','Now',now()-interval '2 hours',now()+interval '6 hours','published','f6640000-0000-0000-0000-000000000015');
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by) values
 ('f6640000-0000-0000-0000-0000000000d2','f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000019','in',now()-interval '2 hours','f6640000-0000-0000-0000-000000000019');
insert into storage.objects(bucket_id,name) values
 ('user-signatures','f6640000-0000-0000-0000-000000000019/signature.png');

select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000018','Left',true)$$,
  'P0001', 'This person also works for another agency with the same sign-in. Contact Complyrer support.',
  'Someone still working at another agency is refused');
reset role;
update memberships set expires_on = pg_temp.today()
  where user_id='f6640000-0000-0000-0000-000000000018' and agency_id='f6640000-0000-0000-0000-000000000002';
select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000018','Left',true)$$,
  'P0001', 'This person also works for another agency with the same sign-in. Contact Complyrer support.',
  'Their last day at the other agency still counts');
select is(staff_account_status('f6640000-0000-0000-0000-000000000019') ->> 'blocked', null,
  'An ended membership at another agency does not block the change');

-- 12. The platform owner, even for an administrator.
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000020','Left',true)$$,
  'P0001', 'The platform owner account cannot be deactivated here.', 'HR cannot deactivate the platform owner');
select pg_temp.act_as('15');
select throws_ok($$select deactivate_staff('f6640000-0000-0000-0000-000000000020','Left',true)$$,
  'P0001', 'The platform owner account cannot be deactivated here.', 'nor can an administrator');
reset role;
select ok((select active and deactivated_at is null from profiles where id='f6640000-0000-0000-0000-000000000020'),
  'The platform owner stays active');

-- 13. A leaver who is at work now, and whose login was already on hold.
update auth.users set banned_until = '2090-01-01 00:00+00' where id='f6640000-0000-0000-0000-000000000019';
select pg_temp.act_as('19'); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id='user-signatures'), 1, 'With a live session a person opens their own files');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f6640000-0000-0000-0000-000000000019"}',true);
select is((select count(*)::int from storage.objects where bucket_id='user-signatures'), 1,
  'A token that carries no session_id is not refused for that alone (the same rule as private.has_agency)');
select pg_temp.act_as('12');
select is(staff_account_status('f6640000-0000-0000-0000-000000000019') -> 'clockedIn', 'true'::jsonb,
  'The confirmation can say they are clocked in');
select is(staff_account_status('f6640000-0000-0000-0000-000000000019') -> 'shiftInProgress', 'true'::jsonb,
  'and that a shift of theirs is under way');
select is(staff_account_status('f6640000-0000-0000-0000-000000000018') -> 'clockedIn', 'false'::jsonb,
  'Someone who is not clocked in is not said to be');
select is(deactivate_staff('f6640000-0000-0000-0000-000000000019','Resigned',true) ->> 'releasedShifts', '0',
  'A person who left another agency can be deactivated; the shift under way is not opened up');
reset role;
select is((select staff_id from hr_shifts where id='f6640000-0000-0000-0000-0000000000c4'),
  'f6640000-0000-0000-0000-000000000019'::uuid, 'The shift under way stays under their name');
select pg_temp.act_as('19'); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id='user-signatures'), 0, 'A token whose session ended opens no files');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('user-signatures','f6640000-0000-0000-0000-000000000019/new.png')$$,
  '42501', null, 'and stores none');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f6640000-0000-0000-0000-000000000019"}',true);
select is((select count(*)::int from storage.objects where bucket_id='user-signatures'), 0,
  'Leaving session_id out does not get a deactivated person back to their files');
select pg_temp.act_as('15');
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,punched_at,created_by) values
  ('f6640000-0000-0000-0000-000000000001','f6640000-0000-0000-0000-0000000000b1','f6640000-0000-0000-0000-000000000019','out',now(),'f6640000-0000-0000-0000-000000000015')$$,
  'Someone who reviews timecards can add the missing clock-out afterwards');
select is(staff_account_status('f6640000-0000-0000-0000-000000000019') -> 'clockedIn', 'false'::jsonb, 'which closes the clock-in');

-- 14. Reactivation follows the same other-agency rule, and gives back only what deactivation took.
reset role;
update memberships set expires_on = null
  where user_id='f6640000-0000-0000-0000-000000000019' and agency_id='f6640000-0000-0000-0000-000000000002';
select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select reactivate_staff('f6640000-0000-0000-0000-000000000019','Rehired',true)$$,
  'P0001', 'This person also works for another agency with the same sign-in. Contact Complyrer support.',
  'Reactivation is refused while they work at another agency');
reset role;
update memberships set expires_on = pg_temp.today() - 1
  where user_id='f6640000-0000-0000-0000-000000000019' and agency_id='f6640000-0000-0000-0000-000000000002';
select pg_temp.act_as('12'); set local role authenticated;
select is(reactivate_staff('f6640000-0000-0000-0000-000000000019','Rehired',true) -> 'signInHeld', 'true'::jsonb,
  'Once that has ended they can be reactivated, and the caller is told the login is still on hold');
reset role;
select is((select banned_until from auth.users where id='f6640000-0000-0000-0000-000000000019'), '2090-01-01 00:00+00'::timestamptz,
  'A hold placed before the deactivation is put back, not lifted');
update auth.users set banned_until = null where id='f6640000-0000-0000-0000-000000000019';
select pg_temp.act_as('12'); set local role authenticated;
select deactivate_staff('f6640000-0000-0000-0000-000000000019','Left again',true);
reset role;
update auth.users set banned_until = '2095-01-01 00:00+00' where id='f6640000-0000-0000-0000-000000000019';
select pg_temp.act_as('12'); set local role authenticated;
select reactivate_staff('f6640000-0000-0000-0000-000000000019','Back',true);
reset role;
select is((select banned_until from auth.users where id='f6640000-0000-0000-0000-000000000019'), '2095-01-01 00:00+00'::timestamptz,
  'A hold placed while they were deactivated is left alone');
select * from finish();
rollback;
