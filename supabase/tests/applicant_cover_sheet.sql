-- T263: Applicant Cover Sheet + Background Authorization.
-- State order, data-layer section enforcement, the candidate link, SSN
-- masking, completion filing / hire follow-through / binder resolution, the
-- FCSR clock, the start-date exception, reopen logging, and retention.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(83);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2630000-0000-0000-0000-000000000001', 'Cover sheet test agency', 'COVERTEST-MO', 'MO', 'active'),
 ('a2630000-0000-0000-0000-000000000002', 'Other cover agency', 'COVEROTHER-MO', 'MO', 'active');
insert into auth.users (id, email) values
 ('d2630000-0000-0000-0000-000000000001', 'cover-hr@example.invalid'),
 ('d2630000-0000-0000-0000-000000000002', 'cover-manager@example.invalid'),
 ('d2630000-0000-0000-0000-000000000003', 'cover-other-manager@example.invalid'),
 ('d2630000-0000-0000-0000-000000000004', 'cover-hire@example.invalid'),
 ('d2630000-0000-0000-0000-000000000005', 'cover-dsp@example.invalid'),
 ('d2630000-0000-0000-0000-000000000006', 'cover-other-hr@example.invalid');
-- Profile identity fields (home_agency_id) are guarded by protect_profile_identity:
-- fixtures write them as the service role, as new_hire_binder.sql does.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set home_agency_id = 'a2630000-0000-0000-0000-000000000001', full_name = 'Morgan Hale'
  where id = 'd2630000-0000-0000-0000-000000000002';
update profiles set home_agency_id = 'a2630000-0000-0000-0000-000000000001'
  where id in ('d2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004');
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key) values
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000001', 'hr', 'hr'),
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000002', 'manager', 'house_manager'),
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000003', 'manager', 'house_manager'),
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000005', 'dsp', 'dsp'),
 ('a2630000-0000-0000-0000-000000000002', 'd2630000-0000-0000-0000-000000000006', 'hr', 'hr');
-- Two post-interview candidate records (the first is hired later; the second is not).
insert into private.candidate_intake_links (id, agency_id, configuration, expires_at, retention_days,
    invited_name, invited_email, invited_position, link_days, submitted_at) values
 ('c2630000-0000-0000-0000-000000000001', 'a2630000-0000-0000-0000-000000000001', '{"name":"required"}',
  now() + interval '7 days', 30, 'Dana Reyes', 'dana@example.invalid', 'Direct Support Professional', 7, now()),
 ('c2630000-0000-0000-0000-000000000002', 'a2630000-0000-0000-0000-000000000001', '{"name":"required"}',
  now() + interval '7 days', 30, 'Riley Park', 'riley@example.invalid', 'Direct Support Professional', 7, null);
insert into private.candidate_applications (id, status, answers) values
 ('c2630000-0000-0000-0000-000000000001', 'review', '{"name":"Dana Reyes","position":"Direct Support Professional"}');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
create function pg_temp.sheet() returns uuid language sql stable as $$
  select current_setting('test.sheet')::uuid;
$$;
-- A payload without its record ids and timestamps. Both are random digits, so
-- a search for 4 digits finds them by chance now and then. Only a whole value
-- in exactly that shape is dropped; digits anywhere else are still found.
create function pg_temp.without_ids_and_times(p_payload jsonb) returns text language sql immutable as $$
  select regexp_replace(p_payload::text,
    '"([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d)"', '""', 'g');
$$;

-- ---------------------------------------------------------------- access ---
set local role anon;
select pg_temp.as_user(null);
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'list') $$,
  '42501', null, 'An anonymous client cannot reach the HR API');

set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000006');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'list') $$,
  '42501', 'Cover sheets are unavailable.', 'HR of another agency cannot reach these cover sheets');
select throws_ok($$ select * from private.applicant_cover_sheets $$,
  '42501', null, 'The cover sheet table is unreachable to signed-in clients');

select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.sheet', (cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'create', null,
    '{"candidateId":"c2630000-0000-0000-0000-000000000001"}')->>'id'), true);
