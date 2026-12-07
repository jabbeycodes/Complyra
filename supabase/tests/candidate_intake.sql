begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(75);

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
  'P0001', 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.', 'Reject an upload without a document header');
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
  'P0001', 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.', 'A non-document file type is rejected');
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
-- Research amendments: Form I-9 employee choice, HEIC uploads, preview action.
select is(private.candidate_upload_type('\x00000018667479706865696300000000'::bytea), 'image/heic',
  'HEIC is recognized by its ftyp box and brand');
select ok(private.candidate_upload_type('\x000000186674797069736f6d00000000'::bytea) is null,
  'An MP4 (ftyp isom) is not accepted as HEIC');
update private.candidate_applications set status = 'hired'
  where id = (current_setting('test.docs_link')::jsonb->>'id')::uuid;
do $$ begin
  perform set_config('test.heic', encode('\x00000018667479706865696300000000'::bytea, 'base64'), true);
end $$;

set local role authenticated;
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','request_documents',
    (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"fields":{"social_security_document":"required"}}')$$,
  'P0001', 'Select documents to request for an open application.', 'HR cannot request a Social Security document by name');
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','request_documents',
    (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"fields":{"identity_document":"required"}}')$$,
  'P0001', 'Select documents to request for an open application.', 'HR cannot request an identity document by name');
do $$ begin
  perform set_config('test.i9_followup', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', (current_setting('test.docs_link')::jsonb->>'id')::uuid,
    '{"fields":{"i9_documents":"required","drivers_license":"optional"}}')::text, true);
end $$;
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'requested_documents'->>'i9_documents',
  'required', 'HR requests the Form I-9 documents step');

set local role anon;
select throws_ok(
  $$select candidate_intake_public(current_setting('test.i9_followup')::jsonb->>'token',
    jsonb_build_object('i9_documents','list_b_c','identity_document',current_setting('test.png')))$$,
  'P0001', 'Provide either one List A document, or one List B and one List C document.',
  'A List B document alone does not complete the I-9 step');
select throws_ok(
  $$select candidate_intake_public(current_setting('test.i9_followup')::jsonb->>'token',
    jsonb_build_object('i9_documents','passport','i9_list_a',current_setting('test.png')))$$,
  'P0001', 'Enter valid field values.', 'The I-9 choice must be List A or List B + List C');
select throws_ok(
  $$select candidate_intake_public(current_setting('test.i9_followup')::jsonb->>'token',
    jsonb_build_object('i9_documents','list_b_c','identity_document',current_setting('test.png'),
      'social_security_document', encode(convert_to('GIF89a', 'UTF8'), 'base64')))$$,
  'P0001', 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.',
  'I-9 uploads keep the per-file type check');
select is(candidate_intake_public(current_setting('test.i9_followup')::jsonb->>'token',
  jsonb_build_object('i9_documents','list_a','i9_list_a',current_setting('test.heic'),'i9_list_a__name','passport.heic'))->>'submitted',
  'true', 'A List A document alone, sent as HEIC, completes the I-9 step');

set local role authenticated;
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'answers'->>'i9_documents',
  'list_a', 'The employee''s I-9 choice is recorded');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid)->'upload_meta'->'i9_list_a',
  '{"contentType":"image/heic","fileName":"passport.heic"}'::jsonb, 'HEIC metadata is recorded');
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','preview',
  (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"i9_list_a"}'),
  jsonb_build_object('base64', current_setting('test.heic'), 'contentType', 'image/heic', 'fileName', 'passport.heic'),
  'Preview returns the same document as download');

reset role;
select ok(exists (select 1 from public.audit_events where action = 'candidate.preview'
  and target_id = (current_setting('test.docs_link')::jsonb->>'id')::uuid), 'Previews are audit-logged as candidate.preview');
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
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','preview',
    (current_setting('test.docs_link')::jsonb->>'id')::uuid,'{"key":"i9_list_a"}')$$,
  '42501', 'Candidate document unavailable.', 'Previews of identity documents need certificates.manage');

