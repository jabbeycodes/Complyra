-- T565 follow-up (20261225160000_t565_intake_identity_lock.sql, 2026-12-25):
-- both duplicate gates serialise on one per-agency lock, so two overlapping
-- requests for the same person cannot both pass.
--
-- pgTAP runs in one session, so it cannot race two requests. It pins what
-- makes the race impossible: each gate holds the agency's lock until its
-- transaction ends, a refusal still refuses, other agencies are not blocked,
-- and the lock is taken before the draft row (activation's order), so the two
-- cannot deadlock. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0560000-0000-0000-0000-000000000001', 'Identity lock test agency', 'T565LOCK-MO', 'MO', 'active'),
 ('a0560000-0000-0000-0000-000000000002', 'Other identity lock agency', 'T565LOCK2-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0560000-0000-0000-0000-000000000001', 'a0560000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c0560000-0000-0000-0000-000000000001', 'a0560000-0000-0000-0000-000000000001', 'b0560000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d0560000-0000-0000-0000-000000000001', 't565-lock@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a0560000-0000-0000-0000-000000000001'
 where id = 'd0560000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key) values
 ('a0560000-0000-0000-0000-000000000001', 'd0560000-0000-0000-0000-000000000001', 'administrator', 'administrator');

-- Does this session hold the identity lock of that agency?
create function pg_temp.holds(p_agency uuid) returns boolean language sql volatile as $$
  select exists (
    select 1 from pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
      and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('intake_identity:' || p_agency::text, 0));
$$;
grant execute on function pg_temp.holds(uuid) to authenticated;

-- Service-role maintenance is not an admission: no gate, no lock.
insert into individuals (agency_id, site_id, full_name, date_of_birth)
values ('a0560000-0000-0000-0000-000000000001', 'c0560000-0000-0000-0000-000000000001', 'Maintenance Row', '1970-01-01');
select ok(not pg_temp.holds('a0560000-0000-0000-0000-000000000001'), 'Server-side maintenance takes no identity lock');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d0560000-0000-0000-0000-000000000001"}', true);

savepoint before_draft;
select lives_ok($$ select save_intake_draft(null, '{"fullName":"Lock Test Person","dateOfBirth":"1980-03-03"}'::jsonb) $$,
  'A first draft saves');
select ok(pg_temp.holds('a0560000-0000-0000-0000-000000000001'),
  'Save draft holds the agency''s identity lock until its transaction ends');
select ok(not pg_temp.holds('a0560000-0000-0000-0000-000000000002'), 'Another agency''s intake never waits for it');
rollback to savepoint before_draft;
select ok(not pg_temp.holds('a0560000-0000-0000-0000-000000000001'), 'Undoing the save releases the lock');

select lives_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth)
  values ('a0560000-0000-0000-0000-000000000001', 'c0560000-0000-0000-0000-000000000001', 'Lock Test Person', '1980-03-03')
$$, 'A first admission goes through');
select ok(pg_temp.holds('a0560000-0000-0000-0000-000000000001'),
  'An admission holds the same lock, so a draft save and an admission also take turns');
select throws_ok($$
  insert into individuals (agency_id, site_id, full_name, date_of_birth)
  values ('a0560000-0000-0000-0000-000000000001', 'c0560000-0000-0000-0000-000000000001', 'lock  test PERSON', '1980-03-03')
$$, 'P0001',
  'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.',
  'A second admission of the same person is still refused');
select throws_ok($$ select private.lock_intake_identity('a0560000-0000-0000-0000-000000000002') $$,
  '42501', null, 'A signed-in caller cannot take the lock directly');

reset role;
select ok((select strpos(prosrc, 'private.lock_intake_identity(') between 1 and strpos(prosrc, 'for update') - 1
  from pg_proc where oid = 'public.save_intake_draft(uuid, jsonb, timestamptz, text)'::regprocedure),
  'Save draft takes the identity lock before the draft row');
select ok((select min(tgname::text) = 'individuals_admission_duplicate_guard' from pg_trigger
  where tgrelid = 'public.individuals'::regclass
    and tgname in ('individuals_admission_duplicate_guard', 'individuals_intake_draft_activation')),
  'Activation takes them in the same order: the gate fires before the draft row is locked');

select * from finish();
rollback;
