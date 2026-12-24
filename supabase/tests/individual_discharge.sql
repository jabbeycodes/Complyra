-- T456 discharge / archive an Individual (20261219230000_t456_individual_discharge.sql):
--   * individuals.discharge: role default (administrator / program manager) or
--     a per-person grant via set_pipeline_permission_grant (no side door)
--   * preview_individual_discharge: house seat, what closes, open items
--   * discharge_individual: reason from the list, one transaction, person-level
--     assignments off (archived 'discharged'), history row + Activity entry
--     (actor / house / reason, never the person's name)
--   * the archive: house staff stop reading the person; administrators and
--     auditors still read the chart; every write for the person is refused
--   * capacity and the scorecard count active people only
--   * readmit_individual: capacity refused plainly under the same rule, then
--     the person is active again at a house with room
-- Parity with src/data/individualDischarge.test.ts. Test people are generic.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(51);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4560000-0000-0000-0000-000000000001', 'Discharge test agency', 'DISCTEST-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b4560000-0000-0000-0000-000000000001', 'a4560000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c4560000-0000-0000-0000-000000000001', 'a4560000-0000-0000-0000-000000000001', 'b4560000-0000-0000-0000-000000000001', 'Home A'),
 ('c4560000-0000-0000-0000-000000000002', 'a4560000-0000-0000-0000-000000000001', 'b4560000-0000-0000-0000-000000000001', 'Home B');
insert into auth.users (id, email) values
 ('d4560000-0000-0000-0000-000000000001', 'disc-admin@example.invalid'),
 ('d4560000-0000-0000-0000-000000000002', 'disc-hm-a@example.invalid'),
 ('d4560000-0000-0000-0000-000000000003', 'disc-dsp-a@example.invalid'),
 ('d4560000-0000-0000-0000-000000000004', 'disc-auditor@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a4560000-0000-0000-0000-000000000001'
 where id::text like 'd4560000-%';
update profiles set full_name = 'Test Administrator' where id = 'd4560000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000002', 'manager', 'house_manager', 'c4560000-0000-0000-0000-000000000001'),
 ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c4560000-0000-0000-0000-000000000001'),
 ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000004', 'auditor', 'auditor', null);

-- Home A is full (3 of 3); Home B has one person.
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e4560000-0000-0000-0000-000000000001', 'a4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001', 'Discharge Test Person', '1980-01-01'),
 ('e4560000-0000-0000-0000-000000000002', 'a4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001', 'Second Test Person', '1981-01-01'),
 ('e4560000-0000-0000-0000-000000000003', 'a4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001', 'Third Test Person', '1982-01-01'),
 ('e4560000-0000-0000-0000-000000000004', 'a4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000002', 'Home B Test Person', '1983-01-01');

-- An open requirement and a person-level assignment for the person who leaves.
insert into requirement_definitions (id, agency_id, site_id, individual_id, title, category, due_on) values
 ('f4560000-0000-0000-0000-000000000001', 'a4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001',
  'e4560000-0000-0000-0000-000000000001', 'Test requirement', 'Plan', '2027-01-01');
insert into staff_assignments (agency_id, user_id, individual_id, site_id) values
 ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000004',
  'e4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001');

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

set local role authenticated;

-- ------------------------------------------------------- permission ------
select pg_temp.as_user('d4560000-0000-0000-0000-000000000003');
select throws_ok($$ select preview_individual_discharge('e4560000-0000-0000-0000-000000000001') $$,
  '42501', 'You don''t have permission to discharge or re-admit people.', 'A DSP cannot open a discharge');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000002');
select throws_ok($$ select discharge_individual('e4560000-0000-0000-0000-000000000001', 'chose_to_leave', '') $$,
  '42501', 'You don''t have permission to discharge or re-admit people.', 'A house manager without the grant cannot discharge');

-- ------------------------------------------------------- side doors ------
select pg_temp.as_user('d4560000-0000-0000-0000-000000000001');
select throws_ok($$ update individuals set status = 'discharged' where id = 'e4560000-0000-0000-0000-000000000001' $$,
  '42501', 'Use "Discharge" or "Re-admit" on the chart to change whether someone is active.',
  'Even an administrator cannot flip the status outside the discharge');
select throws_ok($$ insert into individual_discharges (agency_id, individual_id, kind, reason_key)
  values ('a4560000-0000-0000-0000-000000000001', 'e4560000-0000-0000-0000-000000000001', 'discharged', 'other') $$,
  '42501', null, 'History rows cannot be written by a client');