-- Post-interview candidate records (20261206100000): the record comes first,
-- the link is issued per candidate, and the packet lands on that record.
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create_candidate',null,
    '{"name":"Dana Reyes","email":"not-an-email","days":5,"retention_days":30,"fields":{"name":"required"}}')$$,
  'P0001', 'Enter a valid email address.', 'A candidate record needs a valid email');
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create_candidate',null,
    '{"name":"Dana Reyes","email":"dana@example.invalid","days":5,"retention_days":30,"fields":{"name":"required","i9_documents":"required"}}')$$,
  'P0001', 'Check field configuration, signature settings, and expiration.', 'The pre-hire packet cannot carry the I-9 step');
do $$ begin
  perform set_config('test.record', candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create_candidate',null,
    '{"name":"Dana Reyes","email":"dana@example.invalid","position":"Direct Support Professional","days":5,"retention_days":30,"fields":{"name":"required","email":"required","position":"required","resume":"optional"}}')::text, true);
end $$;
select ok((current_setting('test.record')::jsonb->>'token') is null, 'Adding a candidate issues no link');
select is((select r->>'pipeline' || '|' || (r->>'candidate_name') || '|' || (r->>'invited_email')
  from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.record')::jsonb->>'id'), 'interview_passed|Dana Reyes|dana@example.invalid',
  'A new record lists as interview passed with the invited identity');
do $$ begin
  perform set_config('test.record_link', candidate_intake_manage('ac000000-0000-0000-0000-000000000001','issue_link',
    (current_setting('test.record')::jsonb->>'id')::uuid)::text, true);
end $$;
select ok((current_setting('test.record_link')::jsonb->>'token') ~ '^[0-9a-f]{64}$', 'Issuing returns the token once');
select is((select r->>'pipeline' from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.record')::jsonb->>'id'), 'link_sent', 'An issued record lists as link sent');
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','issue_link',
    (current_setting('test.record')::jsonb->>'id')::uuid)$$,
  'P0001', 'This candidate already has a live link. Revoke it before sending a new one.', 'A live link is not silently replaced');

set local role anon;
select is(candidate_intake_public(current_setting('test.record_link')::jsonb->>'token')->>'invitedName', 'Dana Reyes',
  'The invited link carries the candidate name');

set local role authenticated;
select ok((select r->>'pipeline' = 'packet_in_progress' and r->>'opened_at' is not null
  from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.record')::jsonb->>'id'), 'The first open marks the packet in progress');

set local role anon;
select is(candidate_intake_public(current_setting('test.record_link')::jsonb->>'token',
  '{"name":"Someone Else","email":"other@example.invalid","position":"Administrator","resume":"JVBERi0xLjQK"}')->>'submitted',
  'true', 'The invited candidate submits the packet');

set local role authenticated;
select is(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','detail',
  (current_setting('test.record')::jsonb->>'id')::uuid)->'answers',
  '{"name":"Dana Reyes","email":"dana@example.invalid","position":"Direct Support Professional"}'::jsonb,
  'The submission stores the invited identity, not the overriding answers');
select is((select (r->>'status') || '|' || coalesce(r->>'pipeline', 'none')
  from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.record')::jsonb->>'id'), 'submitted|none',
  'Once submitted, the application status governs the record');
select throws_ok(
  $$select candidate_intake_manage('ac000000-0000-0000-0000-000000000001','issue_link',
    (current_setting('test.record')::jsonb->>'id')::uuid)$$,
  'P0001', 'A link is unavailable for this record.', 'A submitted record cannot get a new link');

reset role;
select is((select count(*)::integer from private.candidate_applications
  where id = (current_setting('test.record')::jsonb->>'id')::uuid), 1, 'The packet lands on the existing record');
select ok(exists (select 1 from public.audit_events where action = 'candidate.issue_link'
  and target_id = (current_setting('test.record')::jsonb->>'id')::uuid)
  and exists (select 1 from public.audit_events where action = 'candidate.create_candidate'
  and target_id = (current_setting('test.record')::jsonb->>'id')::uuid), 'Adding and issuing are audit-logged');

set local role authenticated;
do $$ declare record_id uuid;
begin
  record_id := (candidate_intake_manage('ac000000-0000-0000-0000-000000000001','create_candidate',null,
    '{"name":"Sam Ortiz","email":"sam@example.invalid","days":5,"retention_days":30,"fields":{"name":"required"}}')->>'id')::uuid;
  perform set_config('test.record2', record_id::text, true);
  perform set_config('test.record2_first', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'issue_link', record_id)->>'token', true);
  perform candidate_intake_manage('ac000000-0000-0000-0000-000000000001', 'revoke', record_id);
  perform set_config('test.record2_second', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'issue_link', record_id)->>'token', true);
end $$;

set local role anon;
select ok(candidate_intake_public(current_setting('test.record2_first')) is null, 'Reissuing after revoke kills the first token');
select is(candidate_intake_public(current_setting('test.record2_second'))->>'invitedName', 'Sam Ortiz',
  'The reissued token opens the packet');

reset role;
update private.candidate_intake_links set expires_at = now() - interval '1 minute'
  where id = current_setting('test.record2')::uuid;

set local role anon;
select ok(candidate_intake_public(current_setting('test.record2_second')) is null, 'An expired link reads as null');

set local role authenticated;
do $$ begin
  perform set_config('test.record2_third', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'issue_link', current_setting('test.record2')::uuid)->>'token', true);
