-- H-C1: remote clock-in failed with
--   null value in column "created_by" of relation "hr_punches" violates
--   not-null constraint
-- Proves, reading every row back: a phone punch with no created_by saves and
-- is stamped with the signed-in person; a client cannot claim someone else
-- wrote it; a PIN-verified kiosk punch is the staff member's; a manager can
-- add and edit a punch for their staff (stamped, ledgered, audited) but not
-- their own; a punch past the last pay period opens the next period.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('aac10000-0000-0000-0000-000000000001','Created-by agency','HC1A-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('bac10000-0000-0000-0000-000000000001','aac10000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('cac10000-0000-0000-0000-000000000001','aac10000-0000-0000-0000-000000000001','bac10000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('dac10000-0000-0000-0000-000000000001','hc1-dsp@example.invalid'),
 ('dac10000-0000-0000-0000-000000000002','hc1-hm@example.invalid'),
 ('dac10000-0000-0000-0000-000000000003','hc1-dsp2@example.invalid');
update profiles set must_change_password=false, home_agency_id='aac10000-0000-0000-0000-000000000001'
 where id::text like 'dac10000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('aac10000-0000-0000-0000-000000000001','dac10000-0000-0000-0000-000000000001','dsp','dsp','cac10000-0000-0000-0000-000000000001'),
 ('aac10000-0000-0000-0000-000000000001','dac10000-0000-0000-0000-000000000002','manager','house_manager','cac10000-0000-0000-0000-000000000001'),
 ('aac10000-0000-0000-0000-000000000001','dac10000-0000-0000-0000-000000000003','dsp','dsp','cac10000-0000-0000-0000-000000000001');
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('aac10000-0000-0000-0000-000000000001','dac10000-0000-0000-0000-000000000001','hub.remote_punch','dac10000-0000-0000-0000-000000000002');

-- The only pay period ended yesterday (the field case: it ended Dec 3 and the
-- punch was Dec 4).
insert into hr_pay_periods (id, agency_id, starts_on, ends_on, status) values
 ('fac10000-0000-0000-0000-000000000001','aac10000-0000-0000-0000-000000000001',
  (now() at time zone 'America/Chicago')::date - 14,
  (now() at time zone 'America/Chicago')::date - 1, 'open');

-- 1. Phone clock-in exactly as the app sent it before the fix: no created_by.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac10000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_punches(id,agency_id,staff_id,kind,source,verification_method)
    values ('eac10000-0000-0000-0000-000000000001','aac10000-0000-0000-0000-000000000001',
            'dac10000-0000-0000-0000-000000000001','in','hub','web')$$,
  'A phone clock-in without created_by saves');
-- 2. A client cannot say someone else wrote its punch.
select lives_ok(
  $$insert into hr_punches(id,agency_id,staff_id,kind,source,verification_method,created_by)
    values ('eac10000-0000-0000-0000-000000000002','aac10000-0000-0000-0000-000000000001',
            'dac10000-0000-0000-0000-000000000001','out','hub','web','dac10000-0000-0000-0000-000000000002')$$,
  'A phone clock-out naming another author saves');
reset role;

select is((select created_by from hr_punches where id='eac10000-0000-0000-0000-000000000001'),
  'dac10000-0000-0000-0000-000000000001'::uuid, 'Read back: the clock-in is created by the person who clocked in');
select is((select created_by from hr_punches where id='eac10000-0000-0000-0000-000000000002'),
  'dac10000-0000-0000-0000-000000000001'::uuid, 'Read back: the claimed author is replaced by the signed-in person');
select is((select count(*)::int from hr_punches where agency_id='aac10000-0000-0000-0000-000000000001' and created_by is null),
  0, 'No punch row is missing created_by');

-- 3. Pay period roll-forward: today's punch opened today's period.
select is((select count(*)::int from hr_pay_periods where agency_id='aac10000-0000-0000-0000-000000000001'),
  2, 'A punch after the last pay period opens one new period');
select is((select ends_on - starts_on from hr_pay_periods
           where agency_id='aac10000-0000-0000-0000-000000000001'
             and starts_on = (now() at time zone 'America/Chicago')::date),
  13, 'The new period starts today and is the same length as the last one');
select is((select status from hr_pay_periods
           where agency_id='aac10000-0000-0000-0000-000000000001'
             and starts_on = (now() at time zone 'America/Chicago')::date),
  'open', 'The new period is open');
select is((select count(*)::int from audit_events
           where agency_id='aac10000-0000-0000-0000-000000000001' and action='payroll.period_auto_created'),
  1, 'Opening the period is audited');

-- 4. A PIN-verified kiosk punch is the staff member's (only the kiosk
--    function's owner can write one; the test runs as that owner).
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_punches(id,agency_id,site_id,staff_id,kind,source,verification_method,punched_at)
values ('eac10000-0000-0000-0000-000000000003','aac10000-0000-0000-0000-000000000001',
        'cac10000-0000-0000-0000-000000000001','dac10000-0000-0000-0000-000000000003','in','kiosk','kiosk_pin',
        now() - interval '3 hours');
select is((select created_by from hr_punches where id='eac10000-0000-0000-0000-000000000003'),
  'dac10000-0000-0000-0000-000000000003'::uuid, 'Read back: a kiosk punch is created by the PIN-verified staff member');

-- 5. Manager add-punch.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac10000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok(
  $$select add_punch_for_staff('dac10000-0000-0000-0000-000000000003','out', now() - interval '1 hour', 'Forgot to clock out')$$,
  'A house manager adds a punch for their staff');
select throws_ok(
  $$select add_punch_for_staff('dac10000-0000-0000-0000-000000000002','in', now() - interval '1 hour', 'Mine')$$,
  'P0001', null, 'A manager cannot add their own time');
select throws_ok(
  $$select add_punch_for_staff('dac10000-0000-0000-0000-000000000003','in', now() - interval '1 hour', '  ')$$,
  'P0001', null, 'A reason is required');
select throws_ok(
  $$select add_punch_for_staff('dac10000-0000-0000-0000-000000000003','in', now() + interval '1 day', 'Tomorrow')$$,
  'P0001', null, 'A punch cannot be in the future');
reset role;

select is((select created_by from hr_punches
           where staff_id='dac10000-0000-0000-0000-000000000003' and source='manager'),
  'dac10000-0000-0000-0000-000000000002'::uuid, 'Read back: the added punch is created by the manager');
select is((select count(*)::int from hr_punch_corrections c
           join hr_punches p on p.id = c.punch_id
           where p.source='manager' and p.staff_id='dac10000-0000-0000-0000-000000000003'
             and c.status='approved' and c.reviewed_by='dac10000-0000-0000-0000-000000000002'),
  1, 'The added punch is in the correction ledger');
select is((select count(*)::int from audit_events
           where agency_id='aac10000-0000-0000-0000-000000000001' and action='timeclock.punch_added'
             and actor_id='dac10000-0000-0000-0000-000000000002'),
  1, 'Adding a punch is audited with who did it');

-- A DSP cannot add punches for someone else.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac10000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
select throws_ok(
  $$select add_punch_for_staff('dac10000-0000-0000-0000-000000000003','in', now() - interval '1 hour', 'For a friend')$$,
  '42501', null, 'A DSP cannot add punches for others');
-- Nor edit their own.
select throws_ok(
  $$select edit_punch('eac10000-0000-0000-0000-000000000001','in', now() - interval '10 minutes', 'Earlier')$$,
  '42501', null, 'A DSP cannot edit punches');
reset role;

-- 6. Manager punch-edit.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac10000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok(
  $$select edit_punch('eac10000-0000-0000-0000-000000000003','in', now() - interval '4 hours', 'Shift log shows an earlier start')$$,
  'A house manager edits a staff punch');
reset role;

select ok((select punched_at < now() - interval '3 hours 30 minutes' from hr_punches where id='eac10000-0000-0000-0000-000000000003'),
  'Read back: the punch time changed');
select is((select edited_by from hr_punches where id='eac10000-0000-0000-0000-000000000003'),
  'dac10000-0000-0000-0000-000000000002'::uuid, 'Read back: the edit is stamped with who made it');
select ok((select edited_at is not null and created_by = 'dac10000-0000-0000-0000-000000000003'
           from hr_punches where id='eac10000-0000-0000-0000-000000000003'),
  'Read back: the edit is stamped with when, and the original author is kept');
select ok((select original_at is not null from hr_punch_corrections
           where punch_id='eac10000-0000-0000-0000-000000000003' and status='approved'
             and reviewed_by='dac10000-0000-0000-0000-000000000002'),
  'The ledger keeps the original punch time');

select * from finish();
rollback;
