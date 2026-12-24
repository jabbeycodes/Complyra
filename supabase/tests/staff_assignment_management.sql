-- T454 / T478 / T477 / D68: the additive staff assignment list, ON / OFF
-- (20261218140000_d68_assignment_on_off.sql; gate from 20261217100000).
--
-- D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere."
--   * add_staff_assignment(user, house | person) takes no date; the row is on
--     at once and grants access through the EXISTING access functions;
--     adding never touches the membership home or other rows.
--   * remove_staff_assignment(assignment) turns it off at once: the row
--     leaves staff_assignments (copied to staff_assignment_history), prior
--     visibility comes back, and the D67 house group drops the staffer via
--     the existing sync trigger.
--   * add / remove are Activity-logged naming the actor, never an
--     Individual's name; who / when lives there.
--   * Dated writes are gone: the dated RPC signatures no longer exist, an
--     insert with a last day is refused, a future start is on from today,
--     and any path that still end-dates a row removes it.
--   * Ended (history) rows grant nothing.
--   * Grant gating unchanged: members.manage_assignments (role default or a
--     per-person grant an administrator gives and revokes); T478 options for
--     a granted house manager; cross-agency refused.
-- Parity with src/data/staffAssignments.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(68);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4540000-0000-0000-0000-000000000001', 'Assignment test agency', 'ASGTEST-MO', 'MO', 'active'),
 ('a4540000-0000-0000-0000-000000000002', 'Other assignment agency', 'ASGOTHER-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'b4540000-0000-0000-0000-000000000001', 'Home A'),
 ('c4540000-0000-0000-0000-000000000002', 'a4540000-0000-0000-0000-000000000001', 'b4540000-0000-0000-0000-000000000001', 'Home B'),
 ('c4540000-0000-0000-0000-000000000003', 'a4540000-0000-0000-0000-000000000001', 'b4540000-0000-0000-0000-000000000001', 'Home C');
insert into programs (id, agency_id, name) values
 ('b4540000-0000-0000-0000-000000000002', 'a4540000-0000-0000-0000-000000000002', 'Other program');
insert into sites (id, agency_id, program_id, name) values
 ('c4540000-0000-0000-0000-000000000009', 'a4540000-0000-0000-0000-000000000002', 'b4540000-0000-0000-0000-000000000002', 'Other agency house');
insert into auth.users (id, email) values
 ('d4540000-0000-0000-0000-000000000001', 'asg-admin@example.invalid'),
 ('d4540000-0000-0000-0000-000000000002', 'asg-hm@example.invalid'),
 ('d4540000-0000-0000-0000-000000000003', 'asg-dsp@example.invalid'),
 ('d4540000-0000-0000-0000-000000000004', 'asg-rn@example.invalid'),
 ('d4540000-0000-0000-0000-000000000005', 'asg-other-admin@example.invalid'),
 ('d4540000-0000-0000-0000-000000000006', 'asg-former@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a4540000-0000-0000-0000-000000000001'
 where id::text like 'd4540000-%' and id <> 'd4540000-0000-0000-0000-000000000005';
update profiles set must_change_password = false, home_agency_id = 'a4540000-0000-0000-0000-000000000002'
 where id = 'd4540000-0000-0000-0000-000000000005';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c4540000-0000-0000-0000-000000000001'),
 ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c4540000-0000-0000-0000-000000000001'),
 ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000004', 'nurse', 'nurse', 'c4540000-0000-0000-0000-000000000001'),
 ('a4540000-0000-0000-0000-000000000002', 'd4540000-0000-0000-0000-000000000005', 'administrator', 'administrator', null),
 ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000006', 'dsp', 'dsp', 'c4540000-0000-0000-0000-000000000001');
insert into staff_assignments (id, agency_id, user_id, site_id, starts_on) values
 ('f4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000003',
  'c4540000-0000-0000-0000-000000000001', '2026-01-01');
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000001', 'Home A person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000002', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000002', 'Home B person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000003', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000003', 'Home C person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000009', 'a4540000-0000-0000-0000-000000000002', 'c4540000-0000-0000-0000-000000000009', 'Other agency person', '1980-01-01');
-- A note the DSP writes for the Home B person while assigned (read back after removal).
insert into isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
 ('f4540000-0000-0000-0000-000000000030', 'a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002',
  '2026', 'Program B', current_date - 30, current_date + 300, 'approved');
insert into shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name) values
 ('f4540000-0000-0000-0000-000000000031', 'a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002',
  'f4540000-0000-0000-0000-000000000030', current_date, 'day', 'DSP Home B note', 'd4540000-0000-0000-0000-000000000003', 'Test DSP');
-- A former Home B assignment of a second DSP, as the D68 migration leaves an
-- ended row: in history only (reason migrated_ended, original dates kept).
insert into staff_assignment_history
  (id, agency_id, user_id, individual_id, site_id, added_at, removed_at, removed_by, reason, legacy_starts_on, legacy_ends_on) values
 ('f4540000-0000-0000-0000-000000000040', 'a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000006',
  null, 'c4540000-0000-0000-0000-000000000002', now() - interval '200 days', now() - interval '100 days', null,
  'migrated_ended', '2026-01-01', '2026-06-01');

-- Assignment ids, captured as the table owner so no step depends on what a
-- caller's own RLS lets them see.
create temp table t68 (k text primary key, v uuid);
grant all on t68 to authenticated;

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Chicago')::date;
$$;
create function pg_temp.home_b_people() returns integer language sql stable as $$
  select count(*)::integer from individuals where site_id = 'c4540000-0000-0000-0000-000000000002';
$$;

select is((select permissions->>'members.manage_assignments' from role_permission_matrix where role_key = 'administrator'),
  'true', 'Seed: the administrator template holds members.manage_assignments');

-- ------------------------------------------------------- the on/off shape ----
select hasnt_function('public', 'add_staff_assignment', array['uuid', 'uuid', 'uuid', 'date'],
  'D68: the dated add signature is gone');
select hasnt_function('public', 'end_staff_assignment', array['uuid', 'date'],
  'D68: end-dating is gone');
select has_function('public', 'remove_staff_assignment', array['uuid'], 'D68: remove takes only the assignment');

-- ----------------------------------------------------------- before ------
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000003');
select is(pg_temp.home_b_people(), 0, 'Before: the Home A DSP cannot read Home B');
select throws_ok($$ select list_staff_assignments('d4540000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to manage assignments.', 'A DSP cannot list assignments');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000002') $$,
  '42501', 'You don''t have permission to manage assignments.', 'A house manager without the permission cannot add');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000005');
select throws_ok($$ select list_staff_assignments('d4540000-0000-0000-0000-000000000003') $$,
  'P0001', 'Staff member not found in your agency.', 'Another agency''s administrator cannot reach the staffer');
select throws_ok($$ select list_staff_assignment_options('d4540000-0000-0000-0000-000000000003') $$,
  'P0001', 'Staff member not found in your agency.', 'T478: another agency''s administrator gets no options for the staffer');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select throws_ok($$ select list_staff_assignment_options('d4540000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to manage assignments.', 'T478: an ungranted house manager cannot open the options');

-- ------------------------------------- ended (history) rows grant nothing ----
select pg_temp.as_user('d4540000-0000-0000-0000-000000000006');
select is(pg_temp.home_b_people(), 0, 'D68: a migrated ended Home B row grants no roster read');
select is(private.can_read_site('a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000002'), false,
  'D68: a migrated ended row does not place the former DSP at Home B (can_read_site)');
select is(private.can_read_individual('a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002'), false,
  'D68: a migrated ended row opens no Individual read (can_read_individual)');
select throws_ok($$ select count(*) from staff_assignment_history $$, '42501', null,
  'D68: clients cannot read assignment history');

-- ------------------------------------------------------- add a house ------
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000002')->>'site_name'),
  'Home B', 'The administrator adds Home B alongside the DSP''s home');
select is((select count(*)::integer from jsonb_array_elements(list_staff_assignments('d4540000-0000-0000-0000-000000000003')) r
    where r ? 'starts_on' or r ? 'ends_on'), 0, 'D68: listed rows carry no dates');
select is(jsonb_array_length(list_staff_assignments('d4540000-0000-0000-0000-000000000003')), 2,
  'The list shows the existing row and the new one');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000002') $$,
  'P0001', 'They already have this house.', 'No duplicate house row');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000001') $$,
  'P0001', 'This house is already their home house.', 'The home house is not an extra house');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004') $$,
  'P0001', 'Choose one house or one person.', 'A house or a person is required');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000002', 'e4540000-0000-0000-0000-000000000002') $$,
  'P0001', 'Choose one house or one person.', 'Not both');

