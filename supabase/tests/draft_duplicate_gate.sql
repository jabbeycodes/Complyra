-- T522 + T523 (20261219150000_t522_t523_draft_duplicate_gate.sql, 2026-12-19):
--   * T523: names keep plain spaces (non-breaking and other Unicode spaces
--     fold to one plain space, on insert / rename, on drafts, and inside the
--     duplicate matcher)
--   * T522: Save draft runs the same duplicate gate as activation; a
--     confirmation needs a real reason, is server-stamped, Activity-logged,
--     kept only while the name / date of birth / DMH ID are unchanged, and
--     scrubbed at activation
-- Parity with src/data/draftDuplicateGate.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(23);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0700000-0000-0000-0000-000000000001', 'Draft gate test agency', 'T522TEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0700000-0000-0000-0000-000000000001', 'a0700000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c0700000-0000-0000-0000-000000000001', 'a0700000-0000-0000-0000-000000000001', 'b0700000-0000-0000-0000-000000000001', 'Home A'),
 ('c0700000-0000-0000-0000-000000000002', 'a0700000-0000-0000-0000-000000000001', 'b0700000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d0700000-0000-0000-0000-000000000001', 't522-admin@example.invalid'),
 ('d0700000-0000-0000-0000-000000000002', 't522-hm@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a0700000-0000-0000-0000-000000000001'
 where id::text like 'd0700000-%';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a0700000-0000-0000-0000-000000000001', 'd0700000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a0700000-0000-0000-0000-000000000001', 'd0700000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c0700000-0000-0000-0000-000000000001');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create table pg_temp.t522_ids (k text primary key, id uuid not null, v timestamptz);
grant all on pg_temp.t522_ids to authenticated;
create function pg_temp.draft(p_key text) returns uuid language sql stable as $$
  select id from pg_temp.t522_ids where k = p_key;
$$;
grant execute on function pg_temp.draft(text) to authenticated;
create function pg_temp.ver(p_key text) returns timestamptz language sql stable as $$
  select v from pg_temp.t522_ids where k = p_key;
$$;
grant execute on function pg_temp.ver(text) to authenticated;
-- Save through the RPC and remember the draft id + version.
create function pg_temp.save(p_key text, p_fields jsonb, p_reason text default null) returns jsonb language plpgsql as $$
declare
  v_out jsonb;
begin
  v_out := save_intake_draft(pg_temp.draft(p_key), p_fields, pg_temp.ver(p_key), p_reason);
  insert into pg_temp.t522_ids values (p_key, (v_out->>'id')::uuid, (v_out->>'updated_at')::timestamptz)
  on conflict (k) do update set id = excluded.id, v = excluded.v;
  return v_out;
end;
$$;
grant execute on function pg_temp.save(text, jsonb, text) to authenticated;

-- ------------------------------------------------------- T523: names ----
select is(private.clean_person_name(E' Test\u00a0Person \u2003 Example\t'), 'Test Person Example',
  'Non-breaking and other Unicode spaces fold to one plain space; ends trimmed');
select is(private.normalize_person_name(E'TEST\u00a0person'), 'test person',
  'The duplicate matcher folds non-breaking spaces like plain ones');

-- Someone already admitted at Home B, typed with non-breaking spaces.
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e0700000-0000-0000-0000-000000000001', 'a0700000-0000-0000-0000-000000000001', 'c0700000-0000-0000-0000-000000000002',
  E'Draft\u00a0Gate\u00a0Person', '1985-05-05');
insert into individual_profiles (agency_id, individual_id, profile) values
 ('a0700000-0000-0000-0000-000000000001', 'e0700000-0000-0000-0000-000000000001', '{"dmhId":"DMH-T522-1"}'::jsonb);
select is((select full_name from individuals where id = 'e0700000-0000-0000-0000-000000000001'), 'Draft Gate Person',
  'A name saved with non-breaking spaces is stored with plain spaces');
update individuals set full_name = E'Draft\u202fGate  Person' where id = 'e0700000-0000-0000-0000-000000000001';
select is((select full_name from individuals where id = 'e0700000-0000-0000-0000-000000000001'), 'Draft Gate Person',
  'A rename is cleaned the same way');

-- ---------------------------------------------- T522: Save draft gate ----
set local role authenticated;
select pg_temp.as_user('d0700000-0000-0000-0000-000000000001');

select is(jsonb_array_length(check_individual_duplicates(E'draft\u00a0gate person', '1985-05-05')), 1,
  'The pre-save check finds the match through non-breaking spaces');
