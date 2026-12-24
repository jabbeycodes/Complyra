-- T261: payroll employee numbers (hr_staff_employee_numbers). Proves,
-- reading every row back: existing staff are backfilled from 100 in
-- membership creation order (oldest first), and re-running the backfill
-- renumbers no one; a new member is numbered automatically by the data
-- layer; numbers are unique within an agency (and independent across
-- agencies); a number is a whole number from 100 up; numbers are never
-- reused and the sequence only moves forward; only hub.manage_pay_settings
-- edits a number, through the RPC, and every edit is in the Activity log;
-- the payroll exporters assign a missing number at export time and it is
-- persisted and logged; a DSP sees only their own number.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(31);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('e2610000-0000-0000-0000-000000000001','T261 numbers agency','T261NUM-MO','MO','active'),
 ('e2610000-0000-0000-0000-000000000002','T261 other agency','T261OTH-MO','MO','active');
insert into programs (id, agency_id, name) values
 ('e2610000-0000-0000-0000-000000000011','e2610000-0000-0000-0000-000000000001','Program'),
 ('e2610000-0000-0000-0000-000000000012','e2610000-0000-0000-0000-000000000002','Other program');
insert into sites (id, agency_id, program_id, name) values
 ('e2610000-0000-0000-0000-000000000021','e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000011','Maple House'),
 ('e2610000-0000-0000-0000-000000000023','e2610000-0000-0000-0000-000000000002','e2610000-0000-0000-0000-000000000012','Elsewhere House');
insert into auth.users (id, email) values
 ('e2610000-0000-0000-0000-000000000031','t261-dana@example.invalid'),
 ('e2610000-0000-0000-0000-000000000032','t261-eli@example.invalid'),
 ('e2610000-0000-0000-0000-000000000033','t261-hr@example.invalid'),
 ('e2610000-0000-0000-0000-000000000034','t261-hm@example.invalid'),
 ('e2610000-0000-0000-0000-000000000035','t261-new@example.invalid'),
 ('e2610000-0000-0000-0000-000000000036','t261-other@example.invalid'),
 ('e2610000-0000-0000-0000-000000000037','t261-later@example.invalid');
update profiles set must_change_password = false,
  home_agency_id = 'e2610000-0000-0000-0000-000000000001'
  where id::text like 'e2610000-0000-0000-0000-00000000003%';
update profiles set full_name = 'Dana First' where id = 'e2610000-0000-0000-0000-000000000031';
update profiles set full_name = 'Eli Second' where id = 'e2610000-0000-0000-0000-000000000032';
update profiles set full_name = 'Harper HR' where id = 'e2610000-0000-0000-0000-000000000033';
update profiles set full_name = 'Hollis Manager' where id = 'e2610000-0000-0000-0000-000000000034';
update profiles set full_name = 'Nico New' where id = 'e2610000-0000-0000-0000-000000000035';
update profiles set full_name = 'Lee Later' where id = 'e2610000-0000-0000-0000-000000000037';

-- Existing staff: inserted with the automatic trigger off (as if they
-- predate T261), in an order that is NOT their creation order.
alter table memberships disable trigger memberships_assign_employee_number;
insert into memberships (agency_id, user_id, role, role_key, site_id, created_at) values
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000034','manager','house_manager','e2610000-0000-0000-0000-000000000021','2026-03-01 09:00+00'),
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000031','dsp','dsp','e2610000-0000-0000-0000-000000000021','2026-01-05 09:00+00'),
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000033','hr','hr',null,'2026-02-10 09:00+00'),
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000032','dsp','dsp','e2610000-0000-0000-0000-000000000021','2026-01-20 09:00+00');
alter table memberships enable trigger memberships_assign_employee_number;

-- 1-3. Shape.
select has_table('public', 'hr_staff_employee_numbers', 'The employee number table exists');
select col_type_is('public', 'hr_staff_employee_numbers', 'employee_number', 'integer',
  'The employee number is a whole number');
select ok((select relrowsecurity and relforcerowsecurity from pg_class
           where oid = 'public.hr_staff_employee_numbers'::regclass),
  'Row level security is enabled and forced');

-- 4-6. Backfill: 100, 101, … in creation order, and re-running renumbers no one.
select is(private.backfill_employee_numbers(), 4, 'The backfill numbers the four existing staff');
select results_eq(
  $$select p.full_name, e.employee_number from hr_staff_employee_numbers e
    join profiles p on p.id = e.staff_id
    where e.agency_id = 'e2610000-0000-0000-0000-000000000001' order by e.employee_number$$,
  $$values ('Dana First'::text, 100), ('Eli Second'::text, 101),
           ('Harper HR'::text, 102), ('Hollis Manager'::text, 103)$$,
  'Existing staff are numbered from 100 in membership creation order, oldest first');
select is(private.backfill_employee_numbers(), 0, 'Re-running the backfill assigns nothing');
select results_eq(
  $$select e.employee_number from hr_staff_employee_numbers e
    where e.agency_id = 'e2610000-0000-0000-0000-000000000001' order by e.employee_number$$,
  $$values (100), (101), (102), (103)$$,
  'Re-running the backfill renumbers no one');
select is((select count(*)::int from audit_events where action like 'payroll.employee_number%'
           and agency_id = 'e2610000-0000-0000-0000-000000000001'),
  0, 'The backfill writes no Activity entries');

-- 9-10. New staff are numbered by the data layer, per agency.
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000035','dsp','dsp','e2610000-0000-0000-0000-000000000021'),
 ('e2610000-0000-0000-0000-000000000002','e2610000-0000-0000-0000-000000000036','dsp','dsp','e2610000-0000-0000-0000-000000000023');