reset role;
insert into t68 select 'dsp_b', id from staff_assignments
  where user_id = 'd4540000-0000-0000-0000-000000000003' and site_id = 'c4540000-0000-0000-0000-000000000002' and individual_id is null;
select is((select site_id from memberships where user_id = 'd4540000-0000-0000-0000-000000000003'),
  'c4540000-0000-0000-0000-000000000001'::uuid, 'Adding never touches the membership home');
select is((select count(*)::integer from staff_assignments where id = 'f4540000-0000-0000-0000-000000000001'), 1,
  'Adding never touches an existing row');
select is((select detail from audit_events where action = 'staff_assignment.added'
    and actor_id = 'd4540000-0000-0000-0000-000000000001'
    and target_id = 'd4540000-0000-0000-0000-000000000003' limit 1),
  (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000001') || ' added house "Home B" to '
    || (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000003') || '''s assignments.',
  'D68: the add entry names the actor and carries no date');
select is((select count(*)::integer from audit_events where action = 'staff_assignment.added'
    and target_id = 'd4540000-0000-0000-0000-000000000003' and (metadata ? 'starts_on' or metadata ? 'ends_on')), 0,
  'D68: the add entry metadata carries no dates');

set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000003');
select is(pg_temp.home_b_people(), 1, 'On: the existing access rules let the DSP read Home B');
select is(private.can_read_individual('a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002'), true,
  'On: the DSP reaches the Home B person (can_read_individual)');
select is((select count(*)::integer from shift_notes where id = 'f4540000-0000-0000-0000-000000000031'), 1,
  'On: the DSP reads their Home B note');

-- -------------------------------------------------- add one person ------
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 0, 'Before: the Home A nurse cannot read the Home B person');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000004', null, 'e4540000-0000-0000-0000-000000000002')->>'kind'),
  'person', 'The administrator adds one person to the nurse''s assignments');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004', null, 'e4540000-0000-0000-0000-000000000002') $$,
  'P0001', 'They already have this person.', 'No duplicate person row');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 1, 'On: the nurse caseload branch reads the new row');

