-- T451 / T449 (20261217120000_cover_sheet_granted_reveal.sql): the reveal's
-- authority is the hr.reveal_cover_sheet_values PERMISSION, never the HR
-- role. A house manager granted the permission gets masked values in their
-- own (hiring-manager) view and can reveal; after the revoke the view is
-- protected again and the RPC refuses. Ungranted Admin / HM / DSP seats are
-- refused. HR's default path is unchanged. Every reveal's Activity entry names
-- actor, sheet (candidate), field and time — never the value.
-- Parity with src/features/coverSheet/coverSheetGrantedReveal.test.tsx.
-- Fixture values are the repo's existing synthetic cover-sheet values
-- (applicant_cover_sheet.sql / cover_sheet_reveal.sql).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(31);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4510000-0000-0000-0000-000000000001', 'Granted reveal agency', 'GRANTREVEAL-MO', 'MO', 'active');
insert into auth.users (id, email) values
 ('d4510000-0000-0000-0000-000000000001', 'granted-hr@example.invalid'),
 ('d4510000-0000-0000-0000-000000000002', 'granted-manager@example.invalid'),
 ('d4510000-0000-0000-0000-000000000003', 'granted-admin@example.invalid'),
 ('d4510000-0000-0000-0000-000000000004', 'granted-dsp@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set home_agency_id = 'a4510000-0000-0000-0000-000000000001', must_change_password = false
  where id in ('d4510000-0000-0000-0000-000000000001', 'd4510000-0000-0000-0000-000000000002',
    'd4510000-0000-0000-0000-000000000003', 'd4510000-0000-0000-0000-000000000004');
update profiles set full_name = 'Test HR Lead' where id = 'd4510000-0000-0000-0000-000000000001';
update profiles set full_name = 'Test House Manager' where id = 'd4510000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key) values
 ('a4510000-0000-0000-0000-000000000001', 'd4510000-0000-0000-0000-000000000001', 'hr', 'hr'),
 ('a4510000-0000-0000-0000-000000000001', 'd4510000-0000-0000-0000-000000000002', 'manager', 'house_manager'),
 ('a4510000-0000-0000-0000-000000000001', 'd4510000-0000-0000-0000-000000000003', 'administrator', 'administrator'),
 ('a4510000-0000-0000-0000-000000000001', 'd4510000-0000-0000-0000-000000000004', 'dsp', 'dsp');
insert into private.candidate_intake_links (id, agency_id, configuration, expires_at, retention_days,
    invited_name, invited_email, invited_position, link_days, submitted_at) values
 ('c4510000-0000-0000-0000-000000000001', 'a4510000-0000-0000-0000-000000000001', '{"name":"required"}',
  now() + interval '7 days', 30, 'Test Candidate', 'candidate@example.invalid', 'Direct Support Professional', 7, now());
insert into private.candidate_applications (id, status, answers) values
 ('c4510000-0000-0000-0000-000000000001', 'review', '{"name":"Test Candidate","position":"Direct Support Professional"}');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.sheet() returns uuid language sql stable as $$
  select current_setting('test.sheet')::uuid;
$$;
create function pg_temp.value_leaks() returns integer language sql stable as $$
  select (
    select count(*) from audit_events
    where agency_id = 'a4510000-0000-0000-0000-000000000001'
      and (coalesce(detail, '') || coalesce(metadata::text, '')) ~* '123-?45-?6789|1990-04-02|S2110123456'
  ) + (
    select count(*) from private.applicant_cover_sheet_events
    where agency_id = 'a4510000-0000-0000-0000-000000000001'
      and (coalesce(reason, '') || metadata::text) ~* '123-?45-?6789|1990-04-02|S2110123456'
  )::integer;
$$;
-- The house manager's own view of the sheet (the hiring-manager entry point).
create function pg_temp.manager_s3() returns jsonb language sql volatile as $$
  select cover_sheet_manager('detail', current_setting('test.sheet')::uuid)->'section3';
$$;

-- ------------------------------------------- a completed, signed sheet ------
set local role authenticated;
select pg_temp.as_user('d4510000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.sheet', (cover_sheet_manage('a4510000-0000-0000-0000-000000000001', 'create', null,
    '{"candidateId":"c4510000-0000-0000-0000-000000000001"}')->>'id'), true);
end $$;
select is(cover_sheet_manage('a4510000-0000-0000-0000-000000000001', 'submit_section1', pg_temp.sheet(),
    '{"rateOfPay":"16.50","workLocation":"Maple House","scheduleDetails":"Sat and Sun, 4PM-12AM","employmentType":"part_time","startDate":"2027-01-04","managerId":"d4510000-0000-0000-0000-000000000002"}')->>'state',
  'hr_prefilled', 'Fixture: HR submits Section 1, assigning the house manager');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000002');
select is(cover_sheet_manager('submit_section2', pg_temp.sheet(),
    format('{"hiringManagerName":"Test House Manager","interviewDate":"%s","metIndividualsAt":"Maple House","metIndividualsOn":"%s"}',
      (now() at time zone 'America/Chicago')::date - 2, (now() at time zone 'America/Chicago')::date - 1)::jsonb)->>'state',
  'manager_completed', 'Fixture: the house manager submits Section 2');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.token', cover_sheet_manage('a4510000-0000-0000-0000-000000000001', 'issue_link',
    pg_temp.sheet(), '{"days":3}')->>'token', true);