end $$;
select is((select r->>'pipeline' from jsonb_array_elements(candidate_intake_manage('ac000000-0000-0000-0000-000000000001','list')) r
  where r->>'id' = current_setting('test.record2')), 'link_sent', 'Reissuing an expired link starts over at link sent');

set local role anon;
select ok(candidate_intake_public(current_setting('test.record2_third')) is not null, 'The link reissued after expiry opens');

-- T13: the hiring document-request link names the candidate the way the
-- packet link does, and dead links read as null (the client's dead-end page).
reset role;
update private.candidate_applications set status = 'hired'
  where id = (current_setting('test.record')::jsonb->>'id')::uuid;

set local role authenticated;
do $$ begin
  perform set_config('test.hire_request_first', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', (current_setting('test.record')::jsonb->>'id')::uuid,
    '{"fields":{"resume":"required"}}')->>'token', true);
  perform set_config('test.hire_request', candidate_intake_manage('ac000000-0000-0000-0000-000000000001',
    'request_documents', (current_setting('test.record')::jsonb->>'id')::uuid,
    '{"fields":{"resume":"required"}}')->>'token', true);
end $$;

set local role anon;
select is(candidate_intake_public(current_setting('test.hire_request'))->>'candidateName', 'Dana Reyes',
  'A hiring document-request link names the candidate');
select ok((candidate_intake_public(current_setting('test.hire_request'))->>'followUp')::boolean
  and not (candidate_intake_public(current_setting('test.hire_request')) ? 'invitedName'),
  'The document-request payload is a follow-up and locks no identity fields');
select ok(candidate_intake_public(current_setting('test.hire_request_first')) is null,
  'A superseded (revoked) document-request link reads as null');

reset role;
update private.candidate_applications set answers = answers - 'name'
  where id = (current_setting('test.record')::jsonb->>'id')::uuid;
set local role anon;
select is(candidate_intake_public(current_setting('test.hire_request'))->>'candidateName', 'Dana Reyes',
  'Without a submitted name the recorded candidate name is used');

reset role;
update private.candidate_intake_links set expires_at = now() - interval '1 minute'
  where token_hash = extensions.digest(current_setting('test.hire_request'), 'sha256');
set local role anon;
select ok(candidate_intake_public(current_setting('test.hire_request')) is null,
  'An expired document-request link reads as null');
select ok(candidate_intake_public('not-a-token') is null and candidate_intake_public(left(current_setting('test.hire_request'), 51)) is null,
  'A malformed or truncated token reads as null');

select * from finish();
rollback;
