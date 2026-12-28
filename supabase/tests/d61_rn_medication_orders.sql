-- D61 (founder rule): only an RN adds a medication order, a prescription
-- (script) upload is required before an order activates, and caseload staff
-- can open the script from the medication. These cases prove the DATABASE
-- refuses what the app hides: PM / admin / HM seats cannot create, edit,
-- activate or discontinue an order; nobody can activate without a script;
-- nobody but an RN can put a medication straight onto the MAR, rename it, or
-- file / delete a script; the script follows the order onto the MAR
-- medication; and a DSP sees the script only for Individuals on their
-- caseload.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0d61000-0000-0000-0000-000000000001','D61 agency','D61-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0d61000-0000-0000-0000-000000000001','a0d61000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0d61000-0000-0000-0000-000000000001','a0d61000-0000-0000-0000-000000000001','b0d61000-0000-0000-0000-000000000001','Home A'),
 ('c0d61000-0000-0000-0000-000000000002','a0d61000-0000-0000-0000-000000000001','b0d61000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d0d61000-0000-0000-0000-000000000001','d61-nurse@example.invalid'),
 ('d0d61000-0000-0000-0000-000000000002','d61-pm@example.invalid'),
 ('d0d61000-0000-0000-0000-000000000003','d61-admin@example.invalid'),
 ('d0d61000-0000-0000-0000-000000000004','d61-hm@example.invalid'),
 ('d0d61000-0000-0000-0000-000000000005','d61-dsp-a@example.invalid'),
 ('d0d61000-0000-0000-0000-000000000006','d61-dsp-b@example.invalid');
update profiles set must_change_password=false where id::text like 'd0d61000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000001','nurse','nurse','c0d61000-0000-0000-0000-000000000001'),
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000003','administrator','administrator',null),
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000004','manager','house_manager','c0d61000-0000-0000-0000-000000000001'),
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000005','dsp','dsp','c0d61000-0000-0000-0000-000000000001'),
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000006','dsp','dsp','c0d61000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0d61000-0000-0000-0000-000000000001','a0d61000-0000-0000-0000-000000000001','c0d61000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('e0d61000-0000-0000-0000-000000000002','a0d61000-0000-0000-0000-000000000001','c0d61000-0000-0000-0000-000000000001','Person B','1985-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a0d61000-0000-0000-0000-000000000001','d0d61000-0000-0000-0000-000000000005','e0d61000-0000-0000-0000-000000000001','c0d61000-0000-0000-0000-000000000001');
-- The second DSP works Home B only and holds no assignment to Person A, so
-- Person A is not on their caseload (D68).
-- A chart file that is NOT a script, and a script on another Individual.
insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path) values
 ('f0d61000-0000-0000-0000-000000000011','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','other','visit.pdf','application/pdf','a0d61000-0000-0000-0000-000000000001/e0d61000-0000-0000-0000-000000000001/chart/f0d61000-0000-0000-0000-000000000011/visit.pdf'),
 ('f0d61000-0000-0000-0000-000000000012','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000002','prescription','other-person.pdf','application/pdf','a0d61000-0000-0000-0000-000000000001/e0d61000-0000-0000-0000-000000000002/chart/f0d61000-0000-0000-0000-000000000012/other-person.pdf');

set local role authenticated;

-- ── 1. Only an RN adds an order ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000002"}',true);
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,dose,route,prescriber_name,created_by)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','Dr. Rao','d0d61000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A Program Manager cannot add a medication order');
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,dose,route,prescriber_name,created_by,source)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','Dr. Rao','d0d61000-0000-0000-0000-000000000002','pcsp')$$,
  '42501', null, 'A Program Manager cannot write a PCSP-labelled draft directly either');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000003"}',true);
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,dose,route,prescriber_name,created_by)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','Dr. Rao','d0d61000-0000-0000-0000-000000000003')$$,
  '42501', null, 'An administrator cannot add a medication order');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000004"}',true);
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,dose,route,prescriber_name,created_by)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','Dr. Rao','d0d61000-0000-0000-0000-000000000004')$$,
  '42501', null, 'A house manager cannot add a medication order');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,schedule,schedule_times,prescriber_name,created_by,created_by_name)
  values ('f0d61000-0000-0000-0000-000000000001','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','BID',ARRAY['08:00','20:00'],'Dr. Rao','d0d61000-0000-0000-0000-000000000001','Nurse One')$$,
  'The RN adds a draft medication order (no script needed to save a draft)');

-- ── Non-RN seats cannot edit / activate / discard the RN's draft ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update medication_orders set dose='999 mg' where id='f0d61000-0000-0000-0000-000000000001'$$,
  'PM edit runs but must touch no row');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000003"}',true);
select lives_ok($$update medication_orders set status='discarded', discarded_by='d0d61000-0000-0000-0000-000000000003', discarded_at=now() where id='f0d61000-0000-0000-0000-000000000001'$$,
  'Administrator discard runs but must touch no row');
select is((select dose || '/' || status from medication_orders where id='f0d61000-0000-0000-0000-000000000001'),'500 mg/draft',
  'Neither the PM nor the administrator changed the RN''s draft');

-- ── 2. Script gate ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into medications(id,agency_id,individual_id,name,kind,source_order_id)
  values ('f0d61000-0000-0000-0000-000000000021','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Metformin','scheduled','f0d61000-0000-0000-0000-000000000001')$$,
  'The RN projects the order onto its MAR medication');
