-- staff_certificates_self_read (HR P0 / H-19): a staff member reads the
-- certificate records HR entered for them — same rows, same values — but
-- never a colleague's, and cannot write their own. HR keeps full read.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7710000-0000-0000-0000-000000000001','Cert self agency','CERTSELF-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7710000-0000-0000-0000-000000000001','a7710000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7710000-0000-0000-0000-000000000001','a7710000-0000-0000-0000-000000000001','b7710000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d7710000-0000-0000-0000-000000000001','cs-staff-a@example.invalid'),
 ('d7710000-0000-0000-0000-000000000002','cs-staff-b@example.invalid'),
 ('d7710000-0000-0000-0000-000000000003','cs-hr@example.invalid');
update profiles set home_agency_id='a7710000-0000-0000-0000-000000000001', active=true, must_change_password=false
 where id::text like 'd7710000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000001','dsp','dsp','c7710000-0000-0000-0000-000000000001'),
 ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000002','dsp','dsp','c7710000-0000-0000-0000-000000000001'),
 ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000003','hr','hr',null);
select provision_agency_roles('a7710000-0000-0000-0000-000000000001');

-- HR-entered records (service role stands in for the HR write path).
insert into staff_certificates(agency_id,user_id,cert_name,issued_on,expires_on,entered_by) values
 ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000001','CPR & First Aid','2026-01-01','2028-01-01','d7710000-0000-0000-0000-000000000003'),
 ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000002','CPR & First Aid','2026-02-01','2028-02-01','d7710000-0000-0000-0000-000000000003');

set local role authenticated;

-- ---------------- staff member A (self) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7710000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from staff_certificates where user_id='d7710000-0000-0000-0000-000000000001'),1,
  'A staff member reads the certificate record HR entered for them');
select is((select expires_on::text from staff_certificates where user_id='d7710000-0000-0000-0000-000000000001'),'2028-01-01',
  'The self-view reads the same values HR entered');
select is((select count(*)::int from staff_certificates where user_id='d7710000-0000-0000-0000-000000000002'),0,
  'A staff member cannot read a colleague''s certificates');
select is((select count(*)::int from staff_certificates),1,
  'A staff member sees exactly one certificate row: their own');
select throws_ok($$insert into staff_certificates(agency_id,user_id,cert_name,issued_on,expires_on,entered_by)
  values ('a7710000-0000-0000-0000-000000000001','d7710000-0000-0000-0000-000000000001','Insulin','2026-01-01','2028-01-01','d7710000-0000-0000-0000-000000000001')$$,
  '42501',null,'Self-read does not grant self-write');
update staff_certificates set expires_on='2030-01-01' where user_id='d7710000-0000-0000-0000-000000000001';
select is((select expires_on::text from staff_certificates where user_id='d7710000-0000-0000-0000-000000000001'),'2028-01-01',
  'A staff member cannot edit their own certificate record');

-- ---------------- HR ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7710000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from staff_certificates where agency_id='a7710000-0000-0000-0000-000000000001'),2,
  'HR still reads every certificate in the agency');

select * from finish();
rollback;
