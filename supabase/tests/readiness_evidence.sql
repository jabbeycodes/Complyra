-- readiness_evidence: the caller needs audit.read; each source says whether
-- it was permitted; a site-bound viewer sees only staff of their homes;
-- another agency sees nothing; only mapped, initialed records are returned.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7700000-0000-0000-0000-000000000001','Readiness agency','READY-MO','MO','active'),
 ('a7700000-0000-0000-0000-000000000002','Other agency','READYB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7700000-0000-0000-0000-000000000001','a7700000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7700000-0000-0000-0000-000000000001','a7700000-0000-0000-0000-000000000001','b7700000-0000-0000-0000-000000000001','Home A'),
 ('c7700000-0000-0000-0000-000000000002','a7700000-0000-0000-0000-000000000001','b7700000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7700000-0000-0000-0000-000000000001','re-dspa@example.invalid'),
 ('d7700000-0000-0000-0000-000000000002','re-dspb@example.invalid'),
 ('d7700000-0000-0000-0000-000000000003','re-hma@example.invalid'),
 ('d7700000-0000-0000-0000-000000000004','re-admin@example.invalid'),
 ('d7700000-0000-0000-0000-000000000005','re-auditor@example.invalid'),
 ('d7700000-0000-0000-0000-000000000006','re-outsider@example.invalid'),
 ('d7700000-0000-0000-0000-000000000007','re-pm@example.invalid');
update profiles set home_agency_id='a7700000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd7700000-%';
update profiles set home_agency_id='a7700000-0000-0000-0000-000000000002' where id='d7700000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000001','dsp','dsp','c7700000-0000-0000-0000-000000000001'),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000002','dsp','dsp','c7700000-0000-0000-0000-000000000002'),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000003','manager','house_manager','c7700000-0000-0000-0000-000000000001'),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000005','auditor','auditor',null),
 ('a7700000-0000-0000-0000-000000000002','d7700000-0000-0000-0000-000000000006','administrator','administrator',null),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000007','manager','program_manager',null);
select provision_agency_roles('a7700000-0000-0000-0000-000000000001');
select provision_agency_roles('a7700000-0000-0000-0000-000000000002');
update agency_roles set permissions = permissions || '{"audit.read":true,"hr.view_staff":true,"individuals.view":true}'::jsonb
 where agency_id='a7700000-0000-0000-0000-000000000001' and template_key in ('administrator','house_manager');
update agency_roles set permissions = permissions || '{"audit.read":true,"hr.view_staff":false,"certificates.manage":false}'::jsonb
 where agency_id='a7700000-0000-0000-0000-000000000001' and template_key in ('program_manager');
update agency_roles set permissions = permissions || '{"audit.read":true}'::jsonb
 where template_key in ('auditor','administrator') and agency_id::text like 'a7700000-%';

insert into hr_readiness_requirements(agency_id,key,label,kind,due_every_days,dmh_requirement_id,dmh_record_keys) values
 ('a7700000-0000-0000-0000-000000000001','cpr','CPR','certificate',730,'first-aid-cpr-biennial','{"CPR"}'),
 ('a7700000-0000-0000-0000-000000000001','chk-5-13','Abuse','training',365,'abuse-neglect-training-annual','{}');
insert into hr_readiness_requirements(agency_id,key,label,kind) values
 ('a7700000-0000-0000-0000-000000000001','tb','TB','certificate');
insert into staff_certificates(agency_id,user_id,cert_name,issued_on,expires_on,entered_by) values
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000001','cpr','2026-01-01','2028-01-01','d7700000-0000-0000-0000-000000000004'),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000002','CPR','2026-01-01','2028-01-01','d7700000-0000-0000-0000-000000000004'),
 ('a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000001','TB','2026-01-01','2028-01-01','d7700000-0000-0000-0000-000000000004');
insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('f7700000-0000-0000-0000-000000000001','a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000001','chk-5-13','c7700000-0000-0000-0000-000000000001','checklist','pending'),
 ('f7700000-0000-0000-0000-000000000002','a7700000-0000-0000-0000-000000000001','d7700000-0000-0000-0000-000000000002','chk-5-13','c7700000-0000-0000-0000-000000000002','checklist','pending');
insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name,signoff_version) values
 ('a7700000-0000-0000-0000-000000000001','f7700000-0000-0000-0000-000000000001','DA','2026-06-01','HM',1),
 ('a7700000-0000-0000-0000-000000000001','f7700000-0000-0000-0000-000000000002','DB','2026-06-01','HM',1);
