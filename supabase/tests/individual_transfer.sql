-- T455 move an Individual to another house (20261219200000_t455_individual_transfer.sql):
--   * individuals.transfer: role default (administrator / program manager) or
--     a per-person grant via set_pipeline_permission_grant (no side door)
--   * preview_individual_transfer: other houses with places taken / full
--   * transfer_individual: capacity refused plainly, reason required, one
--     transaction, house-stamped records re-stamped, history row + Activity
--     entry (actor / from / to / reason, never the person's name)
--   * access follows the new house at once; the old house loses it
--   * individuals.site_id cannot be changed by a client outside the move
-- Parity with src/data/individualTransfer.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4550000-0000-0000-0000-000000000001', 'Transfer test agency', 'XFERTEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b4550000-0000-0000-0000-000000000001', 'a4550000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c4550000-0000-0000-0000-000000000001', 'a4550000-0000-0000-0000-000000000001', 'b4550000-0000-0000-0000-000000000001', 'Home A'),
 ('c4550000-0000-0000-0000-000000000002', 'a4550000-0000-0000-0000-000000000001', 'b4550000-0000-0000-0000-000000000001', 'Home B'),
 ('c4550000-0000-0000-0000-000000000003', 'a4550000-0000-0000-0000-000000000001', 'b4550000-0000-0000-0000-000000000001', 'Home C');
insert into auth.users (id, email) values
 ('d4550000-0000-0000-0000-000000000001', 'xfer-admin@example.invalid'),
 ('d4550000-0000-0000-0000-000000000002', 'xfer-hm-a@example.invalid'),
 ('d4550000-0000-0000-0000-000000000003', 'xfer-dsp-a@example.invalid'),
 ('d4550000-0000-0000-0000-000000000004', 'xfer-hm-b@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a4550000-0000-0000-0000-000000000001'
 where id::text like 'd4550000-%';
update profiles set full_name = 'Test Administrator' where id = 'd4550000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a4550000-0000-0000-0000-000000000001', 'd4550000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a4550000-0000-0000-0000-000000000001', 'd4550000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c4550000-0000-0000-0000-000000000001'),
 ('a4550000-0000-0000-0000-000000000001', 'd4550000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c4550000-0000-0000-0000-000000000001'),
 ('a4550000-0000-0000-0000-000000000001', 'd4550000-0000-0000-0000-000000000004', 'manager', 'house_manager', 'c4550000-0000-0000-0000-000000000002');

-- Two people at Home A; Home C is full (3 of 3).
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e4550000-0000-0000-0000-000000000001', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000001', 'Transfer Test Person', '1980-01-01'),
 ('e4550000-0000-0000-0000-000000000002', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000001', 'Second Test Person', '1981-01-01'),
 ('e4550000-0000-0000-0000-000000000003', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000003', 'Full Home Person One', '1982-01-01'),
 ('e4550000-0000-0000-0000-000000000004', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000003', 'Full Home Person Two', '1983-01-01'),
 ('e4550000-0000-0000-0000-000000000005', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000003', 'Full Home Person Three', '1984-01-01');

-- House-stamped records of the person who moves.
insert into life_events (id, agency_id, site_id, individual_id, event_date, category, title, recorded_by) values
 ('f4550000-0000-0000-0000-000000000001', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000001',
  'e4550000-0000-0000-0000-000000000001', '2026-12-01', 'other', 'Test life event', 'd4550000-0000-0000-0000-000000000001');
insert into requirement_definitions (id, agency_id, site_id, individual_id, title, category, due_on) values
 ('f4550000-0000-0000-0000-000000000002', 'a4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000001',
  'e4550000-0000-0000-0000-000000000001', 'Test requirement', 'Plan', '2027-01-01');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

set local role authenticated;

-- ------------------------------------------------------- permission ------
select pg_temp.as_user('d4550000-0000-0000-0000-000000000003');
select is((select count(*)::integer from individuals where id = 'e4550000-0000-0000-0000-000000000001'), 1,
  'Before the move, the Home A DSP sees the person');
select throws_ok($$ select preview_individual_transfer('e4550000-0000-0000-0000-000000000001') $$,
  '42501', 'You don''t have permission to move people between houses.', 'A DSP cannot open the move');
select pg_temp.as_user('d4550000-0000-0000-0000-000000000002');
select throws_ok($$ select transfer_individual('e4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000002', 'Closer to family') $$,
  '42501', 'You don''t have permission to move people between houses.', 'A house manager without the grant cannot move people');

-- ------------------------------------------------------- side door -------
select pg_temp.as_user('d4550000-0000-0000-0000-000000000001');
select throws_ok($$ update individuals set site_id = 'c4550000-0000-0000-0000-000000000002' where id = 'e4550000-0000-0000-0000-000000000001' $$,
  '42501', 'Use "Move to another house" to change where someone lives.',
  'Even an administrator cannot change where someone lives outside the move');
select throws_ok($$ insert into individual_transfers (agency_id, individual_id, reason)
  values ('a4550000-0000-0000-0000-000000000001', 'e4550000-0000-0000-0000-000000000001', 'Forged history') $$,
  '42501', null, 'History rows cannot be written by a client');
select throws_ok($$ insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by)
  values ('a4550000-0000-0000-0000-000000000001', 'd4550000-0000-0000-0000-000000000002', 'individuals.transfer', 'd4550000-0000-0000-0000-000000000001') $$,
  '42501', null, 'The move grant cannot be written around set_pipeline_permission_grant');

-- ------------------------------------------------------- preview ---------
select is(jsonb_array_length(preview_individual_transfer('e4550000-0000-0000-0000-000000000001')->'sites'), 2,
  'The preview offers every other house, never the current one');
select is((select (s->>'full')::boolean from jsonb_array_elements(preview_individual_transfer('e4550000-0000-0000-0000-000000000001')->'sites') s
           where s->>'name' = 'Home C'), true, 'A full house is marked full');
select is((select (s->>'people')::integer from jsonb_array_elements(preview_individual_transfer('e4550000-0000-0000-0000-000000000001')->'sites') s
           where s->>'name' = 'Home B'), 0, 'Places taken are counted');
select is((preview_individual_transfer('e4550000-0000-0000-0000-000000000001')->'moves'->>'life_events')::integer, 1,
  'The preview counts what goes with the person');

-- ------------------------------------------------------- refusals --------
select throws_ok($$ select transfer_individual('e4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000003', 'Closer to family') $$,
  '23514', 'Home C is full. 3 of 3 places are taken. Choose another house.', 'A full house is refused in plain words');
select throws_ok($$ select transfer_individual('e4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000002', ' ok ') $$,
  '22023', 'Say why this person is moving (at least 5 characters).', 'A reason is required');
select throws_ok($$ select transfer_individual('e4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000001', 'Closer to family') $$,
  '22023', 'This person already lives at Home A.', 'Moving to the same house is refused');

-- ------------------------------------------------------- the move --------
select lives_ok($$ select transfer_individual('e4550000-0000-0000-0000-000000000001', 'c4550000-0000-0000-0000-000000000002', '  Closer   to family ') $$,
  'An administrator moves the person to Home B');
select is((select site_id::text from individuals where id = 'e4550000-0000-0000-0000-000000000001'),
  'c4550000-0000-0000-0000-000000000002', 'The person lives at Home B');
select is((select site_id::text from life_events where id = 'f4550000-0000-0000-0000-000000000001'),
  'c4550000-0000-0000-0000-000000000002', 'Their life events follow them');
select is((select site_id::text from requirement_definitions where id = 'f4550000-0000-0000-0000-000000000002'),
  'c4550000-0000-0000-0000-000000000002', 'Their requirements follow them');
select is((select from_site_name || ' > ' || to_site_name || ' | ' || reason || ' | ' || transferred_by::text
           from individual_transfers where individual_id = 'e4550000-0000-0000-0000-000000000001'),
  'Home A > Home B | Closer to family | d4550000-0000-0000-0000-000000000001', 'The history row keeps from, to, reason and actor');
select is((select detail from audit_events where action = 'individual.transferred' and target_id = 'e4550000-0000-0000-0000-000000000001'),
  'Test Administrator moved a person from Home A to Home B. Reason: Closer to family',
  'The Activity entry names the actor, both houses and the reason');
select is((select count(*)::integer from audit_events where action = 'individual.transferred'
           and target_id = 'e4550000-0000-0000-0000-000000000001' and detail like '%Transfer Test Person%'), 0,
  'The Activity entry never names the person');

-- ------------------------------------------------------- access ----------
select pg_temp.as_user('d4550000-0000-0000-0000-000000000003');
select is((select count(*)::integer from individuals where id = 'e4550000-0000-0000-0000-000000000001'), 0,
  'The Home A DSP no longer sees the person');
select is((select count(*)::integer from individual_transfers where individual_id = 'e4550000-0000-0000-0000-000000000001'), 0,
  'Nor their move history');
select pg_temp.as_user('d4550000-0000-0000-0000-000000000004');
select is((select count(*)::integer from individuals where id = 'e4550000-0000-0000-0000-000000000001'), 1,
  'The Home B house manager sees the person at once');
select is((select count(*)::integer from life_events where id = 'f4550000-0000-0000-0000-000000000001'), 1,
  'And their life events');

-- ------------------------------------------------------- per-person grant -
select pg_temp.as_user('d4550000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d4550000-0000-0000-0000-000000000002', 'individuals.transfer', true) $$,
  'An administrator grants the move to one house manager');
select pg_temp.as_user('d4550000-0000-0000-0000-000000000002');
select lives_ok($$ select preview_individual_transfer('e4550000-0000-0000-0000-000000000002') $$,
  'The granted house manager can open the move for someone at their house');
select pg_temp.as_user('d4550000-0000-0000-0000-000000000001');
select is((select count(*)::integer from audit_events where action = 'access.permission_granted'
           and target_id = 'd4550000-0000-0000-0000-000000000002' and metadata->>'permission_key' = 'individuals.transfer'), 1,
  'The grant is logged');

select * from finish();
rollback;
