-- D68 retest — access scope of a ONE-PERSON assignment
-- (20261218160000_d68_person_assignment_scope.sql).
--
-- Sim retest defect: with the house assignment removed and only a
-- single-person assignment left, the DSP still saw every Individual at that
-- person's house plus the house in the site filter. Expected: exactly the
-- assigned Individual, no house.
--
--   * person row  → exactly that Individual: their record, their notes,
--     medications and requirements (read + note write); never a housemate,
--     the house row (site filter), house-level records, the D67 house
--     group, house-manager HR scope or "shares a house" with house staff.
--   * house row   → the whole house, unchanged.
--   * removal     → clears what the row opened.
-- Parity with src/data/access.test.ts / staffAssignments.test.ts (D68 retest).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a6810000-0000-0000-0000-000000000001', 'Person scope agency', 'PSCOPE-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b6810000-0000-0000-0000-000000000001', 'a6810000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c6810000-0000-0000-0000-000000000001', 'a6810000-0000-0000-0000-000000000001', 'b6810000-0000-0000-0000-000000000001', 'Home A'),
 ('c6810000-0000-0000-0000-000000000002', 'a6810000-0000-0000-0000-000000000001', 'b6810000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d6810000-0000-0000-0000-000000000001', 'ps-admin@example.invalid'),
 ('d6810000-0000-0000-0000-000000000002', 'ps-dsp@example.invalid'),
 ('d6810000-0000-0000-0000-000000000003', 'ps-nurse@example.invalid'),
 ('d6810000-0000-0000-0000-000000000004', 'ps-hm@example.invalid'),
 ('d6810000-0000-0000-0000-000000000005', 'ps-home-b-dsp@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a6810000-0000-0000-0000-000000000001'
 where id::text like 'd6810000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c6810000-0000-0000-0000-000000000001'),
 ('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000003', 'nurse', 'nurse', null),
 ('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000004', 'manager', 'house_manager', 'c6810000-0000-0000-0000-000000000001'),
 ('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000005', 'dsp', 'dsp', 'c6810000-0000-0000-0000-000000000002');
-- Role rows (site_group_reason reads agency_roles for messages.use).
select public.provision_agency_roles('a6810000-0000-0000-0000-000000000001');
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e6810000-0000-0000-0000-000000000001', 'a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000001', 'Home A resident', '1980-01-01'),
 ('e6810000-0000-0000-0000-000000000002', 'a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002', 'Assigned resident', '1980-01-01'),
 ('e6810000-0000-0000-0000-000000000003', 'a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002', 'Housemate resident', '1980-01-01');
insert into isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
 ('f6810000-0000-0000-0000-000000000010', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002',
  '2026', 'Assigned program', current_date - 30, current_date + 300, 'approved'),
 ('f6810000-0000-0000-0000-000000000011', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000003',
  '2026', 'Housemate program', current_date - 30, current_date + 300, 'approved');
insert into shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name) values
 ('f6810000-0000-0000-0000-000000000020', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002',
  'f6810000-0000-0000-0000-000000000010', current_date, 'day', 'Assigned note', 'd6810000-0000-0000-0000-000000000005', 'Home B DSP'),
 ('f6810000-0000-0000-0000-000000000021', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000003',
  'f6810000-0000-0000-0000-000000000011', current_date, 'day', 'Housemate note', 'd6810000-0000-0000-0000-000000000005', 'Home B DSP');
