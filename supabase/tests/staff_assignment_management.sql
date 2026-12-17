-- T454 (20261217100000_staff_assignment_management.sql): the additive staff
-- assignment list. add_staff_assignment / end_staff_assignment /
-- list_staff_assignments refuse without members.manage_assignments (the
-- administrator default, or a per-person grant an administrator gives and
-- revokes); adding never touches the membership home or other rows; a new
-- row grants access through the EXISTING access functions; end-dating stops
-- new-work access under the existing rules and never deletes; every add /
-- end is Activity-logged without an Individual's name; clients cannot update
-- or delete rows directly. Parity with src/data/staffAssignments.test.ts.
-- T478 (20261217130000): list_staff_assignment_options gives a GRANTED house
-- manager the agency's houses / people (not their own scope), behind the same
-- gate; ungranted and cross-agency callers are refused. T477: the add / end
-- Activity detail names the actor.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(57);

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
 ('d4540000-0000-0000-0000-000000000005', 'asg-other-admin@example.invalid');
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
 ('a4540000-0000-0000-0000-000000000002', 'd4540000-0000-0000-0000-000000000005', 'administrator', 'administrator', null);
insert into staff_assignments (id, agency_id, user_id, site_id, starts_on) values
 ('f4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000003',
  'c4540000-0000-0000-0000-000000000001', '2026-01-01');
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e4540000-0000-0000-0000-000000000001', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000001', 'Home A person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000002', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000002', 'Home B person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000003', 'a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000003', 'Home C person', '1980-01-01'),
 ('e4540000-0000-0000-0000-000000000009', 'a4540000-0000-0000-0000-000000000002', 'c4540000-0000-0000-0000-000000000009', 'Other agency person', '1980-01-01');
-- A note the DSP wrote for the Home B person (read back after end-dating).
insert into isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
 ('f4540000-0000-0000-0000-000000000030', 'a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002',
  '2026', 'Program B', current_date - 30, current_date + 300, 'approved');
insert into shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name) values
 ('f4540000-0000-0000-0000-000000000031', 'a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002',
  'f4540000-0000-0000-0000-000000000030', current_date, 'day', 'DSP Home B note', 'd4540000-0000-0000-0000-000000000003', 'Test DSP');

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

-- ------------------------------------------------------- add a house ------
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000002')->>'site_name'),
  'Home B', 'The administrator adds Home B alongside the DSP''s home');
select is(jsonb_array_length(list_staff_assignments('d4540000-0000-0000-0000-000000000003')), 2,
  'The list shows the existing row and the new one');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000002') $$,
  'P0001', 'They already have a current assignment to this house.', 'No duplicate current house row');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000001') $$,
  'P0001', 'This house is already their home house.', 'The home house is not an extra house');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000002', null, pg_temp.today() + 1) $$,
  'P0001', 'The start date cannot be in the future.', 'No future start dates');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004') $$,
  'P0001', 'Choose one house or one person.', 'A house or a person is required');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000002', 'e4540000-0000-0000-0000-000000000002') $$,
  'P0001', 'Choose one house or one person.', 'Not both');

reset role;
select is((select site_id from memberships where user_id = 'd4540000-0000-0000-0000-000000000003'),
  'c4540000-0000-0000-0000-000000000001'::uuid, 'Adding never touches the membership home');
select is((select ends_on from staff_assignments where id = 'f4540000-0000-0000-0000-000000000001'), null::date,
  'Adding never touches an existing row');
select is((select starts_on from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'
    and site_id = 'c4540000-0000-0000-0000-000000000002'), pg_temp.today(), 'The start date defaults to today');
