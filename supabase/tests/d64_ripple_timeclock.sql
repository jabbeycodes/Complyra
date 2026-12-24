-- D64 ripple (20261218020000_d64_ripple_timeclock_permissions.sql): the kiosk
-- pairing credentials and each home's phone clock-in (remote punch) switch
-- join D64's grantable family — HR + Administrator by default, grantable per
-- person, enforced at the data layer.
--   * an ungranted PM is refused on every write path: kiosk token insert and
--     revoke, set_site_phone_clock, a direct sites write of the switch (update
--     and insert), and self-granting either way;
--   * a house manager no longer flips their own home or touches its kiosk;
--   * an administrator grants both (logged) and the PM succeeds, with
--     created_by stamped server-side and Activity entries written;
--   * a revoked token stays revoked and its hash cannot be swapped;
--   * revoking the grants (logged) refuses again;
--   * HR and the administrator are unchanged; a DSP is refused;
--   * timecard approval is untouched (the PM still approves).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(49);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a64e0000-0000-0000-0000-000000000001','Time clock powers agency','D64TC-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b64e0000-0000-0000-0000-000000000001','a64e0000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c64e0000-0000-0000-0000-000000000001','a64e0000-0000-0000-0000-000000000001','b64e0000-0000-0000-0000-000000000001','Home A'),
 ('c64e0000-0000-0000-0000-000000000002','a64e0000-0000-0000-0000-000000000001','b64e0000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d64e0000-0000-0000-0000-000000000001','d64tc-dsp@example.invalid'),
 ('d64e0000-0000-0000-0000-000000000002','d64tc-pm@example.invalid'),
 ('d64e0000-0000-0000-0000-000000000003','d64tc-hr@example.invalid'),
 ('d64e0000-0000-0000-0000-000000000004','d64tc-admin@example.invalid'),
 ('d64e0000-0000-0000-0000-000000000005','d64tc-hm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a64e0000-0000-0000-0000-000000000001'
 where id::text like 'd64e0000-%';
update profiles set full_name='Program Manager One' where id='d64e0000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000001','dsp','dsp','c64e0000-0000-0000-0000-000000000001'),
 ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000003','hr','hr',null),
 ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000005','manager','house_manager','c64e0000-0000-0000-0000-000000000001');
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('e64e0000-0000-0000-0000-000000000001','a64e0000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open');
-- T459: the timecard has a worked shift (a 0.00 h timecard is never approved).
insert into hr_punches(id,agency_id,site_id,staff_id,kind,punched_at,created_by,verification_method) values
 ('f64e0000-0000-0000-0000-0000000000a1','a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000001','in','2026-11-03T14:00:00Z','d64e0000-0000-0000-0000-000000000001','web'),
 ('f64e0000-0000-0000-0000-0000000000a2','a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000001','out','2026-11-03T22:00:00Z','d64e0000-0000-0000-0000-000000000001','web');
insert into hr_timecard_approvals(id,pay_period_id,staff_id,status,submitted_at) values
 ('e64e0000-0000-0000-0000-000000000011','e64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000001','submitted',now());
-- Home A's kiosk, paired by the service role.
insert into hr_kiosk_tokens(id,agency_id,site_id,label,token_hash) values
 ('e64e0000-0000-0000-0000-000000000021','a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000001','Home A desk','hash-home-a');