end $$;
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->>'state',
  'created', 'HR starts the cover sheet from the candidate record at Created');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'create', null,
    '{"candidateId":"c2630000-0000-0000-0000-000000000001"}') $$,
  'P0001', 'This candidate already has a cover sheet.', 'One cover sheet per candidate');
select throws_ok($$ insert into private.applicant_cover_sheets (agency_id) values ('a2630000-0000-0000-0000-000000000001') $$,
  '42501', null, 'Signed-in clients cannot write the table directly');

-- -------------------------------------------- order: no skipping ahead ------
select pg_temp.as_user('d2630000-0000-0000-0000-000000000002');
select throws_ok($$ select cover_sheet_manager('save_section2', pg_temp.sheet(), '{"interviewDate":"2026-12-01"}') $$,
  '42501', 'Cover sheet unavailable.', 'A manager not yet assigned cannot open the sheet');

select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.early_token', cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'issue_link',
    pg_temp.sheet(), '{"days":7}')->>'token', true);
end $$;
set local role anon;
select pg_temp.as_user(null);
select is(cover_sheet_public(current_setting('test.early_token'), 'open')->>'canSign', 'false',
  'The candidate can view the sheet before it reaches them, but not sign it');
select throws_ok(format($$ select cover_sheet_public(%L, 'sign', '{"lastName":"Reyes","accepted":true}') $$,
    current_setting('test.early_token')),
  'P0001', 'This cover sheet is not ready for your signature yet. HR and the hiring manager finish their sections first.',
  'The candidate cannot sign ahead of HR and the manager');

-- T263 retest (2026-12-13): the signed-out open must register for HR.
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
select isnt(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'link'->>'openedAt', null,
  'The candidate opening the link registers on HR''s view (no longer "not opened yet")');
reset role;
select is((select count(*)::int from private.applicant_cover_sheet_events
    where sheet_id = pg_temp.sheet() and event = 'link_opened'), 1,
  'The open is logged once');

set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'submit_section1', pg_temp.sheet(),
    '{"rateOfPay":"16.50"}') $$,
  'P0001', 'Complete the rate of pay, work location, schedule, employment type, start date, and hiring manager.',
  'Section 1 cannot be submitted incomplete');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'save_section1', pg_temp.sheet(),
    '{"interviewDate":"2026-12-01"}') $$,
  '42501', 'Only Section 1 can be changed here.', 'HR cannot write Section 2 through the HR API');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'save_section1', pg_temp.sheet(),
    '{"managerId":"d2630000-0000-0000-0000-000000000005"}') $$,
  'P0001', 'Choose an active house manager or program manager in this agency.', 'The hiring manager must be a manager');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'save_section1', pg_temp.sheet(),
    '{"rateOfPay":"16.50","workLocation":"Maple House","managerId":"d2630000-0000-0000-0000-000000000002"}')->'section1'->>'locked',
  'false', 'HR saves a partial Section 1 draft without locking it');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'submit_section1', pg_temp.sheet(),
    '{"scheduleDetails":"Sat and Sun, 4PM-12AM","employmentType":"part_time","startDate":"2027-01-04"}')->>'state',
  'hr_prefilled', 'Submitting Section 1 moves Created to HR prefilled');
reset role;
select ok(exists (select 1 from notifications where user_id = 'd2630000-0000-0000-0000-000000000002'
    and type = 'cover_sheet.manager_requested' and entity_id = pg_temp.sheet()::text),
  'The assigned manager is notified that their section is open');
set local role authenticated;
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'save_section1', pg_temp.sheet(),
    '{"rateOfPay":"18.00"}') $$,
  'P0001', 'Section 1 is locked. Reopen it with a reason to change it.', 'A locked Section 1 refuses writes');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'set_start_date', pg_temp.sheet(),
    '{"startDate":"2027-01-11"}')->'section1'->>'startDate',
  '2027-01-11', 'The start date stays HR-editable after Section 1 locks');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section1'->>'rateOfPay',
  '16.50', 'Changing the start date leaves the locked Section 1 untouched');

-- ------------------------------------------------- Section 2: the manager ---
select pg_temp.as_user('d2630000-0000-0000-0000-000000000003');
select throws_ok($$ select cover_sheet_manager('detail', pg_temp.sheet()) $$,
  '42501', 'Cover sheet unavailable.', 'Another house manager cannot open the sheet');
