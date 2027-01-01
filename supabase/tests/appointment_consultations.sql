begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Every date is the America/Chicago date, never bare current_date: the T797
-- guard refuses to sign a visit before its own day on the visit's clock, and
-- the CI database runs UTC, where after 18:00 Central (19:00 in summer) the
-- date is already tomorrow.
--
-- Agency A: Home A (Person One), Home B (Person Two). Agency B for isolation.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a4100000-0000-0000-0000-000000000001','Consult agency A','CONSA-MO','MO','active'),
 ('a4100000-0000-0000-0000-000000000002','Consult agency B','CONSB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','Program'),
 ('b4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000002','Program B');
insert into sites(id,agency_id,program_id,name) values
 ('c4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home A'),
 ('c4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home B'),
 ('c4100000-0000-0000-0000-000000000003','a4100000-0000-0000-0000-000000000002','b4100000-0000-0000-0000-000000000002','Home C');
insert into auth.users(id,email) values
 ('d4100000-0000-0000-0000-000000000001','co-hma@example.invalid'),
 ('d4100000-0000-0000-0000-000000000002','co-dsp@example.invalid'),
 ('d4100000-0000-0000-0000-000000000003','co-hmb@example.invalid'),
 ('d4100000-0000-0000-0000-000000000004','co-auditor@example.invalid'),
 ('d4100000-0000-0000-0000-000000000005','co-hmc@example.invalid');
update profiles set must_change_password=false where id::text like 'd4100000-%';
update profiles set home_agency_id='a4100000-0000-0000-0000-000000000001' where id::text like 'd4100000-%';
update profiles set home_agency_id='a4100000-0000-0000-0000-000000000002' where id='d4100000-0000-0000-0000-000000000005';
update profiles set full_name='Hannah HM' where id='d4100000-0000-0000-0000-000000000001';
update profiles set full_name='Alex DSP' where id='d4100000-0000-0000-0000-000000000002';
update profiles set full_name='Henry HM' where id='d4100000-0000-0000-0000-000000000003';
update profiles set full_name='Ann Auditor' where id='d4100000-0000-0000-0000-000000000004';
update profiles set full_name='Cara HM' where id='d4100000-0000-0000-0000-000000000005';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','manager','house_manager','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','manager','house_manager','c4100000-0000-0000-0000-000000000002'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000004','auditor','auditor',null),
 ('a4100000-0000-0000-0000-000000000002','d4100000-0000-0000-0000-000000000005','manager','house_manager','c4100000-0000-0000-0000-000000000003');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','Person One','1980-01-01'),
 ('e4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000002','Person Two','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','e4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001');
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('f4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',(now() at time zone 'America/Chicago')::date,'09:00','10:00','Dr. Rivera'),
 ('f4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000002',(now() at time zone 'America/Chicago')::date,'09:00','10:00','Dr. Chen'),
 ('f4100000-0000-0000-0000-000000000003','a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',(now() at time zone 'America/Chicago')::date,'11:00','12:00','Dr. Removed');
update appointments set deleted_at=now() where id='f4100000-0000-0000-0000-000000000003';
-- Person Two's form, seeded by the service role.
insert into appointment_consultations(id,agency_id,individual_id,appointment_id,findings) values
 ('99410000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000002','f4100000-0000-0000-0000-000000000002','Seeded');

select is((select count(*)::int from rule_definitions where category='health'),2,
  'The two per-agency consultation rules are in the catalog');

set local role authenticated;

-- ---------------- DSP assigned to Person One ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000002"}',true);

select lives_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id,reason_for_visit,findings,filled_by,filled_by_name)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','f4100000-0000-0000-0000-000000000001','Annual physical','BP normal','d4100000-0000-0000-0000-000000000001','Forged')$$,
  'DSP starts the consultation form for their Individual''s appointment');
select is((select filled_by::text from appointment_consultations where appointment_id='f4100000-0000-0000-0000-000000000001'),
  'd4100000-0000-0000-0000-000000000002','The filler is stamped from the signed-in user, not the client');
select is((select filled_by_name from appointment_consultations where appointment_id='f4100000-0000-0000-0000-000000000001'),
  'Alex DSP','The filler name comes from the profile');
select is((select count(*)::int from appointment_consultations where individual_id='e4100000-0000-0000-0000-000000000002'),0,
  'DSP cannot read a form for an Individual outside their assignment');
select throws_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000002','f4100000-0000-0000-0000-000000000002')$$,
  '42501',null,'DSP cannot start a form for an Individual outside their assignment');
select throws_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','f4100000-0000-0000-0000-000000000001')$$,
  '23505',null,'One consultation form per appointment');
select throws_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','f4100000-0000-0000-0000-000000000003')$$,
  'P0001',null,'A removed appointment cannot take a consultation form');
select lives_ok($$update appointment_consultations set orders_and_changes='Start vitamin D', follow_up_required=true, follow_up_date=(now() at time zone 'America/Chicago')::date + 90
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  'DSP saves more of the draft');
select throws_ok($$update appointment_consultations set status='signed'
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  '23514',null,'A form cannot be signed without the provider name and date');
select throws_ok($$update appointment_consultations set follow_up_required=false
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  '23514',null,'A follow-up date needs follow-up marked required');
select throws_ok($$update appointment_consultations set provider_signature='javascript:alert(1)'
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  '23514',null,'A drawn signature must be a PNG data URL');
select lives_ok($$update appointment_consultations set status='signed', provider_name='Dr. Rivera', signed_on=(now() at time zone 'America/Chicago')::date,
    provider_signature='data:image/png;base64,iVBORw0KGgo=', signed_by='d4100000-0000-0000-0000-000000000001'
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  'DSP records the provider''s sign-off');
select is((select signed_by::text from appointment_consultations where appointment_id='f4100000-0000-0000-0000-000000000001'),
  'd4100000-0000-0000-0000-000000000002','The sign-off is stamped with the staff member who recorded it');
select ok((select signed_at is not null from appointment_consultations where appointment_id='f4100000-0000-0000-0000-000000000001'),
  'The sign-off time is stamped');
select throws_ok($$update appointment_consultations set findings='Changed after signing'
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  'P0001',null,'A signed form is final');
select throws_ok($$update appointment_consultations set status='draft'
  where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  'P0001',null,'A signed form cannot be un-signed');
select throws_ok($$delete from appointment_consultations where appointment_id='f4100000-0000-0000-0000-000000000001'$$,
  '42501',null,'Forms cannot be deleted');

-- ---------------- Auditor: reads, never writes ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from appointment_consultations),2,
  'Auditor reads the agency''s consultation forms');
select is_empty($$update appointment_consultations set comments='Auditor note'
  where appointment_id='f4100000-0000-0000-0000-000000000002' returning id$$,
  'Auditor cannot edit a form');

-- ---------------- HM in another agency ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000005"}',true);
select is((select count(*)::int from appointment_consultations),0,
  'Another agency sees no consultation forms');
select throws_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000002','f4100000-0000-0000-0000-000000000002')$$,
  '42501',null,'Another agency cannot write a form');

select * from finish();
rollback;
