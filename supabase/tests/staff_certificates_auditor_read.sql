-- staff_certificates_auditor_read: a current auditor holding audit.read reads
-- the agency's certificate records and the files attached to them, and nothing
-- more: no writes, no unreviewed uploads, no other agency, and no other role
-- gains anything from holding audit.read.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7340000-0000-0000-0000-000000000001','Cert audit agency','CERTAUD-MO','MO','active'),
 ('a7340000-0000-0000-0000-000000000002','Other agency','CERTOTH-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7340000-0000-0000-0000-000000000001','a7340000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7340000-0000-0000-0000-000000000001','a7340000-0000-0000-0000-000000000001','b7340000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d7340000-0000-0000-0000-000000000001','ca-staff-a@example.invalid'),
 ('d7340000-0000-0000-0000-000000000002','ca-staff-b@example.invalid'),
 ('d7340000-0000-0000-0000-000000000003','ca-auditor@example.invalid'),
 ('d7340000-0000-0000-0000-000000000004','ca-auditor-ended@example.invalid'),
 ('d7340000-0000-0000-0000-000000000005','ca-pm@example.invalid'),
 ('d7340000-0000-0000-0000-000000000006','ca-other@example.invalid');
update profiles set home_agency_id='a7340000-0000-0000-0000-000000000001', active=true, must_change_password=false
 where id::text like 'd7340000-%';
update profiles set home_agency_id='a7340000-0000-0000-0000-000000000002'
 where id='d7340000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on) values
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000001','dsp','dsp','c7340000-0000-0000-0000-000000000001',null),
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000002','dsp','dsp','c7340000-0000-0000-0000-000000000001',null),
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000003','auditor','auditor',null,current_date + 30),
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000004','auditor','auditor',null,current_date - 3),
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000005','manager','program_manager',null,null),
 ('a7340000-0000-0000-0000-000000000002','d7340000-0000-0000-0000-000000000006','dsp','dsp',null,null);
select provision_agency_roles('a7340000-0000-0000-0000-000000000001');
select provision_agency_roles('a7340000-0000-0000-0000-000000000002');

insert into storage.objects(bucket_id,name) values
 ('staff-certificates','agency/a7340000-0000-0000-0000-000000000001/certs/one/cpr.pdf'),
 -- Sent by staff, not reviewed: no certificate record points at it.
 ('staff-certificates','agency/a7340000-0000-0000-0000-000000000001/submissions/d7340000-0000-0000-0000-000000000002/x/draft.pdf'),
 ('staff-certificates','agency/a7340000-0000-0000-0000-000000000002/certs/two/cpr.pdf');
insert into staff_certificates(agency_id,user_id,cert_name,issued_on,expires_on,entered_by,storage_path,file_name) values
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000001','CPR & First Aid','2026-01-01','2028-01-01','d7340000-0000-0000-0000-000000000005',
  'agency/a7340000-0000-0000-0000-000000000001/certs/one/cpr.pdf','cpr.pdf'),
 -- A record whose path names another agency's folder must not open that file.
 ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000002','CPR & First Aid','2026-02-01','2028-02-01','d7340000-0000-0000-0000-000000000005',
  'agency/a7340000-0000-0000-0000-000000000002/certs/two/cpr.pdf','cpr.pdf'),
 ('a7340000-0000-0000-0000-000000000002','d7340000-0000-0000-0000-000000000006','CPR & First Aid','2026-02-01','2028-02-01','d7340000-0000-0000-0000-000000000006',null,null);

set local role authenticated;

-- ---------------- current auditor: reads ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7340000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from staff_certificates where agency_id='a7340000-0000-0000-0000-000000000001'),2,
  'An auditor reads every certificate record in the agency they audit');
select is((select count(*)::int from storage.objects where name='agency/a7340000-0000-0000-0000-000000000001/certs/one/cpr.pdf'),1,
  'An auditor opens the file attached to a certificate record');

-- ---------------- current auditor: refusals ----------------
select is((select count(*)::int from staff_certificates where agency_id='a7340000-0000-0000-0000-000000000002'),0,
  'An auditor reads no certificate in another agency');
select is((select count(*)::int from storage.objects where name like 'agency/a7340000-0000-0000-0000-000000000002/%'),0,
  'An auditor opens no file in another agency, even when a record names it');
select is((select count(*)::int from storage.objects where name like '%/submissions/%'),0,
  'An auditor opens no staff upload that was never accepted as a certificate');
select throws_ok($$insert into staff_certificates(agency_id,user_id,cert_name,issued_on,expires_on,entered_by)
  values ('a7340000-0000-0000-0000-000000000001','d7340000-0000-0000-0000-000000000001','Insulin','2026-01-01','2028-01-01','d7340000-0000-0000-0000-000000000003')$$,
  '42501',null,'An auditor cannot add a certificate');
update staff_certificates set expires_on='2030-01-01';
delete from staff_certificates;
select throws_ok($$insert into storage.objects(bucket_id,name)
  values ('staff-certificates','agency/a7340000-0000-0000-0000-000000000001/certs/one/new.pdf')$$,
  '42501',null,'An auditor cannot add a certificate file');
update storage.objects set name = name || '.changed' where bucket_id='staff-certificates';

-- ---------------- ended auditor ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7340000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from staff_certificates),0,'An auditor whose access has ended reads no certificates');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates'),0,
  'An auditor whose access has ended opens no certificate files');

-- ---------------- program manager: holds audit.read, is not an auditor ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7340000-0000-0000-0000-000000000005"}',true);
select ok((select private.has_permission('a7340000-0000-0000-0000-000000000001','audit.read')),
  'Control: a program manager holds audit.read');
select is((select count(*)::int from staff_certificates),0,'audit.read alone opens no certificates to a program manager');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates'),0,
  'audit.read alone opens no certificate files to a program manager');

-- ---------------- staff member ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7340000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from staff_certificates),1,'A staff member still reads only their own certificates');

-- ---------------- auditor whose audit.read was removed ----------------
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from staff_certificates
  where agency_id::text like 'a7340000-%' and expires_on in ('2028-01-01','2028-02-01')),3,
  'The auditor''s update and delete changed no certificate record');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates' and name like '%.changed'),0,
  'The auditor''s update changed no certificate file');
update agency_roles set permissions = permissions || '{"audit.read":false}'::jsonb
 where agency_id='a7340000-0000-0000-0000-000000000001' and template_key='auditor';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7340000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from staff_certificates),0,'An auditor without audit.read reads no certificates');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates'),0,
  'An auditor without audit.read opens no certificate files');

select * from finish();
rollback;
