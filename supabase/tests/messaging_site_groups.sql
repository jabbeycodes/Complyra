-- T2 + D67 MESSAGING (20261217220000_messaging_create_rpc_and_site_groups.sql).
--
-- T2: every staff seat (DSP, HM, PM) starts a conversation through
-- create_message_thread(); the root cause (INSERT ... RETURNING checked
-- against the participants-only SELECT policy) is pinned; refusals are
-- plain sentences (P0001), never row-level-security text; cross-agency and
-- auditor recipients are refused at the data layer and leave nothing behind.
--
-- D67: each program site has exactly one staff group named after it, holding
-- exactly the site's staff (home house + current house-level assignments +
-- T489 house oversight, messaging roles only); an assignment joins, an end date leaves, a home
-- change moves; non-members cannot read or post (including the live gate
-- when the materialised list is stale); nobody adds members by hand; every
-- change is Activity-logged with staff or system attribution.
--
-- The whole file runs in one transaction, so now() is constant: groups are
-- always "fresh" here and the in-thread joined/left notes are not asserted.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(65);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── Fixture: agency A (two houses), agency B (one house) ──
insert into agencies (id, name, agency_code, state_code, status) values
 ('a6700000-0000-0000-0000-000000000001','Groups agency A','GRPA-MO','MO','active'),
 ('a6700000-0000-0000-0000-000000000002','Groups agency B','GRPB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6700000-0000-0000-0000-000000000001','a6700000-0000-0000-0000-000000000001','Program A'),
 ('b6700000-0000-0000-0000-000000000002','a6700000-0000-0000-0000-000000000002','Program B');
insert into sites(id,agency_id,program_id,name) values
 ('c6700000-0000-0000-0000-000000000001','a6700000-0000-0000-0000-000000000001','b6700000-0000-0000-0000-000000000001','Maple House'),
 ('c6700000-0000-0000-0000-000000000002','a6700000-0000-0000-0000-000000000001','b6700000-0000-0000-0000-000000000001','Oak House'),
 ('c6700000-0000-0000-0000-000000000003','a6700000-0000-0000-0000-000000000002','b6700000-0000-0000-0000-000000000002','Birch House');
insert into auth.users(id,email) values
 ('d6700000-0000-0000-0000-000000000001','grp-dsp1@example.invalid'),
 ('d6700000-0000-0000-0000-000000000002','grp-hm@example.invalid'),
 ('d6700000-0000-0000-0000-000000000003','grp-pm@example.invalid'),
 ('d6700000-0000-0000-0000-000000000004','grp-dsp2@example.invalid'),
 ('d6700000-0000-0000-0000-000000000005','grp-auditor@example.invalid'),
 ('d6700000-0000-0000-0000-000000000006','grp-dsp-b@example.invalid'),
 ('d6700000-0000-0000-0000-000000000007','grp-admin@example.invalid');
update profiles set must_change_password=false where id::text like 'd6700000-%';
update profiles set full_name='Dsp One' where id='d6700000-0000-0000-0000-000000000001';
update profiles set full_name='House Manager One' where id='d6700000-0000-0000-0000-000000000002';
update profiles set full_name='Program Manager One' where id='d6700000-0000-0000-0000-000000000003';
update profiles set full_name='Dsp Two' where id='d6700000-0000-0000-0000-000000000004';
update profiles set full_name='Auditor One' where id='d6700000-0000-0000-0000-000000000005';
update profiles set full_name='Dsp Other Agency' where id='d6700000-0000-0000-0000-000000000006';
update profiles set full_name='Administrator One' where id='d6700000-0000-0000-0000-000000000007';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000001','dsp','dsp','c6700000-0000-0000-0000-000000000001'),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000002','manager','house_manager','c6700000-0000-0000-0000-000000000001'),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000003','manager','program_manager',null),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004','dsp','dsp','c6700000-0000-0000-0000-000000000002'),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000005','auditor','auditor','c6700000-0000-0000-0000-000000000001'),
 ('a6700000-0000-0000-0000-000000000002','d6700000-0000-0000-0000-000000000006','dsp','dsp','c6700000-0000-0000-0000-000000000003'),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000007','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6700000-0000-0000-0000-000000000001','a6700000-0000-0000-0000-000000000001','c6700000-0000-0000-0000-000000000002','Person At Oak','1980-01-01');

create temp table t67 (k text primary key, v uuid);
grant all on t67 to authenticated;

-- ═════════════════════════════ T2 ═════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000001"}',true);

-- Root cause, pinned: the old client path (INSERT ... RETURNING) is refused
-- because a new thread has no participants for the SELECT policy to see.
select throws_ok($$insert into message_threads(agency_id,subject,created_by)
  values ('a6700000-0000-0000-0000-000000000001','Old path','d6700000-0000-0000-0000-000000000001') returning id$$,
  '42501', null, 'Root cause: INSERT ... RETURNING on message_threads is refused by the participants-only SELECT policy');

