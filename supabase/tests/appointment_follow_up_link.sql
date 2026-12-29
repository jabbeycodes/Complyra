-- X6 (20261229090000_appointment_follow_up_link.sql): a follow-up is booked
-- only by an appointment that names its consultation form, and the link is
-- checked: same agency and Individual, a form that asks for a follow-up,
-- never the visit's own form, and set only by roles that schedule visits.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a6000000-0000-0000-0000-0000000000a6','Follow-up agency','X6FU-MO','MO','active'),
 ('a6000000-0000-0000-0000-0000000000b6','Other agency','X6FU2-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6000000-0000-0000-0000-0000000000a6','a6000000-0000-0000-0000-0000000000a6','Program'),
 ('b6000000-0000-0000-0000-0000000000b6','a6000000-0000-0000-0000-0000000000b6','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6000000-0000-0000-0000-0000000000a6','a6000000-0000-0000-0000-0000000000a6','b6000000-0000-0000-0000-0000000000a6','Home A'),
 ('c6000000-0000-0000-0000-0000000000b6','a6000000-0000-0000-0000-0000000000b6','b6000000-0000-0000-0000-0000000000b6','Home B');
insert into auth.users(id,email) values
 ('d6000000-0000-0000-0000-0000000000a1','x6-hm@example.invalid'),
 ('d6000000-0000-0000-0000-0000000000a2','x6-dsp@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6000000-0000-0000-0000-0000000000a6'
 where id::text like 'd6000000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6000000-0000-0000-0000-0000000000a6','d6000000-0000-0000-0000-0000000000a1','manager','house_manager','c6000000-0000-0000-0000-0000000000a6'),
 ('a6000000-0000-0000-0000-0000000000a6','d6000000-0000-0000-0000-0000000000a2','dsp','dsp','c6000000-0000-0000-0000-0000000000a6');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6000000-0000-0000-0000-0000000000a1','a6000000-0000-0000-0000-0000000000a6','c6000000-0000-0000-0000-0000000000a6','Individual A','1980-01-01'),
 ('e6000000-0000-0000-0000-0000000000a2','a6000000-0000-0000-0000-0000000000a6','c6000000-0000-0000-0000-0000000000a6','Individual B','1980-01-01'),
 ('e6000000-0000-0000-0000-0000000000b1','a6000000-0000-0000-0000-0000000000b6','c6000000-0000-0000-0000-0000000000b6','Individual C','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a6000000-0000-0000-0000-0000000000a6','d6000000-0000-0000-0000-0000000000a2','e6000000-0000-0000-0000-0000000000a1','c6000000-0000-0000-0000-0000000000a6');
-- The recorded visits (one per Individual) and A's routine visit.
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('f6000000-0000-0000-0000-000000000001','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','2099-11-01','09:00','10:00','Neurology clinic'),
 ('f6000000-0000-0000-0000-000000000002','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a2','2099-11-01','11:00','12:00','Neurology clinic'),
 ('f6000000-0000-0000-0000-000000000003','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','2099-12-10','09:00','10:00','Neurology clinic'),
 ('f6000000-0000-0000-0000-000000000004','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','2099-11-15','09:00','10:00','Dental office'),
 ('f6000000-0000-0000-0000-000000000005','a6000000-0000-0000-0000-0000000000b6','e6000000-0000-0000-0000-0000000000b1','2099-11-01','09:00','10:00','Neurology clinic');
-- A's form asks for a follow-up; B's form too; A's dental form does not; C's is in another agency.
insert into appointment_consultations(id,agency_id,individual_id,appointment_id,follow_up_required,follow_up_date) values
 ('96000000-0000-0000-0000-000000000001','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','f6000000-0000-0000-0000-000000000001',true,'2100-02-01'),
 ('96000000-0000-0000-0000-000000000002','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a2','f6000000-0000-0000-0000-000000000002',true,'2100-02-01'),
 ('96000000-0000-0000-0000-000000000004','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','f6000000-0000-0000-0000-000000000004',false,null),
 ('96000000-0000-0000-0000-000000000005','a6000000-0000-0000-0000-0000000000b6','e6000000-0000-0000-0000-0000000000b1','f6000000-0000-0000-0000-000000000005',true,'2100-02-01');

select col_is_null('public','appointments','follow_up_for_form_id','The link is optional: an ordinary visit has none');
select fk_ok('public','appointments','follow_up_for_form_id','public','appointment_consultations','id',
  'The link names a consultation form');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6000000-0000-0000-0000-0000000000a1"}',true);

select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,follow_up_for_form_id) values
 ('f6000000-0000-0000-0000-000000000010','a6000000-0000-0000-0000-0000000000a6','e6000000-0000-0000-0000-0000000000a1','2100-02-01','09:00','10:00','Neurology clinic',
  '96000000-0000-0000-0000-000000000001')$$,
  'The house manager books the follow-up, linked to its form');
select is((select follow_up_for_form_id::text from appointments where id='f6000000-0000-0000-0000-000000000010'),
  '96000000-0000-0000-0000-000000000001','The booking keeps the link');
select throws_ok($$update appointments set follow_up_for_form_id='96000000-0000-0000-0000-000000000002'
  where id='f6000000-0000-0000-0000-000000000003'$$,
  '23514',null,'Another Individual''s follow-up cannot be booked on this visit');
select throws_ok($$update appointments set follow_up_for_form_id='96000000-0000-0000-0000-000000000005'
  where id='f6000000-0000-0000-0000-000000000003'$$,
  '23514',null,'Another agency''s form cannot be linked');
select throws_ok($$update appointments set follow_up_for_form_id='96000000-0000-0000-0000-000000000004'
  where id='f6000000-0000-0000-0000-000000000003'$$,
  '23514',null,'A form that asks for no follow-up cannot be booked');
select throws_ok($$update appointments set follow_up_for_form_id='96000000-0000-0000-0000-000000000001'
  where id='f6000000-0000-0000-0000-000000000001'$$,
  '23514',null,'A visit is never the follow-up to itself');
select lives_ok($$update appointments set follow_up_for_form_id='96000000-0000-0000-0000-000000000001'
  where id='f6000000-0000-0000-0000-000000000003'$$,
  'The house manager links the routine visit as well');

-- ---------------- DSP assigned to Individual A ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6000000-0000-0000-0000-0000000000a2"}',true);
select throws_ok($$update appointments set follow_up_for_form_id=null
  where id='f6000000-0000-0000-0000-000000000010'$$,
  '42501',null,'A DSP completing visits cannot clear a booking''s link');
select lives_ok($$update appointments set visit_comments='Went well'
  where id='f6000000-0000-0000-0000-000000000010'$$,
  'A DSP''s other updates to a linked booking are unaffected');

-- ---------------- Removing the booking keeps the record ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6000000-0000-0000-0000-0000000000a1"}',true);
update appointments set deleted_at=now(), deleted_by='d6000000-0000-0000-0000-0000000000a1'
 where id='f6000000-0000-0000-0000-000000000010';
reset role;
select is((select follow_up_for_form_id::text from appointments where id='f6000000-0000-0000-0000-000000000010' and deleted_at is not null),
  '96000000-0000-0000-0000-000000000001',
  'A removed booking keeps its link on file; the app reads only live bookings, so the follow-up reopens');

select * from finish();
rollback;