insert into medications (id, agency_id, individual_id, name, kind) values
 ('f6810000-0000-0000-0000-000000000030', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002', 'Assigned med', 'scheduled'),
 ('f6810000-0000-0000-0000-000000000031', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000003', 'Housemate med', 'scheduled');
-- One requirement tied to the assigned person, one house-level requirement
-- (no Individual) at Home B. Both carry site_id = Home B, so both sit under
-- the restrictive audit_site_scope policy.
insert into requirement_definitions (id, agency_id, individual_id, site_id, title, category, owner_user_id, due_on, status) values
 ('f6810000-0000-0000-0000-000000000040', 'a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002',
  'c6810000-0000-0000-0000-000000000002', 'Assigned person task', 'Required forms', null, current_date + 10, 'due_soon'),
 ('f6810000-0000-0000-0000-000000000041', 'a6810000-0000-0000-0000-000000000001', null,
  'c6810000-0000-0000-0000-000000000002', 'Home B house task', 'Required forms', null, current_date + 10, 'due_soon');

create temp table t68p (k text primary key, v uuid);
grant all on t68p to authenticated;

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.home_b_people() returns integer language sql stable as $$
  select count(*)::integer from individuals where site_id = 'c6810000-0000-0000-0000-000000000002';
$$;
create function pg_temp.home_b_site_rows() returns integer language sql stable as $$
  select count(*)::integer from sites where id = 'c6810000-0000-0000-0000-000000000002';
$$;

-- ------------------------------------------------------------- before ----
set local role authenticated;
select pg_temp.as_user('d6810000-0000-0000-0000-000000000002');
select is(pg_temp.home_b_people(), 0, 'Before: the Home A DSP reads nobody at Home B');

-- -------------------------------------------- a ONE-PERSON assignment ----
select pg_temp.as_user('d6810000-0000-0000-0000-000000000001');
insert into t68p select 'dsp_person', (add_staff_assignment('d6810000-0000-0000-0000-000000000002', null,
  'e6810000-0000-0000-0000-000000000002')->>'id')::uuid;
insert into t68p select 'nurse_person', (add_staff_assignment('d6810000-0000-0000-0000-000000000003', null,
  'e6810000-0000-0000-0000-000000000002')->>'id')::uuid;
insert into t68p select 'hm_person', (add_staff_assignment('d6810000-0000-0000-0000-000000000004', null,
  'e6810000-0000-0000-0000-000000000002')->>'id')::uuid;

select pg_temp.as_user('d6810000-0000-0000-0000-000000000002');
select is(pg_temp.home_b_people(), 1, 'Person row: the DSP reads exactly one Home B Individual');
select is((select array_agg(full_name) from individuals where site_id = 'c6810000-0000-0000-0000-000000000002'),
  array['Assigned resident'], 'Person row: …and it is the assigned Individual, not a housemate');
select is(pg_temp.home_b_site_rows(), 0, 'Person row: the house row stays hidden (no house in the site filter)');
select is(private.can_read_site('a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002'), false,
  'Person row: can_read_site is false for the person''s house');
select is(private.dsp_works_at_site('a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002'), false,
  'Person row: dsp_works_at_site is false for the person''s house');
select is(private.can_read_individual('a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002'), true,
  'Person row: can_read_individual is true for the assigned Individual');
select is(private.can_read_individual('a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000003'), false,
  'Person row: can_read_individual is false for a housemate');
select is((select array_agg(summary order by summary) from shift_notes
    where individual_id in ('e6810000-0000-0000-0000-000000000002', 'e6810000-0000-0000-0000-000000000003')),
  array['Assigned note'], 'Person row: chart notes — the assigned Individual''s only');
select is((select array_agg(name order by name) from medications
    where individual_id in ('e6810000-0000-0000-0000-000000000002', 'e6810000-0000-0000-0000-000000000003')),
  array['Assigned med'], 'Person row: MAR medications — the assigned Individual''s only');
select is((select array_agg(title order by title) from requirement_definitions
    where site_id = 'c6810000-0000-0000-0000-000000000002'),
  array['Assigned person task'],
  'Person row: the person''s own requirement passes the site restriction; the house-level one does not');
select lives_ok($$insert into shift_notes(agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name)
    values ('a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002', 'f6810000-0000-0000-0000-000000000010',
      current_date, 'evening', 'Person-row note', 'd6810000-0000-0000-0000-000000000002', 'DSP')$$,
  'Person row: the DSP can write a note for the assigned Individual');
select throws_ok($$insert into shift_notes(agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name)
    values ('a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000003', 'f6810000-0000-0000-0000-000000000011',
      current_date, 'evening', 'Housemate note attempt', 'd6810000-0000-0000-0000-000000000002', 'DSP')$$,
  '42501', null, 'Person row: …but not for a housemate');
select is((select array_agg(name) from readable_individual_site_names()),
  array['Home B'], 'Person row: the assigned Individual is labelled with their house name (label only)');

select pg_temp.as_user('d6810000-0000-0000-0000-000000000003');
select is((select count(*)::integer from individuals), 1,
  'Person row: a nurse with no home reads exactly the assigned Individual');
select is(private.can_read_site('a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002'), false,
  'Person row: …and not the house');

-- Staff-side house scope (as the table owner, with the caller's claims).
reset role;
select is(private.site_group_reason('c6810000-0000-0000-0000-000000000002', 'd6810000-0000-0000-0000-000000000002'), null,
  'Person row: no D67 Home B group membership');
select is(private.share_active_site('a6810000-0000-0000-0000-000000000001',
    'd6810000-0000-0000-0000-000000000002', 'd6810000-0000-0000-0000-000000000005'), false,
  'Person row: the DSP does not "share a house" with Home B staff');
select pg_temp.as_user('d6810000-0000-0000-0000-000000000004');
select is(private.hr_hm_site_in_scope('a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002'), false,
  'Person row: a house manager''s HR scope does not reach the person''s house');
select is(private.hr_hm_subject_in_scope('a6810000-0000-0000-0000-000000000001', 'd6810000-0000-0000-0000-000000000005'), false,
  'Person row: …nor that house''s staff');
select is((select metadata->>'individual_id' from audit_events where action = 'staff_assignment.added'
    and target_id = 'd6810000-0000-0000-0000-000000000002' and metadata->>'kind' = 'person'),
  'e6810000-0000-0000-0000-000000000002',
  'The person add entry carries which Individual (the app names them for readers who may read that record)');

-- ----------------------------------------- a HOUSE assignment as well ----
set local role authenticated;
select pg_temp.as_user('d6810000-0000-0000-0000-000000000001');
insert into t68p select 'dsp_house', (add_staff_assignment('d6810000-0000-0000-0000-000000000002',
  'c6810000-0000-0000-0000-000000000002')->>'id')::uuid;
select pg_temp.as_user('d6810000-0000-0000-0000-000000000002');
select is(pg_temp.home_b_people(), 2, 'House row: the DSP reads the whole house');
select is(pg_temp.home_b_site_rows(), 1, 'House row: the house is in the site filter');
select is(private.can_read_site('a6810000-0000-0000-0000-000000000001', 'c6810000-0000-0000-0000-000000000002'), true,
  'House row: can_read_site is true');
select is((select count(*)::integer from requirement_definitions where site_id = 'c6810000-0000-0000-0000-000000000002'), 2,
  'House row: house-level records are readable');
reset role;
select is(private.site_group_reason('c6810000-0000-0000-0000-000000000002', 'd6810000-0000-0000-0000-000000000002'), 'assignment',
  'House row: the D67 Home B group includes the DSP');

-- ---------------------------- remove the HOUSE: back to one person -------
set local role authenticated;
select pg_temp.as_user('d6810000-0000-0000-0000-000000000001');
select lives_ok($$ select remove_staff_assignment((select v from t68p where k = 'dsp_house')) $$,
  'The administrator removes the house assignment');
select pg_temp.as_user('d6810000-0000-0000-0000-000000000002');
select is(pg_temp.home_b_people(), 1,
  'Retest scenario: house removed, person kept — exactly the assigned Individual');
select is(pg_temp.home_b_site_rows(), 0, 'Retest scenario: …and no house in the site filter');

-- ---------------------------------- remove the PERSON: nothing left ------
select pg_temp.as_user('d6810000-0000-0000-0000-000000000001');
select lives_ok($$ select remove_staff_assignment((select v from t68p where k = 'dsp_person')) $$,
  'The administrator removes the person assignment');
select pg_temp.as_user('d6810000-0000-0000-0000-000000000002');
select is(pg_temp.home_b_people(), 0, 'Removal: the DSP reads nobody at Home B');
select is(private.can_read_individual('a6810000-0000-0000-0000-000000000001', 'e6810000-0000-0000-0000-000000000002'), false,
  'Removal: no read of the formerly assigned Individual');
select is((select count(*)::integer from shift_notes where individual_id = 'e6810000-0000-0000-0000-000000000002'), 0,
  'Removal: their notes are hidden again');
select is((select count(*)::integer from readable_individual_site_names()), 0, 'Removal: no house label left');
select is((select count(*)::integer from individuals), 1, 'Removal: the DSP keeps their own home (Home A) only');
reset role;
select is((select metadata->>'individual_id' from audit_events where action = 'staff_assignment.removed'
    and target_id = 'd6810000-0000-0000-0000-000000000002' and metadata->>'kind' = 'person'),
  'e6810000-0000-0000-0000-000000000002', 'The person remove entry carries which Individual');

select * from finish();
rollback;