-- ------------------------------------- no direct update / delete / dates ----
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
update staff_assignments set ends_on = pg_temp.today() - 5 where user_id = 'd4540000-0000-0000-0000-000000000003';
delete from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003';
reset role;
insert into t68 select 'rn_person', id from staff_assignments
  where user_id = 'd4540000-0000-0000-0000-000000000004' and individual_id = 'e4540000-0000-0000-0000-000000000002';
select is((select count(*)::integer from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'), 2,
  'A direct UPDATE or DELETE by a client changes nothing');
select throws_ok($$ insert into staff_assignments (agency_id, user_id, site_id, starts_on, ends_on)
    values ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000003',
      pg_temp.today() - 10, pg_temp.today() + 10) $$,
  'P0001', 'Assignments have no last day. Remove the assignment instead.', 'D68: an insert with a last day is refused');
insert into staff_assignments (agency_id, user_id, site_id, starts_on)
  values ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000003',
    pg_temp.today() + 30);
select is((select starts_on from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000004'
    and site_id = 'c4540000-0000-0000-0000-000000000003' and individual_id is null), pg_temp.today(),
  'D68: a start date in the future is not kept — the row is on from today');
-- A path that still end-dates (account deletion's shape) removes the row.
update staff_assignments set ends_on = pg_temp.today()
  where user_id = 'd4540000-0000-0000-0000-000000000004' and site_id = 'c4540000-0000-0000-0000-000000000003' and individual_id is null;
select is((select count(*)::integer from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000004'
    and site_id = 'c4540000-0000-0000-0000-000000000003' and individual_id is null), 0,
  'D68: end-dating a row removes it');
select is((select reason from staff_assignment_history where user_id = 'd4540000-0000-0000-0000-000000000004'
    and site_id = 'c4540000-0000-0000-0000-000000000003'), 'ended',
  'D68: …and it is kept in assignment history');

-- ---------------------------------------------------------- remove ------
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((remove_staff_assignment((select v from t68 where k = 'rn_person'))->>'kind'),
  'person', 'The administrator removes the nurse''s person assignment');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 0, 'Off: the nurse no longer reads that person (prior visibility restored)');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select lives_ok($$ select remove_staff_assignment((select v from t68 where k = 'dsp_b')) $$,
  'The administrator removes the DSP''s Home B row');
select throws_ok($$ select remove_staff_assignment((select v from t68 where k = 'dsp_b')) $$,
  'P0001', 'Assignment not found.', 'An assignment already removed cannot be removed again');
reset role;
select is((select count(*)::integer from staff_assignments where user_id in
    ('d4540000-0000-0000-0000-000000000003', 'd4540000-0000-0000-0000-000000000004')), 1,
  'Removed rows leave the current list (only the DSP''s original row is left)');
select is((select count(*)::integer from staff_assignment_history where reason = 'removed'
    and removed_by = 'd4540000-0000-0000-0000-000000000001'
    and user_id in ('d4540000-0000-0000-0000-000000000003', 'd4540000-0000-0000-0000-000000000004')), 2,
  'Each removal is kept in assignment history with who removed it');
