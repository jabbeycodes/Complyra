-- Admission upgrade (20261219120000_admission_upgrade.sql, 2026-12-19):
--   * duplicate-person gate on public.individuals (same name + date of birth,
--     or same DMH ID, needs a "different person" reason; server-stamped,
--     Activity-logged, never editable afterwards; service-role maintenance
--     is not an admission)
--   * check_individual_duplicates() shows details only for readable people
--   * intake drafts keep the admission details, validated
--   * site_individual_count() returns the true count for a reachable site
--   * the five setup readiness items are known N/A keys
-- Parity with src/data/admission.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0690000-0000-0000-0000-000000000001', 'Admission test agency', 'ADMTEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0690000-0000-0000-0000-000000000001', 'a0690000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c0690000-0000-0000-0000-000000000001', 'a0690000-0000-0000-0000-000000000001', 'b0690000-0000-0000-0000-000000000001', 'Home A'),
 ('c0690000-0000-0000-0000-000000000002', 'a0690000-0000-0000-0000-000000000001', 'b0690000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d0690000-0000-0000-0000-000000000001', 'adm-admin@example.invalid'),
 ('d0690000-0000-0000-0000-000000000002', 'adm-hm@example.invalid'),
 ('d0690000-0000-0000-0000-000000000003', 'adm-dsp@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a0690000-0000-0000-0000-000000000001'
 where id::text like 'd0690000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a0690000-0000-0000-0000-000000000001', 'd0690000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a0690000-0000-0000-0000-000000000001', 'd0690000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c0690000-0000-0000-0000-000000000001'),
 ('a0690000-0000-0000-0000-000000000001', 'd0690000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c0690000-0000-0000-0000-000000000001');

-- Someone already admitted at Home B (written by maintenance, not a signed-in admission).
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e0690000-0000-0000-0000-000000000001', 'a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000002',
  'Admission Test Person', '1990-01-01');
insert into individual_profiles (agency_id, individual_id, profile) values
 ('a0690000-0000-0000-0000-000000000001', 'e0690000-0000-0000-0000-000000000001', '{"dmhId":"DMH-ADM-1"}'::jsonb);

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ------------------------------------------------ maintenance is exempt --
select lives_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth) values
   ('a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000002', 'Maintenance Test Person', '1980-01-01'),
   ('a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000002', 'Maintenance Test Person', '1980-01-01')
$$, 'Service-role maintenance is not an admission: no duplicate gate');
delete from individuals where full_name = 'Maintenance Test Person';

-- ------------------------------------------------- the duplicate gate ----
set local role authenticated;
select pg_temp.as_user('d0690000-0000-0000-0000-000000000001');

select is(jsonb_array_length(check_individual_duplicates(' admission  TEST person ', '1990-01-01')), 1,
  'Case and spacing never hide a same-name, same-birthday match');
select is(check_individual_duplicates('Admission Test Person', '1990-01-01')->0->>'match', 'name_dob',
  'The match says why: same name and date of birth');
select is(check_individual_duplicates('Admission Test Person', '1990-01-01')->0->>'site_name', 'Home B',
  'An administrator sees who and where');
select is(check_individual_duplicates('Different Test Name', '1970-01-01', 'dmh-adm-1')->0->>'match', 'dmh_id',
  'The same DMH ID matches even under a different name');
select is(jsonb_array_length(check_individual_duplicates('Admission Test Person', '1999-09-09')), 0,
  'Same name with a different birthday is not a duplicate');

select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth)
  values ('a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000001', 'ADMISSION test  person', '1990-01-01')
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'An unconfirmed possible duplicate is refused at the data layer');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, admission_dmh_id)
  values ('a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000001', 'Different Test Name', '1970-01-01', 'DMH-ADM-1')
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'A matching DMH ID is refused without a confirmation');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, duplicate_confirmed_reason)
  values ('a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000001', 'Admission Test Person', '1990-01-01', 'no')
$$, 'P0001', 'Say how you know this is a different person (at least 5 characters).',
  'A confirmation needs a real reason');
select lives_ok($$
  insert into individuals (id, agency_id, site_id, full_name, date_of_birth, duplicate_confirmed_reason, duplicate_confirmed_by)
  values ('e0690000-0000-0000-0000-000000000002', 'a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000001',
    'Admission Test Person', '1990-01-01', 'Different parents on the referral', 'd0690000-0000-0000-0000-000000000003')
$$, 'A confirmed different person is admitted');
select is((select duplicate_confirmed_by::text from individuals where id = 'e0690000-0000-0000-0000-000000000002'),
  'd0690000-0000-0000-0000-000000000001', 'Who confirmed is stamped by the server (a forged confirmer is overwritten)');