select throws_ok($$ insert into hr_staff_permission_grants (agency_id, staff_id, permission_key, granted_by)
  values ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000002', 'individuals.discharge', 'd4560000-0000-0000-0000-000000000001') $$,
  '42501', null, 'The discharge grant cannot be written around set_pipeline_permission_grant');

-- ------------------------------------------------------- preview ---------
select is((preview_individual_discharge('e4560000-0000-0000-0000-000000000001')->>'site_people')::integer, 3,
  'The preview counts the seats taken at the house');
select is((preview_individual_discharge('e4560000-0000-0000-0000-000000000001')->'closes'->>'person_assignments')::integer, 1,
  'The preview counts the person-level assignments that will be turned off');
select is((select item->>'label' from jsonb_array_elements(preview_individual_discharge('e4560000-0000-0000-0000-000000000001')->'open_items') item
           where item->>'kind' = 'requirement'), 'Test requirement', 'Open items are listed by name');

-- ------------------------------------------------------- refusals --------
select throws_ok($$ select discharge_individual('e4560000-0000-0000-0000-000000000001', 'not_a_reason', '') $$,
  '22023', 'Choose why this person is leaving.', 'The reason comes from the list');
select throws_ok($$ select discharge_individual('e4560000-0000-0000-0000-000000000001', 'other', ' ok ') $$,
  '22023', 'Say why this person is leaving (at least 5 characters).', 'Other reason needs a note');

-- ------------------------------------------------------- the discharge ---
select is((agency_scorecard('a4560000-0000-0000-0000-000000000001')->>'review')::integer, 1,
  'Before the discharge the person''s requirement counts in the scorecard');
select lives_ok($$ select discharge_individual('e4560000-0000-0000-0000-000000000001', 'moved_to_another_provider', '  Moving   closer to family ') $$,
  'An administrator discharges the person');
select is((select status from individuals where id = 'e4560000-0000-0000-0000-000000000001'), 'discharged',
  'The person is discharged');
-- What the discharge stored is checked as the owner: staff_assignment_history
-- has no client access at all (scope_policy_coverage), and access itself is
-- tested in the access section below.
reset role;
select is((select count(*)::integer from staff_assignments where individual_id = 'e4560000-0000-0000-0000-000000000001'), 0,
  'Person-level assignments are turned off');
select is((select count(*)::integer from staff_assignment_history
           where individual_id = 'e4560000-0000-0000-0000-000000000001' and reason = 'discharged'), 1,
  'And archived with the reason discharged');
select is((select reason_label || ' | ' || note || ' | ' || site_name || ' | ' || acted_by::text
           from individual_discharges where individual_id = 'e4560000-0000-0000-0000-000000000001' and kind = 'discharged'),
  'Moved to another provider | Moving closer to family | Home A | d4560000-0000-0000-0000-000000000001',
  'The history row keeps reason, note, house and actor');
select is((select detail from audit_events where action = 'individual.discharged' and target_id = 'e4560000-0000-0000-0000-000000000001'),
  'Test Administrator discharged a person from Home A. Reason: Moved to another provider',
  'The Activity entry names the actor, the house and the reason, and not the note');
select is((select count(*)::integer from audit_events where action = 'individual.discharged'
           and target_id = 'e4560000-0000-0000-0000-000000000001'
           and (metadata ? 'note' or metadata::text like '%closer to family%' or detail like '%closer to family%')), 0,
  'The free-text note stays on the discharge record, out of Activity detail and metadata');
select is((select count(*)::integer from audit_events where action = 'individual.discharged'
           and target_id = 'e4560000-0000-0000-0000-000000000001' and detail like '%Discharge Test Person%'), 0,
  'The Activity entry never names the person');
set local role authenticated;
select is((agency_scorecard('a4560000-0000-0000-0000-000000000001')->>'review')::integer, 0,
  'A discharged person''s requirements leave the scorecard');

-- ------------------------------------------------------- read-only -------
select throws_ok($$ insert into staff_assignments (agency_id, user_id, individual_id, site_id) values
  ('a4560000-0000-0000-0000-000000000001', 'd4560000-0000-0000-0000-000000000003',
   'e4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001') $$,
  '42501', 'This person has been discharged. Their chart is read-only.', 'No new assignment for a discharged person');
