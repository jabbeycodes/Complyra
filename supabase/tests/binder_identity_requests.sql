-- T779: HR asks a staff member for an identity document in the app, and no
-- identity link outlives the person's account. Proves: only the seats that
-- verify binder documents (certificate managers, administrators, HR) in the
-- same agency can ask; a request is for one active person and
-- one identity item, expires, can be cancelled, and closes when the file
-- arrives; the notice reaches only that person and carries no secret; the
-- records cannot be written around the functions; and deactivating someone,
-- or their deleting the account, closes their private document links and open requests at once.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(67);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('f7790000-0000-0000-0000-000000000001','Request agency','T779-MO','MO','active'),
 ('f7790000-0000-0000-0000-000000000002','Other agency','T779OTHER-MO','MO','active');
insert into auth.users(id,email,encrypted_password)
select ('f7790000-0000-0000-0000-0000000000' || n)::uuid, 't779-' || n || '@example.invalid', 'hash'
from unnest(array['11','12','13','14','15','16','17','18','19']) n;
update profiles p set must_change_password=false, home_agency_id=v.agency::uuid, full_name=v.name, username=v.username
from (values
 ('f7790000-0000-0000-0000-000000000011','f7790000-0000-0000-0000-000000000001','Test Worker','t779.worker'),
 ('f7790000-0000-0000-0000-000000000012','f7790000-0000-0000-0000-000000000001','Test HR','t779.hr'),
 ('f7790000-0000-0000-0000-000000000013','f7790000-0000-0000-0000-000000000001','Second Worker','t779.second'),
 ('f7790000-0000-0000-0000-000000000014','f7790000-0000-0000-0000-000000000002','Other HR','t779.other'),
 ('f7790000-0000-0000-0000-000000000015','f7790000-0000-0000-0000-000000000001','Test Admin','t779.admin'),
 ('f7790000-0000-0000-0000-000000000016','f7790000-0000-0000-0000-000000000001','Not Started','t779.pending'),
 ('f7790000-0000-0000-0000-000000000017','f7790000-0000-0000-0000-000000000001','House Manager','t779.manager'),
 ('f7790000-0000-0000-0000-000000000018','f7790000-0000-0000-0000-000000000001','Test Auditor','t779.auditor'),
 ('f7790000-0000-0000-0000-000000000019','f7790000-0000-0000-0000-000000000002','Other Admin','t779.otheradmin')
) v(id, agency, name, username) where p.id = v.id::uuid;
update profiles set active=false where id='f7790000-0000-0000-0000-000000000016';
insert into memberships(agency_id,user_id,role,role_key) values
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000011','dsp','dsp'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000012','hr','hr'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000013','dsp','dsp'),
 ('f7790000-0000-0000-0000-000000000002','f7790000-0000-0000-0000-000000000014','hr','hr'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000015','administrator','administrator'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000016','dsp','dsp'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000017','manager','house_manager'),
 ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000018','auditor','auditor'),
 ('f7790000-0000-0000-0000-000000000002','f7790000-0000-0000-0000-000000000019','administrator','administrator');
insert into auth.sessions(id,user_id)
select ('f7790000-0000-0000-0000-0000000001' || n)::uuid, ('f7790000-0000-0000-0000-0000000000' || n)::uuid
from unnest(array['11','12','13','14','15','17','18','19']) n;
insert into hr_binders(id,agency_id,staff_id,sections) values
 ('f7790000-0000-0000-0000-0000000000b1','f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000011','[]');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated',
    'sub','f7790000-0000-0000-0000-0000000000' || p_user,
    'session_id','f7790000-0000-0000-0000-0000000001' || p_user)::text, true);
$$;
create function pg_temp.ask(p_staff text, p_item text) returns uuid language sql as $$
  select public.request_binder_document('f7790000-0000-0000-0000-000000000001',
    ('f7790000-0000-0000-0000-0000000000' || p_staff)::uuid, p_item);