select pg_temp.as_user('d2630000-0000-0000-0000-000000000005');
select throws_ok($$ select cover_sheet_manager('detail', pg_temp.sheet()) $$,
  '42501', 'Cover sheet unavailable.', 'A DSP cannot open the sheet');

select pg_temp.as_user('d2630000-0000-0000-0000-000000000002');
select is((cover_sheet_manager('list')->0->>'yourTurn'), 'true', 'The manager''s list shows the sheet waiting for them');
select throws_ok($$ select cover_sheet_manager('save_section2', pg_temp.sheet(), '{"ssn":"123456789"}') $$,
  '42501', 'Only Section 2 can be changed here.', 'The manager cannot write Section 3');
select throws_ok($$ select cover_sheet_manager('save_section2', pg_temp.sheet(), '{"rateOfPay":"30.00"}') $$,
  '42501', 'Only Section 2 can be changed here.', 'The manager cannot write Section 1');
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet()) $$,
  '42501', 'Cover sheets are unavailable.', 'The manager cannot use the HR API');
select is(cover_sheet_manager('submit_section2', pg_temp.sheet(),
    format('{"hiringManagerName":"Morgan Hale","interviewDate":"%s","metIndividualsAt":"Maple House","metIndividualsOn":"%s"}',
      (now() at time zone 'America/Chicago')::date - 2, (now() at time zone 'America/Chicago')::date - 1)::jsonb)->>'state',
  'manager_completed', 'Submitting Section 2 moves HR prefilled to Manager completed');
select throws_ok($$ select cover_sheet_manager('save_section2', pg_temp.sheet(), '{"metIndividualsAt":"Oak House"}') $$,
  'P0001', 'Section 2 is locked. HR must reopen it with a reason before it can change.', 'A locked Section 2 refuses writes');
select ok(not (cover_sheet_manager('detail', pg_temp.sheet())->'section3' ?| array['ssnMasked', 'ssnLast4', 'address', 'dobMasked']),
  'The manager sees Section 3 without its protected values');

-- ------------------------------------------- the candidate link ------------
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'revoke_link', pg_temp.sheet())->'link'->>'live',
  'false', 'HR revokes the candidate link');
set local role anon;
select pg_temp.as_user(null);
select ok(cover_sheet_public(current_setting('test.early_token'), 'open') is null, 'A revoked link refuses access');
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.token', cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'issue_link',
    pg_temp.sheet(), '{"days":3}')->>'token', true);
end $$;
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'issue_link', pg_temp.sheet(), '{}') $$,
  'P0001', 'This candidate already has a live link. Revoke it before sending a new one.', 'One live link at a time');
reset role;
update private.applicant_cover_sheets set link_expires_at = now() - interval '1 minute' where id = pg_temp.sheet();
set local role anon;
select pg_temp.as_user(null);
select ok(cover_sheet_public(current_setting('test.token'), 'open') is null, 'An expired link refuses access');
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.token', cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'issue_link',
    pg_temp.sheet(), '{"days":3}')->>'token', true);
end $$;

set local role anon;
select pg_temp.as_user(null);
select is(cover_sheet_public(current_setting('test.token'), 'open')->>'canSign', 'true',
  'Once the manager is done, the candidate''s link can sign');
select is(jsonb_array_length(cover_sheet_public(current_setting('test.token'), 'open')->'disclosure'->'paragraphs'), 5,
  'The full disclosure renders on the candidate''s page');
select ok(cover_sheet_public(current_setting('test.token'), 'open')->'disclosure'->'paragraphs'->>1 like '%Cover sheet test agency will order a "consumer report"%',
  'The disclosure names the agency');
select is(cover_sheet_public(current_setting('test.token'), 'open')->'section1'->>'workLocation', 'Maple House',
  'The candidate sees the whole document');
select throws_ok(format($$ select cover_sheet_public(%L, 'sign', '{"rateOfPay":"40.00"}') $$, current_setting('test.token')),
  '42501', 'Only Section 3 can be completed from this link.', 'The candidate token cannot write Section 1');
