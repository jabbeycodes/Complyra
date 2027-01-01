begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T545: Refused and Held are MAR dose outcomes. A marker role records
-- them as med_dose_marks rows under the existing RLS (no new grant; the
-- DSP clearance gate is unchanged and covered by med_admin_clearance);
-- the status check refuses anything outside the six outcomes; a
-- correction can move a mark to or from Refused.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a5450000-0000-0000-0000-000000000001','T545 agency','T545-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b5450000-0000-0000-0000-000000000001','a5450000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c5450000-0000-0000-0000-000000000001','a5450000-0000-0000-0000-000000000001','b5450000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d5450000-0000-0000-0000-000000000001','t545-dsp@example.invalid'),
 ('d5450000-0000-0000-0000-000000000002','t545-hm@example.invalid');
update profiles set full_name='Test DSP' where id='d5450000-0000-0000-0000-000000000001';
update profiles set full_name='Test HM' where id='d5450000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a5450000-0000-0000-0000-000000000001','d5450000-0000-0000-0000-000000000001','dsp','dsp','c5450000-0000-0000-0000-000000000001'),
 ('a5450000-0000-0000-0000-000000000001','d5450000-0000-0000-0000-000000000002','manager','house_manager','c5450000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e5450000-0000-0000-0000-000000000001','a5450000-0000-0000-0000-000000000001','c5450000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a5450000-0000-0000-0000-000000000001','d5450000-0000-0000-0000-000000000001','e5450000-0000-0000-0000-000000000001','c5450000-0000-0000-0000-000000000001');
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f5450000-0000-0000-0000-000000000001','a5450000-0000-0000-0000-000000000001','e5450000-0000-0000-0000-000000000001','Sched Med','scheduled',2,30,current_date);

select ok(exists(select 1 from pg_constraint
  where conrelid='public.med_dose_marks'::regclass and conname='med_dose_marks_status_check'
    and pg_get_constraintdef(oid) ilike '%refused%' and pg_get_constraintdef(oid) ilike '%held%'),
  'the status check names refused and held');
select is((select count(*)::int from pg_constraint
  where conrelid='public.med_dose_marks'::regclass and contype='c'
    and pg_get_constraintdef(oid) ilike '%status%'), 1,
  'exactly one status check remains (the old inline check is gone)');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5450000-0000-0000-0000-000000000002"}',true);
select lives_ok(
  $$insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name)
    values ('a5450000-0000-0000-0000-000000000001','e5450000-0000-0000-0000-000000000001','f5450000-0000-0000-0000-000000000001',current_date,'08:00','refused','d5450000-0000-0000-0000-000000000002','Test HM')$$,
  'a house manager records a Refused mark');
select lives_ok(
  $$insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name)
    values ('a5450000-0000-0000-0000-000000000001','e5450000-0000-0000-0000-000000000001','f5450000-0000-0000-0000-000000000001',current_date,'20:00','held','d5450000-0000-0000-0000-000000000002','Test HM')$$,
  'a house manager records a Held mark');
select throws_ok(
  $$insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name)
    values ('a5450000-0000-0000-0000-000000000001','e5450000-0000-0000-0000-000000000001','f5450000-0000-0000-0000-000000000001',current_date - 1,'08:00','dropped','d5450000-0000-0000-0000-000000000002','Test HM')$$,
  '23514', null,
  'a status outside the MAR outcomes is refused (T614 made wasted an outcome; see mar_outcomes_t613_t617)');

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select status from med_dose_marks
  where medication_id='f5450000-0000-0000-0000-000000000001' and dose_date=current_date and dose_time='08:00'),
  'refused', 'the Refused mark persisted for its exact slot');
select set_config('t545.base', (select marked_at::text from med_dose_marks
  where medication_id='f5450000-0000-0000-0000-000000000001' and dose_date=current_date and dose_time='08:00'), true);
select set_config('t545.id', (select id::text from med_dose_marks
  where medication_id='f5450000-0000-0000-0000-000000000001' and dose_date=current_date and dose_time='08:00'), true);

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5450000-0000-0000-0000-000000000002"}',true);
select lives_ok(
  $$select public.correct_med_dose_mark(current_setting('t545.id')::uuid, current_setting('t545.base')::timestamptz, 'given', false, null, 'Refusal charted in error')$$,
  'a house manager can correct a Refused mark to Given through the CAS RPC (with a reason, T616)');

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select status from med_dose_mark_history where mark_id=current_setting('t545.id')::uuid), 'refused',
  'the replaced Refused version is kept in history');

select * from finish();
rollback;