$$;
grant execute on function pg_temp.act_as(text), pg_temp.ask(text, text) to authenticated;

-- 1. Private links end with the account (the hole that was open).
insert into private.candidate_intake_links(id,agency_id,token_hash,configuration,expires_at,retention_days,submitted_at) values
 ('f7790000-0000-0000-0000-0000000000c1','f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('a',64),'sha256'),
  '{"name":"required"}', now()+interval '3 days', 90, now()),
 ('f7790000-0000-0000-0000-0000000000c3','f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('c',64),'sha256'),
  '{"name":"required"}', now()+interval '3 days', 90, now());
insert into private.candidate_applications(id,answers,status,employee_id) values
 ('f7790000-0000-0000-0000-0000000000c1','{"name":"Second Worker"}','hired','f7790000-0000-0000-0000-000000000013'),
 ('f7790000-0000-0000-0000-0000000000c3','{"name":"Test Worker"}','hired','f7790000-0000-0000-0000-000000000011');
insert into private.candidate_intake_links(id,agency_id,token_hash,configuration,expires_at,retention_days,application_id) values
 ('f7790000-0000-0000-0000-0000000000c2','f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('b',64),'sha256'),
  '{"drivers_license":"required"}', now()+interval '3 days', 90, 'f7790000-0000-0000-0000-0000000000c1'),
 ('f7790000-0000-0000-0000-0000000000c4','f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('d',64),'sha256'),
  '{"drivers_license":"required"}', now()+interval '3 days', 90, 'f7790000-0000-0000-0000-0000000000c3');
set local role anon;
select ok(candidate_intake_public(repeat('b',64)) is not null, 'An active hire''s identity link opens');
reset role;
select pg_temp.act_as('15'); set local role authenticated;
select lives_ok($$select deactivate_staff('f7790000-0000-0000-0000-000000000013','Left',true)$$, 'An administrator deactivates the hire');
reset role;
set local role anon;
select ok(candidate_intake_public(repeat('b',64)) is null, 'A deactivated person''s identity link is dead at once');
select ok(candidate_intake_public(repeat('d',64)) is not null, 'Someone else''s identity link is untouched');
reset role;
select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select candidate_intake_manage('f7790000-0000-0000-0000-000000000001','resend_request','f7790000-0000-0000-0000-0000000000c2')$$,
  'P0001', 'This person''s account is deactivated. Document links are closed.', 'A link cannot be sent again to a deactivated person');
select throws_ok($$select candidate_intake_manage('f7790000-0000-0000-0000-000000000001','request_documents','f7790000-0000-0000-0000-0000000000c1','{"fields":{"drivers_license":"required"}}')$$,
  'P0001', 'This person''s account is deactivated. Document links are closed.', 'Nor can a new one be made');
reset role;
select pg_temp.act_as('15'); set local role authenticated;
select lives_ok($$select reactivate_staff('f7790000-0000-0000-0000-000000000013','Back',true)$$, 'The person comes back');
reset role;
set local role anon;
select ok(candidate_intake_public(repeat('b',64)) is null, 'Coming back does not bring the old link back');
reset role;
-- Deactivating ended their session, so they sign in again.
delete from auth.sessions where user_id='f7790000-0000-0000-0000-000000000013';
insert into auth.sessions(id,user_id) values ('f7790000-0000-0000-0000-000000000113','f7790000-0000-0000-0000-000000000013');

-- 2. Who may ask, and whom.
select pg_temp.act_as('11'); set local role authenticated;
select throws_ok($$select pg_temp.ask('13','drivers-license')$$, '42501', null, 'A DSP cannot ask a colleague');
reset role; select pg_temp.act_as('14'); set local role authenticated;
select throws_ok($$select pg_temp.ask('11','drivers-license')$$, '42501', null, 'Another agency''s HR cannot ask');
reset role; set local role anon;
select throws_ok($$select public.request_binder_document('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000011','drivers-license')$$,
  '42501', null, 'A signed-out caller cannot ask');
