begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000a1','Orders agency','ORDERS-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','b0000000-0000-0000-0000-0000000000a1','Home A'),
 ('c0000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','b0000000-0000-0000-0000-0000000000a1','Home B');
insert into auth.users(id,email) values
 ('d0000000-0000-0000-0000-0000000000a1','orders-admin@example.invalid'),
 ('d0000000-0000-0000-0000-0000000000a3','orders-dsp@example.invalid');
update profiles set must_change_password=false,home_agency_id='a0000000-0000-0000-0000-0000000000a1'
 where id::text like 'd0000000-0000-0000-0000-0000000000a%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0000000-0000-0000-0000-0000000000a1','d0000000-0000-0000-0000-0000000000a1','administrator','administrator',null),
 ('a0000000-0000-0000-0000-0000000000a1','d0000000-0000-0000-0000-0000000000a3','dsp','dsp','c0000000-0000-0000-0000-0000000000a1');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','Person A','1980-01-01'),
 ('e0000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a2','Person B','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a0000000-0000-0000-0000-0000000000a1','d0000000-0000-0000-0000-0000000000a3','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1');

-- A PCSP with approved items, and two annual orders (signed / unsigned).
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a4000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','pcsp','pcsp.pdf','fixture/pcsp.pdf','approved'),
 ('a4000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','annual_physician_order','signed.pdf','fixture/signed.pdf','extracted'),
 ('a4000000-0000-0000-0000-0000000000a3','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a2','c0000000-0000-0000-0000-0000000000a2','annual_physician_order','unsigned.pdf','fixture/unsigned.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a5000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a1',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}'),
 ('a5000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a2',
  '{"order_date":"2026-09-22","physician":{"name":"Dr. Test","signature_present":true}}'),
 ('a5000000-0000-0000-0000-0000000000a3','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a3',
  '{"order_date":"2026-09-22","physician":{"name":"Dr. Test","signature_present":false}}');