select throws_ok(format($$ select cover_sheet_public(%L, 'sign', '{"hiringManagerName":"Me"}') $$, current_setting('test.token')),
  '42501', 'Only Section 3 can be completed from this link.', 'The candidate token cannot write Section 2');
select throws_ok(format($$ select cover_sheet_public(%L, 'sign', %L) $$, current_setting('test.token'),
    '{"lastName":"Reyes","firstName":"Dana","address":"1 Elm St","cityStateZip":"Columbia, MO 65201","ssn":"000-12-3456","dlState":"MO","dlNumber":"S2110123456","dob":"1990-04-02","signature":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","accepted":true}'),
  'P0001', 'Enter your full nine-digit Social Security number.', 'An invalid SSN is refused');
select throws_ok(format($$ select cover_sheet_public(%L, 'sign', %L) $$, current_setting('test.token'),
    '{"lastName":"Reyes","firstName":"Dana","address":"1 Elm St","cityStateZip":"Columbia, MO 65201","ssn":"123-45-6789","dlState":"MO","dlNumber":"S2110123456","dob":"1990-04-02","signature":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}'),
  'P0001', 'Confirm that you read the disclosure and authorize the background check.', 'The authorization must be accepted');

-- ------------------------------------------ the guard behind the RPCs -------
reset role;
select throws_ok($$ update private.applicant_cover_sheets set rate_of_pay = 99 where id = pg_temp.sheet() $$,
  'P0001', 'Section 1 is locked. HR must reopen it with a reason before it can change.',
  'The data layer refuses a locked Section 1 change even outside the RPCs');
select throws_ok($$ update private.applicant_cover_sheets set completed_at = now(), state = 'complete' where id = pg_temp.sheet() $$,
  'P0001', 'Cover sheet sections are completed in order.', 'Completion cannot skip the candidate''s signature');
select throws_ok($$ update private.applicant_cover_sheets set state = 'created' where id = pg_temp.sheet() $$,
  'P0001', 'Cover sheet state does not match its sections.', 'The stored state always matches the locks');

-- -------------------------------------------------- the signature ---------
set local role anon;
select pg_temp.as_user(null);
select is(cover_sheet_public(current_setting('test.token'), 'sign',
    '{"lastName":"Reyes","firstName":"Dana","middleName":"Lee","otherNames":"Dana Lopez","address":"1 Elm St","cityStateZip":"Columbia, MO 65201","ssn":"123-45-6789","dlState":"mo","dlNumber":"s2110123456","dob":"1990-04-02","signature":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","accepted":true}')->>'signed',
  'true', 'The candidate signs Section 3 through the link');
select ok(cover_sheet_public(current_setting('test.token'), 'open') is null, 'The signing link is single use');

reset role;
select is((select state from private.applicant_cover_sheets where id = pg_temp.sheet()), 'complete',
  'The signature completes the cover sheet');
select is((select array_agg(to_state order by seq) from private.applicant_cover_sheet_events
    where sheet_id = pg_temp.sheet() and event in ('created', 'section1_submitted', 'section2_submitted', 'candidate_signed', 'completed')),
  array['created', 'hr_prefilled', 'manager_completed', 'candidate_signed', 'complete'],
  'Transitions ran in order: Created, HR prefilled, Manager completed, Candidate signed, Complete');
select is((select count(*)::integer from notifications where agency_id = 'a2630000-0000-0000-0000-000000000001'
    and role_key = 'hr' and type = 'cover_sheet.completed' and entity_id = pg_temp.sheet()::text), 1,
  'HR is notified the moment the sheet is complete');
select is((select fcsr_clock_started_on from private.applicant_cover_sheets where id = pg_temp.sheet()),
  (now() at time zone 'America/Chicago')::date, 'The FCSR screening clock starts on the signature date');
select ok((select fcsr_clock_started_on = signed_on from private.applicant_cover_sheets where id = pg_temp.sheet()),
  'The FCSR clock and the signature date agree');
select is((select candidate_id from private.applicant_cover_sheets where id = pg_temp.sheet()),
  'c2630000-0000-0000-0000-000000000001'::uuid, 'The completed sheet is filed to the candidate record');
