-- ACCOUNT DELETION (Apple 5.1.1(v)): prepare_account_deletion() run by the
-- person themselves ends their memberships and assignments, clears their
-- contact details and saved signature, marks the profile deleted, tells the
-- agency's administrators and writes the audit. Signed records stay under
-- their name. Refused for the only administrator, the platform owner and the
-- shared demo agency. Safe to run twice.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a8000000-0000-0000-0000-000000000001','Deletion agency','DELA-MO','MO','active');
-- The shared demo agency (provider code EVERGREEN-MO); reuse it if present.
insert into agencies (id, name, agency_code, state_code, status)
select 'a8000000-0000-0000-0000-000000000002','Evergreen demo','EVERGREEN-MO','MO','active'
where not exists (select 1 from agencies where upper(agency_code)='EVERGREEN-MO');
insert into programs (id,agency_id,name) values
 ('b8000000-0000-0000-0000-000000000001','a8000000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c8000000-0000-0000-0000-000000000001','a8000000-0000-0000-0000-000000000001','b8000000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d8000000-0000-0000-0000-000000000001','del-dsp@example.invalid'),
 ('d8000000-0000-0000-0000-000000000002','del-admin@example.invalid'),
 ('d8000000-0000-0000-0000-000000000003','del-demo@example.invalid'),
 ('d8000000-0000-0000-0000-000000000004','del-owner@example.invalid');
update profiles set must_change_password=false, home_agency_id='a8000000-0000-0000-0000-000000000001'
 where id::text like 'd8000000-%';
update profiles set username='del.dsp', full_name='Dana Rivers' where id='d8000000-0000-0000-0000-000000000001';
update profiles set home_agency_id=(select id from agencies where upper(agency_code)='EVERGREEN-MO' limit 1) where id='d8000000-0000-0000-0000-000000000003';
update profiles set platform_admin=true where id='d8000000-0000-0000-0000-000000000004';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001','dsp','dsp','c8000000-0000-0000-0000-000000000001'),
 ('a8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000002','administrator','administrator',null),
 ((select id from agencies where upper(agency_code)='EVERGREEN-MO' limit 1),'d8000000-0000-0000-0000-000000000003','administrator','administrator',null);
insert into staff_assignments(agency_id,user_id,site_id,starts_on) values
 ('a8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001','c8000000-0000-0000-0000-000000000001','2026-01-01');
insert into user_signatures(user_id,signature_path,initials_path,consent_at,consent_text_version) values
 ('d8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001/sig.png','d8000000-0000-0000-0000-000000000001/ini.png',now(),'v1');
-- A clock punch: HR rows point at profiles (id, home_agency_id).
insert into hr_punches(agency_id,staff_id,kind,source,created_by,verification_method) values
 ('a8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001','in','hub','d8000000-0000-0000-0000-000000000001','web');
-- A record the DSP already signed stays under their name.
insert into audit_events(agency_id,actor_id,action,target_type,detail) values
 ('a8000000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001','mar.given','mar','Given 8:00 AM');

-- Not signed in: refused.
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
select throws_ok($$select prepare_account_deletion()$$, '42501', null, 'Signed-out callers cannot delete anything');
reset role;

-- The only administrator is refused until they hand the role over.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8000000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select throws_ok($$select prepare_account_deletion()$$, 'P0001', null, 'The only administrator cannot delete their account');
reset role;
-- The platform owner and the shared demo account are refused.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8000000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
select throws_ok($$select prepare_account_deletion()$$, 'P0001', null, 'The platform owner cannot delete their account in the app');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8000000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
select throws_ok($$select prepare_account_deletion()$$, 'P0001', null, 'The shared demo account cannot be deleted');
reset role;

-- The DSP deletes their account.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8000000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select is(
  (select prepare_account_deletion() -> 'signaturePaths'),
  '["d8000000-0000-0000-0000-000000000001/sig.png", "d8000000-0000-0000-0000-000000000001/ini.png"]'::jsonb,
  'Returns the saved signature files to remove');
select lives_ok($$select prepare_account_deletion()$$, 'Running it again is safe');
reset role;

select is((select count(*)::int from memberships where user_id='d8000000-0000-0000-0000-000000000001'), 0, 'Memberships end');
-- D68: assignments are on/off — ending them removes them; the row is kept in assignment history.
select ok((select count(*) from staff_assignments where user_id='d8000000-0000-0000-0000-000000000001') = 0
  and (select reason from staff_assignment_history where user_id='d8000000-0000-0000-0000-000000000001') = 'account_deleted',
  'Assignments end: removed, and kept in assignment history as account deleted');
select is((select active from profiles where id='d8000000-0000-0000-0000-000000000001'), false, 'Profile is inactive');
select isnt((select deleted_at from profiles where id='d8000000-0000-0000-0000-000000000001'), null, 'Profile is marked deleted');
select is((select email from profiles where id='d8000000-0000-0000-0000-000000000001'), 'deleted-d8000000-0000-0000-0000-000000000001@deleted.invalid', 'Email is cleared');
select is((select username from profiles where id='d8000000-0000-0000-0000-000000000001'), null, 'Username is cleared');
select is((select home_agency_id from profiles where id='d8000000-0000-0000-0000-000000000001'), 'a8000000-0000-0000-0000-000000000001'::uuid, 'Home agency stays so HR records keep their link');
select is((select count(*)::int from hr_punches where staff_id='d8000000-0000-0000-0000-000000000001'), 1, 'Clock punches stay');
select is((select full_name from profiles where id='d8000000-0000-0000-0000-000000000001'), 'Dana Rivers', 'Name stays for signed records');
select is((select count(*)::int from user_signatures where user_id='d8000000-0000-0000-0000-000000000001'), 0, 'Saved signature is removed');
select is((select count(*)::int from audit_events where action='mar.given' and actor_id='d8000000-0000-0000-0000-000000000001'), 1, 'Signed records stay');
select is((select count(*)::int from audit_events where action='account.deleted' and target_id='d8000000-0000-0000-0000-000000000001'), 1, 'One audit row, even after a second run');
select is((select count(*)::int from notifications where agency_id='a8000000-0000-0000-0000-000000000001' and role_key='administrator' and type='account_deleted'), 1, 'Administrators are told once');

select * from finish();
rollback;
