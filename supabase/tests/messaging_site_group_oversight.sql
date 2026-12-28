-- T489 (20261218100000_t489_site_group_oversight.sql) — founder ruling,
-- D66 Therap parity + D67: OVERSIGHT SCOPE COUNTS AS SITE STAFF.
--
-- An agency-wide program manager with no home house and no assignment
-- oversees every house in her agency (private.can_read_site), so she is in
-- each house's staff group, reads and posts there, joins a new house's group
-- at creation, and leaves every group when the oversight ends — each change
-- Activity-logged with staff or system attribution, as #484. Seats that
-- oversee no house and belong to none get no group. Non-members (other
-- house, other agency, another agency's PM) stay refused at the data layer,
-- including by the live gate when the materialised list is stale. The
-- migration's backfill brings existing PMs in as system changes with no
-- in-thread note.
--
-- One transaction: now() is constant, so groups made here are "fresh".
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── Fixture: agency A (two houses), agency B (one house) ──
insert into agencies (id, name, agency_code, state_code, status) values
 ('a4890000-0000-0000-0000-000000000001','Oversight agency A','OVSA-MO','MO','active'),
 ('a4890000-0000-0000-0000-000000000002','Oversight agency B','OVSB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4890000-0000-0000-0000-000000000001','a4890000-0000-0000-0000-000000000001','Program A'),
 ('b4890000-0000-0000-0000-000000000002','a4890000-0000-0000-0000-000000000002','Program B');
insert into sites(id,agency_id,program_id,name) values
 ('c4890000-0000-0000-0000-000000000001','a4890000-0000-0000-0000-000000000001','b4890000-0000-0000-0000-000000000001','First House'),
 ('c4890000-0000-0000-0000-000000000002','a4890000-0000-0000-0000-000000000001','b4890000-0000-0000-0000-000000000001','Second House'),
 ('c4890000-0000-0000-0000-000000000003','a4890000-0000-0000-0000-000000000002','b4890000-0000-0000-0000-000000000002','Other Agency House');
insert into auth.users(id,email) values
 ('d4890000-0000-0000-0000-000000000001','ovs-pm@example.invalid'),
 ('d4890000-0000-0000-0000-000000000002','ovs-dsp1@example.invalid'),
 ('d4890000-0000-0000-0000-000000000003','ovs-dsp2@example.invalid'),
 ('d4890000-0000-0000-0000-000000000004','ovs-admin@example.invalid'),
 ('d4890000-0000-0000-0000-000000000005','ovs-hr@example.invalid'),
 ('d4890000-0000-0000-0000-000000000006','ovs-hm-floating@example.invalid'),
 ('d4890000-0000-0000-0000-000000000007','ovs-pm-b@example.invalid'),
 ('d4890000-0000-0000-0000-000000000008','ovs-dsp-b@example.invalid'),
 ('d4890000-0000-0000-0000-000000000009','ovs-pm2@example.invalid');
update profiles set must_change_password=false where id::text like 'd4890000-%';
update profiles set full_name='Program Manager A' where id='d4890000-0000-0000-0000-000000000001';
update profiles set full_name='Dsp First' where id='d4890000-0000-0000-0000-000000000002';
update profiles set full_name='Dsp Second' where id='d4890000-0000-0000-0000-000000000003';
update profiles set full_name='Administrator A' where id='d4890000-0000-0000-0000-000000000004';
update profiles set full_name='Hr A' where id='d4890000-0000-0000-0000-000000000005';
update profiles set full_name='House Manager No Home' where id='d4890000-0000-0000-0000-000000000006';
update profiles set full_name='Program Manager B' where id='d4890000-0000-0000-0000-000000000007';
update profiles set full_name='Dsp Other Agency' where id='d4890000-0000-0000-0000-000000000008';
update profiles set full_name='Program Manager Late' where id='d4890000-0000-0000-0000-000000000009';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000001','manager','program_manager',null),
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000002','dsp','dsp','c4890000-0000-0000-0000-000000000001'),
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000003','dsp','dsp','c4890000-0000-0000-0000-000000000002'),
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000005','hr','hr',null),
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000006','manager','house_manager',null),
 ('a4890000-0000-0000-0000-000000000002','d4890000-0000-0000-0000-000000000007','manager','program_manager',null),
 ('a4890000-0000-0000-0000-000000000002','d4890000-0000-0000-0000-000000000008','dsp','dsp','c4890000-0000-0000-0000-000000000003');

create temp table t489 (k text primary key, v uuid);
grant all on t489 to authenticated;
insert into t489 values
 ('first', (select id from message_threads where kind='site_group' and site_id='c4890000-0000-0000-0000-000000000001')),
 ('second', (select id from message_threads where kind='site_group' and site_id='c4890000-0000-0000-0000-000000000002')),
 ('other', (select id from message_threads where kind='site_group' and site_id='c4890000-0000-0000-0000-000000000003'));

-- ═══ 1. The agency-wide PM is site staff for every house she oversees ═══
select is(private.site_group_reason('c4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000001'),
  'oversight', 'The rule names house oversight as why the agency-wide PM belongs to the First House group');
select is((select array_agg(user_id::text order by user_id) from message_participants where thread_id=(select v from t489 where k='first')),
  array['d4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000002'],
  'First House group = its home DSP + the overseeing PM (no admin, HR or house manager without a house)');
select is((select array_agg(user_id::text order by user_id) from message_participants where thread_id=(select v from t489 where k='second')),
  array['d4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000003'],
  'A PM overseeing two houses is in the second house''s group too');
select is((select array_agg(user_id::text order by user_id) from message_participants where thread_id=(select v from t489 where k='other')),
  array['d4890000-0000-0000-0000-000000000007','d4890000-0000-0000-0000-000000000008'],
  'Oversight never crosses agencies: agency B''s house has only agency B''s DSP and PM');
select is((select count(*)::int from audit_events where action='message_group.member_joined'
  and metadata->>'user_id'='d4890000-0000-0000-0000-000000000001'
  and metadata->>'reason'='oversight' and actor_id is null and metadata->>'actor'='system'), 2,
  'Both oversight joins are in the Activity log as system changes with reason oversight');
select ok((select bool_and(detail like '%(house oversight)%') from audit_events where action='message_group.member_joined'
  and metadata->>'user_id'='d4890000-0000-0000-0000-000000000001'),
  'The Activity entry reads "(house oversight)"');

-- She sees both groups, reads and posts, as herself.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000002"}',true);
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000002','user','Fire drill done.')$$,
  'Setup: a home DSP posts in the First House group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000001"}',true);