select ok(exists (select 1 from audit_events where action = 'cover_sheet.completed' and target_id = pg_temp.sheet()
    and metadata->>'candidateId' = 'c2630000-0000-0000-0000-000000000001'), 'Completion is audited against the candidate');
select ok((select ssn_ciphertext <> convert_to('123456789', 'UTF8') and dob_ciphertext <> convert_to('1990-04-02', 'UTF8')
    from private.applicant_cover_sheets where id = pg_temp.sheet()), 'SSN and date of birth are ciphertext at rest');
select is((select dl_state || ':' || dl_number_last4 from private.applicant_cover_sheets where id = pg_temp.sheet()),
  'MO:3456', 'License state and last 4 are normalized');

-- ------------------------------------------------------- SSN masking -------
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'ssnMasked',
  '•••-••-6789', 'HR detail shows the SSN masked to its last 4');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'dobMasked',
  '••/••/••••', 'HR detail shows the date of birth masked');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'dlNumberMasked',
  '••••3456', 'HR detail shows the license number masked to its last 4');
select ok(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())::text !~ '123456789|123-45-6789|1990-04-02|S2110123456',
  'No HR detail field returns the full SSN, date of birth or license number');
select is(pg_temp.without_ids_and_times('{"id":"aaaa6789-0000-4000-8000-000000003456","at":"2026-12-24T12:44:34.456789+00:00","leak":"6789","note":"id 6789","n":6789}'),
  '{"n": 6789, "at": "", "id": "", "leak": "6789", "note": "id 6789"}', 'The digit search ignores ids and timestamps and nothing else');
select ok(pg_temp.without_ids_and_times(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'list')) !~ '123456789|123-45-6789|6789|1990-04-02|S2110123456',
  'The tracking list carries no SSN, not even the last 4');
select is((cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'sealValid'),
  'true', 'The signature seal, rebuilt from the stored row, verifies');
select pg_temp.as_user('d2630000-0000-0000-0000-000000000002');
select ok(pg_temp.without_ids_and_times(cover_sheet_manager('detail', pg_temp.sheet())) !~ '6789|1990-04-02|3456|Elm St',
  'The manager''s view carries no protected value and no address');
reset role;
select ok(not exists (select 1 from audit_events where agency_id = 'a2630000-0000-0000-0000-000000000001'
    and (metadata::text || detail) ~ '123456789|123-45-6789|1990-04-02|S2110123456'), 'No audit row carries a protected value');
select ok(not exists (select 1 from private.applicant_cover_sheet_events
    where metadata::text ~ '123456789|123-45-6789|1990-04-02|S2110123456'), 'No event row carries a protected value');
select ok(not has_function_privilege('authenticated', 'private.staff_ssn_last4(uuid,uuid)', 'EXECUTE'),
  'The derived last 4 is not callable by clients');

-- ------------------------------------- follows on hire, binder, T262 -------
update private.candidate_applications set status = 'hired', employee_id = 'd2630000-0000-0000-0000-000000000004'
  where id = 'c2630000-0000-0000-0000-000000000001';
select is((select employee_id from private.applicant_cover_sheets where id = pg_temp.sheet()),
  'd2630000-0000-0000-0000-000000000004'::uuid, 'On hire the cover sheet follows the candidate onto the staff record');
select is(private.staff_ssn_last4('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004'),
  '6789', 'The last 4 is available as a derived value for the clock credential');
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
select is(cover_sheet_for_staff('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004')->>'state',
  'complete', 'The binder reader resolves the staff member''s cover sheet');
select is(cover_sheet_for_staff('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004')->>'fcsrClockStartedOn',
  ((now() at time zone 'America/Chicago')::date)::text, 'The binder reader carries the FCSR clock start');
select pg_temp.as_user('d2630000-0000-0000-0000-000000000005');
select throws_ok($$ select cover_sheet_for_staff('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004') $$,
  '42501', 'Cover sheet unavailable.', 'A DSP cannot read another staff member''s cover sheet');
