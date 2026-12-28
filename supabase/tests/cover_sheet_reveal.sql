-- T425 / D58 (20261216120000_cover_sheet_reveal.sql): HR full-value reveal of
-- the Applicant Cover Sheet's protected values. public.cover_sheet_reveal()
-- refuses without hr.reveal_cover_sheet_values, serves one value with it
-- (HR role default, or a per-person grant an administrator gives and
-- revokes), writes an Activity entry and a cover-sheet event per reveal, and
-- neither ever contains the value. Every other payload stays masked.
-- Parity with src/features/coverSheet/coverSheetReveal.test.tsx.
-- Fixture values are the repo's existing synthetic cover-sheet values
-- (applicant_cover_sheet.sql).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4250000-0000-0000-0000-000000000001', 'Reveal test agency', 'REVEALTEST-MO', 'MO', 'active'),
 ('a4250000-0000-0000-0000-000000000002', 'Other reveal agency', 'REVEALOTHER-MO', 'MO', 'active');
insert into auth.users (id, email) values
 ('d4250000-0000-0000-0000-000000000001', 'reveal-hr@example.invalid'),
 ('d4250000-0000-0000-0000-000000000002', 'reveal-manager@example.invalid'),
 ('d4250000-0000-0000-0000-000000000003', 'reveal-admin@example.invalid'),
 ('d4250000-0000-0000-0000-000000000004', 'reveal-dsp@example.invalid'),
 ('d4250000-0000-0000-0000-000000000005', 'reveal-other-hr@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set home_agency_id = 'a4250000-0000-0000-0000-000000000001', must_change_password = false
  where id in ('d4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000002',
    'd4250000-0000-0000-0000-000000000003', 'd4250000-0000-0000-0000-000000000004');
update profiles set full_name = 'Hiring Manager' where id = 'd4250000-0000-0000-0000-000000000002';
update profiles set home_agency_id = 'a4250000-0000-0000-0000-000000000002', must_change_password = false
  where id = 'd4250000-0000-0000-0000-000000000005';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key) values
 ('a4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000001', 'hr', 'hr'),
 ('a4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000002', 'manager', 'house_manager'),
 ('a4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000003', 'administrator', 'administrator'),
 ('a4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000004', 'dsp', 'dsp'),
 ('a4250000-0000-0000-0000-000000000002', 'd4250000-0000-0000-0000-000000000005', 'hr', 'hr');
insert into private.candidate_intake_links (id, agency_id, configuration, expires_at, retention_days,
    invited_name, invited_email, invited_position, link_days, submitted_at) values
 ('c4250000-0000-0000-0000-000000000001', 'a4250000-0000-0000-0000-000000000001', '{"name":"required"}',
  now() + interval '7 days', 30, 'Test Candidate', 'candidate@example.invalid', 'Direct Support Professional', 7, now());
insert into private.candidate_applications (id, status, answers) values
 ('c4250000-0000-0000-0000-000000000001', 'review', '{"name":"Test Candidate","position":"Direct Support Professional"}');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.sheet() returns uuid language sql stable as $$
  select current_setting('test.sheet')::uuid;
$$;
-- Any Activity / cover-sheet log row in the test agency that carries a value.
create function pg_temp.value_leaks() returns integer language sql stable as $$
  select (
    select count(*) from audit_events
    where agency_id = 'a4250000-0000-0000-0000-000000000001'
      and (coalesce(detail, '') || coalesce(metadata::text, '')) ~* '123-?45-?6789|1990-04-02|S2110123456'
  ) + (
    select count(*) from private.applicant_cover_sheet_events
    where agency_id = 'a4250000-0000-0000-0000-000000000001'
      and (coalesce(reason, '') || metadata::text) ~* '123-?45-?6789|1990-04-02|S2110123456'
  )::integer;
$$;

-- ------------------------------------------- a completed, signed sheet ------
set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.sheet', (cover_sheet_manage('a4250000-0000-0000-0000-000000000001', 'create', null,
    '{"candidateId":"c4250000-0000-0000-0000-000000000001"}')->>'id'), true);
end $$;
select is(cover_sheet_manage('a4250000-0000-0000-0000-000000000001', 'submit_section1', pg_temp.sheet(),
    '{"rateOfPay":"16.50","workLocation":"Maple House","scheduleDetails":"Sat and Sun, 4PM-12AM","employmentType":"part_time","startDate":"2027-01-04","managerId":"d4250000-0000-0000-0000-000000000002"}')->>'state',
  'hr_prefilled', 'Fixture: HR submits Section 1');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000002');
select is(cover_sheet_manager('submit_section2', pg_temp.sheet(),
    format('{"hiringManagerName":"Hiring Manager","interviewDate":"%s","metIndividualsAt":"Maple House","metIndividualsOn":"%s"}',
      (now() at time zone 'America/Chicago')::date - 2, (now() at time zone 'America/Chicago')::date - 1)::jsonb)->>'state',
  'manager_completed', 'Fixture: the hiring manager submits Section 2');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.token', cover_sheet_manage('a4250000-0000-0000-0000-000000000001', 'issue_link',
    pg_temp.sheet(), '{"days":3}')->>'token', true);
end $$;
set local role anon;
select pg_temp.as_user(null);
select is(cover_sheet_public(current_setting('test.token'), 'sign',
    '{"lastName":"Candidate","firstName":"Test","address":"1 Elm St","cityStateZip":"Columbia, MO 65201","ssn":"123-45-6789","dlState":"mo","dlNumber":"s2110123456","dob":"1990-04-02","signature":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","accepted":true}')->>'signed',
  'true', 'Fixture: the candidate signs, completing the sheet');