-- Only DSP A's line carries the owner's initials.
insert into signature_events(document_type,document_id,field_name,kind,signer_user_id,document_hash,consent_version,agency_id) values
 ('training_checklist','staff:d7700000-0000-0000-0000-000000000001:c7700000-0000-0000-0000-000000000001','line:f7700000-0000-0000-0000-000000000001:v1','initials','d7700000-0000-0000-0000-000000000001',repeat('a',64),'v1','a7700000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7700000-0000-0000-0000-000000000001','a7700000-0000-0000-0000-000000000001','c7700000-0000-0000-0000-000000000001','Person One','1980-01-01'),
 ('e7700000-0000-0000-0000-000000000002','a7700000-0000-0000-0000-000000000001','c7700000-0000-0000-0000-000000000002','Person Two','1980-01-01');

create temporary table probe(r jsonb) on commit drop;
grant all on probe to authenticated;

-- Administrator: whole agency.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
insert into probe select readiness_evidence('a7700000-0000-0000-0000-000000000001');
select is((select r->'certificates'->>'state' from probe), 'ok', 'admin may read certificates');
select is((select jsonb_array_length(r->'certificates'->'records') from probe), 2, 'only mapped certificates are returned, matching names ignoring case');
select is((select jsonb_array_length(r->'trainings'->'records') from probe), 1, 'only initialed training lines are returned');
select is((select jsonb_array_length(r->'requirements') from probe), 2, 'only mapped requirements are returned');
select is((select count(*)::int from probe, jsonb_array_elements(r->'staff') s where s->>'role_key'='auditor'), 0, 'auditors are not staff');
select is((select jsonb_array_length(r->'staff') from probe), 5, 'admin sees every staff member');
delete from probe;
reset role;

-- House manager of Home A.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
insert into probe select readiness_evidence('a7700000-0000-0000-0000-000000000001');
select is((select count(*)::int from probe, jsonb_array_elements(r->'staff') s where s->>'user_id'='d7700000-0000-0000-0000-000000000001'), 1, 'HM sees Home A staff');
select is((select count(*)::int from probe, jsonb_array_elements(r->'staff') s where s->>'user_id'='d7700000-0000-0000-0000-000000000002'), 0, 'HM does not see Home B staff');
select is((select jsonb_array_length(r->'certificates'->'records') from probe), 1, 'HM gets only Home A certificates');
delete from probe;
reset role;

-- Program manager without hr.view_staff: certificates denied, training allowed.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000007"}',true);
set local role authenticated;
insert into probe select readiness_evidence('a7700000-0000-0000-0000-000000000001');
select is((select r->'certificates'->>'state' from probe), 'not_permitted', 'PM without the permission: certificates not permitted');
select is((select jsonb_array_length(r->'certificates'->'records') from probe), 0, 'a denied source carries no records');
select is((select r->'trainings'->>'state' from probe), 'ok', 'PM reads training');
delete from probe;
reset role;

-- Auditor reads both.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000005"}',true);
set local role authenticated;
insert into probe select readiness_evidence('a7700000-0000-0000-0000-000000000001');
select is((select r->'certificates'->>'state' from probe), 'ok', 'auditor reads certificates');
select is((select r->'trainings'->>'state' from probe), 'ok', 'auditor reads training');
delete from probe;
reset role;

-- DSP has no audit.read.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok($$select readiness_evidence('a7700000-0000-0000-0000-000000000001')$$, '42501', null, 'a DSP is refused');
reset role;

-- Another agency's administrator.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7700000-0000-0000-0000-000000000006"}',true);
set local role authenticated;
select throws_ok($$select readiness_evidence('a7700000-0000-0000-0000-000000000001')$$, '42501', null, 'another agency is refused');
insert into probe select readiness_evidence('a7700000-0000-0000-0000-000000000002');
select is((select jsonb_array_length(r->'certificates'->'records') from probe), 0, 'their own read carries none of the first agency''s records');
reset role;

select ok(not has_function_privilege('anon','public.readiness_evidence(uuid)','execute'), 'anon cannot call it');

-- Settings.
select is((select platform_default from rule_definitions where key='audit.readiness_coverage_percent'), '75'::jsonb, 'coverage default is 75');
select is((select platform_default from rule_definitions where key='audit.missing_staff_records'), '"not_evaluated"'::jsonb, 'missing records default to not evaluated');
select is((select min_value from rule_definitions where key='audit.readiness_coverage_percent')::int, 50, 'coverage cannot go below 50');

select * from finish();
rollback;