-- Annual orders whose extraction carries no usable signature fact
-- (PR #319: unknown must fail closed, never advance the renewal).
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a4000000-0000-0000-0000-0000000000a4','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','annual_physician_order','nofact.pdf','fixture/nofact.pdf','extracted'),
 ('a4000000-0000-0000-0000-0000000000a5','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','annual_physician_order','nullfact.pdf','fixture/nullfact.pdf','extracted'),
 ('a4000000-0000-0000-0000-0000000000a6','a0000000-0000-0000-0000-0000000000a1','e0000000-0000-0000-0000-0000000000a1','c0000000-0000-0000-0000-0000000000a1','annual_physician_order','nophys.pdf','fixture/nophys.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a5000000-0000-0000-0000-0000000000a7','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a4',
  '{"order_date":"2026-10-05","physician":{"name":"Dr. Test"}}'),
 ('a5000000-0000-0000-0000-0000000000a8','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a5',
  '{"order_date":"2026-10-05","physician":{"name":"Dr. Test","signature_present":null}}'),
 ('a5000000-0000-0000-0000-0000000000a9','a0000000-0000-0000-0000-0000000000a1','a4000000-0000-0000-0000-0000000000a6',
  '{"order_date":"2026-10-05"}');
insert into document_trackable_items(id,agency_id,extraction_id,item_type,title,detail,status) values
 ('a6000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a1','physician_order','Wheelchair','{"description":"Wheelchair","category":"equipment"}','approved'),
 ('a6000000-0000-0000-0000-0000000000a2','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a1','physician_order','Vinyl gloves','{"description":"Vinyl gloves","category":"supply"}','approved'),
 ('a6000000-0000-0000-0000-0000000000a3','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a1','physician_order','wheelchair','{"description":"wheelchair ","category":"equipment"}','approved'),
 ('a6000000-0000-0000-0000-0000000000a4','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a1','diet_order','Meals crushed','{"description":"Meals crushed, mixed with applesauce or pudding"}','approved'),
 ('a6000000-0000-0000-0000-0000000000a5','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a1','isp_goal','Walk with support','{"description":"Walk 10 minutes with staff","tracking_frequency":"Daily","measurement":"Minutes walked"}','approved'),
 ('a6000000-0000-0000-0000-0000000000a6','a0000000-0000-0000-0000-0000000000a1','a5000000-0000-0000-0000-0000000000a2','physician_order','Hoyer lift and slings','{"description":"Hoyer lift and slings","category":"equipment"}','proposed');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000a1"}',true);

-- physician_order -> order line (+ equipment check)
select lives_ok($$select activate_trackable_item('a6000000-0000-0000-0000-0000000000a1')$$,'Equipment order activates');
select is((select category from individual_physician_orders where source_item_id='a6000000-0000-0000-0000-0000000000a1'),'equipment','Equipment order lands on the order list');
select is((select count(*)::int from adaptive_equipment where individual_id='e0000000-0000-0000-0000-0000000000a1' and name='Wheelchair' and source='pcsp' and active),1,'Equipment order lands on monthly equipment checks');
select lives_ok($$select activate_trackable_item('a6000000-0000-0000-0000-0000000000a2')$$,'Supply order activates');
select is((select adaptive_equipment_id from individual_physician_orders where description='Vinyl gloves'),null,'Supplies do not become equipment');
select lives_ok($$select activate_trackable_item('a6000000-0000-0000-0000-0000000000a3')$$,'Same order again activates');
select is((select count(*)::int from individual_physician_orders where individual_id='e0000000-0000-0000-0000-0000000000a1' and lower(btrim(description))='wheelchair'),1,'Same wording refreshes the line instead of duplicating it');

-- diet_order -> order line + profile diet
select lives_ok($$select activate_trackable_item('a6000000-0000-0000-0000-0000000000a4')$$,'Diet order activates');
select is((select profile->>'specializedDiet' from individual_profiles where individual_id='e0000000-0000-0000-0000-0000000000a1'),'Meals crushed, mixed with applesauce or pudding','Diet order fills the profile diet field');

-- isp_goal -> a task set in the upload's DRAFT ISP Data configuration
-- (ISP workflow P1: one configuration per upload, not one program per goal).
select lives_ok($$select activate_trackable_item('a6000000-0000-0000-0000-0000000000a5')$$,'ISP goal activates');
select is((select p.status || '/' || p.plan_year || '/' || t.frequency || '/' || t.group_title
           from isp_programs p join isp_program_tasks t on t.program_id = p.id
           where p.source_upload_id='a4000000-0000-0000-0000-0000000000a1' and t.source_item_id='a6000000-0000-0000-0000-0000000000a5'),
  'draft/2026/daily/Walk with support','Goal becomes a daily task set in the draft ISP data for the plan year');

-- Approving a signed annual order advances the renewal; unsigned does not.
select lives_ok($$select approve_extraction('a4000000-0000-0000-0000-0000000000a2')$$,'Signed annual order approves');
select is((select last_uploaded_on::text || '/' || next_due_on::text from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a1' and kind='physician_orders'),'2026-09-22/2027-09-22','Signed order restarts the 12-month cycle from the order date');
select is((select count(*)::int from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a2' and kind='physician_orders'),0,'Person A''s signed order does not touch Person B''s renewal');
select lives_ok($$select approve_extraction('a4000000-0000-0000-0000-0000000000a3')$$,'Unsigned annual order approves');
select is((select count(*)::int from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a2' and kind='physician_orders' and last_evidence_kind='physician_orders'),0,'Unsigned order does not advance the renewal');

-- Unknown signature status fails closed (PR #319): an extractor that
-- omits signature_present, reports it null, or omits the physician
-- object entirely must leave the renewal exactly where it was.
select lives_ok($$select approve_extraction('a4000000-0000-0000-0000-0000000000a4')$$,'Annual order with no signature fact approves');
select is((select last_uploaded_on::text from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a1' and kind='physician_orders'),'2026-09-22','Absent signature_present does not advance the renewal');
select lives_ok($$select approve_extraction('a4000000-0000-0000-0000-0000000000a5')$$,'Annual order with null signature fact approves');
select is((select last_uploaded_on::text from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a1' and kind='physician_orders'),'2026-09-22','Null signature_present does not advance the renewal');
select lives_ok($$select approve_extraction('a4000000-0000-0000-0000-0000000000a6')$$,'Annual order with no physician object approves');
select is((select last_uploaded_on::text from clinical_renewals where individual_id='e0000000-0000-0000-0000-0000000000a1' and kind='physician_orders'),'2026-09-22','Missing physician object does not advance the renewal');

-- Discontinuing an equipment order stops its monthly check.
select lives_ok($$select discontinue_physician_order((select id from individual_physician_orders where description='Wheelchair'),'No longer used')$$,'Manager discontinues an order');
select is((select active from adaptive_equipment where name='Wheelchair' and individual_id='e0000000-0000-0000-0000-0000000000a1'),false,'Discontinued equipment order stops the monthly check');

-- DSPs read their Individual's orders but cannot add any.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000a3"}',true);
select throws_ok($$select add_physician_order('e0000000-0000-0000-0000-0000000000a1','supply','Wipes')$$,'P0001',null,'DSP cannot add physician orders');

select * from finish();
rollback;
