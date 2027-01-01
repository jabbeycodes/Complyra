begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ISP workflow P1 (20261208100000_isp_configuration_p1.sql): one-tap Add →
-- distribution → DRAFT ISP Data configuration → publish → acknowledge, Stage
-- 2b providers / medications, and grantable pipeline permissions. Parity with
-- src/data/ispConfiguration.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a7100000-0000-0000-0000-000000000001','ISP P1 agency','ISPP1-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','b7100000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d7100000-0000-0000-0000-000000000001','p1-admin@example.invalid'),
 ('d7100000-0000-0000-0000-000000000002','p1-pm@example.invalid'),
 ('d7100000-0000-0000-0000-000000000003','p1-dsp@example.invalid'),
 ('d7100000-0000-0000-0000-000000000004','p1-hr@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7100000-0000-0000-0000-000000000001'
 where id::text like 'd7100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000003','dsp','dsp','c7100000-0000-0000-0000-000000000001'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000004','hr','hr',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7100000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000003','e7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001');
-- Already on the chart: a MAR medication the PCSP also names.
insert into medications(agency_id,individual_id,name,kind) values
 ('a7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000001','Levetiracetam','scheduled');

insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a7400000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000001','c7100000-0000-0000-0000-000000000001','pcsp','pcsp.pdf','fixture/p1.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a7500000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','a7400000-0000-0000-0000-000000000001',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}');
insert into document_trackable_items(id,agency_id,extraction_id,item_type,title,detail,status) values
 ('a7600000-0000-0000-0000-000000000001','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','isp_goal','Dressing independently',
  '{"description":"Dress for the day","support_strategies":["Lay out two outfits","Prompt each step"],"measurement":"Level of assistance: verbal prompt to full assist","tracking_frequency":"Daily"}','proposed'),
 ('a7600000-0000-0000-0000-000000000002','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','provider','Provider: Dr. Ana Ruiz',
  '{"name":"Dr. Ana Ruiz, MD","role":"Neurology","organization":"Lakeside Neurology","phone":"555-0101"}','proposed'),
 ('a7600000-0000-0000-0000-000000000003','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','medication','Medication: Metformin',
  '{"medication":"Metformin 500 mg","dose":"500 mg","frequency":"Twice daily","times":["08:00","20:00"]}','proposed'),
 ('a7600000-0000-0000-0000-000000000004','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','medication','Medication: Levetiracetam',
  '{"medication":"Levetiracetam 500 mg tablet"}','proposed'),
 ('a7600000-0000-0000-0000-000000000005','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','physician_order','Annual eye exam',
  '{"description":"Annual eye exam","category":"other"}','proposed'),
 ('a7600000-0000-0000-0000-000000000006','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','behavior_support','Behavior support: Yelling',
  '{"behavior":"Yelling","strategies":["Offer a quiet space"]}','proposed'),
 ('a7600000-0000-0000-0000-000000000007','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','diet_order','Diet: Fluids at least 64 oz per day',
  '{"description":"Fluids at least 64 oz per day"}','proposed'),
 ('a7600000-0000-0000-0000-000000000008','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','behavior_support','Behavior support: Pacing',
  '{"behavior":"Pacing"}','proposed'),
 ('a7600000-0000-0000-0000-000000000009','a7100000-0000-0000-0000-000000000001','a7500000-0000-0000-0000-000000000001','behavior_support','Behavior support: Biting',
  '{"behavior":"Biting"}','proposed');

set local role authenticated;

