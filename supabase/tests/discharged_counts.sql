-- T533 discharged people leave every active count (20261220090000_t533_discharged_counts.sql):
--   * at discharge the person's UNREAD notices are retired (badge + bell
--     worklists): entity = the person, a "person:..." key, any row tied to
--     the person, or a link into their chart
--   * read notices stay as history; a role notice someone already read stays
--   * event-report notices stay (a report must still be closed)
--   * other people's notices are untouched
--   * the care-screening sweep raises nothing for a discharged person
--   * an unsigned physician-order letter is no longer followed up
--   * T534: the per-person discharge grant reaches the grantee (has_permission
--     side: can discharge, can read the archive), and revoking takes it away
-- Parity with src/data/dischargedCounts.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a5330000-0000-0000-0000-000000000001', 'Counts test agency', 'CNTTEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b5330000-0000-0000-0000-000000000001', 'a5330000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c5330000-0000-0000-0000-000000000001', 'a5330000-0000-0000-0000-000000000001', 'b5330000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d5330000-0000-0000-0000-000000000001', 'cnt-admin@example.invalid'),
 ('d5330000-0000-0000-0000-000000000002', 'cnt-hm@example.invalid'),
 ('d5330000-0000-0000-0000-000000000003', 'cnt-pm@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a5330000-0000-0000-0000-000000000001'
 where id::text like 'd5330000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c5330000-0000-0000-0000-000000000001'),
 ('a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000003', 'manager', 'program_manager', null);

insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e5330000-0000-0000-0000-000000000001', 'a5330000-0000-0000-0000-000000000001', 'c5330000-0000-0000-0000-000000000001', 'Leaving Test Person', '1980-01-01'),
 ('e5330000-0000-0000-0000-000000000002', 'a5330000-0000-0000-0000-000000000001', 'c5330000-0000-0000-0000-000000000001', 'Staying Test Person', '1981-01-01');

-- A row tied to the leaving person (its id is a notice entity below), and an
-- unsigned physician-order letter for each person.
insert into requirement_definitions (id, agency_id, site_id, individual_id, title, category, due_on) values
 ('f5330000-0000-0000-0000-000000000001', 'a5330000-0000-0000-0000-000000000001', 'c5330000-0000-0000-0000-000000000001',
  'e5330000-0000-0000-0000-000000000001', 'Test requirement', 'Plan', '2027-01-01');
insert into physician_order_requests (id, agency_id, individual_id, status, items, printed_at) values
 ('f5330000-0000-0000-0000-000000000011', 'a5330000-0000-0000-0000-000000000001', 'e5330000-0000-0000-0000-000000000001',
  'awaiting_signature', '[]', now() - interval '20 days'),
 ('f5330000-0000-0000-0000-000000000012', 'a5330000-0000-0000-0000-000000000001', 'e5330000-0000-0000-0000-000000000002',
  'awaiting_signature', '[]', now() - interval '20 days');

-- An overdue health screening for each person (the care-screening sweep).
insert into health_screening_types (id, agency_id, name, due_soon_days) values
 ('a5330000-0000-0000-0000-0000000000c1', 'a5330000-0000-0000-0000-000000000001', 'Test screening', 30);
insert into individual_health_screenings (agency_id, individual_id, type_id, due_on) values
 ('a5330000-0000-0000-0000-000000000001', 'e5330000-0000-0000-0000-000000000001', 'a5330000-0000-0000-0000-0000000000c1', current_date - 10),
 ('a5330000-0000-0000-0000-000000000001', 'e5330000-0000-0000-0000-000000000002', 'a5330000-0000-0000-0000-0000000000c1', current_date - 10);

-- Notices raised before the discharge.
insert into notifications (id, agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key, read_at) values
 -- retired: a missing-consent gap keyed person:type, addressed to the house manager
 ('a5330000-0000-0000-0000-0000000000a1', 'a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', null,
  'consent.missing', 'Consent needs attention', 'x', '/consents', 'consent', 'e5330000-0000-0000-0000-000000000001:medication', 't533-a1', null),
 -- retired: a role notice about a row tied to the person, nobody has read it
 ('a5330000-0000-0000-0000-0000000000a2', 'a5330000-0000-0000-0000-000000000001', null, 'program_manager',
  'requirement.due', 'Due soon', 'x', '/requirements', 'requirement', 'f5330000-0000-0000-0000-000000000001', 't533-a2', null),
 -- retired: links into the person's chart
 ('a5330000-0000-0000-0000-0000000000a3', 'a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', null,
  'screening.overdue', 'Health screening', 'x', '/plans/e5330000-0000-0000-0000-000000000001#chart-care-plans', 'screening', 'other-id', 't533-a3', null),
 -- kept: already read (history)
 ('a5330000-0000-0000-0000-0000000000b1', 'a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', null,
  'consent.expiring', 'Consent expiring soon', 'x', '/consents', 'consent', 'e5330000-0000-0000-0000-000000000001:photo', 't533-b1', now()),
 -- kept: a role notice one reader has already read
 ('a5330000-0000-0000-0000-0000000000b2', 'a5330000-0000-0000-0000-000000000001', null, 'program_manager',
  'consent.missing', 'Consent needs attention', 'x', '/consents', 'consent', 'e5330000-0000-0000-0000-000000000001:media', 't533-b2', null),
 -- kept: an event report still to be closed
 ('a5330000-0000-0000-0000-0000000000b3', 'a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', null,
  'ger.submitted', 'Event report submitted', 'x', '/plans/e5330000-0000-0000-0000-000000000001#ger', 'ger_report', 'some-report', 't533-b3', null),
 -- kept: about someone else
 ('a5330000-0000-0000-0000-0000000000b4', 'a5330000-0000-0000-0000-000000000001', 'd5330000-0000-0000-0000-000000000002', null,
  'consent.missing', 'Consent needs attention', 'x', '/consents', 'consent', 'e5330000-0000-0000-0000-000000000002:medication', 't533-b4', null);
