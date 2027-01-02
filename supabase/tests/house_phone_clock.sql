-- HOUSE PHONE CLOCK: a per-house switch stops phone (hub) clock in/out for
-- staff whose home house it is. Proves: on by default; when off, a staffer
-- with the remote-punch grant at that house cannot punch, while staff of
-- another house and staff with no house still can; the kiosk path is not
-- touched; D64 ripple (20261218020000): the switch is the grantable
-- permission timeclock.manage_remote_punch — HR + administrator by default —
-- so HR changes any house while a house manager (own house included), a
-- program manager and a DSP are refused; another agency cannot touch it;
-- every change is audited. (Grant / revoke legs: d64_ripple_timeclock.sql.)
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7000000-0000-0000-0000-000000000001','Phone clock agency','PCLK-MO','MO','active'),
 ('a7000000-0000-0000-0000-000000000002','Other agency','PCLO-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','b7000000-0000-0000-0000-000000000001','Home A'),
 ('c7000000-0000-0000-0000-000000000002','a7000000-0000-0000-0000-000000000001','b7000000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7000000-0000-0000-0000-000000000001','pc-dsp-a@example.invalid'),
 ('d7000000-0000-0000-0000-000000000002','pc-dsp-b@example.invalid'),
 ('d7000000-0000-0000-0000-000000000003','pc-hm-a@example.invalid'),
 ('d7000000-0000-0000-0000-000000000004','pc-hm-b@example.invalid'),
 ('d7000000-0000-0000-0000-000000000005','pc-pm@example.invalid'),
 ('d7000000-0000-0000-0000-000000000006','pc-floater@example.invalid'),
 ('d7000000-0000-0000-0000-000000000007','pc-outsider@example.invalid'),
 ('d7000000-0000-0000-0000-000000000008','pc-hr@example.invalid');
update profiles set must_change_password=false where id::text like 'd7000000-%';
update profiles set home_agency_id='a7000000-0000-0000-0000-000000000001'
 where id::text like 'd7000000-%' and id <> 'd7000000-0000-0000-0000-000000000007';
update profiles set home_agency_id='a7000000-0000-0000-0000-000000000002'
 where id='d7000000-0000-0000-0000-000000000007';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','dsp','dsp','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000002','dsp','dsp','c7000000-0000-0000-0000-000000000002'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000003','manager','house_manager','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000004','manager','house_manager','c7000000-0000-0000-0000-000000000002'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000005','manager','program_manager',null),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000006','dsp','dsp',null),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000008','hr','hr',null),
 ('a7000000-0000-0000-0000-000000000002','d7000000-0000-0000-0000-000000000007','administrator','administrator',null);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','hub.remote_punch','d7000000-0000-0000-0000-000000000005'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000002','hub.remote_punch','d7000000-0000-0000-0000-000000000005'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000006','hub.remote_punch','d7000000-0000-0000-0000-000000000005');

select is((select phone_clock_enabled from sites where id='c7000000-0000-0000-0000-000000000001'), true, 'Phone clock-in is on by default');

-- A DSP cannot turn it off; the other house's manager cannot either.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', false)$$, '42501', null, 'A DSP cannot change the switch');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', false)$$, '42501', null, 'Another house''s manager cannot change it');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000007"}',true);
set local role authenticated;
select throws_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', false)$$, '42501', null, 'Another agency cannot change it');
reset role;

-- Home A's manager no longer changes it (D64 ripple); HR turns it off.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', false)$$, '42501', null, 'A house manager no longer changes their own house');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000008"}',true);
set local role authenticated;
select lives_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', false)$$, 'HR turns it off for Home A');
reset role;
select is((select phone_clock_enabled from sites where id='c7000000-0000-0000-0000-000000000001'), false, 'Home A is now off');
select is((select count(*)::int from audit_events where action='site.phone_clock_changed' and target_id='c7000000-0000-0000-0000-000000000001' and actor_id='d7000000-0000-0000-0000-000000000008'), 1, 'The change is audited with who made it');

-- Home A's DSP (with the grant) is refused; Home B's DSP and a no-house DSP are not.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','in','hub','d7000000-0000-0000-0000-000000000001','web')$$, '42501', null, 'Home A staff cannot clock in by phone while it is off');
select is(phone_clock_allowed(), false, 'Home A staff are told phone clock-in is off');
select is(phone_clock_allowed('a7000000-0000-0000-0000-000000000001'), false, 'The check reads the agency the punch is for');
reset role;
-- A timecard reviewer at Home A cannot punch for themselves by phone either,
-- but can still enter a punch for one of their staff.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000003','in','hub','d7000000-0000-0000-0000-000000000003','web')$$, '42501', null, 'A Home A reviewer cannot clock themselves in by phone while it is off');
select lives_ok($$insert into hr_punches(agency_id,site_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','c7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','in','hub','d7000000-0000-0000-0000-000000000003','web')$$, 'The reviewer can still enter a punch for their staff');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000002','in','hub','d7000000-0000-0000-0000-000000000002','web')$$, 'Home B staff still clock in by phone');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000006','in','hub','d7000000-0000-0000-0000-000000000006','web')$$, 'Staff with no home house are not affected');
reset role;

-- A program manager no longer changes it (D64 ripple); HR turns it back on.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
select throws_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', true)$$, '42501', null, 'A program manager no longer changes it by default');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000008"}',true);
set local role authenticated;
select lives_ok($$select set_site_phone_clock('c7000000-0000-0000-0000-000000000001', true)$$, 'HR turns it back on');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok($$insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','in','hub','d7000000-0000-0000-0000-000000000001','web')$$, 'Home A staff clock in by phone again once it is on');
reset role;
select is((select count(*)::int from audit_events where action='site.phone_clock_changed' and target_id='c7000000-0000-0000-0000-000000000001'), 2, 'Both changes are audited');

select * from finish();
rollback;