-- 1-5. Seeded defaults (a new agency's role copies).
select is((select (permissions->>'timeclock.manage_kiosk_credentials')::boolean from agency_roles
  where agency_id='a64e0000-0000-0000-0000-000000000001' and template_key='program_manager'), false,
  'Default: the PM role does not hold timeclock.manage_kiosk_credentials');
select is((select (permissions->>'timeclock.manage_remote_punch')::boolean from agency_roles
  where agency_id='a64e0000-0000-0000-0000-000000000001' and template_key='program_manager'), false,
  'Default: the PM role does not hold timeclock.manage_remote_punch');
select is((select count(*)::int from agency_roles
  where agency_id='a64e0000-0000-0000-0000-000000000001' and template_key in ('house_manager','dsp','nurse','auditor')
    and ((permissions->>'timeclock.manage_kiosk_credentials')::boolean or (permissions->>'timeclock.manage_remote_punch')::boolean)), 0,
  'Default: no house manager, DSP, nurse or auditor copy holds either');
select is((select count(*)::int from agency_roles
  where agency_id='a64e0000-0000-0000-0000-000000000001' and template_key in ('hr','administrator')
    and (permissions->>'timeclock.manage_kiosk_credentials')::boolean and (permissions->>'timeclock.manage_remote_punch')::boolean), 2,
  'Default: HR and the administrator hold both');
select is((select (permissions->>'hub.review_timecards')::boolean from agency_roles
  where agency_id='a64e0000-0000-0000-0000-000000000001' and template_key='program_manager'), true,
  'Default: the PM role keeps timecard approval');

-- ── The PM, ungranted ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 6. Timecard approval is untouched.
select lives_ok($$update hr_timecard_approvals set status='approved', approved_minutes=480, approved_punch_ids='{f64e0000-0000-0000-0000-0000000000a1,f64e0000-0000-0000-0000-0000000000a2}'
  where id='e64e0000-0000-0000-0000-000000000011'$$, 'The PM still approves a timecard');
-- 7-8. Kiosk credentials.
select throws_ok($$insert into hr_kiosk_tokens(agency_id,site_id,label,token_hash)
  values ('a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000002','Home B desk','hash-pm-b')$$,
  '42501', 'You don''t have permission to manage kiosk pairing tokens.', 'An ungranted PM cannot pair a kiosk');
select throws_ok($$update hr_kiosk_tokens set revoked_at=now(), active=false where id='e64e0000-0000-0000-0000-000000000021'$$,
  '42501', 'You don''t have permission to manage kiosk pairing tokens.', 'nor revoke (or rotate) a kiosk token');
-- 9-11. The phone clock-in switch, through the RPC and directly.
select throws_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000001', false)$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'An ungranted PM cannot flip a home''s phone clock-in');
select throws_ok($$update sites set phone_clock_enabled=false where id='c64e0000-0000-0000-0000-000000000001'$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'nor flip it with a direct sites write');
select throws_ok($$insert into sites(agency_id,program_id,name,phone_clock_enabled)
  values ('a64e0000-0000-0000-0000-000000000001','b64e0000-0000-0000-0000-000000000001','Home C',false)$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'nor create a home with it already off');
-- 12. The PM's other home edits are not collateral damage.
select lives_ok($$update sites set name='Home A' where id='c64e0000-0000-0000-0000-000000000001'$$,
  'The PM still edits the home itself');
-- 13-14. No self-granting.
select throws_ok($$select set_pipeline_permission_grant('d64e0000-0000-0000-0000-000000000002','timeclock.manage_remote_punch',true)$$,
  'P0001', 'Only an administrator can change access.', 'A PM cannot grant themselves the switch');
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
  values ('a64e0000-0000-0000-0000-000000000001','d64e0000-0000-0000-0000-000000000002','timeclock.manage_kiosk_credentials','d64e0000-0000-0000-0000-000000000002')$$,
  '42501', null, 'nor write a time-clock grant row directly');
reset role;
-- 15. Nothing landed.
select is((select count(*)::int from hr_kiosk_tokens t join sites s on s.id = t.site_id
  where t.agency_id='a64e0000-0000-0000-0000-000000000001' and t.revoked_at is null and s.phone_clock_enabled), 1,
  'Home A''s kiosk is still paired and phone clock-in still on');

-- ── The house manager (Home A), ungranted ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
-- 16-18.
select throws_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000001', false)$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'A house manager no longer flips their own home');
select throws_ok($$update hr_kiosk_tokens set revoked_at=now(), active=false where id='e64e0000-0000-0000-0000-000000000021'$$,
  '42501', 'You don''t have permission to manage kiosk pairing tokens.', 'nor revokes their home''s kiosk token');
