-- T746: the route and directions of an active order reach the MAR medication,
-- a DSP on the caseload reads them there without gaining any read on
-- medication_orders, and only an RN can change them.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0746000-0000-0000-0000-000000000001','T746 agency','T746-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0746000-0000-0000-0000-000000000001','a0746000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0746000-0000-0000-0000-000000000001','a0746000-0000-0000-0000-000000000001','b0746000-0000-0000-0000-000000000001','Home A'),
 ('c0746000-0000-0000-0000-000000000002','a0746000-0000-0000-0000-000000000001','b0746000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d0746000-0000-0000-0000-000000000001','t746-nurse@example.invalid'),
 ('d0746000-0000-0000-0000-000000000004','t746-hm@example.invalid'),
 ('d0746000-0000-0000-0000-000000000005','t746-dsp-a@example.invalid'),
 ('d0746000-0000-0000-0000-000000000006','t746-dsp-b@example.invalid');
update profiles set must_change_password=false where id::text like 'd0746000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0746000-0000-0000-0000-000000000001','d0746000-0000-0000-0000-000000000001','nurse','nurse','c0746000-0000-0000-0000-000000000001'),
 ('a0746000-0000-0000-0000-000000000001','d0746000-0000-0000-0000-000000000004','manager','house_manager','c0746000-0000-0000-0000-000000000001'),
 ('a0746000-0000-0000-0000-000000000001','d0746000-0000-0000-0000-000000000005','dsp','dsp','c0746000-0000-0000-0000-000000000001'),
 ('a0746000-0000-0000-0000-000000000001','d0746000-0000-0000-0000-000000000006','dsp','dsp','c0746000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0746000-0000-0000-0000-000000000001','a0746000-0000-0000-0000-000000000001','c0746000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a0746000-0000-0000-0000-000000000001','d0746000-0000-0000-0000-000000000005','e0746000-0000-0000-0000-000000000001','c0746000-0000-0000-0000-000000000001');
insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path) values
 ('f0746000-0000-0000-0000-000000000013','a0746000-0000-0000-0000-000000000001','e0746000-0000-0000-0000-000000000001','prescription','script.pdf','application/pdf','a0746000-0000-0000-0000-000000000001/e0746000-0000-0000-0000-000000000001/chart/f0746000-0000-0000-0000-000000000013/script.pdf');

set local role authenticated;

-- The RN writes the order, projects it and activates it, as the app does.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0746000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,schedule,schedule_times,prescriber_name,prescription_file_id,created_by,created_by_name)
  values ('f0746000-0000-0000-0000-000000000001','a0746000-0000-0000-0000-000000000001','e0746000-0000-0000-0000-000000000001','Metformin','500 mg','By mouth','Twice daily with food',ARRAY['08:00','20:00'],'Dr. Rao','f0746000-0000-0000-0000-000000000013','d0746000-0000-0000-0000-000000000001','Nurse One')$$,
  'The RN saves a draft with its script');
select lives_ok($$insert into medications(id,agency_id,individual_id,name,strength,kind,source_order_id)
  values ('f0746000-0000-0000-0000-000000000021','a0746000-0000-0000-0000-000000000001','e0746000-0000-0000-0000-000000000001','Metformin','500 mg','scheduled','f0746000-0000-0000-0000-000000000001')$$,
  'The RN projects the order onto its MAR medication');
select lives_ok($$insert into med_inventory(agency_id,individual_id,medication_id,dose_times)
  values ('a0746000-0000-0000-0000-000000000001','e0746000-0000-0000-0000-000000000001','f0746000-0000-0000-0000-000000000021',ARRAY['08:00','20:00'])$$,
  'The RN projects the dose schedule');
select is((select route from medications where id='f0746000-0000-0000-0000-000000000021'), null,
  'A draft puts nothing on the MAR medication');
select lives_ok($$update medication_orders set status='active', medication_id='f0746000-0000-0000-0000-000000000021', activated_by='d0746000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f0746000-0000-0000-0000-000000000001'$$,
  'The RN activates the order');

-- The DSP who passes the medication.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0746000-0000-0000-0000-000000000005"}',true);
select is((select strength || ' | ' || route || ' | ' || directions from medications where id='f0746000-0000-0000-0000-000000000021'),
  '500 mg | By mouth | Twice daily with food', 'A caseload DSP reads dose, route and directions on the medication');
select is((select count(*)::int from medication_orders), 0,
  'The DSP still cannot read medication orders');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0746000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from medications where id='f0746000-0000-0000-0000-000000000021'), 0,
  'A DSP who works another home reads nothing');

-- How a medication is given is the RN's to change.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0746000-0000-0000-0000-000000000004"}',true);
select throws_ok($$update medications set route='Under the tongue' where id='f0746000-0000-0000-0000-000000000021'$$,
  '42501', null, 'A house manager cannot change the route');
select throws_ok($$update medications set directions='As needed' where id='f0746000-0000-0000-0000-000000000021'$$,
  '42501', null, 'A house manager cannot change the directions');
select lives_ok($$update medications set remaining_pills=30 where id='f0746000-0000-0000-0000-000000000021'$$,
  'A house manager still records counts');

select * from finish();
rollback;
