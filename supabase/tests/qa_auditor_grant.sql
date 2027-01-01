-- QA AUDITOR GRANT (20261208160000_qa_auditor_grant.sql). Proves, reading
-- rows back: an administrator grants qa.audit to a program manager and the
-- database then honours it; a program manager cannot grant it to
-- themselves (even holding hub.manage_pay_settings); a house manager is not
-- eligible; a revoke removes the permission, keeps the row, and cannot be
-- undone; remote-punch grants keep working for pay-settings holders.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('aa0a0000-0000-0000-0000-000000000001','QA grant agency','QAG1-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('ba0a0000-0000-0000-0000-000000000001','aa0a0000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('ca0a0000-0000-0000-0000-000000000001','aa0a0000-0000-0000-0000-000000000001','ba0a0000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('da0a0000-0000-0000-0000-000000000001','qag-admin@example.invalid'),
 ('da0a0000-0000-0000-0000-000000000002','qag-pm@example.invalid'),
 ('da0a0000-0000-0000-0000-000000000003','qag-hm@example.invalid'),
 ('da0a0000-0000-0000-0000-000000000004','qag-dsp@example.invalid');
update profiles set must_change_password=false, home_agency_id='aa0a0000-0000-0000-0000-000000000001'
 where id::text like 'da0a0000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000003','manager','house_manager','ca0a0000-0000-0000-0000-000000000001'),
 ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000004','dsp','dsp','ca0a0000-0000-0000-0000-000000000001');
-- D64 (20261217140000): pay settings are no longer a PM default; this PM
-- holds them through a per-person grant from the administrator, which
-- private.has_permission honours.
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000002','hub.manage_pay_settings','da0a0000-0000-0000-0000-000000000001');

-- 1. Before any grant, the program manager does not hold qa.audit.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is(private.has_permission('aa0a0000-0000-0000-0000-000000000001','qa.audit'), false,
  'A program manager does not conduct QA audits by default');
-- 2. The program manager cannot grant it to themselves.
select throws_ok(
  $$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
    values ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000002','qa.audit','da0a0000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A program manager cannot grant themselves QA auditing');
-- 3. …but can still grant remote punching (pay-settings holder).
select lives_ok(
  $$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
    values ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000004','hub.remote_punch','da0a0000-0000-0000-0000-000000000002')$$,
  'Remote-punch grants keep working for pay-settings holders');
-- 3b. …and cannot use that pay-settings path for any other key.
select throws_ok(
  $$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
    values ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000003','isp.configure','da0a0000-0000-0000-0000-000000000002')$$,
  '42501', null, 'The pay-settings path writes remote-punch grants only');
reset role;

-- 5. The administrator grants QA auditing to the program manager.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_staff_permission_grants(id,agency_id,staff_id,permission_key,granted_by)
    values ('ea0a0000-0000-0000-0000-000000000001','aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000002','qa.audit','da0a0000-0000-0000-0000-000000000001')$$,
  'An administrator grants QA auditing to a program manager');
-- 6. The grant must be recorded as the administrator's own.
select throws_ok(
  $$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
    values ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000002','qa.audit','da0a0000-0000-0000-0000-000000000003')$$,
  'P0001', null, 'A grant cannot be recorded as someone else''s');
-- 7. A house manager is not eligible.
select throws_ok(
  $$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
    values ('aa0a0000-0000-0000-0000-000000000001','da0a0000-0000-0000-0000-000000000003','qa.audit','da0a0000-0000-0000-0000-000000000001')$$,
  'P0001', 'QA auditing can be granted to program managers, whose access already covers every house.',
  'A house manager cannot be made a QA auditor');
select is((select count(*)::int from hr_staff_permission_grants where permission_key='qa.audit'), 1,
  'The administrator reads the one QA auditor grant');
reset role;

-- 8. The database now honours the grant for the program manager.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is(private.has_permission('aa0a0000-0000-0000-0000-000000000001','qa.audit'), true,
  'With the grant, the program manager conducts QA audits');
select is(private.has_permission('aa0a0000-0000-0000-0000-000000000001','roles.manage'), false,
  'The grant widens nothing else');
select is((select count(*)::int from hr_staff_permission_grants where permission_key='qa.audit'), 1,
  'The program manager sees their own grant (and only theirs)');
reset role;

-- 9. The administrator revokes it; the row stays with who and when.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
update hr_staff_permission_grants
   set revoked_at = now(), revoked_by = 'da0a0000-0000-0000-0000-000000000001'
 where id = 'ea0a0000-0000-0000-0000-000000000001';
select throws_ok(
  $$update hr_staff_permission_grants set revoked_at = null, revoked_by = null
    where id = 'ea0a0000-0000-0000-0000-000000000001'$$,
  'P0001', null, 'A revoke cannot be undone');
reset role;
select is((select revoked_by from hr_staff_permission_grants where id='ea0a0000-0000-0000-0000-000000000001'),
  'da0a0000-0000-0000-0000-000000000001'::uuid, 'Read back: the revoke records who revoked it');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select is(private.has_permission('aa0a0000-0000-0000-0000-000000000001','qa.audit'), false,
  'After the revoke, the program manager no longer conducts QA audits');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"da0a0000-0000-0000-0000-000000000003"}',true);
select is(private.has_permission('aa0a0000-0000-0000-0000-000000000001','qa.audit'), false,
  'A house manager without a grant does not conduct QA audits');

select * from finish();
rollback;