select is((select count(*)::int from list_site_phone_clock('a64e0000-0000-0000-0000-000000000001')), 0,
  'An ungranted house manager gets no rows from list_site_phone_clock');
reset role;

-- ── An administrator grants the PM both ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 18.
select lives_ok($$select set_pipeline_permission_grant('d64e0000-0000-0000-0000-000000000002', k, true)
  from unnest(array['timeclock.manage_kiosk_credentials','timeclock.manage_remote_punch']) k$$,
  'An administrator grants the PM both time-clock controls');
reset role;
-- 19.
select is((select count(*)::int from audit_events where action='access.permission_granted'
  and target_id='d64e0000-0000-0000-0000-000000000002' and actor_id='d64e0000-0000-0000-0000-000000000004'
  and metadata->>'permission_key' in ('timeclock.manage_kiosk_credentials','timeclock.manage_remote_punch')), 2,
  'Each grant is Activity-logged with the administrator as actor');

-- ── The granted PM ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 20-21. The switch.
select lives_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000001', false)$$,
  'A granted PM turns phone clock-in off for Home A');
select lives_ok($$update sites set phone_clock_enabled=true where id='c64e0000-0000-0000-0000-000000000001'$$,
  'and back on with a direct write');
-- 22-23. Kiosk: revoke Home A's token, pair a new one (created_by forged).
select lives_ok($$update hr_kiosk_tokens set revoked_at=now(), active=false where id='e64e0000-0000-0000-0000-000000000021'$$,
  'A granted PM revokes Home A''s kiosk token');
select lives_ok($$insert into hr_kiosk_tokens(id,agency_id,site_id,label,token_hash,created_by)
  values ('e64e0000-0000-0000-0000-000000000022','a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000001',
          'Home A desk (rotated)','hash-home-a-2','d64e0000-0000-0000-0000-000000000001')$$,
  'and pairs a new one');
-- 24-25. A revoked token stays revoked; a live token's hash cannot be swapped.
select throws_ok($$update hr_kiosk_tokens set revoked_at=null, active=true where id='e64e0000-0000-0000-0000-000000000021'$$,
  'P0001', 'A revoked kiosk token stays revoked. Generate a new one instead.', 'A revoked kiosk token cannot be revived');
select throws_ok($$update hr_kiosk_tokens set token_hash='hash-swapped' where id='e64e0000-0000-0000-0000-000000000022'$$,
  'P0001', 'A kiosk token can only be revoked. Generate a new one instead.', 'nor a live token''s hash swapped');
reset role;
-- 26-29. Stamped and logged.
select is((select created_by from hr_kiosk_tokens where id='e64e0000-0000-0000-0000-000000000022'),
  'd64e0000-0000-0000-0000-000000000002'::uuid, 'created_by is stamped server-side (the forged value is ignored)');
select is((select count(*)::int from audit_events where actor_id='d64e0000-0000-0000-0000-000000000002'
  and action in ('timeclock.kiosk_token_created','timeclock.kiosk_token_revoked')), 2,
  'The pairing and the revoke are Activity-logged with the PM as actor');
select is((select count(*)::int from audit_events where actor_id='d64e0000-0000-0000-0000-000000000002'
  and action='site.phone_clock_changed' and target_id='c64e0000-0000-0000-0000-000000000001'), 2,
  'Both switch changes are Activity-logged with the PM as actor');
select is((select phone_clock_enabled from sites where id='c64e0000-0000-0000-0000-000000000001'), true,
  'Home A ends with phone clock-in on');

-- ── The administrator revokes both ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 30.
select lives_ok($$select set_pipeline_permission_grant('d64e0000-0000-0000-0000-000000000002', k, false)
  from unnest(array['timeclock.manage_kiosk_credentials','timeclock.manage_remote_punch']) k$$,
  'The administrator revokes both');
