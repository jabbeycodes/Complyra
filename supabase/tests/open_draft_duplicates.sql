-- T565 + T610 (20261221120000_t565_t610_open_draft_duplicates.sql, 2026-12-21):
--   * an open intake draft for the same person (name + date of birth, or
--     DMH ID) is a possible duplicate at Save draft and at activation, with
--     the same deliberate "different person" override
--   * the draft being saved / activated is never its own match
--   * check_intake_duplicates shows live Individuals and open drafts, details
--     only for what the caller can read
--   * the drafts list carries possible_duplicates, so a leftover draft for
--     someone already admitted is flagged, never deleted
-- Parity with src/data/openDraftDuplicates.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0710000-0000-0000-0000-000000000001', 'Open draft duplicate test agency', 'T565TEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0710000-0000-0000-0000-000000000001', 'a0710000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c0710000-0000-0000-0000-000000000001', 'a0710000-0000-0000-0000-000000000001', 'b0710000-0000-0000-0000-000000000001', 'Home A'),
 ('c0710000-0000-0000-0000-000000000002', 'a0710000-0000-0000-0000-000000000001', 'b0710000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d0710000-0000-0000-0000-000000000001', 't565-admin@example.invalid'),
 ('d0710000-0000-0000-0000-000000000002', 't565-hm@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a0710000-0000-0000-0000-000000000001'
 where id::text like 'd0710000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a0710000-0000-0000-0000-000000000001', 'd0710000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a0710000-0000-0000-0000-000000000001', 'd0710000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c0710000-0000-0000-0000-000000000001');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create table pg_temp.t565_ids (k text primary key, id uuid not null, v timestamptz);
grant all on pg_temp.t565_ids to authenticated;
create function pg_temp.draft(p_key text) returns uuid language sql stable as $$
  select id from pg_temp.t565_ids where k = p_key;
$$;
grant execute on function pg_temp.draft(text) to authenticated;
create function pg_temp.ver(p_key text) returns timestamptz language sql stable as $$
  select v from pg_temp.t565_ids where k = p_key;
$$;
grant execute on function pg_temp.ver(text) to authenticated;
create function pg_temp.save(p_key text, p_fields jsonb, p_reason text default null) returns jsonb language plpgsql as $$
declare
  v_out jsonb;
begin
  v_out := save_intake_draft(pg_temp.draft(p_key), p_fields, pg_temp.ver(p_key), p_reason);
  insert into pg_temp.t565_ids values (p_key, (v_out->>'id')::uuid, (v_out->>'updated_at')::timestamptz)
  on conflict (k) do update set id = excluded.id, v = excluded.v;
  return v_out;
end;
$$;
grant execute on function pg_temp.save(text, jsonb, text) to authenticated;
-- The list entry for one draft.
create function pg_temp.listed(p_key text) returns jsonb language sql as $$
  select e from jsonb_array_elements(list_intake_drafts()) e where (e->>'id')::uuid = pg_temp.draft(p_key);
$$;
grant execute on function pg_temp.listed(text) to authenticated;

set local role authenticated;
select pg_temp.as_user('d0710000-0000-0000-0000-000000000001');

-- ----------------------------------------- a second draft for the same person
select lives_ok($$ select pg_temp.save('a',
    '{"fullName":"Open Draft Person","dateOfBirth":"1980-03-03","siteId":"c0710000-0000-0000-0000-000000000002"}'::jsonb) $$,
  'The first draft for a person saves (nothing to match)');
select is((pg_temp.listed('a')->'possible_duplicates'), '[]'::jsonb,
  'A draft with no match lists no possible duplicates');
select is(check_intake_duplicates('open  DRAFT person', '1980-03-03')->0->>'kind', 'draft',
  'The pre-save check finds the open draft (case and spacing ignored)');
select is(jsonb_array_length(check_intake_duplicates('Open Draft Person', '1980-03-03', null, pg_temp.draft('a'))), 0,
  'A draft is never its own match');
select is(jsonb_array_length(check_individual_duplicates('Open Draft Person', '1980-03-03')), 0,
  'check_individual_duplicates is unchanged for older clients (live Individuals only)');