select throws_ok($$ update requirement_definitions set title = 'Changed' where id = 'f4560000-0000-0000-0000-000000000001' $$,
  '42501', 'This person has been discharged. Their chart is read-only.', 'Their records cannot be edited');
select throws_ok($$ update individuals set full_name = 'Changed' where id = 'e4560000-0000-0000-0000-000000000001' $$,
  '42501', 'This person has been discharged. Their chart is read-only. Re-admit them first.', 'Their own row cannot be edited');
select throws_ok($$ delete from individuals where id = 'e4560000-0000-0000-0000-000000000001' $$,
  '42501', 'A discharged person''s record is kept for audit and cannot be deleted.', 'Their record is never hard-deleted');
select throws_ok($$ select transfer_individual('e4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000002', 'Closer to family') $$,
  '22023', 'This person has been discharged. Re-admit them to a house instead.', 'A discharged person is not moved');

-- ------------------------------------------------------- access ----------
select is((select count(*)::integer from individuals where id = 'e4560000-0000-0000-0000-000000000001'), 1,
  'The administrator still reads the archived person');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000004');
select is((select count(*)::integer from requirement_definitions where id = 'f4560000-0000-0000-0000-000000000001'), 1,
  'An auditor still reads the archived chart');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000003');
select is((select count(*)::integer from individuals where id = 'e4560000-0000-0000-0000-000000000001'), 0,
  'The Home A DSP no longer sees the person');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000002');
select is((select count(*)::integer from individuals where id = 'e4560000-0000-0000-0000-000000000001'), 0,
  'The Home A house manager no longer sees the person');

-- ------------------------------------------------------- capacity --------
select pg_temp.as_user('d4560000-0000-0000-0000-000000000001');
select is((select (s->>'people')::integer from jsonb_array_elements(preview_individual_transfer('e4560000-0000-0000-0000-000000000004')->'sites') s
           where s->>'name' = 'Home A'), 2, 'The freed seat shows in the move screen: Home A has 2 of 3');
select lives_ok($$ select transfer_individual('e4560000-0000-0000-0000-000000000004', 'c4560000-0000-0000-0000-000000000001', 'Taking the freed place') $$,
  'Someone else can now move into the freed place');

-- ------------------------------------------------------- re-admission ----
select throws_ok($$ select readmit_individual('e4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000001', 'Back from the hospital') $$,
  '23514', 'Home A is full. 3 of 3 places are taken. Choose another house.', 'A full house is refused in plain words');
select lives_ok($$ select readmit_individual('e4560000-0000-0000-0000-000000000001', 'c4560000-0000-0000-0000-000000000002', 'Back from the hospital') $$,
  'The person is re-admitted to a house with room');
select is((select status || ' | ' || site_id::text from individuals where id = 'e4560000-0000-0000-0000-000000000001'),
  'active | c4560000-0000-0000-0000-000000000002', 'Active again at Home B, with their requirement re-stamped')
;
reset role;
select is((select detail from audit_events where action = 'individual.readmitted' and target_id = 'e4560000-0000-0000-0000-000000000001'),
  'Test Administrator re-admitted a person to Home B.',
  'The re-admission Activity entry names the actor and the house only');
select is((select count(*)::integer from audit_events where action = 'individual.readmitted'
           and target_id = 'e4560000-0000-0000-0000-000000000001'
           and (metadata ? 'note' or metadata::text like '%hospital%' or detail like '%hospital%')), 0,
  'The re-admission note stays on the history row, out of Activity');
select is((select note from individual_discharges where individual_id = 'e4560000-0000-0000-0000-000000000001' and kind = 'readmitted'),
  'Back from the hospital', 'The re-admission note is kept on the history row');

