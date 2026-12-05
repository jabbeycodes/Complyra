begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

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
  'P0001', 'Upload PDFs totaling 2 MB or less.', 'Reject an upload without a PDF header');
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

select * from finish();
rollback;