select ok((select detail from audit_events where action = 'staff_assignment.added'
    and actor_id = 'd4540000-0000-0000-0000-000000000001'
    and target_id = 'd4540000-0000-0000-0000-000000000003' limit 1)
    like (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000001') || ' added an assignment for %',
  'T477: the add entry names the actor');
select is((select count(*)::integer from audit_events where action = 'staff_assignment.added'
    and actor_id = 'd4540000-0000-0000-0000-000000000001' and target_type = 'profile'
    and target_id = 'd4540000-0000-0000-0000-000000000003'
    and metadata->>'site_id' = 'c4540000-0000-0000-0000-000000000002'), 1,
  'The add is logged: actor, staffer, the house');

set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000003');
select is(pg_temp.home_b_people(), 1, 'After: the existing access rules let the DSP read Home B');

-- -------------------------------------------------- add one person ------
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 0, 'Before: the Home A nurse cannot read the Home B person');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000004', null, 'e4540000-0000-0000-0000-000000000002')->>'kind'),
  'person', 'The administrator adds one person to the nurse''s assignments');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 1, 'After: the nurse caseload branch reads the new row');
reset role;
select is((select count(*)::integer from audit_events where action like 'staff_assignment.%'
    and agency_id = 'a4540000-0000-0000-0000-000000000001'
    and (coalesce(detail, '') || metadata::text) ilike '%Home B person%'), 0,
  'No Activity entry carries an Individual''s name');

-- ------------------------------------------- no direct update / delete ----
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
update staff_assignments set ends_on = pg_temp.today() - 5 where user_id = 'd4540000-0000-0000-0000-000000000003';
delete from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003';
reset role;
select is((select count(*)::integer from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'
    and ends_on is null), 2, 'A direct UPDATE or DELETE by a client changes nothing');

-- ------------------------------------------------------------- end -------
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select is((end_staff_assignment((select id from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000004'
    and individual_id = 'e4540000-0000-0000-0000-000000000002'), pg_temp.today() - 1)->>'ends_on')::date,
  pg_temp.today() - 1, 'The administrator ends the nurse''s person assignment (last day yesterday)');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000004');
select is(pg_temp.home_b_people(), 0, 'After the end date the nurse no longer reads that person');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select lives_ok($$ select end_staff_assignment((select id from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'
    and site_id = 'c4540000-0000-0000-0000-000000000002'), pg_temp.today() - 1) $$, 'The administrator ends the DSP''s Home B row');
select throws_ok($$ select end_staff_assignment((select id from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'
    and site_id = 'c4540000-0000-0000-0000-000000000002'), pg_temp.today()) $$,
  'P0001', 'This assignment has already ended.', 'An ended row cannot be ended again');
select throws_ok($$ select end_staff_assignment('f4540000-0000-0000-0000-000000000001', pg_temp.today() - 2) $$,
  'P0001', 'The last day cannot be earlier than yesterday.', 'No back-dated end before yesterday');
reset role;
select is((select count(*)::integer from staff_assignments where user_id in
    ('d4540000-0000-0000-0000-000000000003', 'd4540000-0000-0000-0000-000000000004')), 3, 'Ending never deletes');
select is((select count(*)::integer from audit_events where action = 'staff_assignment.ended'
    and actor_id = 'd4540000-0000-0000-0000-000000000001'), 2, 'Each end is logged');
select is((select count(*)::integer from audit_events where action = 'staff_assignment.ended'
    and actor_id = 'd4540000-0000-0000-0000-000000000001'
    and detail like (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000001') || ' ended an assignment for %'), 2,
  'T477: each end entry names the actor');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000003');
select is(private.can_read_site('a4540000-0000-0000-0000-000000000001', 'c4540000-0000-0000-0000-000000000002'), false,
  'The ended row no longer places the DSP at Home B (can_read_site)');
-- Existing rule, unchanged: the DSP read scope (private.can_read_individual
-- -> dsp_works_at_site, used by every notes / MAR policy) ignores ends_on so
-- a former DSP can still read and correct their own notes.
select is(private.can_read_individual('a4540000-0000-0000-0000-000000000001', 'e4540000-0000-0000-0000-000000000002'), true,
  'Existing rule, unchanged: DSP read scope ignores ends_on (can_read_individual)');
set local role authenticated;
select is((select count(*)::integer from shift_notes where id = 'f4540000-0000-0000-0000-000000000031'), 1,
  'Existing rule, unchanged: the former DSP still reads their own Home B note');
-- Also existing and unchanged by T454: the Individual roster row itself sits
-- behind the restrictive audit_site_scope policy (can_read_site, which
-- respects ends_on) on public.individuals, so it hides once a NON-home
-- house row ends. The membership home house never hides (access_boundaries).
select is(pg_temp.home_b_people(), 0,
  'Existing site scope, unchanged: the ended non-home house''s roster row is hidden');

-- ------------------------------- grantable to / revocable from one person --
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select throws_ok($$ insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by)
    values ('a4540000-0000-0000-0000-000000000001', 'd4540000-0000-0000-0000-000000000002',
      'members.manage_assignments', 'd4540000-0000-0000-0000-000000000001') $$,
  '42501', null, 'No side door: the grant row is written only through the logged RPC');
select lives_ok($$ select set_pipeline_permission_grant('d4540000-0000-0000-0000-000000000002', 'members.manage_assignments', true) $$,
  'An administrator grants the house manager the permission');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select is(jsonb_array_length(list_staff_assignments('d4540000-0000-0000-0000-000000000003')), 2,
  'The granted house manager can list assignments');
select lives_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000004', 'c4540000-0000-0000-0000-000000000002') $$,
  'The granted house manager can add one');