reset role; select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select pg_temp.ask('12','drivers-license')$$, '22023', null, 'HR does not ask themselves');
select throws_ok($$select pg_temp.ask('14','drivers-license')$$, '22023', null, 'Someone at another agency cannot be asked');
select throws_ok($$select pg_temp.ask('16','drivers-license')$$, '22023', null, 'Someone who cannot sign in cannot be asked in the app');
select throws_ok($$select pg_temp.ask('11','mvr')$$, '22023', null, 'Only identity items can be asked for');
select throws_ok($$select pg_temp.ask('11',null)$$, '22023', null, 'An item must be named');

-- 3. One request, one person, one item, one week.
select lives_ok($$select set_config('test.req', pg_temp.ask('11','drivers-license')::text, true)$$, 'HR asks for the license');
select results_eq($$select staff_id::text, item_key, requested_by_name, expires_at - requested_at from hr_binder_requests$$,
  $$values ('f7790000-0000-0000-0000-000000000011','drivers-license','Test HR', interval '7 days')$$, 'HR sees who was asked, for what, and until when');
select throws_ok($$select pg_temp.ask('11','drivers-license')$$, '23505', null, 'A request that is still open is not sent twice');
select is((select count(*)::int from notifications where type='document.requested'), 0, 'HR does not get the notice');
reset role;
select ok(exists(select 1 from audit_events where action='binder.document_requested'
  and target_id=current_setting('test.req')::uuid and detail='Test HR asked Test Worker for their driver''s license.'), 'Asking is in Activity');
select pg_temp.act_as('13'); set local role authenticated;
select ok(private.has_agency('f7790000-0000-0000-0000-000000000001'), 'A colleague is signed in');
select is((select count(*)::int from hr_binder_requests), 0, 'A colleague cannot see the request');
reset role; select pg_temp.act_as('14'); set local role authenticated;
select is((select count(*)::int from hr_binder_requests), 0, 'Nor can another agency');
reset role; select pg_temp.act_as('11'); set local role authenticated;
select is((select count(*)::int from hr_binder_requests), 1, 'The person asked sees it');
select results_eq($$select title, deep_link, entity_id, read_at is null from notifications where type='document.requested'$$,
  $$select 'HR needs your driver''s license'::text, '/hub/binder'::text, current_setting('test.req'), true$$, 'Their unread notice opens their own binder and carries no token');
select throws_ok($$insert into hr_binder_requests(agency_id,staff_id,item_key,requested_by,requested_by_name)
  values ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000013','drivers-license','f7790000-0000-0000-0000-000000000011','X')$$,
  '42501', null, 'Requests are not written around the function');
select throws_ok($$update hr_binder_requests set expires_at = now() + interval '1 year'$$, '42501', null, 'Nor stretched');
select throws_ok($$select public.cancel_binder_request(current_setting('test.req')::uuid)$$, '42501', null, 'The person asked cannot cancel it');
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type,detail) values
  ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000011','binder.document_requested','binder_request','Forged')$$,
  '42501', null, 'The Activity entry cannot be forged');

-- 4. Cancel, ask again, answer.
reset role; select pg_temp.act_as('12'); set local role authenticated;
select lives_ok($$select public.cancel_binder_request(current_setting('test.req')::uuid)$$, 'HR cancels');
select throws_ok($$select public.cancel_binder_request(current_setting('test.req')::uuid)$$, 'P0001', null, 'A closed request cannot be cancelled again');
reset role;
select is((select count(*)::int from notifications where type='document.requested'), 0, 'Cancelling takes the notice back');
select pg_temp.act_as('12'); set local role authenticated;
select lives_ok($$select set_config('test.req2', pg_temp.ask('11','drivers-license')::text, true)$$, 'HR can ask again after cancelling');
reset role; select pg_temp.act_as('11'); set local role authenticated;
insert into hr_binder_documents(agency_id,binder_id,staff_id,item_key,file_name,file_size,uploaded_by)
 values ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-0000000000b1','f7790000-0000-0000-0000-000000000011','drivers-license','license.pdf',10,'f7790000-0000-0000-0000-000000000011');