-- ------------------------------------------------------- guard coverage --
-- Every public table with an individual_id column carries the full
-- zz_discharged_read_only guard (BEFORE, row, insert + update + delete), or is
-- on private.discharge_write_guard_exemptions() with a reason. A new table
-- with individual_id fails here until it is guarded or exempted.
select is_empty($$
  select c.relname::text
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'individual_id' and not a.attisdropped
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
    and c.relname not in (select e.table_name from private.discharge_write_guard_exemptions() e)
    and not exists (
      select 1 from pg_trigger t
      where t.tgrelid = c.oid and t.tgname = 'zz_discharged_read_only' and not t.tgisinternal
        and t.tgfoid = 'private.guard_discharged_care_write()'::regprocedure
        and (t.tgtype & 2) = 2 and (t.tgtype & 1) = 1 and (t.tgtype & 28) = 28)
  order by 1
$$, 'Every table with an individual_id column is write-guarded for discharged people or exempt with a reason');
select is_empty($$
  select e.table_name from private.discharge_write_guard_exemptions() e
  where e.mode = 'insert_only' and not exists (
    select 1 from pg_trigger t
    where t.tgrelid = to_regclass('public.' || e.table_name) and t.tgname = 'zz_discharged_read_only'
      and t.tgfoid = 'private.guard_discharged_care_write()'::regprocedure
      and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4)
$$, 'Insert-only exemptions (event reports) still refuse new rows for a discharged person');
select is_empty($$
  select e.table_name from private.discharge_write_guard_exemptions() e
  where e.mode not in ('exempt', 'insert_only') or length(btrim(e.reason)) < 20
     or not exists (
       select 1 from pg_attribute a
       where a.attrelid = to_regclass('public.' || e.table_name) and a.attname = 'individual_id' and not a.attisdropped)
$$, 'Every exemption names a real table with an individual_id column and gives a reason (no stale entries)');
select is_empty($$
  select e.table_name from private.discharge_write_guard_exemptions() e
  where e.mode = 'exempt' and exists (
    select 1 from pg_trigger t
    where t.tgrelid = to_regclass('public.' || e.table_name) and t.tgname = 'zz_discharged_read_only')
$$, 'Exempt tables carry no guard trigger, so the list says exactly what is unguarded');

-- A table the old fixed list missed is now guarded (acknowledgment packet
-- submissions): a staff member cannot submit a packet for a discharged person.
-- (Inserted as the owner so only the guard, not RLS, can refuse; the claims
-- still say a signed-in administrator, which is what the guard checks.)
select pg_temp.as_user('d4560000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select discharge_individual('e4560000-0000-0000-0000-000000000002', 'chose_to_leave', '') $$,
  'A second person is discharged');
reset role;
select throws_ok($$ insert into packet_submissions (agency_id, individual_id, user_id) values
  ('a4560000-0000-0000-0000-000000000001', 'e4560000-0000-0000-0000-000000000002', 'd4560000-0000-0000-0000-000000000001') $$,
  '42501', 'This person has been discharged. Their chart is read-only.',
  'Catalog-derived guard covers packet_submissions (not on the old fixed list)');

-- ------------------------------------------------------- per-person grant --
-- The same hr_staff_permission_grants row the hosted session reads
-- (hostedApi.lifecycleGrants.test.ts) opens the RPC for a house manager.
select pg_temp.as_user('d4560000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select set_pipeline_permission_grant('d4560000-0000-0000-0000-000000000002', 'individuals.discharge', true) $$,
  'An administrator grants a house manager individuals.discharge');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000002');
select is((select count(*)::integer from hr_staff_permission_grants
           where staff_id = 'd4560000-0000-0000-0000-000000000002' and permission_key = 'individuals.discharge' and revoked_at is null), 1,
  'The house manager reads their own grant (what the hosted session loads)');
select is((preview_individual_discharge('e4560000-0000-0000-0000-000000000003')->>'individual_id'),
  'e4560000-0000-0000-0000-000000000003', 'With the grant the house manager can open a discharge');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000001');
select lives_ok($$ select set_pipeline_permission_grant('d4560000-0000-0000-0000-000000000002', 'individuals.discharge', false) $$,
  'The administrator revokes it');
select pg_temp.as_user('d4560000-0000-0000-0000-000000000002');
select throws_ok($$ select preview_individual_discharge('e4560000-0000-0000-0000-000000000003') $$,
  '42501', 'You don''t have permission to discharge or re-admit people.', 'Revoked, the house manager is refused again');

-- ------------------------------------------------------- batch writers ----
-- The daily consent sweep runs as the owner (cron), past the write guard, so
-- it skips discharged people itself: the person discharged above gets no
-- "consent needs attention" notices; an active person at the same house does.
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok($$ select private.sweep_consents('a4560000-0000-0000-0000-000000000001', false) $$,
  'The consent sweep runs');
select is((select count(*)::integer from notifications
           where agency_id = 'a4560000-0000-0000-0000-000000000001' and body like 'Second Test Person:%'), 0,
  'No consent notices for a discharged person');
select ok((select count(*) from notifications
           where agency_id = 'a4560000-0000-0000-0000-000000000001' and body like 'Third Test Person:%') > 0,
  'An active person still gets them');

select * from finish();
rollback;
