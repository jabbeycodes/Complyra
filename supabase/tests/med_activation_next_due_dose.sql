-- ACTIVATION STAMPS THE FIRST SCHEDULED DOSE: hosted enforcement.
-- T119 added the stamp on the draft -> active flip (agency / Central clock)
-- and the guard that only activation may set it. T490 / D66 changed the
-- rule: the first dose is the earliest dose time on the ORDER'S START DATE,
-- so a dose due today is recordable today and a back-dated start surfaces
-- the doses in between.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── The first-dose rule itself (T490 / D66: from the order's start date) ──
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-10', '2026-12-10 07:30 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'Starts today, activated before the first dose time: today''s doses are all scheduled');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-10', '2026-12-10 12:00 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'T490: starts today, activated after a dose time: that dose is still scheduled (recordable today, late)');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-10', '2026-12-10 21:00 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'T490: starts today, activated after the last dose time: today is still scheduled, not tomorrow');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00'], '2026-12-16', '2026-12-17 09:30 America/Chicago')),
  row('2026-12-16'::date, '08:00'::text)::text, 'T490 repro: once-daily 8:00 order starting Dec 16, activated Dec 17 9:30 -> first dose Dec 16 8:00, not Dec 18');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-11T05:30:00Z')),
  row('2026-12-10'::date, '08:00'::text)::text, 'No start date: the activation day on the Central clock (11:30 p.m. CST Dec 10), not the UTC day');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-11T06:30:00Z')),
  row('2026-12-11'::date, '08:00'::text)::text, 'No start date: just past Central midnight is the new Central day');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-15', '2026-12-10 12:00 America/Chicago')),
  row('2026-12-15'::date, '08:00'::text)::text, 'An order that starts in the future starts at its start date''s first dose');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-01', '2026-12-10 12:00 America/Chicago')),
  row('2026-12-01'::date, '08:00'::text)::text, 'T490: a back-dated start surfaces the doses in between (first dose = the start date)');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['20:00','08:00','08:00'], '2026-12-10', '2026-12-10 07:00 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'Unsorted / repeated dose times are ordered by time of day');
select ok((select first_date is null and first_time is null from private.med_first_due_dose('{}'::text[], null, now())),
  'PRN / no dose times: nothing to schedule, no first dose');

-- ── Fixtures ──
insert into agencies (id, name, agency_code, state_code, status) values
 ('a1190000-0000-0000-0000-000000000001','Next dose agency','NXD-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1190000-0000-0000-0000-000000000001','a1190000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c1190000-0000-0000-0000-000000000001','a1190000-0000-0000-0000-000000000001','b1190000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d1190000-0000-0000-0000-000000000001','next-dose-nurse@example.invalid');
update profiles set must_change_password=false where id::text like 'd1190000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a1190000-0000-0000-0000-000000000001','d1190000-0000-0000-0000-000000000001','nurse','nurse','c1190000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e1190000-0000-0000-0000-000000000001','a1190000-0000-0000-0000-000000000001','c1190000-0000-0000-0000-000000000001','Person A','1980-01-01');
-- Three drafts: starts today (Central), starts in three days, PRN.
insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,schedule,prescriber_name,created_by,created_by_name,start_date,is_prn,schedule_times) values
 ('f1190000-0000-0000-0000-000000000001','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Levetiracetam','500 mg','Oral','BID','Dr. Rao','d1190000-0000-0000-0000-000000000001','Nurse One',(now() at time zone 'America/Chicago')::date,false,ARRAY['08:00','20:00']),
 ('f1190000-0000-0000-0000-000000000002','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','BID','Dr. Rao','d1190000-0000-0000-0000-000000000001','Nurse One',(now() at time zone 'America/Chicago')::date + 3,false,ARRAY['08:00','20:00']),
 ('f1190000-0000-0000-0000-000000000003','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Acetaminophen','500 mg','Oral','PRN','Dr. Rao','d1190000-0000-0000-0000-000000000001','Nurse One',(now() at time zone 'America/Chicago')::date,true,'{}');
-- D61: every fixture order carries its prescription (script), so the
-- activation cases below exercise their own rule, not the script gate.
insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path) values
 ('f1190000-0000-0000-0000-000000000901','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','prescription','script-1.pdf','application/pdf','a1190000-0000-0000-0000-000000000001/e1190000-0000-0000-0000-000000000001/chart/f1190000-0000-0000-0000-000000000901/script-1.pdf'),
 ('f1190000-0000-0000-0000-000000000902','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','prescription','script-2.pdf','application/pdf','a1190000-0000-0000-0000-000000000001/e1190000-0000-0000-0000-000000000001/chart/f1190000-0000-0000-0000-000000000902/script-2.pdf'),
 ('f1190000-0000-0000-0000-000000000903','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','prescription','script-3.pdf','application/pdf','a1190000-0000-0000-0000-000000000001/e1190000-0000-0000-0000-000000000001/chart/f1190000-0000-0000-0000-000000000903/script-3.pdf');