-- DSP → HM
select lives_ok($$insert into t67 values ('dsp_thread', public.create_message_thread(
  'a6700000-0000-0000-0000-000000000001', array['d6700000-0000-0000-0000-000000000002']::uuid[],
  'Shift handoff', 'Evening meds are done.'))$$,
  'A DSP starts a conversation with their house manager');
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='dsp_thread')), 1,
  'The DSP reads the first message of their new conversation');

-- HM → DSP (other house) and PM
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000002"}',true);
select lives_ok($$insert into t67 values ('hm_thread', public.create_message_thread(
  'a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000004','d6700000-0000-0000-0000-000000000003']::uuid[],
  '', 'Can someone cover Saturday?'))$$,
  'A house manager starts a group conversation with a DSP and a PM');
select is((select count(*)::int from message_participants where thread_id=(select v from t67 where k='hm_thread')), 3,
  'The HM conversation has the creator and both recipients');
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='dsp_thread')), 1,
  'The HM (recipient) reads the DSP''s message');

-- PM → DSP
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000003"}',true);
select lives_ok($$insert into t67 values ('pm_thread', public.create_message_thread(
  'a6700000-0000-0000-0000-000000000001', array['d6700000-0000-0000-0000-000000000001']::uuid[],
  'ISP review', 'Please read the updated ISP before Friday.'))$$,
  'A program manager starts a conversation with a DSP');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='hm_thread'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000003','user','I can cover.')$$,
  'The PM replies in the conversation they were added to');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='pm_thread')), 1,
  'The DSP reads the PM''s message');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='pm_thread'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000001','user','Will do.')$$,
  'The DSP replies to the PM');

-- Refusals: plain sentences, never policy text, nothing left behind.
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000006']::uuid[], '', 'Hello')$$,
  'P0001', 'Choose staff members in this agency who can use messaging.',
  'A recipient from another agency is refused in plain language');
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000005']::uuid[], '', 'Hello')$$,
  'P0001', 'Choose staff members in this agency who can use messaging.',
  'An auditor recipient is refused in plain language');
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000002',
  array['d6700000-0000-0000-0000-000000000006']::uuid[], '', 'Hello')$$,
  'P0001', 'You do not have permission to start conversations.',
  'Starting a conversation inside another agency is refused in plain language');
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array[]::uuid[], '', 'Hello')$$,
  'P0001', 'Choose at least one staff member.', 'An empty recipient list is refused in plain language');
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000002']::uuid[], '', '   ')$$,
  'P0001', 'Write a message first.', 'An empty first message is refused in plain language');
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000002']::uuid[], '', 'About someone', 'e6700000-0000-0000-0000-000000000001')$$,
  'P0001', 'You can only link a conversation to an Individual you support.',
  'Linking an Individual the DSP does not support is refused in plain language');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000001']::uuid[], '', 'Hello')$$,
  'P0001', 'You do not have permission to start conversations.', 'An auditor cannot start a conversation');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000006"}',true);
select throws_ok($$select public.create_message_thread('a6700000-0000-0000-0000-000000000001',
  array['d6700000-0000-0000-0000-000000000001']::uuid[], '', 'Hello')$$,
  'P0001', 'You do not have permission to start conversations.',
  'A member of agency B cannot start a conversation in agency A');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from message_threads
  where kind='direct' and agency_id in ('a6700000-0000-0000-0000-000000000001','a6700000-0000-0000-0000-000000000002')), 3,
  'Refused creations left no thread behind (only the three good conversations exist)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='create_message_thread'
    and has_function_privilege('anon', p.oid, 'execute')), 0,
  'anon cannot execute create_message_thread');