select ok((select answered_at is not null from hr_binder_requests where id=current_setting('test.req2')::uuid), 'The upload answers the request');
select ok((select read_at is not null from notifications where entity_id=current_setting('test.req2')), 'And the notice is no longer unread');
reset role; select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select pg_temp.ask('11','drivers-license')$$, '23505', null, 'A copy already on file is not asked for');
select throws_ok($$select public.cancel_binder_request(current_setting('test.req2')::uuid)$$, 'P0001', null, 'An answered request cannot be cancelled');

-- 4b. Administrators ask too. They do not hold certificates.manage by default,
-- yet they verify and return these same copies, and most agencies have nobody
-- in the HR seat. Their certificate access does not change.
reset role; select pg_temp.act_as('15'); set local role authenticated;
select ok(not private.has_permission('f7790000-0000-0000-0000-000000000001','certificates.manage'),
  'An administrator does not hold certificates.manage by default');
select lives_ok($$select set_config('test.admin', pg_temp.ask('13','drivers-license')::text, true)$$, 'An administrator asks a staff member');
select results_eq($$select requested_by_name, expires_at - requested_at from hr_binder_requests where id=current_setting('test.admin')::uuid$$,
  $$values ('Test Admin', interval '7 days')$$, 'The administrator sees the request, open for 7 days');
select throws_ok($$select pg_temp.ask('15','drivers-license')$$, '22023', null, 'An administrator does not ask themselves');
select throws_ok($$insert into hr_binder_requests(agency_id,staff_id,item_key,requested_by,requested_by_name)
  values ('f7790000-0000-0000-0000-000000000001','f7790000-0000-0000-0000-000000000013','i9-employment-eligibility','f7790000-0000-0000-0000-000000000015','X')$$,
  '42501', null, 'Nor writes around the function');
reset role; select pg_temp.act_as('13'); set local role authenticated;
select results_eq($$select title, deep_link, entity_id from notifications where type='document.requested'$$,
  $$select 'HR needs your driver''s license'::text, '/hub/binder'::text, current_setting('test.admin')$$, 'The person gets the same notice, with no token');
reset role; select pg_temp.act_as('17'); set local role authenticated;
select ok(private.has_permission('f7790000-0000-0000-0000-000000000001','hub.view_team'), 'A house manager holds team access');
select throws_ok($$select pg_temp.ask('11','i9-employment-eligibility')$$, '42501', null, 'But cannot ask');
select is((select count(*)::int from hr_binder_requests), 0, 'Nor see requests');
select throws_ok($$select public.cancel_binder_request(current_setting('test.admin')::uuid)$$, '42501', null, 'Nor cancel one');
reset role; select pg_temp.act_as('18'); set local role authenticated;
select throws_ok($$select pg_temp.ask('11','i9-employment-eligibility')$$, '42501', null, 'An auditor cannot ask');
select throws_ok($$select public.cancel_binder_request(current_setting('test.admin')::uuid)$$, '42501', null, 'Nor cancel');
reset role; select pg_temp.act_as('19'); set local role authenticated;
select throws_ok($$select pg_temp.ask('11','i9-employment-eligibility')$$, '42501', null, 'Another agency''s administrator cannot ask');
select is((select count(*)::int from hr_binder_requests), 0, 'Nor see requests');
select throws_ok($$select public.cancel_binder_request(current_setting('test.admin')::uuid)$$, '42501', null, 'Nor cancel one');
reset role; select pg_temp.act_as('15'); set local role authenticated;
select lives_ok($$select public.cancel_binder_request(current_setting('test.admin')::uuid)$$, 'The administrator cancels');
reset role;
select is((select count(*)::int from notifications where entity_id=current_setting('test.admin')), 0, 'And the notice is taken back');
select pg_temp.act_as('12'); set local role authenticated;
select lives_ok($$select set_config('test.hr', pg_temp.ask('13','drivers-license')::text, true)$$, 'HR asks the same person');
reset role; select pg_temp.act_as('15'); set local role authenticated;
select lives_ok($$select public.cancel_binder_request(current_setting('test.hr')::uuid)$$, 'An administrator can cancel HR''s request');
reset role; select pg_temp.act_as('12'); set local role authenticated;

