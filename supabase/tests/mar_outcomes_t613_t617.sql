-- Medication journey T613–T616 at the DATABASE (migration 20261221150000).
--   T613: no write produces an active order without a script — not an
--         INSERT, not a status flip, not removing the script; a legacy
--         active-without-script order stays editable (flagged, never
--         silently deactivated).
--   T614: Wasted is a MAR dose outcome alongside Refused / Held.
--   T615: the server's PRN expected count ignores refused / held pills and
--         subtracts wasted pills.
--   T616: a recorded dose changes only through correct_med_dose_mark with
--         a reason; a bare UPDATE is refused; history keeps the reason.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a6130000-0000-0000-0000-000000000001','T613 agency','T613-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6130000-0000-0000-0000-000000000001','a6130000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6130000-0000-0000-0000-000000000001','a6130000-0000-0000-0000-000000000001','b6130000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d6130000-0000-0000-0000-000000000001','t613-nurse@example.invalid'),
 ('d6130000-0000-0000-0000-000000000002','t613-hm@example.invalid');
update profiles set full_name='Test Nurse', must_change_password=false where id='d6130000-0000-0000-0000-000000000001';
update profiles set full_name='Test HM', must_change_password=false where id='d6130000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6130000-0000-0000-0000-000000000001','d6130000-0000-0000-0000-000000000001','nurse','nurse','c6130000-0000-0000-0000-000000000001'),
 ('a6130000-0000-0000-0000-000000000001','d6130000-0000-0000-0000-000000000002','manager','house_manager','c6130000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6130000-0000-0000-0000-000000000001','a6130000-0000-0000-0000-000000000001','c6130000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path) values
 ('f6130000-0000-0000-0000-000000000011','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','prescription','script.pdf','application/pdf','a6130000-0000-0000-0000-000000000001/e6130000-0000-0000-0000-000000000001/chart/f6130000-0000-0000-0000-000000000011/script.pdf');

-- ── T613: the script gate on every path into 'active' ──
select throws_ok(
  $$insert into medication_orders(agency_id,individual_id,medication_name,dose,route,prescriber_name,status)
    values ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Gate Med','10 mg','Oral','Dr. Test','active')$$,
  '23514', null,
  'An order cannot be inserted straight in as active without a script');

insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,prescriber_name,status)
  values ('f6130000-0000-0000-0000-000000000001','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Stopped Med','10 mg','Oral','Dr. Test','discontinued');
select throws_like(
  $$update medication_orders set status='active' where id='f6130000-0000-0000-0000-000000000001'$$,
  '%script%',
  'A discontinued order cannot flip back to active without a script (the script gate answers first)');

select lives_ok(
  $$insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,prescriber_name,status,prescription_file_id)
    values ('f6130000-0000-0000-0000-000000000002','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Scripted Med','10 mg','Oral','Dr. Test','active','f6130000-0000-0000-0000-000000000011')$$,
  'An order with its script may be active');
select throws_ok(
  $$update medication_orders set prescription_file_id=null where id='f6130000-0000-0000-0000-000000000002'$$,
  '23514', null,
  'The script cannot be removed from an active order');

-- A legacy row (activated before scripts were required): built with the
-- guard off, exactly as pre-D61 data exists on hosted.
alter table medication_orders disable trigger medication_orders_d61_guard;
insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,prescriber_name,status)
  values ('f6130000-0000-0000-0000-000000000003','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Legacy Med','10 mg','Oral','Dr. Test','active'),
         ('f6130000-0000-0000-0000-000000000004','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Legacy Med Two','5 mg','Oral','Dr. Test','active');
alter table medication_orders enable trigger medication_orders_d61_guard;
select lives_ok(
  $$update medication_orders set status='discontinued', discontinued_at=now(), discontinue_reason='Prescriber stopped it' where id='f6130000-0000-0000-0000-000000000004'$$,
  'A legacy active order with no script can still be discontinued (flagged, never frozen)');
select lives_ok(
  $$update medication_orders set prescription_file_id='f6130000-0000-0000-0000-000000000011' where id='f6130000-0000-0000-0000-000000000003'$$,
  'The RN can attach the missing script to the legacy order');
