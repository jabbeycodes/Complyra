-- T569 / T598: a document request link HR can see and send again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

insert into agencies (id, name, agency_code, state_code, status) values
 ('ad100000-0000-0000-0000-000000000001','Document request test agency','DOCREQTEST-MO','MO','active'),
 ('ad100000-0000-0000-0000-000000000002','Other document request agency','DOCREQOTHER-MO','MO','active');
insert into auth.users (id,email) values
 ('dd100000-0000-0000-0000-000000000001','docreq-hr@example.invalid');
insert into memberships (agency_id,user_id,role,role_key) values
 ('ad100000-0000-0000-0000-000000000001','dd100000-0000-0000-0000-000000000001','hr','hr');

set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claims',
    '{"role":"authenticated","sub":"dd100000-0000-0000-0000-000000000001"}', true);
  perform set_config('test.app_link',
    candidate_intake_manage('ad100000-0000-0000-0000-000000000001','create',null,
      '{"days":3,"retention_days":30,"fields":{"name":"required","resume":"required"}}')::text, true);
end $$;

set local role anon;
select is(candidate_intake_public(current_setting('test.app_link')::jsonb->>'token',
  '{"name":"Test Applicant","resume":"JVBERi0xLjQK"}')->>'submitted', 'true', 'The application is submitted');

set local role authenticated;
-- request_documents answers with the application's id and the new token; the
-- request row itself is the application's one live follow-up link.
do $$ begin
  perform set_config('test.request_link', candidate_intake_manage('ad100000-0000-0000-0000-000000000001',
    'request_documents', (current_setting('test.app_link')::jsonb->>'id')::uuid,
    '{"fields":{"education_certificate":"required"}}')::text, true);
end $$;
reset role;
do $$ begin
  perform set_config('test.request', (select jsonb_build_object('id', l.id,
      'token', current_setting('test.request_link')::jsonb->>'token')::text
    from private.candidate_intake_links l
    where l.application_id = (current_setting('test.app_link')::jsonb->>'id')::uuid
      and l.submitted_at is null and l.revoked_at is null), true);
end $$;
set local role authenticated;
do $$ begin
  perform set_config('test.request_row', (select r::text from jsonb_array_elements(
    candidate_intake_manage('ad100000-0000-0000-0000-000000000001','list')) r
    where r->>'id' = current_setting('test.request')::jsonb->>'id'), true);
end $$;

select is(current_setting('test.request_row')::jsonb->>'candidate_name', 'Test Applicant',
  'A document request row names the person it was sent to');
select is(current_setting('test.request_row')::jsonb->>'application_id',
  current_setting('test.app_link')::jsonb->>'id', 'A document request row names its application');
select is(current_setting('test.request_row')::jsonb->'request_fields', '{"education_certificate":"required"}'::jsonb,
  'A document request row lists what it asks for');
select ok(current_setting('test.request_row')::jsonb->>'issued_at' is not null, 'A document request row has an issue time');
select ok(current_setting('test.request_row')::jsonb->>'follow_up' = 'true', 'A document request row is a follow-up');

do $$ begin
  perform set_config('test.resent', candidate_intake_manage('ad100000-0000-0000-0000-000000000001',
    'resend_request', (current_setting('test.request')::jsonb->>'id')::uuid)::text, true);
end $$;
select is(current_setting('test.resent')::jsonb->>'id', current_setting('test.request')::jsonb->>'id',
  'Sending again keeps the same request');
select ok(exists (select 1 from public.audit_events where action = 'candidate.resend_request'
  and target_id = (current_setting('test.app_link')::jsonb->>'id')::uuid
  and detail like 'Document request link sent again to Test Applicant%'), 'Sending again is audit-logged by name');

select throws_ok(
  $$select candidate_intake_manage('ad100000-0000-0000-0000-000000000002','resend_request',
    (current_setting('test.request')::jsonb->>'id')::uuid)$$,
  '42501', 'Candidate management is unavailable.', 'HR cannot resend another agency''s request');
select throws_ok(
  $$select candidate_intake_manage('ad100000-0000-0000-0000-000000000001','resend_request',
    (current_setting('test.app_link')::jsonb->>'id')::uuid)$$,
  'P0001', 'Only an unanswered document request can be sent again.', 'An application link is not a document request');

set local role anon;
select ok(candidate_intake_public(current_setting('test.request')::jsonb->>'token') is null,
  'The old request token stops working once a new one is sent');
select is(candidate_intake_public(current_setting('test.resent')::jsonb->>'token')->>'followUp', 'true',
  'The new request token opens the document request');
select is(candidate_intake_public(current_setting('test.resent')::jsonb->>'token',
  '{"education_certificate":"JVBERi0xLjQK"}')->>'submitted', 'true', 'The person sends the document on the new link');

set local role authenticated;
select throws_ok(
  $$select candidate_intake_manage('ad100000-0000-0000-0000-000000000001','resend_request',
    (current_setting('test.request')::jsonb->>'id')::uuid)$$,
  'P0001', 'Only an unanswered document request can be sent again.', 'An answered request cannot be sent again');

-- Identity requests keep the post-hire gate when sent again.
reset role;
update private.candidate_applications set status = 'hired'
  where id = (current_setting('test.app_link')::jsonb->>'id')::uuid;
set local role authenticated;
do $$ begin
  perform candidate_intake_manage('ad100000-0000-0000-0000-000000000001',
    'request_documents', (current_setting('test.app_link')::jsonb->>'id')::uuid,
    '{"fields":{"drivers_license":"required","i9_documents":"required"}}');
end $$;
reset role;
do $$ begin
  perform set_config('test.id_request', (select jsonb_build_object('id', l.id)::text
    from private.candidate_intake_links l
    where l.application_id = (current_setting('test.app_link')::jsonb->>'id')::uuid
      and l.submitted_at is null and l.revoked_at is null), true);
end $$;
update private.candidate_applications set status = 'review'
  where id = (current_setting('test.app_link')::jsonb->>'id')::uuid;
set local role authenticated;
select throws_ok(
  $$select candidate_intake_manage('ad100000-0000-0000-0000-000000000001','resend_request',
    (current_setting('test.id_request')::jsonb->>'id')::uuid)$$,
  '42501', 'Identity document requests are sent by certificate managers after hire.',
  'An identity request is only sent again after hire');

select * from finish();
rollback;