-- ------------------------------------------------------------ refusals -----
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', null, 'An anonymous client cannot call the reveal RPC');

reset role;
select ok(not has_function_privilege('authenticated', 'private.can_reveal_cover_sheet_values(uuid)', 'EXECUTE'),
  'The permission check itself is not callable by clients');

set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000004');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.',
  'A DSP without the permission is refused, even calling the data layer directly');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000003');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.',
  'An administrator is not a default holder (HR is) and is refused until granted');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000005');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.',
  'HR of another agency is refused in this agency');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000002', pg_temp.sheet(), 'ssn') $$,
  'P0001', 'Cover sheet unavailable.',
  'HR of another agency cannot reach this sheet through their own agency either');
reset role;
select is((select count(*)::integer from audit_events where action = 'cover_sheet.value_revealed'), 0,
  'A refused call reveals nothing and logs no reveal');

-- ------------------------------------------- HR holds it by default --------
set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000001');
select is(cover_sheet_manage('a4250000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'ssnMasked',
  '•••-••-6789', 'The detail payload stays masked for a permission holder');
select ok(cover_sheet_manage('a4250000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())::text
    !~* '123-?45-?6789|1990-04-02|S2110123456',
  'No full value appears anywhere in the detail payload');
select is(cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn')->>'value',
  '123456789', 'HR (role default) reveals the full SSN');
select is(cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'dob')->>'value',
  '1990-04-02', 'HR reveals the full date of birth');
select is(cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'dl_number')->>'value',
  'S2110123456', 'HR reveals the full driver''s license number');
select is((select array_agg(k order by k) from jsonb_object_keys(
    cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn')) k),
  array['field', 'value'], 'A reveal returns exactly one value, never the sheet');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'signature') $$,
  'P0001', 'That value cannot be revealed.', 'Only the three protected values can be revealed');

-- -------------------------------------------- every reveal is logged -------
reset role;
select is((select count(*)::integer from audit_events
    where action = 'cover_sheet.value_revealed' and actor_id = 'd4250000-0000-0000-0000-000000000001'
      and target_type = 'applicant_cover_sheet' and target_id = pg_temp.sheet()
      and agency_id = 'a4250000-0000-0000-0000-000000000001' and created_at is not null), 4,
  'Each of the four reveals wrote an Activity entry: actor, record, time');
select is((select array_agg(distinct metadata->>'field' order by metadata->>'field') from audit_events
    where action = 'cover_sheet.value_revealed'),
  array['dl_number', 'dob', 'ssn'], 'The Activity entry names which value was revealed');
select is((select count(*)::integer from private.applicant_cover_sheet_events
    where sheet_id = pg_temp.sheet() and event = 'value_revealed'
      and actor_id = 'd4250000-0000-0000-0000-000000000001'), 4,
  'Each reveal is also on the cover sheet''s own history');
select is(pg_temp.value_leaks(), 0, 'No Activity entry or history row contains a revealed value');
select is((select state from private.applicant_cover_sheets where id = pg_temp.sheet()), 'complete',
  'Revealing changes nothing on the sheet');

-- ---------------------------- grantable to / revocable from any one person --
set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000003');
select throws_ok($$ insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by)
    values ('a4250000-0000-0000-0000-000000000001', 'd4250000-0000-0000-0000-000000000004',
      'hr.reveal_cover_sheet_values', 'd4250000-0000-0000-0000-000000000003') $$,
  '42501', null, 'No side door: a grant row cannot be written directly, only through the logged RPC');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000004');
select throws_ok($$ select set_pipeline_permission_grant('d4250000-0000-0000-0000-000000000004', 'hr.reveal_cover_sheet_values', true) $$,
  'P0001', 'Only an administrator can change access.', 'A staff member cannot grant themselves the permission');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000003');
select lives_ok($$ select set_pipeline_permission_grant('d4250000-0000-0000-0000-000000000004', 'hr.reveal_cover_sheet_values', true) $$,
  'An administrator grants the reveal permission to a DSP');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000004');
select is(cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn')->>'value',
  '123456789', 'The granted DSP can reveal');
reset role;
select is((select count(*)::integer from audit_events where action = 'cover_sheet.value_revealed'
    and actor_id = 'd4250000-0000-0000-0000-000000000004'), 1, 'The granted DSP''s reveal is logged as theirs');
select is((select count(*)::integer from audit_events where action = 'access.permission_granted'
    and metadata->>'permission_key' = 'hr.reveal_cover_sheet_values'
    and target_id = 'd4250000-0000-0000-0000-000000000004'), 1, 'The grant is logged');
set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000003');
select lives_ok($$ select set_pipeline_permission_grant('d4250000-0000-0000-0000-000000000004', 'hr.reveal_cover_sheet_values', false) $$,
  'The administrator revokes it');
select pg_temp.as_user('d4250000-0000-0000-0000-000000000004');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.', 'After the revoke the DSP is refused again');

-- --------------------------------- the role default is an agency choice ----
reset role;
update agency_roles set permissions = permissions || '{"hr.reveal_cover_sheet_values":false}'::jsonb
  where agency_id = 'a4250000-0000-0000-0000-000000000001' and template_key = 'hr';
set local role authenticated;
select pg_temp.as_user('d4250000-0000-0000-0000-000000000001');
select throws_ok($$ select cover_sheet_reveal('a4250000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.',
  'An agency that switches the permission off for HR is obeyed (not role-locked in code)');

reset role;
select is(pg_temp.value_leaks(), 0, 'Still no value in any log after grants, reveals and refusals');

select * from finish();
rollback;
