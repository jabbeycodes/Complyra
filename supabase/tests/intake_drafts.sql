-- D62 (20261218180000_d62_intake_drafts.sql, founder ruling 2026-12-17,
-- closes T17): Intake drafts are a work queue, never live Individuals.
-- A draft is unreachable by direct table reads (no client privileges or
-- policies), is not in public.individuals (so no roster / count / score /
-- obligation sees it), resumes with what was entered, discards (row gone,
-- Activity entry kept), and activates into EXACTLY ONE Individual through the
-- create insert + trigger. intake.save_draft / intake.activate are refused to
-- ungranted seats at the data layer, and a per-person grant opens activation
-- (revoke closes it). Every step is Activity-logged with the actor and no
-- prospective-Individual details. Parity with src/data/intakeDrafts.test.ts.
-- Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(46);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0620000-0000-0000-0000-000000000001', 'Intake draft test agency', 'D62TEST-MO', 'MO', 'active'),
 ('a0620000-0000-0000-0000-000000000002', 'Other intake agency', 'D62OTHER-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0620000-0000-0000-0000-000000000001', 'a0620000-0000-0000-0000-000000000001', 'Program'),
 ('b0620000-0000-0000-0000-000000000002', 'a0620000-0000-0000-0000-000000000002', 'Other program');
insert into sites (id, agency_id, program_id, name) values
 ('c0620000-0000-0000-0000-000000000001', 'a0620000-0000-0000-0000-000000000001', 'b0620000-0000-0000-0000-000000000001', 'Home A'),
 ('c0620000-0000-0000-0000-000000000002', 'a0620000-0000-0000-0000-000000000001', 'b0620000-0000-0000-0000-000000000001', 'Home B'),
 ('c0620000-0000-0000-0000-000000000009', 'a0620000-0000-0000-0000-000000000002', 'b0620000-0000-0000-0000-000000000002', 'Other agency house');