select is((select employee_number from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000035'),
  104, 'A new member gets the next number automatically when the membership is created');
select is((select employee_number from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000036'),
  100, 'Numbering is per agency: the other agency''s first member is 100');

-- 11-13. Data-layer constraints.
select throws_ok(
  $$insert into hr_staff_employee_numbers (agency_id, staff_id, employee_number)
    values ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000036', 101)$$,
  '23505', null, 'Two people in one agency cannot share a number');
select throws_ok(
  $$insert into hr_staff_employee_numbers (agency_id, staff_id, employee_number)
    values ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000031', 900)$$,
  '23505', null, 'One person cannot hold two numbers in one agency');
select throws_ok(
  $$update hr_staff_employee_numbers set employee_number = 99
    where staff_id = 'e2610000-0000-0000-0000-000000000031'$$,
  '23514', null, 'A number below 100 is refused');

-- 14-16. HR (hub.manage_pay_settings) changes a number through the RPC.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000033"}',true);
set local role authenticated;
select lives_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000031', 250)$$,
  'HR changes Dana''s employee number to 250');
select throws_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000032', 102)$$,
  '23505', 'Employee number 102 is already taken in this agency. Numbers are never reused — choose a different number.',
  'A number another person holds is refused with a plain message');
select throws_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000032', 100)$$,
  '23505', null, 'Dana''s old number 100 is never given to someone else');
select throws_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000032', 42)$$,
  '23514', 'Employee numbers are whole numbers from 100 up.', 'A number below 100 is refused through the RPC');
reset role;
select is((select employee_number from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000031'),
  250, 'The change is stored');
select is((select count(*)::int from audit_events
           where action = 'payroll.employee_number_changed'
             and target_type = 'hr_staff_employee_number'
             and actor_id = 'e2610000-0000-0000-0000-000000000033'
             and detail = 'Employee number for Dana First changed from 100 to 250.'),
  1, 'The change is in the Activity log, naming the person and the old and new number');
select is((select updated_by::text from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000031'),
  'e2610000-0000-0000-0000-000000000033', 'The server records HR as the one who changed it');

-- 21. The sequence only moves forward: the next hire is past the highest
-- number ever issued, even after that number is given up.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000033"}',true);
set local role authenticated;
select lives_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000031', 100)$$,
  'Dana may take back her own former number');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('e2610000-0000-0000-0000-000000000001','e2610000-0000-0000-0000-000000000037','dsp','dsp','e2610000-0000-0000-0000-000000000021');
select is((select employee_number from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000037'),
  251, 'The next hire gets 251: 250 was issued once, so it is never handed out again');

-- 23-26. Seats without hub.manage_pay_settings cannot edit.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000034"}',true);
set local role authenticated;
select throws_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000032', 500)$$,
  '42501', 'You don''t have permission to change employee numbers.',
  'A house manager (no hub.manage_pay_settings) cannot change a number');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000032"}',true);
select throws_ok(
  $$select set_staff_employee_number('e2610000-0000-0000-0000-000000000001',
      'e2610000-0000-0000-0000-000000000032', 500)$$,
  '42501', null, 'A DSP cannot change their own number');
select throws_ok(
  $$update hr_staff_employee_numbers set employee_number = 500
    where staff_id = 'e2610000-0000-0000-0000-000000000032'$$,
  '42501', null, 'Nobody writes the table directly — only through the RPCs');
select results_eq(
  $$select staff_id::text, employee_number from hr_staff_employee_numbers$$,
  $$values ('e2610000-0000-0000-0000-000000000032', 101)$$,
  'A DSP sees only their own number');

-- 27-31. Export-time assignment for someone with no number.
reset role;
delete from hr_staff_employee_numbers where staff_id = 'e2610000-0000-0000-0000-000000000035';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000032"}',true);
set local role authenticated;
select throws_ok(
  $$select * from ensure_staff_employee_numbers('e2610000-0000-0000-0000-000000000001',
      array['e2610000-0000-0000-0000-000000000035']::uuid[])$$,
  '42501', null, 'A DSP cannot run the export-time assignment');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"e2610000-0000-0000-0000-000000000033"}',true);
select results_eq(
  $$select staff_id::text, employee_number from ensure_staff_employee_numbers(
      'e2610000-0000-0000-0000-000000000001',
      array['e2610000-0000-0000-0000-000000000035','e2610000-0000-0000-0000-000000000032']::uuid[])$$,
  $$values ('e2610000-0000-0000-0000-000000000032', 101),
           ('e2610000-0000-0000-0000-000000000035', 252)$$,
  'The exporter gets every number back; the person with none is given the next one (not 104, never reused)');
reset role;
select is((select employee_number from hr_staff_employee_numbers
           where staff_id = 'e2610000-0000-0000-0000-000000000035'),
  252, 'The export-time number is persisted');
select is((select count(*)::int from audit_events
           where action = 'payroll.employee_number_assigned'
             and actor_id = 'e2610000-0000-0000-0000-000000000033'
             and detail = 'Employee number 252 assigned to Nico New at payroll export (they had none).'),
  1, 'The export-time assignment is in the Activity log');
select is((select count(*)::int from private.hr_employee_number_ledger
           where agency_id = 'e2610000-0000-0000-0000-000000000001'),
  8, 'The ledger keeps every number ever issued (100-104, 250, 251, 252)');

select * from finish();
rollback;