select is((select status from medication_orders where id='f6130000-0000-0000-0000-000000000003'),
  'active', 'the legacy order stayed active throughout (never silently deactivated)');

-- ── T614 + T616: MAR outcomes and finalized doses ──
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f6130000-0000-0000-0000-000000000021','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Sched Med','scheduled',2,30,current_date),
 ('f6130000-0000-0000-0000-000000000022','a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','Prn Med','prn',0,10,(now() at time zone 'UTC')::date);

select hasnt_function('public', 'correct_med_dose_mark',
  ARRAY['uuid','timestamptz','text','boolean','text'],
  'the reason-less 5-argument correction RPC is gone');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6130000-0000-0000-0000-000000000002"}',true);
select lives_ok(
  $$insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name)
    values ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000021',current_date,'08:00','wasted','d6130000-0000-0000-0000-000000000002','Test HM')$$,
  'Wasted is a MAR dose outcome');
select lives_ok(
  $$insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name,correction_reason)
    values ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000021',current_date,'20:00','refused','d6130000-0000-0000-0000-000000000002','Test HM','smuggled')$$,
  'a Refused mark records');
select is((select correction_reason from med_dose_marks where medication_id='f6130000-0000-0000-0000-000000000021' and dose_time='20:00'),
  null, 'a first mark never carries a correction reason');

select throws_ok(
  $$update med_dose_marks set status='given' where medication_id='f6130000-0000-0000-0000-000000000021' and dose_time='20:00'$$,
  'P0001', null,
  'a recorded Refused dose cannot be re-charted by a bare update');

select set_config('t613.id', (select id::text from med_dose_marks where medication_id='f6130000-0000-0000-0000-000000000021' and dose_time='20:00'), true);
select set_config('t613.base', (select marked_at::text from med_dose_marks where medication_id='f6130000-0000-0000-0000-000000000021' and dose_time='20:00'), true);
select throws_ok(
  $$select public.correct_med_dose_mark(current_setting('t613.id')::uuid, current_setting('t613.base')::timestamptz, 'given', false, null, '   ')$$,
  'P0001', null,
  'a correction with a blank reason is refused');
select lives_ok(
  $$select public.correct_med_dose_mark(current_setting('t613.id')::uuid, current_setting('t613.base')::timestamptz, 'given', false, null, 'Refusal charted on the wrong person')$$,
  'a correction with a reason lands');
select is((select status || '/' || correction_reason from med_dose_marks where id=current_setting('t613.id')::uuid),
  'given/Refusal charted on the wrong person', 'the corrected mark shows the new outcome and why');
select is((select status || '/' || correction_reason from med_dose_mark_history where mark_id=current_setting('t613.id')::uuid),
  'refused/Refusal charted on the wrong person', 'history keeps the replaced Refused version as a new row, with the reason');

-- ── T615: PRN expected count — refused / held stay on hand, wasted leaves ──
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into medication_deliveries(agency_id,medication_id,counted_on,remaining_pills,pills_per_day,created_at) values
 ('a6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000022',(now() at time zone 'UTC')::date,10,0,now() - interval '1 hour');
insert into med_dose_exceptions(agency_id,individual_id,medication_id,occurred_on,kind,pills_affected,reason) values
 ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000022',(now() at time zone 'UTC')::date,'refused',1,'Declined'),
 ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000022',(now() at time zone 'UTC')::date,'held',1,'Nurse said hold'),
 ('a6130000-0000-0000-0000-000000000001','e6130000-0000-0000-0000-000000000001','f6130000-0000-0000-0000-000000000022',(now() at time zone 'UTC')::date,'wasted',1,'Dropped');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6130000-0000-0000-0000-000000000002"}',true);
select lives_ok(
  $$select public.record_medication_delivery('f6130000-0000-0000-0000-000000000022', 9, 0, (now() at time zone 'UTC')::date, 9, null)$$,
  'a PRN count of 9 matches the expected 10 - 1 wasted (refused and held pills stay on hand)');
select is((select expected_pills::int from medication_deliveries where medication_id='f6130000-0000-0000-0000-000000000022' order by created_at desc limit 1),
  9, 'the server stored 9 as the expected count');

select * from finish();
rollback;