insert into auth.users (id, email) values
 ('d0620000-0000-0000-0000-000000000001', 'd62-admin@example.invalid'),
 ('d0620000-0000-0000-0000-000000000002', 'd62-hm@example.invalid'),
 ('d0620000-0000-0000-0000-000000000003', 'd62-dsp@example.invalid'),
 ('d0620000-0000-0000-0000-000000000004', 'd62-rn@example.invalid'),
 ('d0620000-0000-0000-0000-000000000005', 'd62-other-admin@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a0620000-0000-0000-0000-000000000001'
 where id::text like 'd0620000-%' and id <> 'd0620000-0000-0000-0000-000000000005';
update profiles set must_change_password = false, home_agency_id = 'a0620000-0000-0000-0000-000000000002'
 where id = 'd0620000-0000-0000-0000-000000000005';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a0620000-0000-0000-0000-000000000001', 'd0620000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a0620000-0000-0000-0000-000000000001', 'd0620000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c0620000-0000-0000-0000-000000000001'),
 ('a0620000-0000-0000-0000-000000000001', 'd0620000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c0620000-0000-0000-0000-000000000001'),
 ('a0620000-0000-0000-0000-000000000001', 'd0620000-0000-0000-0000-000000000004', 'nurse', 'nurse', 'c0620000-0000-0000-0000-000000000001'),
 ('a0620000-0000-0000-0000-000000000002', 'd0620000-0000-0000-0000-000000000005', 'administrator', 'administrator', null);

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
-- Draft ids captured from the RPCs (written as the authenticated caller).
create table pg_temp.d62_ids (k text primary key, id uuid not null);
grant all on pg_temp.d62_ids to authenticated;
create function pg_temp.draft(p_key text) returns uuid language sql stable as $$
  select id from pg_temp.d62_ids where k = p_key;
$$;
grant execute on function pg_temp.draft(text) to authenticated;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ------------------------------------------------------------- seed ------
select is((select permissions->>'intake.activate' from role_permission_matrix where role_key = 'nurse'),
  'true', 'Seed: the nurse template holds intake.activate (an Intake-running seat)');
select is((select permissions->>'intake.save_draft' from role_permission_matrix where role_key = 'dsp'),
  'false', 'Seed: the DSP template does not hold intake.save_draft');

-- ------------------------------------------------- save a partial draft --
set local role authenticated;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000002');
select lives_ok($$
  insert into pg_temp.d62_ids
  select 'a', (save_intake_draft(null, '{"fullName":"Draft test person"}'::jsonb)->>'id')::uuid
$$, 'A house manager saves a draft with only a name (no required-field wall)');
select throws_ok($$ select count(*) from intake_drafts $$,
  '42501', null, 'Drafts are not readable by direct table access');
select is((select count(*)::integer from individuals where agency_id = 'a0620000-0000-0000-0000-000000000001'), 0,
  'A draft is not a live Individual: the roster is still empty');
select is(jsonb_array_length(list_intake_drafts()), 1, 'The draft is on the Intake drafts list');
select is(list_intake_drafts()->0->'fields'->>'fullName', 'Draft test person', 'Resume returns what was entered');
select is(list_intake_drafts()->0->>'started_by', 'd0620000-0000-0000-0000-000000000002', 'The list says who started it');

select is((save_intake_draft(pg_temp.draft('a'),
    '{"fullName":"Draft test person","goesBy":"DTP","siteId":"c0620000-0000-0000-0000-000000000001"}'::jsonb, 1)->>'id')::uuid,
  pg_temp.draft('a'), 'Saving changes updates the same draft');
select throws_ok($$ select save_intake_draft(pg_temp.draft('a'), '{"fullName":"Stale overwrite"}'::jsonb, 1) $$,
  'P0001', 'This intake draft was updated by someone else. Refresh the drafts list and resume it to see the latest details.',
  'A stale draft save is refused and does not overwrite newer edits');
select is(jsonb_array_length(list_intake_drafts()), 1, 'Still one draft');
select is(list_intake_drafts()->0->'fields'->>'goesBy', 'DTP', 'The saved change is there on resume');
select is(list_intake_drafts()->0->>'site_name', 'Home A', 'The list names the program site');
select throws_ok($$ select save_intake_draft(null, '{}'::jsonb) $$,
  'P0001', 'Enter at least one detail before saving a draft.', 'An empty draft is refused');
select throws_ok($$ select save_intake_draft(null, '{"dateOfBirth":"2026-02-31"}'::jsonb) $$,
  'P0001', 'Enter a valid date, or leave it blank for now.', 'A wrong date is refused (partial is fine, wrong is not)');
select throws_ok($$ select save_intake_draft(null, '{"siteId":"c0620000-0000-0000-0000-000000000002"}'::jsonb) $$,
  'P0001', 'Choose a program site you can add Individuals to.', 'A house manager cannot file a draft at another house');

-- -------------------------------------------------- site scope on activate --
select pg_temp.as_user('d0620000-0000-0000-0000-000000000001');
insert into pg_temp.d62_ids
select 'other_site', (save_intake_draft(null, '{"fullName":"Home B draft","siteId":"c0620000-0000-0000-0000-000000000002"}'::jsonb)->>'id')::uuid;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000002');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Home B draft', '1990-04-02', pg_temp.draft('other_site'), 1)
$$, 'P0001', 'That intake draft was not found.', 'A house manager cannot activate another site''s draft');
reset role;
select set_config('request.jwt.claims', '', true);
insert into staff_assignments (agency_id, user_id, site_id, starts_on)
values ('a0620000-0000-0000-0000-000000000001', 'd0620000-0000-0000-0000-000000000002',
  'c0620000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date);
set local role authenticated;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000002');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Home B draft', '1990-04-02', pg_temp.draft('other_site'), 1)
$$, 'P0001', 'House managers can add individuals to their own site.',
  'A house manager with an extra house assignment still cannot activate that house''s draft');
reset role;
select set_config('request.jwt.claims', '', true);
delete from staff_assignments
 where agency_id = 'a0620000-0000-0000-0000-000000000001'
   and user_id = 'd0620000-0000-0000-0000-000000000002'
   and site_id = 'c0620000-0000-0000-0000-000000000002';
set local role authenticated;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000001');
select lives_ok($$ select discard_intake_draft(pg_temp.draft('other_site')) $$,
  'The other site''s draft was untouched and can still be discarded by an admin');

-- -------------------------------------------------- ungranted seat ------
select pg_temp.as_user('d0620000-0000-0000-0000-000000000003');
select throws_ok($$ select save_intake_draft(null, '{"fullName":"Draft test person 2"}'::jsonb) $$,
  'P0001', 'You do not have permission to save intake drafts.', 'A DSP cannot save a draft');
select throws_ok($$ select list_intake_drafts() $$,
  'P0001', 'You do not have permission to see intake drafts.', 'A DSP cannot list drafts');
select throws_ok($$ select discard_intake_draft(pg_temp.draft('a')) $$,
  'P0001', 'You do not have permission to discard intake drafts.', 'A DSP cannot discard a draft');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Draft test person', '1990-04-02', pg_temp.draft('a'), 2)
$$, 'P0001', 'You do not have permission to activate an Individual.', 'A DSP cannot activate a draft (the activation trigger refuses)');
select pg_temp.as_user('d0620000-0000-0000-0000-000000000005');
select is(jsonb_array_length(list_intake_drafts()), 0, 'Another agency never sees the draft');

-- ---------------------------------------------------------- activate ------
select pg_temp.as_user('d0620000-0000-0000-0000-000000000004');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Draft test person', '1990-04-02', pg_temp.draft('a'), 1)
$$, 'P0001', 'This intake draft was updated by someone else. Refresh the drafts list and resume it before activating.',
  'A stale activation version is refused');
