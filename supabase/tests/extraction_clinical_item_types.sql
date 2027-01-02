begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000c1','Clinical kinds agency','CLINKIND-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','b0000000-0000-0000-0000-0000000000c1','Home A');
insert into auth.users(id,email) values
 ('d0000000-0000-0000-0000-0000000000c1','clinkind-admin@example.invalid');
update profiles set must_change_password=false,home_agency_id='a0000000-0000-0000-0000-0000000000c1'
 where id='d0000000-0000-0000-0000-0000000000c1';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0000000-0000-0000-0000-0000000000c1','d0000000-0000-0000-0000-0000000000c1','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c1','Person A','1980-01-01');
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a4000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c1','pcsp','pcsp.pdf','fixture/pcsp.pdf','extracting');

-- The extractor's write path (service role) records every clinical kind.
select lives_ok($$
  select mark_extraction_complete(
    'a4000000-0000-0000-0000-0000000000c1',
    '{"diagnoses":[{"name":"Condition A"}]}'::jsonb,
    '{"overall":0.8}'::jsonb,
    'gemini-test',
    '[{"item_type":"diagnosis","title":"Diagnosis: Condition A","detail":{"diagnosis":"Condition A"},"needs_human_check":false},
      {"item_type":"allergy","title":"Allergy: Allergen A","detail":{"allergen":"Allergen A"},"needs_human_check":true},
      {"item_type":"medication","title":"Medication: Drug A 10 mg daily","detail":{"medication":"Drug A"},"needs_human_check":true},
      {"item_type":"provider","title":"Provider: Clinic A","detail":{"name":"Clinic A"},"needs_human_check":false},
      {"item_type":"behavior_support","title":"Behavior support: Anxiety","detail":{"behavior":"Anxiety"},"needs_human_check":false}]'::jsonb,
    1)
$$, 'mark_extraction_complete records diagnosis/allergy/medication/provider/behavior_support items');

select is((select count(*)::int from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'diagnosis'), 1, 'diagnosis proposed');
select is((select count(*)::int from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'allergy'), 1, 'allergy proposed');
select is((select count(*)::int from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'medication'), 1, 'medication proposed');
select is((select count(*)::int from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'provider'), 1, 'provider proposed');
select is((select count(*)::int from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'behavior_support'), 1, 'behavior support proposed');
select is((select needs_human_check from document_trackable_items i
           join document_extractions e on e.id = i.extraction_id
           where e.upload_id = 'a4000000-0000-0000-0000-0000000000c1' and i.item_type = 'allergy'), true, 'allergy keeps its human check');

-- The table still rejects kinds nobody handles.
select throws_ok($$
  insert into document_trackable_items(agency_id,extraction_id,item_type,title)
  select 'a0000000-0000-0000-0000-0000000000c1', id, 'bogus_kind', 'x'
  from document_extractions where upload_id = 'a4000000-0000-0000-0000-0000000000c1'
$$, '23514', null, 'unknown item kinds are still rejected');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000c1"}',true);

-- A reviewer can add a missed allergy by hand.
select lives_ok($$
  select add_trackable_item(
    (select id from document_extractions where upload_id = 'a4000000-0000-0000-0000-0000000000c1'),
    'allergy', 'Allergy: Allergen B', '{"allergen":"Allergen B"}'::jsonb, null, true)
$$, 'add_trackable_item accepts allergy');
select lives_ok($$
  select add_trackable_item(
    (select id from document_extractions where upload_id = 'a4000000-0000-0000-0000-0000000000c1'),
    'medication', 'Medication: Drug B', '{"medication":"Drug B"}'::jsonb, null, true)
$$, 'add_trackable_item accepts medication');
select throws_ok($$
  select add_trackable_item(
    (select id from document_extractions where upload_id = 'a4000000-0000-0000-0000-0000000000c1'),
    'bogus_kind', 'x', '{}'::jsonb, null, false)
$$, 'P0001', 'Unknown item type.', 'add_trackable_item still rejects unknown kinds');

select * from finish();
rollback;
