-- T119 ACTIVATION SCHEDULES FROM THE NEXT DUE DOSE: hosted enforcement.
-- Activating an order mid-day used to back-fill the dose whose time had
-- already passed, and it read overdue at once. The draft -> active flip now
-- stamps the first scheduled dose on the agency (Central) clock, and only
-- activation may set it.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── The next-due rule itself (fixed instants, agency clock) ──
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-10 07:30 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'Activated before the first dose time: today''s doses are all kept');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-10 12:00 America/Chicago')),
  row('2026-12-10'::date, '20:00'::text)::text, 'Activated between two dose times: the passed one is skipped, the later one kept');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-10 21:00 America/Chicago')),
  row('2026-12-11'::date, '08:00'::text)::text, 'Activated after the last dose time: the schedule starts tomorrow');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-10 08:00 America/Chicago')),
  row('2026-12-10'::date, '08:00'::text)::text, 'Activated at the dose minute: that dose is still due');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-11T01:00:00Z')),
  row('2026-12-10'::date, '20:00'::text)::text, 'Agency-timezone boundary: 01:00 UTC is 7 p.m. Central the day before, so tonight''s 8 p.m. dose is next');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], null, '2026-12-11T05:30:00Z')),
  row('2026-12-11'::date, '08:00'::text)::text, 'Agency-timezone boundary: 11:30 p.m. Central starts at the next Central morning');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-15', '2026-12-10 12:00 America/Chicago')),
  row('2026-12-15'::date, '08:00'::text)::text, 'An order that starts in the future starts at its start date''s first dose');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], '2026-12-01', '2026-12-10 12:00 America/Chicago')),
  row('2026-12-10'::date, '20:00'::text)::text, 'A back-dated start date never back-fills');
select is((select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['20:00','08:00','08:00'], null, '2026-12-10 07:00 America/Chicago')),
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
  (select row(first_date, first_time)::text from private.med_first_due_dose(ARRAY['08:00','20:00'], (now() at time zone 'America/Chicago')::date, now())),
  'Activation stamped the next due dose from the database clock, and the later schedule edit left it alone');
select ok((select (first_dose_date, split_part(first_dose_time,':',1)::int * 60 + split_part(first_dose_time,':',2)::int)
             >= ((now() at time zone 'America/Chicago')::date,
                 extract(hour from now() at time zone 'America/Chicago')::int * 60 + extract(minute from now() at time zone 'America/Chicago')::int)
           from med_inventory where medication_id='f1190000-0000-0000-0000-000000000101'),
  'The first scheduled dose is never earlier than the activation minute (no back-filled, instantly overdue dose)');
select is((select row(first_dose_date, first_dose_time)::text from med_inventory where medication_id='f1190000-0000-0000-0000-000000000102'),
  row((now() at time zone 'America/Chicago')::date + 3, '08:00'::text)::text,
  'A future-start order''s first dose is the start date''s first time');
select ok((select first_dose_date is null and first_dose_time is null from med_inventory where medication_id='f1190000-0000-0000-0000-000000000103'),
  'A PRN order has no first scheduled dose (nothing is scheduled to back-fill)');
select ok((select first_dose_date is null and first_dose_time is null from med_inventory where medication_id='f1190000-0000-0000-0000-000000000104'),
  'A medication not activated through an order keeps no cutoff (existing schedules unchanged)');

select * from finish();
rollback;
