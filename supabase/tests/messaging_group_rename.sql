-- T783 (20261224190000_t783_rename_message_group.sql): a member renames a
-- staff-started group; nobody else can, house groups and two-person
-- conversations cannot be renamed, and nothing else about a thread moves.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7830000-0000-0000-0000-000000000001','Rename agency','RENA-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7830000-0000-0000-0000-000000000001','a7830000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c7830000-0000-0000-0000-000000000001','a7830000-0000-0000-0000-000000000001','b7830000-0000-0000-0000-000000000001','Maple House');
insert into auth.users (id,email) select ('d7830000-0000-0000-0000-00000000000'||n)::uuid, 'rename'||n||'@example.invalid' from generate_series(1,4) n;
update profiles set must_change_password=false, full_name='Staff '||right(id::text,1) where id::text like 'd7830000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
 select 'a7830000-0000-0000-0000-000000000001', ('d7830000-0000-0000-0000-00000000000'||n)::uuid, 'dsp','dsp','c7830000-0000-0000-0000-000000000001' from generate_series(1,4) n;

create temp table t783 (k text primary key, v uuid);
grant all on t783 to authenticated;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7830000-0000-0000-0000-000000000001"}',true);
insert into t783 values
 ('group', create_message_thread('a7830000-0000-0000-0000-000000000001',
   array['d7830000-0000-0000-0000-000000000002','d7830000-0000-0000-0000-000000000003']::uuid[], 'First name', 'Hello')),
 ('pair', create_message_thread('a7830000-0000-0000-0000-000000000001',
   array['d7830000-0000-0000-0000-000000000002']::uuid[], 'Pair', 'Hello'));

-- A member who did not start it renames it.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7830000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select rename_message_thread((select v from t783 where k='group'), E'  Weekend \n team ')$$, 'a member renames the group');
select is((select subject from message_threads where id=(select v from t783 where k='group')), 'Weekend team', 'the name is saved, spaces tidied');
select is((select body from messages where thread_id=(select v from t783 where k='group') and kind='system'),
  'Staff 2 renamed this group to “Weekend team”.', 'the conversation says who renamed it');
select lives_ok($$select rename_message_thread((select v from t783 where k='group'), 'Weekend team')$$, 'the same name again is accepted');
select is((select count(*)::int from messages where thread_id=(select v from t783 where k='group') and kind='system'), 1, 'and writes no second note');
select throws_ok($$select rename_message_thread((select v from t783 where k='group'), repeat('x',121))$$, 'P0001',
  'Group names are limited to 120 characters.', 'a long name is refused');
select throws_ok($$select rename_message_thread((select v from t783 where k='pair'), 'New')$$, 'P0001',
  'Only a group conversation (three or more people) can be renamed.', 'a two-person conversation is refused');
select throws_ok($$update message_threads set subject='Direct' where id=(select v from t783 where k='group')$$, '42501', null,
  'a client still cannot update a thread directly');

-- A house group follows its house.
insert into t783 select 'house', id from message_threads where kind='site_group';
select throws_ok($$select rename_message_thread((select v from t783 where k='house'), 'New')$$, 'P0001',
  'This group is named after the house. Its name changes only when the house is renamed.', 'a house group is refused');
select is((select subject from message_threads where id=(select v from t783 where k='house')), 'Maple House', 'and keeps the house name');

-- Someone in the agency but not in the group.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7830000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select rename_message_thread((select v from t783 where k='group'), 'Mine')$$, 'P0001', 'Conversation not found.', 'a non-member is refused');
select throws_ok($$select rename_message_thread(gen_random_uuid(), 'Mine')$$, 'P0001', 'Conversation not found.', 'an unknown conversation reads the same');

-- No signed-in person, and no signed-out access.
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select throws_ok($$select rename_message_thread((select v from t783 where k='group'), 'Mine')$$, 'P0001', 'Sign in to continue.', 'no signed-in person is refused');
reset role;
select ok(not has_function_privilege('anon','public.rename_message_thread(uuid,text)','execute'), 'signed-out callers cannot run it');

-- The log names the person who renamed, never the group's private name.
select is((select actor_id from audit_events where action='message_group.renamed' and target_id=(select v from t783 where k='group')),
  'd7830000-0000-0000-0000-000000000002'::uuid, 'the Activity log records who renamed the group, once');
select ok(not exists (select 1 from audit_events where target_id=(select v from t783 where k='group')
  and (detail||metadata::text) ~ 'Weekend|First name'), 'and does not carry the names');

-- A member who can no longer use messaging.
update memberships set role='auditor', role_key='auditor' where user_id='d7830000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7830000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select rename_message_thread((select v from t783 where k='group'), 'Mine')$$, 'P0001', 'You do not have permission to do that.', 'a role without messaging is refused');

-- Blank goes back to people's names; nothing else about the thread moved.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7830000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select rename_message_thread((select v from t783 where k='group'), '  ')$$, 'the name can be removed');
select is((select subject from message_threads where id=(select v from t783 where k='group')), '', 'the stored name is empty');
select is((select body from messages where thread_id=(select v from t783 where k='group') and kind='system' order by created_at desc limit 1),
  'Staff 1 removed this group''s name.', 'the conversation says so');
select is((select created_by from message_threads where id=(select v from t783 where k='group')), 'd7830000-0000-0000-0000-000000000001'::uuid, 'the creator is unchanged');
select is((select count(*)::int from message_participants where thread_id=(select v from t783 where k='group')), 3, 'the people are unchanged');
select * from finish();
rollback;