end $$;
set local role anon;
select pg_temp.as_user(null);
select is(cover_sheet_public(current_setting('test.token'), 'sign',
    '{"lastName":"Candidate","firstName":"Test","address":"1 Elm St","cityStateZip":"Columbia, MO 65201","ssn":"123-45-6789","dlState":"mo","dlNumber":"s2110123456","dob":"1990-04-02","signature":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","accepted":true}')->>'signed',
  'true', 'Fixture: the candidate signs, completing the sheet');

-- ------------------------------- ungranted seats: no values, refused -------
set local role authenticated;
select pg_temp.as_user('d4510000-0000-0000-0000-000000000002');
select is(pg_temp.manager_s3()->>'protected', 'true', 'Ungranted house manager: Section 3 values are withheld');
select ok(not (pg_temp.manager_s3() ? 'ssnMasked'), 'Ungranted house manager: not even the masked SSN is sent');
select throws_ok($$ select cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.', 'Ungranted house manager is refused at the data layer');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000003');
select throws_ok($$ select cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'dob') $$,
  '42501', 'You do not have permission to reveal protected values.', 'Ungranted administrator is refused');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000004');
select throws_ok($$ select cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'dl_number') $$,
  '42501', 'You do not have permission to reveal protected values.', 'Ungranted DSP is refused');

-- ----------------------------------------- HR default path unchanged -------
select pg_temp.as_user('d4510000-0000-0000-0000-000000000001');
select is(cover_sheet_manage('a4510000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'ssnMasked',
  '•••-••-6789', 'HR detail stays masked');
select is(cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn')->>'value',
  '123456789', 'HR (role default) still reveals');
reset role;
select is((select detail from audit_events where action = 'cover_sheet.value_revealed'
    and actor_id = 'd4510000-0000-0000-0000-000000000001' order by created_at desc limit 1),
  'Test HR Lead revealed the full Social Security number on the applicant cover sheet for Test Candidate (Section 3).',
  'T449: HR''s reveal entry names actor, sheet and field');

-- ------------------------------------------- grant the house manager -------
set local role authenticated;
select pg_temp.as_user('d4510000-0000-0000-0000-000000000003');
select lives_ok($$ select set_pipeline_permission_grant('d4510000-0000-0000-0000-000000000002', 'hr.reveal_cover_sheet_values', true) $$,
  'An administrator grants the reveal permission to the house manager');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000002');
select is(pg_temp.manager_s3()->>'protected', 'false', 'Granted house manager: Section 3 is no longer withheld');
select is(pg_temp.manager_s3()->>'ssnMasked', '•••-••-6789', 'Granted house manager sees the masked SSN (last 4)');
select is(pg_temp.manager_s3()->>'dobMasked', '••/••/••••', 'Granted house manager sees the masked date of birth');
select is(pg_temp.manager_s3()->>'dlNumberMasked', '••••3456', 'Granted house manager sees the masked license number');
select ok(not (pg_temp.manager_s3() ? 'address'), 'The manager view still withholds the address');
select ok(cover_sheet_manager('detail', pg_temp.sheet())::text !~* '123-?45-?6789|1990-04-02|S2110123456',
  'No full value anywhere in the granted manager''s payload');
select is(cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn')->>'value',
  '123456789', 'Granted house manager reveals the full SSN');
select is(cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'dl_number')->>'value',
  'S2110123456', 'Granted house manager reveals the full license number');