reset role;
insert into private.employee_activations (user_id, agency_id, role_key, contact_email, expires_at, created_by, activated_at)
  values ('d2630000-0000-0000-0000-000000000004', 'a2630000-0000-0000-0000-000000000001', 'dsp', 'cover-hire@example.invalid',
    now() + interval '3 days', 'd2630000-0000-0000-0000-000000000001', now());
insert into memberships (agency_id, user_id, role, role_key) values
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004', 'dsp', 'dsp');
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
insert into hr_binders (agency_id, staff_id, sections) values
 ('a2630000-0000-0000-0000-000000000001', 'd2630000-0000-0000-0000-000000000004',
  '[{"key":"background","items":[{"key":"background-authorization","label":"Background authorization","kind":"document","matchKeys":[]}]}]');
select is((select satisfied from private.employee_onboarding_items('d2630000-0000-0000-0000-000000000004')
    where key = 'binder:background-authorization'), true,
  'The binder background-authorization item resolves to the completed cover sheet');

-- ------------------------------------------ start date after completion -----
set local role authenticated;
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'set_start_date', pg_temp.sheet(),
    '{"startDate":"2027-01-18"}')->>'state', 'complete', 'HR can still move the start date on a completed sheet');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'detail', pg_temp.sheet())->'section3'->>'sealValid',
  'true', 'The start date is outside the seal, so moving it keeps the signature valid');

-- ---------------------------------------------- reopen with a reason -------
select throws_ok($$ select cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'reopen', pg_temp.sheet(),
    '{"section":"2"}') $$,
  'P0001', 'Enter a reason for reopening (up to 1,000 characters).', 'A reopen needs a reason');
select is(cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'reopen', pg_temp.sheet(),
    '{"section":"2","reason":"Interview date was entered wrong"}')->>'state',
  'hr_prefilled', 'Reopening Section 2 returns the sheet to HR prefilled');
reset role;
select ok((select signed_at is null and completed_at is null and section2_locked_at is null and section1_locked_at is not null
    from private.applicant_cover_sheets where id = pg_temp.sheet()),
  'The reopen unlocks Section 2 and clears the signature that covered it; Section 1 stays locked');
select ok(exists (select 1 from private.applicant_cover_sheet_events where sheet_id = pg_temp.sheet() and event = 'reopened'
    and section = 2 and reason = 'Interview date was entered wrong' and actor_id = 'd2630000-0000-0000-0000-000000000001'),
  'The reopen is logged with its reason and actor');
select ok(exists (select 1 from audit_events where action = 'cover_sheet.reopened' and target_id = pg_temp.sheet()
    and detail like '%Interview date was entered wrong%'), 'The reopen reaches the activity log');
select is((select satisfied from private.employee_onboarding_items('d2630000-0000-0000-0000-000000000004')
    where key = 'binder:background-authorization'), false, 'A reopened sheet no longer satisfies the binder item');
set local role authenticated;
select pg_temp.as_user('d2630000-0000-0000-0000-000000000002');
select is(cover_sheet_manager('save_section2', pg_temp.sheet(), '{"interviewDate":"2026-12-02"}')->'section2'->>'interviewDate',
  '2026-12-02', 'After the reopen the manager can correct Section 2');

-- --------------------------------------------------------- retention -------
select pg_temp.as_user('d2630000-0000-0000-0000-000000000001');
do $$ begin
  perform set_config('test.unhired', (cover_sheet_manage('a2630000-0000-0000-0000-000000000001', 'create', null,
    '{"candidateId":"c2630000-0000-0000-0000-000000000002"}')->>'id'), true);
end $$;
reset role;
delete from private.candidate_intake_links where id in ('c2630000-0000-0000-0000-000000000001', 'c2630000-0000-0000-0000-000000000002');
select ok(exists (select 1 from private.applicant_cover_sheets where id = pg_temp.sheet() and candidate_id is null
    and employee_id = 'd2630000-0000-0000-0000-000000000004'),
  'A hired candidate''s sheet survives the candidate record''s retention purge on the staff record');
select ok(not exists (select 1 from private.applicant_cover_sheets where id = current_setting('test.unhired')::uuid),
  'An unhired candidate''s sheet is removed with the candidate record');

select * from finish();
rollback;