-- 5. Expired requests, and requests to someone who leaves.
select lives_ok($$select set_config('test.req3', pg_temp.ask('11','i9-employment-eligibility')::text, true)$$, 'HR asks for the I-9 documents');
reset role;
update hr_binder_requests set requested_at = now()-interval '8 days', expires_at = now()-interval '1 day' where id=current_setting('test.req3')::uuid;
select pg_temp.act_as('12'); set local role authenticated;
select lives_ok($$select set_config('test.req4', pg_temp.ask('11','i9-employment-eligibility')::text, true)$$, 'An expired request can be asked again');
reset role;
select is((select count(*)::int from notifications where entity_id=current_setting('test.req3')), 0, 'The expired request''s notice is replaced');
select pg_temp.act_as('15'); set local role authenticated;
select lives_ok($$select deactivate_staff('f7790000-0000-0000-0000-000000000011','Left',true)$$, 'The person asked is deactivated');
reset role;
select ok((select cancelled_at is not null from hr_binder_requests where id=current_setting('test.req4')::uuid), 'Their open request closes');

-- 6. An account the person deleted, and a hire who has not started.
insert into private.candidate_intake_links(id,agency_id,token_hash,configuration,expires_at,retention_days,submitted_at) values
 ('f7790000-0000-0000-0000-0000000000c5','f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('g',64),'sha256'),
  '{"name":"required"}', now()+interval '3 days', 90, now());
insert into private.candidate_applications(id,answers,status,employee_id) values
 ('f7790000-0000-0000-0000-0000000000c5','{"name":"Not Started"}','hired','f7790000-0000-0000-0000-000000000016');
select lives_ok($$insert into private.candidate_intake_links(agency_id,token_hash,configuration,expires_at,retention_days,application_id) values
 ('f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('e',64),'sha256'),'{"drivers_license":"required"}', now()+interval '3 days', 90, 'f7790000-0000-0000-0000-0000000000c5')$$,
  'A hire who has not started yet still gets a link');
insert into private.candidate_intake_links(agency_id,token_hash,configuration,expires_at,retention_days,application_id) values
 ('f7790000-0000-0000-0000-000000000001',extensions.digest(repeat('f',64),'sha256'),'{"drivers_license":"required"}', now()+interval '3 days', 90, 'f7790000-0000-0000-0000-0000000000c1');
select pg_temp.act_as('13'); set local role authenticated;
select lives_ok($$select public.prepare_account_deletion()$$, 'Someone deletes their own account');
reset role; set local role anon;
select ok(candidate_intake_public(repeat('f',64)) is null, 'Their identity link is dead at once');
reset role; select pg_temp.act_as('12'); set local role authenticated;
select throws_ok($$select candidate_intake_manage('f7790000-0000-0000-0000-000000000001','request_documents','f7790000-0000-0000-0000-0000000000c1','{"fields":{"drivers_license":"required"}}')$$,
  'P0001', 'This person deleted their account. Document links are closed.', 'And no new one can be made');
reset role;
-- One session cannot show two people acting at once, so this pins the lock.
select ok(pg_get_functiondef('private.refuse_deactivated_document_link()'::regprocedure) ~* 'for share of p',
  'Making a link waits for a deactivation in progress');

select * from finish();
rollback;