-- T478: the granted Home A house manager's own scope is Home A only, yet the
-- options are the agency's houses minus the staffer's home (Home A) and the
-- houses they already hold (the DSP's Home B row ended yesterday, so it is
-- offered again).
select is((select array_agg(h->>'name' order by h->>'name') from jsonb_array_elements(
    list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')->'houses') h),
  array['Home B', 'Home C'], 'T478: the granted house manager is offered houses outside their own scope, never the home house');
select is((select array_agg(h->>'name' order by h->>'name') from jsonb_array_elements(
    list_staff_assignment_options('d4540000-0000-0000-0000-000000000004')->'houses') h),
  array['Home C'], 'T478: a house with a current assignment is not offered again');
select ok(list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')->'people' @> '[{"name": "Home C person", "site_name": "Home C"}]'::jsonb,
  'T478: people at other houses are offered, with their house');
select ok(not (list_staff_assignment_options('d4540000-0000-0000-0000-000000000003')::text ilike '%Other agency%'),
  'T478: never another agency''s houses or people');
select is((add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000003')->>'site_name'),
  'Home C', 'T478: the granted house manager adds a house outside their own scope');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', 'c4540000-0000-0000-0000-000000000009') $$,
  'P0001', 'House not found.', 'T478: cross-agency house refused');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000003', null, 'e4540000-0000-0000-0000-000000000009') $$,
  'P0001', 'Person not found.', 'T478: cross-agency person refused');
select throws_ok($$ select add_staff_assignment('d4540000-0000-0000-0000-000000000005', 'c4540000-0000-0000-0000-000000000003') $$,
  'P0001', 'Staff member not found in your agency.', 'T478: cross-agency staffer refused');
reset role;
select ok((select detail from audit_events where action = 'staff_assignment.added'
    and actor_id = 'd4540000-0000-0000-0000-000000000002'
    and metadata->>'site_id' = 'c4540000-0000-0000-0000-000000000003' limit 1)
    like (select full_name from profiles where id = 'd4540000-0000-0000-0000-000000000002') || ' added an assignment for %',
  'T477: the granted house manager''s add names them as the actor');
select is((select count(*)::integer from staff_assignments where user_id = 'd4540000-0000-0000-0000-000000000003'
    and site_id = 'c4540000-0000-0000-0000-000000000003' and ends_on is null), 1, 'T478: the added house persists');
set local role authenticated;
reset role;
select is((select count(*)::integer from audit_events where action = 'access.permission_granted'
    and metadata->>'permission_key' = 'members.manage_assignments'
    and target_id = 'd4540000-0000-0000-0000-000000000002'), 1, 'The grant is logged');
set local role authenticated;
select pg_temp.as_user('d4540000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d4540000-0000-0000-0000-000000000002', 'members.manage_assignments', false) $$,
  'The administrator revokes it');
select pg_temp.as_user('d4540000-0000-0000-0000-000000000002');
select throws_ok($$ select list_staff_assignments('d4540000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to manage assignments.', 'After the revoke the house manager is refused again');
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