reset role;
select is((select count(*)::integer from audit_events where action = 'cover_sheet.value_revealed'
    and actor_id = 'd4510000-0000-0000-0000-000000000002' and target_type = 'applicant_cover_sheet'
    and target_id = pg_temp.sheet() and created_at is not null), 2,
  'Both of the granted house manager''s reveals are logged as theirs, on this sheet, with a time');
select is((select detail from audit_events where action = 'cover_sheet.value_revealed'
    and actor_id = 'd4510000-0000-0000-0000-000000000002' and metadata->>'field' = 'ssn'),
  'Test House Manager revealed the full Social Security number on the applicant cover sheet for Test Candidate (Section 3).',
  'T449: the entry names actor, sheet (candidate) and field');
select is((select array[metadata->>'actorName', metadata->>'candidateName', metadata->>'sheetId', metadata->>'field']
    from audit_events where action = 'cover_sheet.value_revealed'
      and actor_id = 'd4510000-0000-0000-0000-000000000002' and metadata->>'field' = 'dl_number'),
  array['Test House Manager', 'Test Candidate', pg_temp.sheet()::text, 'dl_number'],
  'T449: the entry''s metadata carries actor, candidate, sheet and field');
select is((select count(*)::integer from private.applicant_cover_sheet_events
    where sheet_id = pg_temp.sheet() and event = 'value_revealed'
      and actor_id = 'd4510000-0000-0000-0000-000000000002'), 2,
  'The granted reveals are on the cover sheet''s own history too');

-- ----------------------------------------------------- revoke it -----------
set local role authenticated;
select pg_temp.as_user('d4510000-0000-0000-0000-000000000003');
select lives_ok($$ select set_pipeline_permission_grant('d4510000-0000-0000-0000-000000000002', 'hr.reveal_cover_sheet_values', false) $$,
  'The administrator revokes the grant');
select pg_temp.as_user('d4510000-0000-0000-0000-000000000002');
select is(pg_temp.manager_s3()->>'protected', 'true', 'Revoked house manager: Section 3 is withheld again');
select ok(not (pg_temp.manager_s3() ? 'ssnMasked'), 'Revoked house manager: masked values are no longer sent');
select throws_ok($$ select cover_sheet_reveal('a4510000-0000-0000-0000-000000000001', pg_temp.sheet(), 'ssn') $$,
  '42501', 'You do not have permission to reveal protected values.',
  'Revoked house manager is refused at the data layer (not merely missing the button)');
reset role;
select is((select count(*)::integer from audit_events where action = 'cover_sheet.value_revealed'
    and actor_id = 'd4510000-0000-0000-0000-000000000002'), 2, 'The refused call logged no reveal');

-- -------------------------------------------------- nothing leaked ---------
select is(pg_temp.value_leaks(), 0, 'No Activity entry or history row contains a revealed value');
select is((select state from private.applicant_cover_sheets where id = pg_temp.sheet()), 'complete',
  'Revealing changes nothing on the sheet');

select * from finish();
rollback;
