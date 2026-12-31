-- T839 (20261230210000_t839_leave_message_group.sql): leaving a staff-started
-- group ends the membership in the data layer. The leaver loses every way in,
-- the group keeps every message, and nobody can be removed by anyone else.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a8390000-0000-0000-0000-000000000001','Leave agency','LEAV-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b8390000-0000-0000-0000-000000000001','a8390000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c8390000-0000-0000-0000-000000000001','a8390000-0000-0000-0000-000000000001','b8390000-0000-0000-0000-000000000001','Maple House');
insert into auth.users (id,email) select ('d8390000-0000-0000-0000-00000000000'||n)::uuid, 'leave'||n||'@example.invalid' from generate_series(1,5) n;
update profiles set must_change_password=false, full_name='Staff '||right(id::text,1) where id::text like 'd8390000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
 select 'a8390000-0000-0000-0000-000000000001', ('d8390000-0000-0000-0000-00000000000'||n)::uuid, 'dsp','dsp','c8390000-0000-0000-0000-000000000001' from generate_series(1,5) n;

create temp table t839 (k text primary key, v uuid);
grant all on t839 to authenticated;

-- Staff 1 starts a group of four and a two-person conversation.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000001"}',true);
insert into t839 values
 ('group', create_message_thread('a8390000-0000-0000-0000-000000000001',
   array['d8390000-0000-0000-0000-000000000002','d8390000-0000-0000-0000-000000000003','d8390000-0000-0000-0000-000000000004']::uuid[], 'Weekend team', 'Hello')),
 ('pair', create_message_thread('a8390000-0000-0000-0000-000000000001',
   array['d8390000-0000-0000-0000-000000000002']::uuid[], 'Pair', 'Hello'));
insert into t839 select 'house', id from message_threads where kind='site_group';

select throws_ok($$select leave_message_thread((select v from t839 where k='pair'))$$, 'P0001',
  'Only a group conversation (three or more people) can be left. You can hide this one instead.', 'a two-person conversation is refused');
select throws_ok($$select leave_message_thread((select v from t839 where k='house'))$$, 'P0001',
  'House groups follow house assignments. You leave this group when your assignment to or oversight of this house ends.', 'a house group is refused');
select throws_ok($$delete from message_participants where thread_id=(select v from t839 where k='group')$$, '42501', null,
  'a client still cannot delete memberships directly');

-- Someone in the agency but not in the group.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'P0001', 'Conversation not found.', 'a non-member is refused');
select throws_ok($$select leave_message_thread(gen_random_uuid())$$, 'P0001', 'Conversation not found.', 'an unknown conversation reads the same');

-- Staff 2 writes, then leaves.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000002"}',true);
insert into messages (thread_id, agency_id, sender_id, kind, body)
 values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000002', 'user', 'From staff 2');
select lives_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'a member leaves the group');

select is((select count(*)::int from message_threads where id=(select v from t839 where k='group')), 0, 'the leaver cannot see the conversation');
select is((select count(*)::int from messages where thread_id=(select v from t839 where k='group')), 0, 'nor any message in it, their own included');
select is((select count(*)::int from message_participants where thread_id=(select v from t839 where k='group')), 0, 'nor who is in it');
select throws_ok($$insert into messages (thread_id, agency_id, sender_id, kind, body)
  values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000002', 'user', 'Again')$$,
  '42501', null, 'the leaver cannot write in it');
select throws_ok($$insert into message_participants (thread_id, agency_id, user_id, added_by)
  values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000002', null)$$,
  '42501', null, 'nor put themselves back');
select throws_ok($$select rename_message_thread((select v from t839 where k='group'), 'Mine')$$, 'P0001', 'Conversation not found.', 'nor rename it');
select throws_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'P0001', 'Conversation not found.', 'a second leave finds nothing to leave');
select is((select count(*)::int from message_threads where id=(select v from t839 where k='pair')), 1, 'their other conversations are untouched');

-- The people still in it, and a message sent afterwards.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000003"}',true);
select is((select array_agg(right(user_id::text,1) order by user_id) from message_participants where thread_id=(select v from t839 where k='group')),
  array['1','3','4'], 'only the leaver is gone');
select ok(exists (select 1 from messages where thread_id=(select v from t839 where k='group') and body='From staff 2'
  and sender_id='d8390000-0000-0000-0000-000000000002'), 'their message stays, under their name');
select is((select body from messages where thread_id=(select v from t839 where k='group') and kind='system'),
  'Staff 2 left this conversation.', 'the conversation says who left, once');
select is((select subject from message_threads where id=(select v from t839 where k='group')), 'Weekend team', 'the name is unchanged');
insert into messages (thread_id, agency_id, sender_id, kind, body)
 values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000003', 'user', 'After');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from messages where body='After'), 0, 'a newer message does not reach the leaver');

-- The person who started it can leave too, and has no way back in alone.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'the person who started the group can leave');
select throws_ok($$insert into message_participants (thread_id, agency_id, user_id, added_by)
  values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000001', null)$$,
  '42501', null, 'and cannot put themselves back');

-- Two people remain: no longer a group.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'P0001',
  'Only a group conversation (three or more people) can be left. You can hide this one instead.', 'the last two are refused');

-- Added back by someone still in it.
select lives_ok($$insert into message_participants (thread_id, agency_id, user_id, added_by)
  values ((select v from t839 where k='group'), 'a8390000-0000-0000-0000-000000000001', 'd8390000-0000-0000-0000-000000000002', 'd8390000-0000-0000-0000-000000000003')$$,
  'a member can add the leaver back');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000002"}',true);
select ok(exists (select 1 from messages where body='After'), 'and they can read it again');

-- No signed-in person, and no signed-out access.
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select throws_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'P0001', 'Sign in to continue.', 'no signed-in person is refused');
reset role;
select ok(not has_function_privilege('anon','public.leave_message_thread(uuid)','execute'), 'signed-out callers cannot run it');

-- The log names the people who left, never the group's private name.
select is((select array_agg(right(actor_id::text,1) order by actor_id) from audit_events where action='message_group.member_left' and target_id=(select v from t839 where k='group')),
  array['1','2'], 'the Activity log records each person who left');
select ok(not exists (select 1 from audit_events where target_id=(select v from t839 where k='group')
  and (detail||metadata::text) ~ 'Weekend'), 'and does not carry the group name');

-- A member who can no longer use messaging.
update memberships set role='auditor', role_key='auditor' where user_id='d8390000-0000-0000-0000-000000000004';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8390000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select leave_message_thread((select v from t839 where k='group'))$$, 'P0001', 'You do not have permission to do that.', 'a role without messaging is refused');
select * from finish();
rollback;
