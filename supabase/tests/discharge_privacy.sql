-- T535 + T536 discharge privacy (20261220100000_t535_t536_discharge_privacy.sql):
--   * private.activity_entry_withholds_person: discharge / re-admission / move
--     and person-level staff assignment entries withhold the person
--   * public.activity_search_names_person: true when every search word sits
--     in one person's name (any status); answers only for full-feed Activity
--     readers (administrator, HR), a constant true for house staff
--   * individual_discharges: after a re-admission, house staff read the
--     person again but NOT the discharge history (its notes); administrators
--     and auditors still read it
-- Parity with src/data/dischargePrivacy.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a5350000-0000-0000-0000-000000000001', 'Discharge privacy agency', 'T535TEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b5350000-0000-0000-0000-000000000001', 'a5350000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c5350000-0000-0000-0000-000000000001', 'a5350000-0000-0000-0000-000000000001', 'b5350000-0000-0000-0000-000000000001', 'Sample Annex'),
 ('c5350000-0000-0000-0000-000000000002', 'a5350000-0000-0000-0000-000000000001', 'b5350000-0000-0000-0000-000000000001', 'Other Home');
insert into auth.users (id, email) values
 ('d5350000-0000-0000-0000-000000000001', 't535-admin@example.invalid'),
 ('d5350000-0000-0000-0000-000000000002', 't535-hm@example.invalid'),
 ('d5350000-0000-0000-0000-000000000003', 't535-dsp@example.invalid'),
 ('d5350000-0000-0000-0000-000000000004', 't535-auditor@example.invalid'),
 ('d5350000-0000-0000-0000-000000000005', 't535-hr@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a5350000-0000-0000-0000-000000000001'
 where id::text like 'd5350000-%';
update profiles set full_name = 'Test Administrator' where id = 'd5350000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a5350000-0000-0000-0000-000000000001', 'd5350000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a5350000-0000-0000-0000-000000000001', 'd5350000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c5350000-0000-0000-0000-000000000001'),
 ('a5350000-0000-0000-0000-000000000001', 'd5350000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c5350000-0000-0000-0000-000000000001'),
 ('a5350000-0000-0000-0000-000000000001', 'd5350000-0000-0000-0000-000000000004', 'auditor', 'auditor', null),
 ('a5350000-0000-0000-0000-000000000001', 'd5350000-0000-0000-0000-000000000005', 'hr', 'hr', null);

-- A person whose name words also sit in the discharge entry (house words +
-- the action word "individual"), as in the hosted retest.
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e5350000-0000-0000-0000-000000000001', 'a5350000-0000-0000-0000-000000000001', 'c5350000-0000-0000-0000-000000000001', 'Sample Annex Individual', '1980-01-01');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ------------------------------------------------- withheld entries -------
select ok(private.activity_entry_withholds_person('individual.discharged', '{}'::jsonb), 'A discharge entry withholds the person');
select ok(private.activity_entry_withholds_person('individual.readmitted', null) and private.activity_entry_withholds_person('individual.transferred', null),
  'So do re-admission and move entries');
select ok(private.activity_entry_withholds_person('staff_assignment.removed', '{"individual_id":"x"}'::jsonb),
  'So does a person-level staff assignment entry');
select ok(not private.activity_entry_withholds_person('staff_assignment.removed', '{"site_id":"x"}'::jsonb)
  and not private.activity_entry_withholds_person('individual.created', '{}'::jsonb),
  'A house-level assignment entry and the admission entry do not');

set local role authenticated;

-- ------------------------------------------------- the name check --------
select pg_temp.as_user('d5350000-0000-0000-0000-000000000001');
select ok(activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['sample', 'annex', 'individual']),
  'The words of a person''s name name a person');
select ok(not activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['discharged']),
  'A generic word names nobody');
select ok(not activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['annex', 'home']),
  'Words from two different names (or houses) name nobody');
select ok(not activity_search_names_person('a5350000-0000-0000-0000-000000000001', array[]::text[]),
  'No words, no name');

select lives_ok($$ select discharge_individual('e5350000-0000-0000-0000-000000000001', 'moved_to_another_provider', 'Moved near family') $$,
  'The administrator discharges the person');
select ok(activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['annex', 'individual']),
  'A discharged person''s name still names a person');

select pg_temp.as_user('d5350000-0000-0000-0000-000000000005');
select ok(activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['annex', 'individual']),
  'HR (full feed, cannot open the discharged chart) gets the same answer');

select pg_temp.as_user('d5350000-0000-0000-0000-000000000002');
select ok(activity_search_names_person('a5350000-0000-0000-0000-000000000001', array['zzzz']),
  'A house manager (own entries only) gets a constant: no name check');

-- ------------------------------------------------- history after re-admit -
select pg_temp.as_user('d5350000-0000-0000-0000-000000000001');
select lives_ok($$ select readmit_individual('e5350000-0000-0000-0000-000000000001', 'c5350000-0000-0000-0000-000000000001', 'Returned after a short stay') $$,
  'The administrator re-admits the person to the same house');
select is((select count(*)::integer from individual_discharges where individual_id = 'e5350000-0000-0000-0000-000000000001'), 2,
  'The administrator reads the discharge and the re-admission');

select pg_temp.as_user('d5350000-0000-0000-0000-000000000004');
select is((select count(*)::integer from individual_discharges where individual_id = 'e5350000-0000-0000-0000-000000000001'), 2,
  'An auditor reads the history too');

select pg_temp.as_user('d5350000-0000-0000-0000-000000000002');
select is((select count(*)::integer from individuals where id = 'e5350000-0000-0000-0000-000000000001'), 1,
  'The house manager reads the re-admitted person again');
select is((select count(*)::integer from individual_discharges where individual_id = 'e5350000-0000-0000-0000-000000000001'), 0,
  'But not the discharge history and its notes');

select * from finish();
rollback;