update medication_orders set prescription_file_id='f1190000-0000-0000-0000-000000000901' where id='f1190000-0000-0000-0000-000000000001';
update medication_orders set prescription_file_id='f1190000-0000-0000-0000-000000000902' where id='f1190000-0000-0000-0000-000000000002';
update medication_orders set prescription_file_id='f1190000-0000-0000-0000-000000000903' where id='f1190000-0000-0000-0000-000000000003';
insert into medications(id,agency_id,individual_id,name,source_order_id,kind) values
 ('f1190000-0000-0000-0000-000000000101','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Levetiracetam','f1190000-0000-0000-0000-000000000001','scheduled'),
 ('f1190000-0000-0000-0000-000000000102','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Metformin','f1190000-0000-0000-0000-000000000002','scheduled'),
 ('f1190000-0000-0000-0000-000000000103','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Acetaminophen','f1190000-0000-0000-0000-000000000003','prn'),
 ('f1190000-0000-0000-0000-000000000104','a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','Lisinopril',null,'scheduled');
insert into med_inventory(agency_id,individual_id,medication_id,dose_times) values
 ('a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','f1190000-0000-0000-0000-000000000101',ARRAY['08:00','20:00']),
 ('a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','f1190000-0000-0000-0000-000000000102',ARRAY['08:00','20:00']),
 ('a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','f1190000-0000-0000-0000-000000000103','{}'),
 ('a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','f1190000-0000-0000-0000-000000000104',ARRAY['09:00']);

-- ── Activation as the nurse (the stamp runs inside the flip) ──
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d1190000-0000-0000-0000-000000000001"}',true);
select lives_ok($$update medication_orders set status='active', medication_id='f1190000-0000-0000-0000-000000000101', activated_by='d1190000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f1190000-0000-0000-0000-000000000001'$$,
  'A scheduled order activates');
select lives_ok($$update medication_orders set status='active', medication_id='f1190000-0000-0000-0000-000000000102', activated_by='d1190000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f1190000-0000-0000-0000-000000000002'$$,
  'A future-start order activates');
select lives_ok($$update medication_orders set status='active', medication_id='f1190000-0000-0000-0000-000000000103', activated_by='d1190000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f1190000-0000-0000-0000-000000000003'$$,
  'A PRN order activates');

-- ── Only activation may set or move the first dose: the guard fires for
-- every writer, even one that bypasses RLS ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$update med_inventory set first_dose_date = first_dose_date + 30 where medication_id='f1190000-0000-0000-0000-000000000101'$$,
  '23514', null, 'A direct write cannot move the first dose (it would hide doses from the overdue checks)');
select throws_ok($$insert into med_inventory(agency_id,individual_id,medication_id,dose_times,first_dose_date,first_dose_time)
  values ('a1190000-0000-0000-0000-000000000001','e1190000-0000-0000-0000-000000000001','f1190000-0000-0000-0000-000000000104',ARRAY['09:00'],'2030-01-01','09:00')
  on conflict (agency_id, medication_id) do update set first_dose_date = excluded.first_dose_date, first_dose_time = excluded.first_dose_time$$,
  '23514', null, 'A first dose cannot be invented outside activation');
select lives_ok($$update med_inventory set dose_times = ARRAY['08:00','14:00','20:00'] where medication_id='f1190000-0000-0000-0000-000000000101'$$,
  'A later MAR schedule edit still works');

-- ── What the activation stamped ──
select is((select row(first_dose_date, first_dose_time)::text from med_inventory where medication_id='f1190000-0000-0000-0000-000000000101'),
  row((now() at time zone 'America/Chicago')::date, '08:00'::text)::text,
  'T490: activation stamped the start date''s first dose time, whatever the activation minute, and the later schedule edit left it alone');
select ok((select first_dose_date <= (now() at time zone 'America/Chicago')::date
           from med_inventory where medication_id='f1190000-0000-0000-0000-000000000101'),
  'T490: an order starting today has its first scheduled dose today (recordable today, never pushed to tomorrow)');
select is((select row(first_dose_date, first_dose_time)::text from med_inventory where medication_id='f1190000-0000-0000-0000-000000000102'),
  row((now() at time zone 'America/Chicago')::date + 3, '08:00'::text)::text,
  'A future-start order''s first dose is the start date''s first time');
select ok((select first_dose_date is null and first_dose_time is null from med_inventory where medication_id='f1190000-0000-0000-0000-000000000103'),
  'A PRN order has no first scheduled dose (nothing is scheduled to back-fill)');
select ok((select first_dose_date is null and first_dose_time is null from med_inventory where medication_id='f1190000-0000-0000-0000-000000000104'),
  'A medication not activated through an order keeps no cutoff (existing schedules unchanged)');

select * from finish();
rollback;