select lives_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Draft test person', '1990-04-02', pg_temp.draft('a'), 2)
$$, 'A nurse activates the completed intake');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_version)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001',
    'Another test person', '1991-01-01', pg_temp.draft('a'), 2)
$$, 'P0001', 'That intake draft was already activated.', 'A draft cannot be activated twice');
select is(jsonb_array_length(list_intake_drafts()), 0, 'The activated draft leaves the drafts list');
select throws_ok($$ select save_intake_draft(pg_temp.draft('a'), '{"fullName":"Draft test person"}'::jsonb, 2) $$,
  'P0001', 'That intake draft was not found. It may have been activated or discarded.',
  'An activated draft cannot be edited back into the queue');

reset role;
select set_config('request.jwt.claims', '', true);
select is((select count(*)::integer from individuals where intake_draft_id = pg_temp.draft('a')), 1,
  'Activation created exactly one live Individual');
select is((select count(*)::integer from individuals where agency_id = 'a0620000-0000-0000-0000-000000000001'), 1,
  'And nothing else');
select is((select status || ':' || fields::text from intake_drafts where id = pg_temp.draft('a')), 'activated:{}',
  'The draft row is marked activated and its details are scrubbed');
select is((select activated_individual_id from intake_drafts where id = pg_temp.draft('a')),
  (select id from individuals where intake_draft_id = pg_temp.draft('a')), 'The draft links to its one Individual');
select throws_ok($$ update individuals set intake_draft_id = gen_random_uuid() where intake_draft_id = pg_temp.draft('a') $$,
  'P0001', 'An Individual''s intake draft link cannot be changed.', 'The link cannot be rewritten');

-- ------------------------------------------------------ Activity log -----
select is((select count(*)::integer from audit_events where action = 'intake_draft.created'
    and actor_id = 'd0620000-0000-0000-0000-000000000002' and target_id = pg_temp.draft('a')), 1,
  'Draft creation is logged with the actor');
select is((select count(*)::integer from audit_events where action = 'intake_draft.updated'
    and actor_id = 'd0620000-0000-0000-0000-000000000002' and target_id = pg_temp.draft('a')), 1,
  'Saving changes is logged with the actor');
select is((select count(*)::integer from audit_events where action = 'intake_draft.activated'
    and actor_id = 'd0620000-0000-0000-0000-000000000004'
    and metadata->>'intake_draft_id' = pg_temp.draft('a')::text), 1,
  'Activation is logged with the actor');
select is((select count(*)::integer from audit_events where action like 'intake_draft.%'
    and agency_id = 'a0620000-0000-0000-0000-000000000001' and detail like '%Draft test person%'), 0,
  'No Activity entry carries the prospective Individual''s details');

-- ---------------------------------------------------------- discard ------
set local role authenticated;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000002');
insert into pg_temp.d62_ids
select 'b', (save_intake_draft(null, '{"fullName":"Discard test person"}'::jsonb)->>'id')::uuid;
select lives_ok($$ select discard_intake_draft(pg_temp.draft('b')) $$, 'A house manager discards a draft');
select is(jsonb_array_length(list_intake_drafts()), 0, 'The discarded draft is gone from the list');
select throws_ok($$ select discard_intake_draft(pg_temp.draft('b')) $$,
  'P0001', 'That intake draft was not found. It may have been activated or discarded.', 'It cannot be discarded twice');
reset role;
select set_config('request.jwt.claims', '', true);
select is((select count(*)::integer from intake_drafts where id = pg_temp.draft('b')), 0,
  'Discarding removes the row and its details');
select is((select count(*)::integer from audit_events where action = 'intake_draft.discarded'
    and actor_id = 'd0620000-0000-0000-0000-000000000002' and target_id = pg_temp.draft('b')), 1,
  'The discard is logged with the actor');

-- ------------------------------- activation is a grantable capability ----
update agency_roles set permissions = permissions || '{"intake.activate": false}'::jsonb
 where agency_id = 'a0620000-0000-0000-0000-000000000001' and template_key = 'nurse';
set local role authenticated;
select pg_temp.as_user('d0620000-0000-0000-0000-000000000004');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001', 'Grant test person', '1992-01-01')
$$, '42501', null, 'With intake.activate switched off for the role, the nurse cannot create a live Individual');
select pg_temp.as_user('d0620000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d0620000-0000-0000-0000-000000000004', 'intake.activate', true) $$,
  'An administrator grants intake.activate to that one nurse');
select pg_temp.as_user('d0620000-0000-0000-0000-000000000004');
select lives_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth)
  values ('a0620000-0000-0000-0000-000000000001', 'c0620000-0000-0000-0000-000000000001', 'Grant test person', '1992-01-01')
$$, 'The per-person grant opens activation');

select * from finish();
rollback;