select lives_ok($$insert into med_inventory(agency_id,individual_id,medication_id,dose_times)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','f0d61000-0000-0000-0000-000000000021',ARRAY['08:00','20:00'])$$,
  'The RN projects the dose schedule');
select throws_ok($$update medication_orders set status='active', medication_id='f0d61000-0000-0000-0000-000000000021', activated_by='d0d61000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f0d61000-0000-0000-0000-000000000001'$$,
  '23514', 'This order cannot be activated yet: the prescription (script) for Metformin has not been uploaded. Upload the script, then activate.',
  'No script, no activation: the refusal names what is missing in plain words');
select throws_ok($$update medication_orders set prescription_file_id='f0d61000-0000-0000-0000-000000000011' where id='f0d61000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A chart file that is not a prescription cannot stand in as the script');
select throws_ok($$update medication_orders set prescription_file_id='f0d61000-0000-0000-0000-000000000012' where id='f0d61000-0000-0000-0000-000000000001'$$,
  '23514', null, 'Another Individual''s script cannot be attached');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000004"}',true);
select throws_ok($$insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path)
  values ('f0d61000-0000-0000-0000-000000000019','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','prescription','hm.pdf','application/pdf','a0d61000-0000-0000-0000-000000000001/e0d61000-0000-0000-0000-000000000001/chart/f0d61000-0000-0000-0000-000000000019/hm.pdf')$$,
  '42501', null, 'A house manager cannot file a script');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path)
  values ('f0d61000-0000-0000-0000-000000000013','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','prescription','metformin-script.pdf','application/pdf','a0d61000-0000-0000-0000-000000000001/e0d61000-0000-0000-0000-000000000001/chart/f0d61000-0000-0000-0000-000000000013/metformin-script.pdf')$$,
  'The RN files the prescription on the chart');
select lives_ok($$update medication_orders set prescription_file_id='f0d61000-0000-0000-0000-000000000013' where id='f0d61000-0000-0000-0000-000000000001'$$,
  'The RN attaches the script to the draft');
select lives_ok($$update medication_orders set status='active', medication_id='f0d61000-0000-0000-0000-000000000021', activated_by='d0d61000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f0d61000-0000-0000-0000-000000000001'$$,
  'With the script attached, the RN activates the order');
select is((select prescription_file_id from medications where id='f0d61000-0000-0000-0000-000000000021'),
  'f0d61000-0000-0000-0000-000000000013'::uuid, 'The script follows the order onto the MAR medication');

-- Replacing the script on an active order (new prescription) updates the MAR medication too.
select lives_ok($$insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path)
  values ('f0d61000-0000-0000-0000-000000000014','a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','prescription','metformin-refill.pdf','application/pdf','a0d61000-0000-0000-0000-000000000001/e0d61000-0000-0000-0000-000000000001/chart/f0d61000-0000-0000-0000-000000000014/metformin-refill.pdf')$$,
  'The RN files a replacement script');
select lives_ok($$update medication_orders set prescription_file_id='f0d61000-0000-0000-0000-000000000014' where id='f0d61000-0000-0000-0000-000000000001'$$,
  'The RN replaces the script on the active order');
select is((select prescription_file_id from medications where id='f0d61000-0000-0000-0000-000000000021'),
  'f0d61000-0000-0000-0000-000000000014'::uuid, 'The MAR medication now links the replacement script');

-- ── Non-RN seats cannot discontinue ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update medication_orders set status='discontinued', discontinued_by='d0d61000-0000-0000-0000-000000000002', discontinued_at=now(), discontinue_reason='Stop' where id='f0d61000-0000-0000-0000-000000000001'$$,
  'PM discontinue runs but must touch no row');
select is((select status from medication_orders where id='f0d61000-0000-0000-0000-000000000001'),'active',
  'A Program Manager cannot discontinue an order');

-- ── Path B: nobody but the RN (via an order) puts a medication on the MAR ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000004"}',true);
select throws_ok($$insert into medications(agency_id,individual_id,name,kind,source_order_id)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','Sneaky','scheduled','f0d61000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A house manager cannot insert a MAR medication directly');
select throws_ok($$update medications set name='Renamed' where id='f0d61000-0000-0000-0000-000000000021'$$,
  '42501', null, 'A house manager cannot rename a medication');
select lives_ok($$update medications set remaining_pills=30 where id='f0d61000-0000-0000-0000-000000000021'$$,
  'A house manager still records counts');
select lives_ok($$delete from chart_files where id='f0d61000-0000-0000-0000-000000000013'$$,
  'House-manager script delete runs but must touch no row');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into medications(agency_id,individual_id,name,kind)
  values ('a0d61000-0000-0000-0000-000000000001','e0d61000-0000-0000-0000-000000000001','No order','scheduled')$$,
  '42501', null, 'Even the RN cannot put a medication on the MAR without an order');
select is((select count(*)::int from chart_files where id='f0d61000-0000-0000-0000-000000000013'),1,
  'The house manager could not delete the script');

-- ── 3. Caseload read path ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000005"}',true);
select is((select prescription_file_id from medications where id='f0d61000-0000-0000-0000-000000000021'),
  'f0d61000-0000-0000-0000-000000000014'::uuid, 'A caseload DSP sees the medication''s script link');
select is((select count(*)::int from chart_files where id='f0d61000-0000-0000-0000-000000000014'),1,
  'A caseload DSP can read the script record');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0d61000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from chart_files where id='f0d61000-0000-0000-0000-000000000014'),0,
  'A DSP who works another home cannot read the script');

select * from finish();
rollback;