select isnt((select duplicate_confirmed_at from individuals where id = 'e0690000-0000-0000-0000-000000000002'), null,
  'When it was confirmed is stamped');
select throws_ok($$
  update individuals set duplicate_confirmed_reason = 'Changed later'
  where id = 'e0690000-0000-0000-0000-000000000002'
$$, 'P0001', 'An Individual''s admission duplicate check cannot be changed.',
  'The confirmation cannot be rewritten afterwards');
select lives_ok($$
  insert into individuals (id, agency_id, site_id, full_name, date_of_birth, duplicate_confirmed_reason)
  values ('e0690000-0000-0000-0000-000000000003', 'a0690000-0000-0000-0000-000000000001', 'c0690000-0000-0000-0000-000000000001',
    'Clean Test Person', '1960-06-06', 'Pretend there was a duplicate')
$$, 'A clean admission goes straight through');
select is((select duplicate_confirmed_reason from individuals where id = 'e0690000-0000-0000-0000-000000000003'), null,
  'A confirmation cannot be stamped onto a clean admission');

-- --------------------------------------------- visibility of matches -----
select pg_temp.as_user('d0690000-0000-0000-0000-000000000002');
select is((select count(*)::integer from jsonb_array_elements(check_individual_duplicates('Admission Test Person', '1990-01-01')) e
           where e->>'visible' = 'false' and not (e ? 'full_name')), 1,
  'A house manager learns a match exists at a home they cannot see, with no name or details');
select is((select count(*)::integer from jsonb_array_elements(check_individual_duplicates('Admission Test Person', '1990-01-01')) e
           where e->>'visible' = 'true' and e->>'site_name' = 'Home A'), 1,
  'The match at their own home shows its details');
select pg_temp.as_user('d0690000-0000-0000-0000-000000000003');
select throws_ok($$ select check_individual_duplicates('Admission Test Person', '1990-01-01') $$,
  'P0001', 'You do not have permission to check for duplicate Individuals.', 'A DSP cannot probe for people');

-- ------------------------------------------------- T503 site count -------
select pg_temp.as_user('d0690000-0000-0000-0000-000000000002');
select is(site_individual_count('c0690000-0000-0000-0000-000000000001'), 2,
  'The count is every Individual living at the selected home');
select throws_ok($$ select site_individual_count('c0690000-0000-0000-0000-000000000002') $$,
  'P0001', 'Choose a program site you can add Individuals to.', 'No count for a home outside the caller''s reach');
select pg_temp.as_user('d0690000-0000-0000-0000-000000000001');
select is(site_individual_count('c0690000-0000-0000-0000-000000000002'), 1, 'An administrator counts any home');

-- ------------------------------------------- draft admission details -----
select is((save_intake_draft(null, '{"fullName":"Draft test person","sex":"F","risks":" Fall risk ","emergencyPhone":"555-0100","junk":"x"}'::jsonb)
           ->'fields'->>'risks'), 'Fall risk', 'A draft keeps the admission details (trimmed)');
select is((select count(*)::integer from jsonb_array_elements(list_intake_drafts()) e where e->'fields' ? 'junk'), 0,
  'Unknown keys are dropped');
select throws_ok($$ select save_intake_draft(null, '{"fullName":"Draft test person","sex":"Q"}'::jsonb) $$,
  'P0001', 'Choose a listed option for sex.', 'A value outside the choice list is refused');
select throws_ok($$ select save_intake_draft(null, '{"fullName":"Draft test person","medicaidStatus":"maybe"}'::jsonb) $$,
  'P0001', 'Choose a listed Medicaid option.', 'A Medicaid value outside the list is refused');

-- ------------------------------------------- audit + readiness keys ------
reset role;
select is((select count(*)::integer from audit_events
           where action = 'individual.duplicate_confirmed' and target_id = 'e0690000-0000-0000-0000-000000000002'
             and actor_id = 'd0690000-0000-0000-0000-000000000001'
             and metadata->>'reason' = 'Different parents on the referral'), 1,
  'The confirmation is on the Activity log with the actor and the reason');
select is((select count(*)::integer from private.readiness_item_keys('a0690000-0000-0000-0000-000000000001') k
           where k.item_key like 'setup:%'), 5, 'The five setup items may be marked not applicable');

select * from finish();
rollback;
