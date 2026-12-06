begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(35);

insert into agencies (id, name, agency_code, state_code, status) values
 ('ac000000-0000-0000-0000-000000000001','Candidate intake test agency','INTAKETEST-MO','MO','active'),
 ('ac000000-0000-0000-0000-000000000002','Other test agency','INTAKEOTHER-MO','MO','active');
insert into auth.users (id,email) values
 ('dc000000-0000-0000-0000-000000000001','intake-hr@example.invalid');
insert into memberships (agency_id,user_id,role,role_key) values
 ('ac000000-0000-0000-0000-000000000001','dc000000-0000-0000-0000-000000000001','hr','hr');

set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claims',
    '{"role":"authenticated","sub":"dc000000-0000-0000-0000-000000000001"}', true);
  perform set_config('test.candidate_link',
    candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create',null,
      '{"days":3,"retention_days":30,"fields":{"name":"required","email":"hidden","resume":"required"}}')::text, true);
end $$;

select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000002','list')$$,
  '42501', 'Candidate management is unavailable.', 'HR cannot access another agency');

set local role anon;
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')$$,
  '42501', null, 'An anonymous client cannot use the review API');
select is(candidate_intake_public(current_setting('test.candidate_link')::jsonb->>'token')->>'agency',
  'Candidate intake test agency', 'Public link exposes agency display name');
select throws_ok(
  $$select candidate_intake_public(current_setting('test.candidate_link')::jsonb->>'token',
    '{"name":"Applicant","resume":"bm90IGEgUERG"}')$$,
  'P0001', 'Upload documents as PDF, JPG, or PNG files.', 'Reject an upload without a document header');
select is(candidate_intake_public(current_setting('test.candidate_link')::jsonb->>'token',
  '{"name":"Applicant","email":"discard@example.invalid","resume":"JVBERi0xLjQK"}')->>'submitted',
  'true', 'Accept submission after fixing the rejected upload');
select ok(candidate_intake_public(current_setting('test.candidate_link')::jsonb->>'token') is null,
  'A used intake link cannot be opened again');

set local role authenticated;
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.candidate_link')::jsonb->>'id')::uuid)->'answers',
  '{"name":"Applicant"}'::jsonb, 'Hidden answers are discarded');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','download',
  (current_setting('test.candidate_link')::jsonb->>'id')::uuid,'{"key":"resume"}')->>'base64',
  'JVBERi0xLjQK', 'HR can download the encrypted upload');