-- ═════════════════════════════ D67 ═════════════════════════════
select is((select subject from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000001'),
  'Maple House', 'Maple House has a staff group named exactly after the site');
select is((select subject from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000002'),
  'Oak House', 'Oak House has its own staff group');
select is((select agency_id from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000003'),
  'a6700000-0000-0000-0000-000000000002'::uuid, 'Agency B''s Birch House group belongs to agency B');
select is((select count(*)::int from message_threads where kind='site_group'
  and site_id in ('c6700000-0000-0000-0000-000000000001','c6700000-0000-0000-0000-000000000002','c6700000-0000-0000-0000-000000000003')), 3,
  'Exactly one group per site');
insert into t67 values
 ('maple', (select id from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000001')),
 ('oak', (select id from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000002')),
 ('birch', (select id from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000003'));
-- T489 (20261218100000): the agency-wide PM oversees every house, so she
-- is site staff for each group; the administrator and auditor are not.
select is((select array_agg(user_id::text order by user_id) from message_participants where thread_id=(select v from t67 where k='maple')),
  array['d6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000002','d6700000-0000-0000-0000-000000000003'],
  'Maple House group = exactly its staff (home DSP + home HM + overseeing PM; no auditor, no admin)');
select is((select array_agg(user_id::text order by user_id) from message_participants where thread_id=(select v from t67 where k='oak')),
  array['d6700000-0000-0000-0000-000000000003','d6700000-0000-0000-0000-000000000004'],
  'Oak House group = exactly its home DSP + the overseeing PM');
select ok((select count(*) from audit_events where action='message_group.created'
  and target_id=(select v from t67 where k='maple') and actor_id is null and metadata->>'actor'='system') = 1,
  'Group creation is in the Activity log, attributed to the system');
select is((select count(*)::int from audit_events where action='message_group.member_joined'
  and target_id=(select v from t67 where k='maple')), 3, 'Each opening member''s join is in the Activity log');

-- A new site gets its group at creation, attributed to whoever added it.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000007"}',true);
insert into sites(id,agency_id,program_id,name) values
 ('c6700000-0000-0000-0000-000000000004','a6700000-0000-0000-0000-000000000001','b6700000-0000-0000-0000-000000000001','Cedar House');
select is((select subject from message_threads where kind='site_group' and site_id='c6700000-0000-0000-0000-000000000004'),
  'Cedar House', 'A new site gets its staff group at creation');
select is((select actor_id::text from audit_events where action='message_group.created'
  and metadata->>'site_id'='c6700000-0000-0000-0000-000000000004'),
  'd6700000-0000-0000-0000-000000000007', 'The new group''s creation is attributed to the staff member who added the house');

-- Members see the group without creating anything.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000001"}',true);
select is((select array_agg(subject) from message_threads where kind='site_group'), array['Maple House'],
  'The DSP sees their house group in their messages without creating it');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='maple'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000001','user','Van keys are on the hook.')$$,
  'A member posts in their house group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple') and kind='user'), 1,
  'Another member reads the group post');
select lives_ok($$update message_participants set last_read_at=now()
  where thread_id=(select v from t67 where k='maple') and user_id='d6700000-0000-0000-0000-000000000002'$$,
  'A member keeps their own read state in the group');

-- Non-members: nothing visible, nothing postable (same agency, other house).
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from message_threads where id=(select v from t67 where k='maple')), 0,
  'A DSP from another house cannot see the Maple House group');
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple')), 0,
  'A DSP from another house reads no Maple House group messages');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='maple'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004','user','Sneaking in.')$$,
  '42501', null, 'A non-member cannot post in the group');
-- Cross-agency.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple')), 0,
  'A member of another agency reads nothing from the group');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='maple'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000006','user','Cross-agency.')$$,
  '42501', null, 'A member of another agency cannot post in the group');
-- The auditor at the house is not a member.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000005"}',true);
select is((select count(*)::int from message_threads where kind='site_group'), 0,
  'An auditor whose home is the house is not in its staff group');

