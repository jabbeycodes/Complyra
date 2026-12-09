-- T1: audit detail text reads punch / missed-punch times on the AGENCY clock
-- (America/Chicago) with the zone named, matching the Activity log's
-- timestamp column. Evening fixtures: 01:50 UTC on Nov 11 is 7:50 PM CST on
-- Nov 10 — the UTC date has already rolled over, the agency day has not.
-- Proves, reading every row back: the formatter itself (standard + daylight
-- time); a self-recorded clock-in; a missed-punch report's claimed times; a
-- manager-added punch (punch_added used to print raw UTC); and a manager edit
-- (both the old and the new time), with the actor/staff naming intact.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- 1. The one formatter.
select is(private.agency_time_text('2026-11-11T01:50:00Z'),
  'Nov 10, 2026, 7:50 PM CST',
  'An evening instant formats on the agency day and clock, zone named (standard time)');
select is(private.agency_time_text('2026-07-15T00:30:00Z'),
  'Jul 14, 2026, 7:30 PM CDT',
  'Daylight time formats with the daylight offset and label');

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7100000-0000-0000-0000-000000000001','Agency clock agency','T1TZ-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('a7100000-0000-0000-0000-000000000002','a7100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('a7100000-0000-0000-0000-000000000003','a7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000002','Home A');
insert into auth.users(id,email) values
 ('a7100000-0000-0000-0000-000000000011','t1tz-worker@example.invalid'),
 ('a7100000-0000-0000-0000-000000000012','t1tz-manager@example.invalid');
update profiles set must_change_password=false,
  home_agency_id='a7100000-0000-0000-0000-000000000001',
  full_name='Test Worker' where id='a7100000-0000-0000-0000-000000000011';
update profiles set must_change_password=false,
  home_agency_id='a7100000-0000-0000-0000-000000000001',
  full_name='Test Manager' where id='a7100000-0000-0000-0000-000000000012';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000011','dsp','dsp','a7100000-0000-0000-0000-000000000003'),
 ('a7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000012','manager','house_manager','a7100000-0000-0000-0000-000000000003');
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('a7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000011','hub.remote_punch','a7100000-0000-0000-0000-000000000012');
insert into hr_pay_periods(id,agency_id,starts_on,ends_on,status) values
 ('a7100000-0000-0000-0000-000000000004','a7100000-0000-0000-0000-000000000001','2026-11-01','2026-11-14','open');

-- 2. A self-recorded evening clock-in.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"a7100000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
insert into hr_punches(id,agency_id,staff_id,kind,source,verification_method,punched_at)
values ('a7100000-0000-0000-0000-000000000031','a7100000-0000-0000-0000-000000000001',
        'a7100000-0000-0000-0000-000000000011','in','hub','web','2026-11-11T01:50:00Z');
reset role;
select is((select detail from audit_events
           where agency_id='a7100000-0000-0000-0000-000000000001' and action='timeclock.clock_in'
             and target_id='a7100000-0000-0000-0000-000000000031'),
  'Test Worker clocked in at Nov 10, 2026, 7:50 PM CST.',
  'The evening clock-in detail reads the agency day and time, zone named');

-- 3. A missed-punch report with evening claimed times.
insert into hr_missed_punch_reports(id,agency_id,staff_id,site_id,work_date,claimed_in_at,claimed_out_at,reason) values
 ('a7100000-0000-0000-0000-000000000041','a7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000011',null,
  '2026-11-09','2026-11-09T23:00:00Z','2026-11-10T03:59:00Z','Forgot both');
select is((select detail from audit_events
           where agency_id='a7100000-0000-0000-0000-000000000001' and action='timeclock.missed_punch_reported'
             and target_id='a7100000-0000-0000-0000-000000000041'),
  'Test Worker reported a missed punch for 2026-11-09 (in 5:00 PM CST, out 9:59 PM CST). Reason: Forgot both',
  'The missed-punch detail reads the claimed times on the agency clock, zone named');

-- 4. A manager-added evening punch (used to print the raw UTC timestamptz).
select set_config('request.jwt.claims','{"role":"authenticated","sub":"a7100000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$select add_punch_for_staff('a7100000-0000-0000-0000-000000000011','out','2026-11-11T03:15:00Z','Forgot to clock out')$$,
  'The manager adds an evening clock-out for the staff member');
reset role;
select is((select detail from audit_events
           where agency_id='a7100000-0000-0000-0000-000000000001' and action='timeclock.punch_added'),
  'Test Manager added a clock-out punch for Test Worker at Nov 10, 2026, 9:15 PM CST: Forgot to clock out',
  'The punch_added detail names both people and reads the agency clock, not raw UTC');
select ok((select detail from audit_events
           where agency_id='a7100000-0000-0000-0000-000000000001' and action='timeclock.punch_added')
           not like '%+00%',
  'No raw UTC offset leaks into the punch_added detail');

-- 5. A manager edit names both the old and the new time on the agency clock.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"a7100000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$select edit_punch('a7100000-0000-0000-0000-000000000031','in','2026-11-11T01:30:00Z','Shift log shows 7:30')$$,
  'The manager edits the evening clock-in');
reset role;
select is((select detail from audit_events
           where agency_id='a7100000-0000-0000-0000-000000000001' and action='timeclock.punch_edited'
             and target_id='a7100000-0000-0000-0000-000000000031'),
  'Test Manager edited Test Worker''s clock-in punch from Nov 10, 2026, 7:50 PM CST to Nov 10, 2026, 7:30 PM CST: Shift log shows 7:30',
  'The punch_edited detail reads both times on the agency clock');

select * from finish();
rollback;