reset role;
-- 31.
select is((select count(*)::int from audit_events where action='access.permission_revoked'
  and target_id='d64e0000-0000-0000-0000-000000000002' and actor_id='d64e0000-0000-0000-0000-000000000004'
  and metadata->>'permission_key' in ('timeclock.manage_kiosk_credentials','timeclock.manage_remote_punch')), 2,
  'Each revoke is Activity-logged with the administrator as actor');

-- ── The PM, revoked ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 32-33.
select throws_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000001', false)$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'Once revoked, the PM is refused the switch again');
select throws_ok($$update hr_kiosk_tokens set revoked_at=now(), active=false where id='e64e0000-0000-0000-0000-000000000022'$$,
  '42501', 'You don''t have permission to manage kiosk pairing tokens.', 'and kiosk tokens again');
reset role;

-- ── HR and the administrator are unchanged ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
-- 34-36.
select lives_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000002', false)$$,
  'HR flips a home''s phone clock-in');
select lives_ok($$insert into hr_kiosk_tokens(id,agency_id,site_id,label,token_hash)
  values ('e64e0000-0000-0000-0000-000000000023','a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000002','Home B desk','hash-home-b')$$,
  'HR pairs a kiosk');
select lives_ok($$update hr_kiosk_tokens set active=false where id='e64e0000-0000-0000-0000-000000000023'$$,
  'HR disables a kiosk token via active=false');
select throws_ok($$update hr_kiosk_tokens set active=true where id='e64e0000-0000-0000-0000-000000000023'$$,
  'P0001', 'A revoked kiosk token stays revoked. Generate a new one instead.', 'A disabled kiosk token cannot be revived');
reset role;
select is((select revoked_at is not null from hr_kiosk_tokens where id='e64e0000-0000-0000-0000-000000000023'), true,
  'Disabling via active=false stamps revoked_at');
select is((select count(*)::int from audit_events where actor_id='d64e0000-0000-0000-0000-000000000003'
  and action='timeclock.kiosk_token_revoked' and target_id='e64e0000-0000-0000-0000-000000000023'), 1,
  'Disabling via active=false is still Activity-logged as a revoke');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 37-38.
select lives_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000002', true)$$,
  'The administrator flips a home''s phone clock-in');
select lives_ok($$insert into hr_kiosk_tokens(agency_id,site_id,label,token_hash)
  values ('a64e0000-0000-0000-0000-000000000001','c64e0000-0000-0000-0000-000000000002','Home B desk 2','hash-home-b-2')$$,
  'The administrator pairs a kiosk');
select lives_ok($$select set_pipeline_permission_grant('d64e0000-0000-0000-0000-000000000005','timeclock.manage_remote_punch',true)$$,
  'The administrator grants a house manager timeclock.manage_remote_punch');
reset role;

-- ── A granted house manager sees every agency home via list_site_phone_clock ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select is((select count(*)::int from list_site_phone_clock('a64e0000-0000-0000-0000-000000000001')), 2,
  'A granted house manager sees every home in the agency via list_site_phone_clock');
select lives_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000002', false)$$,
  'and can flip another home''s switch');
reset role;

-- ── A DSP ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d64e0000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
-- 39-40.
select throws_ok($$select set_site_phone_clock('c64e0000-0000-0000-0000-000000000001', false)$$,
  '42501', 'You don''t have permission to change phone clock-in.', 'A DSP cannot flip phone clock-in');
select throws_ok($$update hr_kiosk_tokens set revoked_at=now(), active=false where id='e64e0000-0000-0000-0000-000000000022'$$,
  '42501', 'You don''t have permission to manage kiosk pairing tokens.', 'nor revoke a kiosk token');
reset role;

-- 41-42. Timecard approval untouched end to end; Home A's new kiosk is live.
select is((select status from hr_timecard_approvals where id='e64e0000-0000-0000-0000-000000000011'), 'approved',
  'The PM''s timecard approval stands');
select is((select count(*)::int from hr_kiosk_tokens where id='e64e0000-0000-0000-0000-000000000022' and active and revoked_at is null), 1,
  'Home A''s new kiosk token is still live');

select * from finish();
rollback;