select is((select array_agg(subject order by subject) from message_threads where kind='site_group'),
  array['First House','Second House'], 'The PM sees both overseen house groups in her messages without creating them');
select is((select count(*)::int from messages where thread_id=(select v from t489 where k='first') and kind='user'), 1,
  'The PM reads the First House group');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000001','user','Thanks, logged.')$$,
  'The PM posts in the First House group');
select lives_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='second'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000001','user','Staff meeting at 3.')$$,
  'The PM posts in the Second House group');
select is((select count(*)::int from message_participants where thread_id=(select v from t489 where k='first')), 2,
  'The PM sees the First House member list');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t489 where k='second') and sender_id='d4890000-0000-0000-0000-000000000001'), 1,
  'A Second House DSP reads the PM''s post');

-- ═══ 2. Seats with no house and no oversight: no group ═══
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from message_threads where kind='site_group'), 0,
  'An administrator with no house and no assignment has no house group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000005"}',true);
select is((select count(*)::int from message_threads where kind='site_group'), 0,
  'An HR seat with no house has no house group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from message_threads where kind='site_group'), 0,
  'A house manager with no house and no assignment has no house group');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000006','user','Hello?')$$,
  '42501', null, 'A seat outside the group cannot post in it');

-- ═══ 3. Non-members stay refused at the data layer ═══
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t489 where k='first')), 0,
  'A DSP from the other house reads nothing from the First House group');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000003','user','Sneaking in.')$$,
  '42501', null, 'A DSP from the other house cannot post in the First House group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000007"}',true);
select is((select count(*)::int from message_threads where id in ((select v from t489 where k='first'),(select v from t489 where k='second'))), 0,
  'Another agency''s PM cannot see agency A''s house groups');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000007','user','Cross-agency.')$$,
  '42501', null, 'Another agency''s PM cannot post in agency A''s house group');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into message_participants(thread_id,agency_id,user_id,added_by)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000004','d4890000-0000-0000-0000-000000000001')$$,
  '42501', null, 'Oversight does not let the PM add anyone to a house group by hand');

-- ═══ 4. A new house: the overseeing PM joins at creation (actor = who added it) ═══
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000004"}',true);
insert into sites(id,agency_id,program_id,name) values
 ('c4890000-0000-0000-0000-000000000004','a4890000-0000-0000-0000-000000000001','b4890000-0000-0000-0000-000000000001','Third House');
