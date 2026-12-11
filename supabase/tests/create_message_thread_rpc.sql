-- T2 MESSAGING: conversation creation through create_message_thread.
-- Proves (1) the root cause — INSERT ... RETURNING on message_threads is
-- refused because RETURNING is checked against the participants-only
-- SELECT policy — and (2) the fix: two staff in the same agency start a
-- conversation in either direction and exchange messages, a non-participant
-- reads nothing, and every cross-tenant creation fails closed (nothing is
-- left behind).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2870000-0000-0000-0000-000000000001','T2 agency A','T2A-MO','MO','active'),
 ('a2870000-0000-0000-0000-000000000002','T2 agency B','T2B-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b2870000-0000-0000-0000-000000000001','a2870000-0000-0000-0000-000000000001','Program A'),
 ('b2870000-0000-0000-0000-000000000002','a2870000-0000-0000-0000-000000000002','Program B');
insert into sites(id,agency_id,program_id,name) values
 ('c2870000-0000-0000-0000-000000000001','a2870000-0000-0000-0000-000000000001','b2870000-0000-0000-0000-000000000001','Home A'),
 ('c2870000-0000-0000-0000-000000000002','a2870000-0000-0000-0000-000000000002','b2870000-0000-0000-0000-000000000002','Home B');
insert into auth.users(id,email) values
 ('d2870000-0000-0000-0000-000000000001','t2-dsp-a@example.invalid'),
 ('d2870000-0000-0000-0000-000000000002','t2-hm-a@example.invalid'),
 ('d2870000-0000-0000-0000-000000000003','t2-dsp2-a@example.invalid'),
 ('d2870000-0000-0000-0000-000000000004','t2-auditor-a@example.invalid'),
 ('d2870000-0000-0000-0000-000000000005','t2-dsp-b@example.invalid');
update profiles set must_change_password=false;
update profiles set full_name='Staff DSP A' where id='d2870000-0000-0000-0000-000000000001';
update profiles set full_name='Staff HM A' where id='d2870000-0000-0000-0000-000000000002';
update profiles set full_name='Staff DSP A2' where id='d2870000-0000-0000-0000-000000000003';
update profiles set full_name='Staff Auditor A' where id='d2870000-0000-0000-0000-000000000004';
update profiles set full_name='Staff DSP B' where id='d2870000-0000-0000-0000-000000000005';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000001','dsp','dsp','c2870000-0000-0000-0000-000000000001'),
 ('a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000002','manager','house_manager','c2870000-0000-0000-0000-000000000001'),
 ('a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000003','dsp','dsp','c2870000-0000-0000-0000-000000000001'),
 ('a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000004','auditor','auditor',null),
 ('a2870000-0000-0000-0000-000000000002','d2870000-0000-0000-0000-000000000005','dsp','dsp','c2870000-0000-0000-0000-000000000002');

set local role authenticated;

-- ── Root cause, pinned: the old client shape can never work ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into message_threads(agency_id,subject,created_by)
  values ('a2870000-0000-0000-0000-000000000001','Old path','d2870000-0000-0000-0000-000000000001')
  returning id$$,
  '42501', null,
  'INSERT ... RETURNING on message_threads is refused: the new row is checked against the participants-only SELECT policy');
select lives_ok($$insert into message_threads(id,agency_id,subject,created_by)
  values ('f2870000-0000-0000-0000-0000000000ff','a2870000-0000-0000-0000-000000000001','No returning','d2870000-0000-0000-0000-000000000001')$$,
  'The same insert WITHOUT RETURNING passes message_threads_insert (the INSERT policy itself was never the problem)');

-- ── DSP -> HM, same agency ──
select lives_ok($$select set_config('t2.dsp_to_hm',
  public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000002']::uuid[], 'Shift swap', 'Can you cover Saturday?', null)::text, true)$$,
  'A DSP starts a conversation with a house manager in the same agency');
select is((select count(*)::int from message_threads where id = current_setting('t2.dsp_to_hm')::uuid), 1,
  'The creator reads the new thread');
select is((select count(*)::int from message_participants where thread_id = current_setting('t2.dsp_to_hm')::uuid), 2,
  'The thread has the creator and the recipient as participants');
select is((select count(*)::int from messages where thread_id = current_setting('t2.dsp_to_hm')::uuid and kind = 'user'), 1,
  'The first message was posted with the thread');
select is((select subject from message_threads where id = current_setting('t2.dsp_to_hm')::uuid), 'Shift swap',
  'The subject is stored');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from message_threads where id = current_setting('t2.dsp_to_hm')::uuid), 1,
  'The house manager (recipient) reads the thread');
select is((select body from messages where thread_id = current_setting('t2.dsp_to_hm')::uuid and kind = 'user'),
  'Can you cover Saturday?', 'The recipient reads the first message');