-- ------------------------------------------------------------------ PM: Add
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000001')$$,'PM taps Add on an outcome');
select is((select status || '/' || requires_acknowledgement::text from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001'),
  'draft/true','The outcome lands in a DRAFT ISP Data configuration that needs acknowledgement');
-- Keep the draft's id for the staff-side checks (staff cannot select it).
reset role;
create temp table p1_draft on commit drop as
  select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001';
grant select on p1_draft to authenticated;
set local role authenticated;
select is((select count(*)::int from isp_program_tasks t join isp_scoring_methods m on m.id = t.scoring_method_id
           where t.source_item_id='a7600000-0000-0000-0000-000000000001' and m.scale_key='independence' and t.frequency='daily' and t.section='outcome'),
  2,'One daily task per action step, scored on the plan''s independence scale');
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000006')$$,'PM adds a behavior support');
select is((select section from isp_program_tasks where source_item_id='a7600000-0000-0000-0000-000000000006'),'behavior','Behavior support becomes a behavior data item');
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000007')$$,'PM adds a recurring diet order');
select is((select section || '/' || frequency from isp_program_tasks where source_item_id='a7600000-0000-0000-0000-000000000007'),'standing_order/per_shift','A recurring order becomes a per-shift standing task');
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000005')$$,'PM adds an informational order');
select is((select count(*)::int from isp_program_tasks where source_item_id='a7600000-0000-0000-0000-000000000005'),0,'An informational order stays a chart order only');

-- ------------------------------------------------------------- Stage 2b
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000002')$$,'PM adds a provider');
select is((select count(*)::int from individual_profiles, jsonb_array_elements(profile->'providerContacts') c
           where individual_id='e7100000-0000-0000-0000-000000000001' and c->>'source'='pcsp' and c->>'organization'='Lakeside Neurology'),
  1,'The provider joins the care team with provenance');
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000003')$$,'PM adds a medication');
select is((select status || '/' || source from medication_orders where source_item_id='a7600000-0000-0000-0000-000000000003'),'draft/pcsp','The medication lands as a DRAFT order, never active');
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000004')$$,'PM adds a medication already on the chart');
select is((select (detail->>'already_on_chart')::boolean from document_trackable_items where id='a7600000-0000-0000-0000-000000000004'),true,'It is flagged already on chart');
select is((select count(*)::int from medication_orders where individual_id='e7100000-0000-0000-0000-000000000001'),1,'It is not duplicated');
select is((select count(*)::int from audit_events where action in ('pcsp.provider_added','pcsp.medication_draft_created','pcsp.duplicate_skipped','pcsp.isp_tasks_added')
           and actor_id='d7100000-0000-0000-0000-000000000002'),
  6,'Every placement writes an Activity log entry naming the accepter');

-- ------------------------------------------------- draft is staff-invisible
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001'),0,'A DSP cannot see the draft configuration');
select throws_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000001')$$,'P0001',null,'A DSP without the grant cannot Add');
select throws_ok($$insert into shift_notes(agency_id,individual_id,program_id,note_date,shift,summary,staff_user_id,staff_name)
  values ('a7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000001',(select id from p1_draft),
    current_date,'day','Too early','d7100000-0000-0000-0000-000000000003','x')$$,
  '23514','Notes can only be entered against a published ISP program.','A DSP cannot write data against a draft configuration');

-- ------------------------------------------------------ publish + acknowledge
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select publish_isp_configuration((select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='draft'))$$,
  'PM publishes the configuration');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select throws_ok($$insert into shift_notes(agency_id,individual_id,program_id,note_date,shift,summary,staff_user_id,staff_name)
  values ('a7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000001',
    (select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='approved'),
    current_date,'day','Before acknowledging','d7100000-0000-0000-0000-000000000003','x')$$,
  '23514','Acknowledge this Individual''s plan and tasks before entering data.','Data entry stays locked until the DSP acknowledges');
select lives_ok($$select acknowledge_isp_program((select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='approved'))$$,
  'The DSP acknowledges the plan and tasks');
select lives_ok($$insert into shift_notes(agency_id,individual_id,program_id,note_date,shift,summary,staff_user_id,staff_name)
  values ('a7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000001',
    (select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='approved'),
    current_date,'day','After acknowledging','d7100000-0000-0000-0000-000000000003','x')$$,
  'Data entry unlocks after acknowledgement');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select ok((select (s->>'acknowledged_at') is not null
           from jsonb_array_elements(isp_configuration_readiness(
             (select id from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='approved')) -> 'staff') s
           where s->>'user_id'='d7100000-0000-0000-0000-000000000003'),
  'The readiness view shows the DSP acknowledged');

-- ------------------------------------------------------- grantable, logged
-- HR holds hub.manage_pay_settings (the grants table's old write policy) but
-- must not be able to hand out pipeline permissions directly.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000004"}',true);
select throws_ok($$insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by)
  values ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000004','documents.review','d7100000-0000-0000-0000-000000000004')$$,
  '42501',null,'Pipeline permissions cannot be written around the administrator RPC');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_pipeline_permission_grant('d7100000-0000-0000-0000-000000000003','documents.review',true)$$,'Administrator grants a DSP the review permission');
select lives_ok($$select set_pipeline_permission_grant('d7100000-0000-0000-0000-000000000003','isp.configure',true)$$,'Administrator grants the DSP the configure permission');
select is((select count(*)::int from audit_events where action='access.permission_granted' and actor_id='d7100000-0000-0000-0000-000000000001'
           and target_id='d7100000-0000-0000-0000-000000000003'),2,'Each grant is logged with actor and time');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select lives_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000008')$$,'The granted DSP can Add');
select is((select count(*)::int from isp_programs where source_upload_id='a7400000-0000-0000-0000-000000000001' and status='draft'),1,
  'With the configure grant the DSP sees the new draft revision');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_pipeline_permission_grant('d7100000-0000-0000-0000-000000000003','documents.review',false)$$,'Administrator revokes the review grant');
select is((select count(*)::int from audit_events where action='access.permission_revoked' and actor_id='d7100000-0000-0000-0000-000000000001'),1,'The revoke is logged');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select accept_trackable_item('a7600000-0000-0000-0000-000000000009')$$,'P0001',null,'After the revoke the DSP can no longer Add');

-- -------------------------------------------------------- removable placement
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select remove_placed_record('a7600000-0000-0000-0000-000000000003')$$,'PM removes a placed draft order');
select is((select count(*)::int from medication_orders where source_item_id='a7600000-0000-0000-0000-000000000003'),0,'The draft order is gone');

select * from finish();
rollback;