select throws_ok($$ select pg_temp.save('x', '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05"}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Save draft refuses an unconfirmed possible duplicate (same name and date of birth)');
select throws_ok($$ select pg_temp.save('x', '{"fullName":"Other Test Name","dmhId":" dmh-t522-1 "}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Save draft refuses an unconfirmed possible duplicate (same DMH ID)');
select throws_ok($$ select pg_temp.save('x', '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05"}'::jsonb, 'no') $$,
  'P0001', 'Say how you know this is a different person (at least 5 characters).',
  'A draft confirmation needs a real reason');
select is((select count(*)::integer from pg_temp.t522_ids), 0, 'Nothing was saved by the refused attempts');

select lives_ok($$ select pg_temp.save('a', '{"fullName":"Draft Gate Person"}'::jsonb) $$,
  'A name alone (no date of birth yet) still saves: partial drafts are not gated');
select is((select (pg_temp.save('a',
    '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05","siteId":"c0700000-0000-0000-0000-000000000001"}'::jsonb,
    ' Different middle name and parents on the referral '))->'duplicate_confirmation'->>'reason'),
  'Different middle name and parents on the referral',
  'A confirmed draft saves and carries the trimmed reason');
select isnt((pg_temp.save('a',
    '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05","siteId":"c0700000-0000-0000-0000-000000000001"}'::jsonb))
    ->'duplicate_confirmation'->>'reason', null,
  'Saving the same draft again keeps the confirmation (not asked twice)');
select is((pg_temp.save('a', '{"fullName":"Draft Gate Person Junior","dateOfBirth":"1985-05-05","siteId":"c0700000-0000-0000-0000-000000000001"}'::jsonb))
    ->'duplicate_confirmation', 'null'::jsonb,
  'A changed name with no match clears the confirmation');
select throws_ok($$ select pg_temp.save('a', '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05","siteId":"c0700000-0000-0000-0000-000000000001"}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Changing back to the duplicate asks again');
select lives_ok($$ select pg_temp.save('a',
    '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05","siteId":"c0700000-0000-0000-0000-000000000001"}'::jsonb,
    'Different parents on the referral') $$,
  'And confirming again saves it');

select pg_temp.as_user('d0700000-0000-0000-0000-000000000002');
select throws_ok($$ select pg_temp.save('h', '{"fullName":"Draft Gate Person","dateOfBirth":"1985-05-05"}'::jsonb) $$,
  'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'A house manager is gated even when the match lives at a home they cannot see');

-- -------------------------------------- activation still asks; scrub -----
select pg_temp.as_user('d0700000-0000-0000-0000-000000000001');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_updated_at)
  values ('a0700000-0000-0000-0000-000000000001', 'c0700000-0000-0000-0000-000000000001', 'Draft Gate Person', '1985-05-05',
    pg_temp.draft('a'), pg_temp.ver('a'))
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'Activation asks the admitting person to confirm in their own name');
select lives_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth, intake_draft_id, intake_draft_updated_at, duplicate_confirmed_reason)
  values ('a0700000-0000-0000-0000-000000000001', 'c0700000-0000-0000-0000-000000000001', 'Draft Gate Person', '1985-05-05',
    pg_temp.draft('a'), pg_temp.ver('a'), 'Different parents on the referral')
$$, 'A confirmed activation goes through');

reset role;
select set_config('request.jwt.claims', '', true);
select is((select duplicate_confirmed_reason is null and duplicate_confirmed_by is null
            and duplicate_confirmed_at is null and duplicate_confirmed_key is null
           from intake_drafts where id = pg_temp.draft('a')), true,
  'Activation scrubs the draft''s confirmation with its other details');
select is((select count(*)::integer from audit_events
           where action = 'intake_draft.duplicate_confirmed' and target_id = pg_temp.draft('a')
             and actor_id = 'd0700000-0000-0000-0000-000000000001'), 2,
  'Each draft confirmation is on the Activity log with the actor');
select is((select metadata->'matches'->0->>'individual_id' from audit_events
           where action = 'intake_draft.duplicate_confirmed' and target_id = pg_temp.draft('a') limit 1),
  'e0700000-0000-0000-0000-000000000001', 'The Activity entry records which record it matched');
select is((select count(*)::integer from audit_events
           where action = 'intake_draft.duplicate_confirmed' and target_id = pg_temp.draft('a')
             and metadata->>'reason' = 'Different middle name and parents on the referral'), 1,
  'And the reason given');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'save_intake_draft'), 1,
  'One save_intake_draft signature (the old three-argument one is gone)');

select * from finish();
rollback;