do $$ declare application_id uuid := (current_setting('test.candidate_link')::jsonb->>'id')::uuid;
begin
  perform set_config('test.first_followup', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', application_id, '{"fields":{"education_certificate":"required"}}')::text, true);
  perform set_config('test.second_followup', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', application_id, '{"fields":{"education_certificate":"required"}}')::text, true);
end $$;

set local role anon;
select ok(candidate_intake_public(current_setting('test.first_followup')::jsonb->>'token') is null,
  'A replacement request revokes the previous link');
select is(candidate_intake_public(current_setting('test.second_followup')::jsonb->>'token',
  '{"education_certificate":"JVBERi0xLjQK"}')->>'submitted','true','Candidate submits the follow-up upload');

reset role;
select is((select count(*)::integer from private.candidate_applications
  where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid),1,'Follow-up does not duplicate the application');
select is((select status from private.candidate_applications
  where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid),'review','Follow-up returns the application to review');
select is((select count(*)::integer from public.notifications where agency_id = 'ac000000-0000-0000-0000-000000000001'
  and role_key = 'hr' and type = 'candidate.submitted'),2,'Both submissions notify HR');
select ok((select uploads->>'resume' <> 'JVBERi0xLjQK' from private.candidate_applications
  where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid), 'Payload is ciphertext at rest');
do $$ begin
  perform set_config('test.upload_key', (select upload_key_id::text from private.candidate_applications
    where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid), true);
  update private.candidate_intake_links set submitted_at = now() - interval '31 days'
    where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid;
  perform private.sweep_candidate_intake();
end $$;
select ok(not exists (select 1 from private.candidate_applications
  where id = (current_setting('test.candidate_link')::jsonb->>'id')::uuid), 'Retention purges the application');
select ok(not exists (select 1 from vault.secrets where id = current_setting('test.upload_key')::uuid),
  'Retention deletes the encryption key');

set local role authenticated;
do $$ begin
  perform set_config('test.signature_link',
    candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create',null,
      '{"days":3,"retention_days":30,"fields":{"name":"required","declaration":"required","signature":"required"}}')::text, true);
  perform set_config('test.signature_png',
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL1sAAAAASUVORK5CYII=', true);
end $$;
set local role anon;
select throws_ok(
  $$select candidate_intake_public(current_setting('test.signature_link')::jsonb->>'token',
    '{"name":"Applicant","declaration":"accepted"}')$$,
  'P0001', 'Complete every required field and keep entries under 4,000 characters.', 'Require the declaration signature');
select throws_ok(
  $$select candidate_intake_public(current_setting('test.signature_link')::jsonb->>'token',
    '{"name":"Applicant","declaration":"accepted","signature":"Applicant"}')$$,
  'P0001', 'Draw a valid declaration signature.', 'Reject a typed declaration signature');
select is(candidate_intake_public(current_setting('test.signature_link')::jsonb->>'token',
  jsonb_build_object('name','Applicant','declaration','accepted','signature',current_setting('test.signature_png')))->>'submitted',
  'true','Accept the PNG signature captured for an accepted declaration');

-- Intake documents + HR review (20261206090000): JPG/PNG uploads, 10 MB per
-- file, the additional-documents manifest, upload metadata and requests.
set local role authenticated;
do $$ begin
  perform set_config('test.docs_link',
    candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create',null,
      '{"days":3,"retention_days":30,"fields":{"name":"required","email":"optional","resume":"optional","cpr_certificate":"optional","l1ma_certificate":"optional","additional_documents":"optional"}}')::text, true);
  perform set_config('test.jpeg', encode('\xffd8ffe000104a464946'::bytea, 'base64'), true);
  perform set_config('test.png', encode('\x89504e470d0a1a0a0000'::bytea, 'base64'), true);
end $$;

set local role anon;
select throws_ok(
  $$select candidate_intake_public(current_setting('test.docs_link')::jsonb->>'token',
    jsonb_build_object('name','Applicant','cpr_certificate',
      translate(encode(convert_to('%PDF-' || repeat('A', 11534336), 'UTF8'), 'base64'), E'\n', '')))$$,
  'P0001', 'Keep each file at 10 MB or less.', 'An 11 MB single file is rejected');
select throws_ok(
  $$select candidate_intake_public(current_setting('test.docs_link')::jsonb->>'token',
    jsonb_build_object('name','Applicant','resume', encode(convert_to('GIF89a', 'UTF8'), 'base64')))$$,
  'P0001', 'Upload documents as PDF, JPG, or PNG files.', 'A non-document file type is rejected');
select is(candidate_intake_public(current_setting('test.docs_link')::jsonb->>'token',
  jsonb_build_object('name','Document Applicant','email','docs@example.invalid',
    'resume', current_setting('test.jpeg'), 'resume__name', 'Resume.jpg',
    'cpr_certificate', translate(encode(convert_to('%PDF-' || repeat('A', 3145728), 'UTF8'), 'base64'), E'\n', ''),
    'additional_documents', translate(encode(convert_to(jsonb_build_array(
      jsonb_build_object('name','Reference letter.pdf','type','application/pdf','data','JVBERi0xLjQK'),
      jsonb_build_object('name','Badge.png','type','image/png','data',current_setting('test.png')))::text, 'UTF8'), 'base64'), E'\n', '')
  ))->>'submitted', 'true', 'A JPEG upload, a 3 MB PDF and additional documents are accepted');

set local role authenticated;
select is((select r->>'email' from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.docs_link')::jsonb->>'id'), 'docs@example.invalid', 'List rows carry the candidate email');
select is((select r->'documents' from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.docs_link')::jsonb->>'id'),
  '["additional_documents","cpr_certificate","resume"]'::jsonb, 'List rows carry stored document keys for the missing count');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'upload_meta'->'resume',
  '{"contentType":"image/jpeg","fileName":"Resume.jpg"}'::jsonb, 'Upload metadata records the detected type and file name');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'upload_meta'->'additional_documents'->'files',
  '[{"name":"Reference letter.pdf","contentType":"application/pdf","size":9},{"name":"Badge.png","contentType":"image/png","size":10}]'::jsonb,
  'Detail metadata lists each additional document');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'fields'->>'additional_documents',
  'optional', 'Detail returns the link field configuration');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','download',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"additional_documents"}')->'files',
  jsonb_build_array(
    jsonb_build_object('name','Reference letter.pdf','contentType','application/pdf','base64','JVBERi0xLjQK'),
    jsonb_build_object('name','Badge.png','contentType','image/png','base64',current_setting('test.png'))),
  'Additional documents download as individual files');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','download',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"resume"}'),
  jsonb_build_object('base64', current_setting('test.jpeg'), 'contentType', 'image/jpeg', 'fileName', 'Resume.jpg'),
  'A single download returns its content type and file name');

reset role;
select ok(exists (select 1 from public.notifications where type = 'candidate.submitted' and role_key = 'hr'
  and entity_id = current_setting('test.docs_link')::jsonb->>'id'), 'The submission notifies HR as candidate.submitted');

set local role authenticated;
do $$ declare application_id uuid := (current_setting('test.docs_link')::jsonb->>'id')::uuid;
begin
  perform candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', application_id, '{"fields":{"l1ma_certificate":"required"}}');
  perform set_config('test.docs_followup', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', application_id, '{"fields":{"cpi_certificate":"optional","l1ma_certificate":"optional"}}')::text, true);
end $$;
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'requested_documents',
  '{"l1ma_certificate":"optional","cpi_certificate":"optional"}'::jsonb, 'Requested documents persist and merge');

set local role anon;
select is(candidate_intake_public(current_setting('test.docs_followup')::jsonb->>'token',
  jsonb_build_object('cpi_certificate', current_setting('test.png'), 'cpi_certificate__name', 'scans/CPI card.png'))->>'submitted',
  'true', 'Candidate sends a requested certificate as a PNG');

reset role;
select is((select upload_meta - 'additional_documents' from private.candidate_applications
  where id = (current_setting('test.docs_link')::jsonb->>'id')::uuid),
  '{"resume":{"contentType":"image/jpeg","fileName":"Resume.jpg"},"cpr_certificate":{"contentType":"application/pdf","fileName":null},"cpi_certificate":{"contentType":"image/png","fileName":"scansCPI card.png"}}'::jsonb,
  'Follow-up metadata merges and keeps earlier entries');
update agency_roles set permissions = permissions || '{"certificates.manage":false}'
  where agency_id = 'ac000000-0000-0000-0000-000000000001' and template_key = 'hr';

set local role authenticated;
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','download',
    (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"identity_document"}')$$,
  '42501', 'Candidate document unavailable.', 'Identity downloads still need certificates.manage');
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','download',
    (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"i9_list_a"}')$$,
  '42501', 'Candidate document unavailable.', 'List A downloads need certificates.manage');

select * from finish();
rollback;