-- Nobody manages membership by hand, and nobody creates a group.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into message_participants(thread_id,agency_id,user_id,added_by)
  values ((select v from t67 where k='maple'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004','d6700000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A member cannot add someone to the house group by hand');
select throws_ok($$delete from message_participants where thread_id=(select v from t67 where k='maple')$$,
  '42501', null, 'A member cannot remove anyone from the house group');
select throws_ok($$insert into message_threads(agency_id,subject,created_by,kind,site_id)
  values ('a6700000-0000-0000-0000-000000000001','Fake group','d6700000-0000-0000-0000-000000000001','site_group','c6700000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A client cannot create a site group');

-- ── Assignments (D68: on/off): adding joins, removing leaves (actor = the person who changed it) ──
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000007"}',true);
insert into staff_assignments(id,agency_id,user_id,individual_id,site_id,starts_on) values
 ('f6700000-0000-0000-0000-000000000001','a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004',null,'c6700000-0000-0000-0000-000000000001',(now() at time zone 'America/Chicago')::date);
select ok(exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000004'), 'An extra-house assignment joins the group the moment it is added');
select is((select actor_id::text from audit_events where action='message_group.member_joined'
  and target_id=(select v from t67 where k='maple') and metadata->>'user_id'='d6700000-0000-0000-0000-000000000004'),
  'd6700000-0000-0000-0000-000000000007', 'The join is Activity-logged and attributed to the administrator who added the assignment');
select is((select metadata->>'reason' from audit_events where action='message_group.member_joined'
  and target_id=(select v from t67 where k='maple') and metadata->>'user_id'='d6700000-0000-0000-0000-000000000004'),
  'assignment', 'The log says the join came from a house assignment');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple') and kind='user'), 1,
  'The newly assigned DSP reads the house group');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000007"}',true);

-- D68: there is no last day — removing the assignment leaves at once.
delete from staff_assignments where id='f6700000-0000-0000-0000-000000000001';
select ok(exists (select 1 from staff_assignment_history where id='f6700000-0000-0000-0000-000000000001'
  and removed_by='d6700000-0000-0000-0000-000000000007'), 'The removed assignment is kept in assignment history');
select ok(not exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000004'), 'A removed assignment leaves the group');
select is((select actor_id::text from audit_events where action='message_group.member_left'
  and target_id=(select v from t67 where k='maple') and metadata->>'user_id'='d6700000-0000-0000-0000-000000000004'),
  'd6700000-0000-0000-0000-000000000007', 'The leave is Activity-logged and attributed to the person who removed the assignment');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple')), 0,
  'After leaving, the DSP reads nothing from the group');
reset role;

-- D68: no future start — a dated insert is on from today and joins; a
-- person-level assignment never joins the house group.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into staff_assignments(agency_id,user_id,individual_id,site_id,starts_on) values
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004',null,'c6700000-0000-0000-0000-000000000001',(now() at time zone 'America/Chicago')::date + 3),
 ('a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000001','e6700000-0000-0000-0000-000000000001','c6700000-0000-0000-0000-000000000002',(now() at time zone 'America/Chicago')::date);
select ok(exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000004'), 'D68: a start date in the future is not kept — the assignment is on now and joins');
select ok(not exists (select 1 from message_participants where thread_id=(select v from t67 where k='oak')
  and user_id='d6700000-0000-0000-0000-000000000001'), 'A one-person assignment does not join the house group (house-level assignments only)');
delete from staff_assignments where agency_id='a6700000-0000-0000-0000-000000000001'
  and user_id='d6700000-0000-0000-0000-000000000004' and site_id='c6700000-0000-0000-0000-000000000001' and individual_id is null;

-- ── Live gate: access ends with the assignment even before the list is synced ──
-- (D68: ending = setting a last day on any remaining path removes the row.)
insert into staff_assignments(id,agency_id,user_id,individual_id,site_id,starts_on) values
 ('f6700000-0000-0000-0000-000000000002','a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004',null,'c6700000-0000-0000-0000-000000000001',(now() at time zone 'America/Chicago')::date - 10);
alter table staff_assignments disable trigger staff_assignments_site_group_sync;
update staff_assignments set ends_on=(now() at time zone 'America/Chicago')::date - 1 where id='f6700000-0000-0000-0000-000000000002';
alter table staff_assignments enable trigger staff_assignments_site_group_sync;
select ok(exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000004'), 'Setup: the stale participant row is still there (sync bypassed)');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6700000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t67 where k='maple')), 0,
  'Live gate: an ended assignment reads nothing even with a stale participant row');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t67 where k='maple'),'a6700000-0000-0000-0000-000000000001','d6700000-0000-0000-0000-000000000004','user','Still here?')$$,
  '42501', null, 'Live gate: an ended assignment cannot post even with a stale participant row');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select private.sync_all_site_groups('scheduled_sync')$$, 'The scheduled reconcile runs');
select ok(not exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000004'), 'The scheduled reconcile removes the stale member');
select ok(exists (select 1 from audit_events where action='message_group.member_left'
  and target_id=(select v from t67 where k='maple') and metadata->>'source'='scheduled_sync'
  and actor_id is null and metadata->>'actor'='system'), 'The reconcile''s removal is logged as a system change');

-- ── Home house change moves the person; rename follows the site ──
update memberships set site_id='c6700000-0000-0000-0000-000000000002'
 where user_id='d6700000-0000-0000-0000-000000000002' and agency_id='a6700000-0000-0000-0000-000000000001';
select ok(not exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000002'), 'Moving the HM''s home house leaves the old house group');
select ok(exists (select 1 from message_participants where thread_id=(select v from t67 where k='oak')
  and user_id='d6700000-0000-0000-0000-000000000002'), '... and joins the new house group');
update sites set name='Maple Grove House' where id='c6700000-0000-0000-0000-000000000001';
select is((select subject from message_threads where id=(select v from t67 where k='maple')), 'Maple Grove House',
  'Renaming the site renames its group');
select ok(exists (select 1 from audit_events where action='message_group.renamed'
  and target_id=(select v from t67 where k='maple')), 'The rename is Activity-logged');

-- Turning a staff account off leaves every group.
update profiles set active=false where id='d6700000-0000-0000-0000-000000000001';
select ok(not exists (select 1 from message_participants where thread_id=(select v from t67 where k='maple')
  and user_id='d6700000-0000-0000-0000-000000000001'), 'A deactivated staff account leaves its house group');

-- Direct conversations are untouched by all of the above.
select is((select count(*)::int from message_participants where thread_id=(select v from t67 where k='hm_thread')), 3,
  'Group sync never touches direct conversations');

select * from finish();
rollback;
