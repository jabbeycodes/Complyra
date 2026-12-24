begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into agencies (id,name,agency_code,state_code,status) values
 ('aa000000-0000-0000-0000-000000000001','Activation test agency','ACTIVATE-MO','MO','active'),
 ('aa000000-0000-0000-0000-000000000002','Other test agency','ACTOTHER-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('bb000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','Program'),
 ('bb000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000002','Other program');
insert into sites (id,agency_id,program_id,name) values
 ('cc000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','bb000000-0000-0000-0000-000000000001','Test site'),
 ('cc000000-0000-0000-0000-000000000002','aa000000-0000-0000-0000-000000000002','bb000000-0000-0000-0000-000000000002','Other site');
insert into auth.users (id,email) values
 ('dd000000-0000-0000-0000-000000000001','test-hr@example.invalid'),
 ('dd000000-0000-0000-0000-000000000002','applicant@activate-mo.complyrer.user'),
 ('dd000000-0000-0000-0000-000000000003','prn.applicant@activate-mo.complyrer.user');
update profiles set home_agency_id='aa000000-0000-0000-0000-000000000001'
where id='dd000000-0000-0000-0000-000000000001';
insert into memberships (agency_id,user_id,role,role_key) values
 ('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000001','hr','hr');
do $$ begin
  perform set_config('request.jwt.claims','{"role":"authenticated","sub":"dd000000-0000-0000-0000-000000000001"}',true);
  perform set_config('testing.intake', candidate_intake_manage('aa000000-0000-0000-0000-000000000001','create',null,
    '{"days":4,"retention_days":30,"fields":{"name":"required","email":"required","position":"required"}}')::text,true);
  perform candidate_intake_public(current_setting('testing.intake')::jsonb->>'token',
    '{"name":"Test Applicant","email":"applicant@example.invalid","position":"Support worker"}');
  perform set_config('testing.hire', jsonb_build_object('username','applicant','roleKey','dsp',
    'siteId','cc000000-0000-0000-0000-000000000001','supervisorId','dd000000-0000-0000-0000-000000000001',
    'employmentType','full_time','startDate',current_date,'shift','Day','days','[1,2,3]'::jsonb,
    'startMinute',480,'endMinute',960)::text,true);
end $$;

select throws_ok($$
  select candidate_intake_manage('aa000000-0000-0000-0000-000000000001','request_documents',
    (current_setting('testing.intake')::jsonb->>'id')::uuid,'{"fields":{"i9_documents":"required"}}')
$$,'P0001','Select documents to request for an open application.','Form I-9 documents are unavailable before hire');

select ok(not has_function_privilege('anon','public.employee_activation_claim(text,uuid)','EXECUTE'),
  'Activation claims require the trusted edge function');
select throws_ok($$
  select employee_provision('dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001',
    'dd000000-0000-0000-0000-000000000002',(current_setting('testing.intake')::jsonb->>'id')::uuid,
    current_setting('testing.hire')::jsonb || '{"roleKey":"administrator"}')
$$, '42501', 'You cannot provision this employee.', 'HR cannot grant the administrator role');
select throws_ok($$
  select employee_provision('dd000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001',
    'dd000000-0000-0000-0000-000000000002',(current_setting('testing.intake')::jsonb->>'id')::uuid,
    current_setting('testing.hire')::jsonb || '{"siteId":"cc000000-0000-0000-0000-000000000002"}')
$$, 'P0001', 'Choose a site in this agency.', 'Reject an assignment across agencies');

do $$ begin
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('testing.activation', employee_provision('dd000000-0000-0000-0000-000000000001',
    'aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002',
    (current_setting('testing.intake')::jsonb->>'id')::uuid,current_setting('testing.hire')::jsonb)::text,true);
end $$;
do $$ begin
  perform set_config('request.jwt.claims','{"role":"authenticated","sub":"dd000000-0000-0000-0000-000000000001"}',true);
  perform set_config('testing.posthire', candidate_intake_manage('aa000000-0000-0000-0000-000000000001',
    'request_documents',(current_setting('testing.intake')::jsonb->>'id')::uuid,
    '{"fields":{"i9_documents":"required"}}')::text,true);
end $$;
select is(candidate_intake_public(current_setting('testing.posthire')::jsonb->>'token',
  '{"i9_documents":"list_b_c","identity_document":"JVBERi0xLjQK","social_security_document":"JVBERi0xLjQK"}')->>'submitted',
  'true','Authorized HR can request the Form I-9 documents after approval');
do $$ begin
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
end $$;
select is(current_setting('testing.activation')::jsonb->>'email','applicant@example.invalid','Reuse the candidate contact address');
select is((select full_name from profiles where id='dd000000-0000-0000-0000-000000000002'),
  'Test Applicant','Reuse the candidate name');
select ok(not exists(select 1 from memberships where user_id='dd000000-0000-0000-0000-000000000002'),
  'Approval alone grants no agency membership');
select ok(exists(select 1 from staff_assignments where user_id='dd000000-0000-0000-0000-000000000002'
  and site_id='cc000000-0000-0000-0000-000000000001'),'Approval stores the house assignment');
select is((select windows from hr_staffing_patterns where staff_id='dd000000-0000-0000-0000-000000000002'),
  '[{"start":"08:00","end":"16:00"}]'::jsonb,'Standing hours use the existing scheduling format');
select is(employee_activation_claim(current_setting('testing.activation')::jsonb->>'token',
  'ee000000-0000-0000-0000-000000000001'),'dd000000-0000-0000-0000-000000000002'::uuid,'Unexpired activation can be claimed');
select ok(employee_activation_claim(current_setting('testing.activation')::jsonb->>'token',
  'ee000000-0000-0000-0000-000000000002') is null,'Concurrent activation cannot take the claim');
select ok(employee_activation_finish('dd000000-0000-0000-0000-000000000002',
  'ee000000-0000-0000-0000-000000000001',true),'Finish activation after the password is installed');
select ok(employee_activation_claim(current_setting('testing.activation')::jsonb->>'token',
  'ee000000-0000-0000-0000-000000000001') is null,'The activated invitation cannot be replayed');
select is(private.employee_onboarding_view('dd000000-0000-0000-0000-000000000002')->>'status','partial',
  'An activated employee without a binder is still partially onboarded');
select is((select label || ':' || satisfied from private.employee_onboarding_items('dd000000-0000-0000-0000-000000000002')
  where key = 'hire_document:i9_documents'), 'Form I-9 documents:true',
  'The I-9 step is met by the employee''s List B + List C documents');

do $$ begin
  perform set_config('request.jwt.claims','{"role":"authenticated","sub":"dd000000-0000-0000-0000-000000000002"}',true);
end $$;
select throws_ok($$
  insert into hr_binders (agency_id,staff_id,sections)
  values ('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002','[]')
$$,'42501','HR initializes the onboarding binder.','Employees cannot replace mandatory work with an empty binder');
do $$ begin
  perform set_config('request.jwt.claims','{"role":"authenticated","sub":"dd000000-0000-0000-0000-000000000001"}',true);
end $$;
insert into hr_binders (agency_id,staff_id,sections) values
 ('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002',
 '[{"items":[{"key":"resume","label":"Résumé","kind":"document","matchKeys":[]}]}]');
-- New agencies seed mandatory starter documents. Satisfy those so the
-- remaining checks are the specific binder item and assigned test document.
insert into hr_document_acks (doc_id, staff_id, signature_name)
select id, 'dd000000-0000-0000-0000-000000000002', 'Test Applicant'
from hr_documents
where agency_id = 'aa000000-0000-0000-0000-000000000001' and active and requires_ack
on conflict (doc_id, staff_id) do nothing;
insert into hr_documents (id,agency_id,title,body,created_by,requires_ack) values
 ('ff000000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','Optional handbook','Read this',
 'dd000000-0000-0000-0000-000000000001',false);
select is(employee_onboarding_assign('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002',
  'document','ff000000-0000-0000-0000-000000000001')->>'remaining','2','Assigned documents add a requirement');
insert into hr_document_acks (doc_id,staff_id,signature_name) values
 ('ff000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002','Test Applicant');
select is(employee_onboarding('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002',
  'exception','binder:resume','Authorized exception for the résumé')->>'status','complete',
  'A signed document and documented authorized exception satisfy the full gate');
select is(employee_onboarding('aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000002',
  'revoke_exception','binder:resume')->>'status','partial','Revoking the exception reopens the requirement');

-- Exercise the review panel's transition before provisioning a second candidate.
do $$ begin
  perform set_config('request.jwt.claims','{"role":"authenticated","sub":"dd000000-0000-0000-0000-000000000001"}',true);
  perform set_config('testing.prn_intake', candidate_intake_manage('aa000000-0000-0000-0000-000000000001',
    'create',null,'{"days":4,"retention_days":30,"fields":{"name":"required","email":"required"}}')::text,true);
  perform candidate_intake_public(current_setting('testing.prn_intake')::jsonb->>'token',
    '{"name":"PRN applicant","email":"prn@example.invalid"}');
  perform candidate_intake_manage('aa000000-0000-0000-0000-000000000001','review',
    (current_setting('testing.prn_intake')::jsonb->>'id')::uuid);
end $$;
select is((select status from private.candidate_applications
  where id=(current_setting('testing.prn_intake')::jsonb->>'id')::uuid),
  'review','Start review puts the application Under Review');

do $$ begin
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform employee_provision('dd000000-0000-0000-0000-000000000001',
    'aa000000-0000-0000-0000-000000000001','dd000000-0000-0000-0000-000000000003',
    (current_setting('testing.prn_intake')::jsonb->>'id')::uuid,
    (current_setting('testing.hire')::jsonb - array['shift','days','startMinute','endMinute'])
      || '{"username":"prn.applicant","employmentType":"prn"}');
end $$;
select is((select status from private.candidate_applications
  where id=(current_setting('testing.prn_intake')::jsonb->>'id')::uuid),
  'hired','Approve and hire succeeds from Under Review');
select is((select employment_type from profiles where id='dd000000-0000-0000-0000-000000000003'),
  'prn','Provisioning records PRN employment');
select ok(exists(select 1 from staff_assignments where user_id='dd000000-0000-0000-0000-000000000003'
  and site_id='cc000000-0000-0000-0000-000000000001'),'PRN hire retains its site assignment');
select ok(not exists(select 1 from hr_staffing_patterns
  where staff_id='dd000000-0000-0000-0000-000000000003'),'PRN hire has no standing pattern');

select * from finish();
rollback;