select is((select count(*)::integer from audit_events where action = 'staff_assignment.removed'
    and actor_id = 'd4540000-0000-0000-0000-000000000001'
    and detail like (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000001') || ' removed %'), 2,
  'D68: each removal is Activity-logged naming the actor');
select is((select count(*)::integer from audit_events where action like 'staff_assignment.%'
    and agency_id = 'a4540000-0000-0000-0000-000000000001'
    and (coalesce(detail, '') || metadata::text) ilike '%Home B person%'), 0,
  'No Activity entry carries an Individual''s name');
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000003');
select is(private.can_read_site('a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000002'), false,
  'Off: the removed row no longer places the DSP at Home B (can_read_site)');
select is(private.can_read_individual('a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002'), false,
  'Off: no Individual read through a removed row (can_read_individual)');
select is(pg_temp.home_b_people(), 0, 'Off: the Home B roster is hidden again (prior visibility restored)');

-- ------------------------------- grantable to / revocable from one person --
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select throws_ok($$ insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by)
    values ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000002',
      'members.manage_assignments', 'd4540000-0000-0000-0000-000000000001') $$,
  '42501', null, 'No side door: the grant row is written only through the logged RPC');
select lives_ok($$ select set_pipeline_permission_grant('d4540000-0000-0000-0000-000000000002', 'members.manage_assignments', true) $$,
  'An administrator grants the house manager the permission');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select is(jsonb_array_length(list_staff_assignments('d4540000-0000-0000-0000-000000000003')), 1,
  'The granted house manager can list assignments (current ones only)');
select lives_ok($$ insert into t68 select 'rn_b', (add_staff_assignment('d4540000-0000-0000-0000-000000000004',
    'c4540000-0000-0000-0000-000000000002')->>'id')::uuid $$,
  'The granted house manager can add one');
-- T478: the granted Home A house manager's own scope is Home A only, yet the
-- options are the agency's houses minus the staffer's home (Home A) and the
-- houses they hold (the DSP's Home B row was removed, so it is offered again).
select is((select array_agg(h->>'name' order by h->>'name') from jsonb_array_elements(
    list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')->'houses') h),
  array['Home B', 'Home C'], 'T478: the granted house manager is offered houses outside their own scope, never the home house');
select is((select array_agg(h->>'name' order by h->>'name') from jsonb_array_elements(
    list_staff_assignment_options('d4540000-0000-0000-0000-000000000004')->'houses') h),
  array['Home C'], 'T478: a house they already have is not offered again');
select ok(list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')->'people' @> '[{"name": "Home C person", "site_name": "Home C"}]'::jsonb,
  'T478: people at other houses are offered, with their house');
select ok(not (list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')::text ilike '%Other agency%'),
  'T478: never another agency''s houses or people');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000003')->>'site_name'),
  'Home C', 'T478: the granted house manager adds a house outside their own scope');
reset role;
insert into t68 select 'dsp_c', id from staff_assignments
  where user_id = 'd4540000-0000-0000-0000-000000000003' and site_id = 'c4540000-0000-0000-0000-000000000003' and individual_id is null;
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select lives_ok($$ select remove_staff_assignment((select v from t68 where k = 'rn_b')) $$,
  'D68: the granted house manager can remove one');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000009') $$,
  'P0001', 'House not found.', 'T478: cross-agency house refused');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', null, 'e4540000-0000-0000-0000-000000000009') $$,
  'P0001', 'Person not found.', 'T478: cross-agency person refused');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000005', 'c4540000-0000-0000-0000-000000000003') $$,
  'P0001', 'Staff member not found in your agency.', 'T478: cross-agency staffer refused');
reset role;
select is((select detail from audit_events where action = 'staff_assignment.removed'
    and actor_id = 'd4540000-0000-0000-0000-000000000002' limit 1),
  (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000002') || ' removed house "Home B" from '
    || (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000004') || '''s assignments.',
  'D68: the granted house manager''s removal names them as the actor');
select is((select count(*)::integer from audit_events where action = 'access.permission_granted'
    and metadata->>'permission_key' = 'members.manage_assignments'
    and target_id = 'd4540000-0000-0000-0000-000000000002'), 1, 'The grant is logged');
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d4540000-0000-0000-0000-000000000002', 'members.manage_assignments', false) $$,
  'The administrator revokes it');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select throws_ok($$ select remove_staff_assignment((select v from t68 where k = 'dsp_c')) $$,
  '42501', 'You don''t have permission to manage assignments.', 'After the revoke the house manager cannot remove');
select throws_ok($$ select list_staff_assignment_options('d4540000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to manage assignments.', 'T478: after the revoke the options are refused too');

-- --------------------------------- the role default is an agency choice ----
reset role;
update agency_roles set permissions = permissions || '{"members.manage_assignments":false}'::jsonb
  where agency_id = 'a4540000-0000-0000-0000-000000000001' and template_key = 'administrator';
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select throws_ok($$ select list_staff_assignments('d4540000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to manage assignments.',
  'An agency that switches it off for administrators is obeyed (not role-locked in code)');

reset role;
select ok(exists(select 1 from pg_policies where tablename = 'staff_assignments'
    and policyname = 'staff_assignments_no_client_delete' and permissive = 'RESTRICTIVE'),
  'The no-delete guard is restrictive');

select * from finish();
rollback;