insert into t489 values ('third', (select id from message_threads where kind='site_group' and site_id='c4890000-0000-0000-0000-000000000004'));
select ok(exists (select 1 from message_participants where thread_id=(select v from t489 where k='third')
  and user_id='d4890000-0000-0000-0000-000000000001'), 'The overseeing PM is in a new house''s group from its creation');
select is((select actor_id::text from audit_events where action='message_group.member_joined'
  and target_id=(select v from t489 where k='third') and metadata->>'user_id'='d4890000-0000-0000-0000-000000000001'),
  'd4890000-0000-0000-0000-000000000004', 'That join is attributed to the administrator who added the house');

-- ═══ 5. Removing oversight removes membership (actor = who changed it) ═══
update memberships set role='hr', role_key='hr'
 where user_id='d4890000-0000-0000-0000-000000000001' and agency_id='a4890000-0000-0000-0000-000000000001';
select is((select count(*)::int from message_participants
  where user_id='d4890000-0000-0000-0000-000000000001'
    and thread_id in (select v from t489 where k in ('first','second','third'))), 0,
  'When her role no longer oversees houses, the PM leaves every house group');
select is((select count(*)::int from audit_events where action='message_group.member_left'
  and metadata->>'user_id'='d4890000-0000-0000-0000-000000000001'
  and actor_id='d4890000-0000-0000-0000-000000000004' and metadata->>'actor'='staff'
  and metadata->>'source'='membership'), 3,
  'Each leave is Activity-logged and attributed to the administrator who changed the role');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from message_threads where kind='site_group'), 0,
  'After oversight ends she sees no house group');
select throws_ok($$insert into messages(thread_id,agency_id,sender_id,kind,body)
  values ((select v from t489 where k='first'),'a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000001','user','Still here?')$$,
  '42501', null, 'After oversight ends she cannot post in a house group');
reset role;

-- Oversight restored: she rejoins (a role change back is synced too).
update memberships set role='manager', role_key='program_manager'
 where user_id='d4890000-0000-0000-0000-000000000001' and agency_id='a4890000-0000-0000-0000-000000000001';
select is((select count(*)::int from message_participants
  where user_id='d4890000-0000-0000-0000-000000000001'
    and thread_id in (select v from t489 where k in ('first','second','third'))), 3,
  'Made a program manager again, she rejoins every house group');

-- ═══ 6. Live gate: oversight lost with the sync bypassed still refuses ═══
alter table memberships disable trigger memberships_site_group_sync;
update memberships set expires_on=(now() at time zone 'America/Chicago')::date - 1
 where user_id='d4890000-0000-0000-0000-000000000001' and agency_id='a4890000-0000-0000-0000-000000000001';
alter table memberships enable trigger memberships_site_group_sync;
select ok(exists (select 1 from message_participants where thread_id=(select v from t489 where k='first')
  and user_id='d4890000-0000-0000-0000-000000000001'), 'Setup: her stale participant row is still there (sync bypassed)');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4890000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from messages where thread_id=(select v from t489 where k='first')), 0,
  'Live gate: with her access expired she reads nothing, even with a stale participant row');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select private.sync_all_site_groups('scheduled_sync')$$, 'The scheduled reconcile runs');
select ok(not exists (select 1 from message_participants where user_id='d4890000-0000-0000-0000-000000000001'
  and thread_id in (select v from t489 where k in ('first','second','third'))),
  'The reconcile removes her from every house group once her access has expired');

-- ═══ 7. Backfill: an existing PM missed by the old rule is brought in ═══
alter table memberships disable trigger memberships_site_group_sync;
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4890000-0000-0000-0000-000000000001','d4890000-0000-0000-0000-000000000009','manager','program_manager',null);
alter table memberships enable trigger memberships_site_group_sync;
select lives_ok($$select private.sync_all_site_groups('oversight_backfill')$$,
  'The oversight backfill runs');
select is((select count(*)::int from audit_events where action='message_group.member_joined'
  and metadata->>'user_id'='d4890000-0000-0000-0000-000000000009'
  and metadata->>'source'='oversight_backfill' and metadata->>'reason'='oversight'
  and actor_id is null and metadata->>'actor'='system'
  and detail like '%when house oversight was added to house staff groups%'), 3,
  'The backfill adds the existing PM to all three house groups, logged as system changes');
select is((select count(*)::int from messages where kind='system' and body='Program Manager Late joined this house group.'), 0,
  'The backfill posts no "joined" note in the groups');

select * from finish();
rollback;
