begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- In-app account deletion requests (20261204190000): any member can ask for
-- their own account to be deleted, sees only their own request, cannot write
-- the table directly, and only the Complyrer operator lists and finishes them.

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7000000-0000-0000-0000-000000000001','Deletion agency','DELETEA-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','b7000000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d7000000-0000-0000-0000-000000000001','delete-dsp@example.invalid'),
 ('d7000000-0000-0000-0000-000000000002','delete-admin@example.invalid'),
 ('d7000000-0000-0000-0000-000000000003','delete-operator@example.invalid');
update profiles set must_change_password=false where id::text like 'd7000000-%';
update profiles set platform_admin=true where id='d7000000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','dsp','dsp','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000002','administrator','administrator',null);

set local role authenticated;

-- The DSP asks.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from my_account_deletion_request()),0,'No request before asking');
select is((select status from request_account_deletion('  moving away  ')),'pending','A member can ask for their account to be deleted');
select is((select reason from my_account_deletion_request()),'moving away','The reason is kept, trimmed');
select is(
  (select id from request_account_deletion('again')),
  (select id from my_account_deletion_request()),
  'Asking twice returns the open request instead of a second one'
);
select is((select count(*)::int from account_deletion_requests),1,'The member sees their own request');
select throws_ok($$select * from list_account_deletion_requests()$$,'P0001',
  'Only the Complyrer operator can see account deletion requests.','A member cannot list every request');
select throws_ok($$insert into account_deletion_requests(user_id) values ('d7000000-0000-0000-0000-000000000002')$$,
  '42501',null,'Nobody writes the table directly');

-- The agency administrator sees none of it.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from account_deletion_requests),0,'Another member does not see the request');
select throws_ok($$select * from complete_account_deletion_request((select id from account_deletion_requests limit 1))$$,'P0001',
  null,'An agency administrator cannot finish a request');

-- The operator lists and finishes it.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from list_account_deletion_requests() where status='pending'),1,'The operator sees the open request');
select is(
  (select status from complete_account_deletion_request(
     (select id from list_account_deletion_requests() limit 1))),
  'completed','The operator can mark it done');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(
  (select count(*)::int from audit_events
   where agency_id='a7000000-0000-0000-0000-000000000001'
     and action in ('account.deletion_requested','account.deletion_completed')),
  2,'Both steps land in the agency audit trail');

select * from finish();
rollback;