insert into notification_reads (notification_id, user_id) values
 ('a5330000-0000-0000-0000-0000000000b2', 'd5330000-0000-0000-0000-000000000003');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

select has_trigger('public', 'individuals', 'individuals_retire_notices_on_discharge',
  'Discharging a person retires their notices in the same transaction');

set local role authenticated;
select pg_temp.as_user('d5330000-0000-0000-0000-000000000001');
select is((select count(*)::integer from list_open_physician_order_letters('a5330000-0000-0000-0000-000000000001')), 2,
  'Before the discharge both unsigned letters are followed up');
select lives_ok($$ select discharge_individual('e5330000-0000-0000-0000-000000000001', 'chose_to_leave', '') $$,
  'An administrator discharges the person');
select is((select count(*)::integer from list_open_physician_order_letters('a5330000-0000-0000-0000-000000000001')), 1,
  'A discharged person''s unsigned letter is no longer followed up');
select is((select individual_id::text from list_open_physician_order_letters('a5330000-0000-0000-0000-000000000001')),
  'e5330000-0000-0000-0000-000000000002', 'The other person''s letter still is');

reset role;
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000a1'), 0,
  'An unread person:type consent notice about the person is retired');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000a2'), 0,
  'An unread role notice about a row tied to the person is retired');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000a3'), 0,
  'An unread notice linking into the person''s chart is retired');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000b1'), 1,
  'A read notice stays as history');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000b2'), 1,
  'A role notice someone already read stays');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000b3'), 1,
  'An event-report notice stays (the report must still be closed)');
select is((select count(*)::integer from notifications where id = 'a5330000-0000-0000-0000-0000000000b4'), 1,
  'Another person''s notice is untouched');

-- The care-screening sweep (the scheduled run, as the service role) raises
-- nothing for the discharged person, and still raises the other person's.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select sweep_care_screening('a5330000-0000-0000-0000-000000000001');
select set_config('request.jwt.claims', '', true);
select is((select count(*)::integer from notifications
           where agency_id = 'a5330000-0000-0000-0000-000000000001'
             and type like 'screening.%' and entity_id = 'e5330000-0000-0000-0000-000000000001'), 0,
  'The care-screening sweep raises no notice for the discharged person');
select cmp_ok((select count(*)::integer from notifications
           where agency_id = 'a5330000-0000-0000-0000-000000000001'
             and type like 'screening.%' and entity_id = 'e5330000-0000-0000-0000-000000000002'), '>', 0,
  'It still raises the active person''s overdue screening');

-- T534: the per-person discharge grant reaches the grantee and can be revoked.
set local role authenticated;
select pg_temp.as_user('d5330000-0000-0000-0000-000000000002');
select is(private.can_read_discharged('a5330000-0000-0000-0000-000000000001'), false,
  'A house manager without the grant cannot read the archive');
select pg_temp.as_user('d5330000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d5330000-0000-0000-0000-000000000002', 'individuals.discharge', true) $$,
  'An administrator grants one house manager the discharge permission through Manage access');
select pg_temp.as_user('d5330000-0000-0000-0000-000000000002');
select is(private.can_discharge_individual('a5330000-0000-0000-0000-000000000001'), true,
  'The grantee can now discharge and re-admit');
select pg_temp.as_user('d5330000-0000-0000-0000-000000000001');
select set_pipeline_permission_grant('d5330000-0000-0000-0000-000000000002', 'individuals.discharge', false);
select pg_temp.as_user('d5330000-0000-0000-0000-000000000002');
select is(private.can_discharge_individual('a5330000-0000-0000-0000-000000000001'), false,
  'Revoking the grant takes it away again');

select * from finish();
rollback;