select is((select sender_id from messages where thread_id = current_setting('t2.dsp_to_hm')::uuid and kind = 'user'),
  'd2870000-0000-0000-0000-000000000001'::uuid, 'Authorship is the creator');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values (current_setting('t2.dsp_to_hm')::uuid,'a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000002','user','Yes, I can.')$$,
  'The recipient replies in the thread');

-- ── HM -> DSP, same agency ──
select lives_ok($$select set_config('t2.hm_to_dsp',
  public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000001']::uuid[], '', 'Please check the MAR.', null)::text, true)$$,
  'A house manager starts a conversation with a DSP in the same agency');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from messages where thread_id = current_setting('t2.hm_to_dsp')::uuid), 1,
  'The DSP (recipient) reads the house manager''s first message');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values (current_setting('t2.hm_to_dsp')::uuid,'a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000001','user','Checked, all signed.')$$,
  'The DSP replies');
select is((select count(*)::int from messages where thread_id = current_setting('t2.dsp_to_hm')::uuid), 2,
  'The creator reads the reply in the first thread');

-- ── A non-participant in the same agency reads nothing ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from message_threads
  where id in (current_setting('t2.dsp_to_hm')::uuid, current_setting('t2.hm_to_dsp')::uuid)), 0,
  'A non-participant sees neither thread');
select is((select count(*)::int from messages
  where thread_id in (current_setting('t2.dsp_to_hm')::uuid, current_setting('t2.hm_to_dsp')::uuid)), 0,
  'A non-participant reads no messages');
select is((select count(*)::int from message_participants
  where thread_id in (current_setting('t2.dsp_to_hm')::uuid, current_setting('t2.hm_to_dsp')::uuid)), 0,
  'A non-participant sees no participant rows');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values (current_setting('t2.dsp_to_hm')::uuid,'a2870000-0000-0000-0000-000000000001','d2870000-0000-0000-0000-000000000003','user','Sneaking in.')$$,
  '42501', null, 'A non-participant cannot post into the thread');

-- ── Cross-tenant creation fails closed ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000001']::uuid[], 'Hi', 'From another agency', null)$$,
  '42501', null, 'Staff of agency B cannot create a thread in agency A');
select is((select count(*)::int from message_threads), 0,
  'The agency B member sees no agency A threads');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000005']::uuid[], 'Hi', 'To another agency', null)$$,
  '42501', null, 'A DSP cannot add a member of another agency to a new thread');
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000002',
    array['d2870000-0000-0000-0000-000000000005']::uuid[], 'Hi', 'Into another agency', null)$$,
  '42501', null, 'A DSP cannot create a thread inside another agency');
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000004']::uuid[], 'Hi', 'To the auditor', null)$$,
  '42501', null, 'An auditor cannot be a recipient');
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array[]::uuid[], 'Hi', 'Nobody', null)$$,
  '22023', null, 'A thread needs at least one recipient');
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000001']::uuid[], 'Hi', 'Myself', null)$$,
  '22023', null, 'The creator cannot list themselves as a recipient');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2870000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select public.create_message_thread('a2870000-0000-0000-0000-000000000001',
    array['d2870000-0000-0000-0000-000000000001']::uuid[], 'Hi', 'Auditor chat', null)$$,
  '42501', null, 'An auditor cannot start a conversation');

-- ── Nothing half-written; unread ordering; anon has no access ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from message_threads
  where agency_id in ('a2870000-0000-0000-0000-000000000001','a2870000-0000-0000-0000-000000000002')), 3,
  'Only the two created conversations (+ the no-RETURNING probe) exist: refused creations left no thread behind');
select is((select count(*)::int from message_threads t
  where t.agency_id = 'a2870000-0000-0000-0000-000000000001'
    and t.id <> 'f2870000-0000-0000-0000-0000000000ff'
    and not exists (select 1 from message_participants p where p.thread_id = t.id)), 0,
  'No RPC-created thread is missing participants');
select ok((select m.created_at > p.added_at
  from messages m join message_participants p on p.thread_id = m.thread_id
  where m.thread_id = current_setting('t2.dsp_to_hm')::uuid
    and m.sender_id = 'd2870000-0000-0000-0000-000000000001'
    and p.user_id = 'd2870000-0000-0000-0000-000000000002'),
  'The first message is newer than the recipient''s join time, so it shows as unread');
select is(has_function_privilege('anon', 'public.create_message_thread(uuid, uuid[], text, text, uuid)', 'execute'), false,
  'anon cannot execute create_message_thread');
select is(has_function_privilege('authenticated', 'public.create_message_thread(uuid, uuid[], text, text, uuid)', 'execute'), true,
  'authenticated can execute create_message_thread');

select * from finish();
rollback;