select throws_ok($$ select pg_temp.save('b', '{"fullName":"Open Draft Person","dateOfBirth":"1980-03-03"}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Save draft refuses a second unconfirmed draft for the same person');
select is((pg_temp.save('b', '{"fullName":"Open Draft Person","dateOfBirth":"1980-03-03"}'::jsonb,
    'Twin sibling, different DMH number'))->'duplicate_confirmation'->>'reason',
  'Twin sibling, different DMH number',
  'Confirming a different person saves it, with the reason');
select is((select metadata->'matches'->0->>'intake_draft_id' from audit_events
           where action = 'intake_draft.duplicate_confirmed' and target_id = pg_temp.draft('b')),
  pg_temp.draft('a')::text, 'The Activity entry records the draft it matched');
select throws_ok($$ select pg_temp.save('a',
    '{"fullName":"Open Draft Person","dateOfBirth":"1980-03-03","siteId":"c0710000-0000-0000-0000-000000000002"}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Re-saving the first draft now asks too (the other draft names the same person)');
select is(pg_temp.listed('a')->'possible_duplicates'->0->>'started_by_name',
  (select full_name from profiles where id = 'd0710000-0000-0000-0000-000000000001'),
  'The drafts list says who started the matching draft');

-- --------------------------------------------- visibility for a house manager
select pg_temp.as_user('d0710000-0000-0000-0000-000000000002');
select is((select count(*)::integer from jsonb_array_elements(check_intake_duplicates('Open Draft Person', '1980-03-03')) e
           where e->>'visible' = 'false' and e->>'kind' = 'draft' and e->>'full_name' is null), 1,
  'A draft at a home the house manager cannot read shows as someone they cannot see');
select is((select count(*)::integer from jsonb_array_elements(check_intake_duplicates('Open Draft Person', '1980-03-03')) e
           where e->>'visible' = 'true' and e->>'kind' = 'draft'), 1,
  'A draft with no home yet is visible, as on the drafts list');

-- ------------------------------------------------------------- activation
select pg_temp.as_user('d0710000-0000-0000-0000-000000000001');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_updated_at)
  values ('a0710000-0000-0000-0000-000000000001', 'c0710000-0000-0000-0000-000000000002', 'Open Draft Person', '1980-03-03',
    pg_temp.draft('a'), pg_temp.ver('a'))
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Activation refuses while another open draft names the same person');
select lives_ok($$
  insert into individuals (id, agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_updated_at, duplicate_confirmed_reason)
  values ('e0710000-0000-0000-0000-000000000001', 'a0710000-0000-0000-0000-000000000001', 'c0710000-0000-0000-0000-000000000002',
    'Open Draft Person', '1980-03-03', pg_temp.draft('a'), pg_temp.ver('a'), 'Twin sibling, different DMH number')
$$, 'A confirmed activation goes through (the activated draft is not its own match)');
select is((select metadata->'matches'->0->>'intake_draft_id' from audit_events
           where action = 'individual.duplicate_confirmed' and target_id = 'e0710000-0000-0000-0000-000000000001'),
  pg_temp.draft('b')::text, 'The admission confirmation records the other draft it matched');

-- ------------------------------ T565: the leftover draft is flagged, not lost
-- intake_drafts has no direct grant to authenticated; read it as the owner.
reset role;
select is((select status from intake_drafts where id = pg_temp.draft('b')), 'draft',
  'The other draft is never deleted or merged automatically');
set local role authenticated;
select pg_temp.as_user('d0710000-0000-0000-0000-000000000001');
select is(pg_temp.listed('b')->'possible_duplicates'->0->>'kind', 'individual',
  'The leftover draft lists the admitted Individual as a possible duplicate');
select is(pg_temp.listed('b')->'possible_duplicates'->0->>'individual_id', 'e0710000-0000-0000-0000-000000000001',
  'And names which Individual it is');

-- ----------------------------------- DMH ID in a draft gates a fresh admission
select lives_ok($$ select pg_temp.save('c', '{"fullName":"Dmh Draft Person","dmhId":"DMH-T565-9"}'::jsonb) $$,
  'A draft with only a name and DMH ID saves');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, admission_dmh_id)
  values ('a0710000-0000-0000-0000-000000000001', 'c0710000-0000-0000-0000-000000000001', 'Someone Else Entirely', '1990-09-09', ' dmh-t565-9 ')
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Adding by hand with the DMH ID of an open draft asks first');

select * from finish();
rollback;
