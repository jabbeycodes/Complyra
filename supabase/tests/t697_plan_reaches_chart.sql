begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(31);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T697 / T699 (20261222110000): a diagnosis, an allergy and the plan dates
-- reach the chart; house staff are on the signature sheet. Parity with
-- src/data/planPlacement.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a6970000-0000-0000-0000-000000000001','T697 agency','T697A-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6970000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6970000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','b6970000-0000-0000-0000-000000000001','Home A'),
 ('c6970000-0000-0000-0000-000000000002','a6970000-0000-0000-0000-000000000001','b6970000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d6970000-0000-0000-0000-000000000002','t697-pm@example.invalid'),
 ('d6970000-0000-0000-0000-000000000003','t697-dsp-a@example.invalid'),
 ('d6970000-0000-0000-0000-000000000004','t697-dsp-b@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6970000-0000-0000-0000-000000000001'
 where id::text like 'd6970000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000003','dsp','dsp','c6970000-0000-0000-0000-000000000001'),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000004','dsp','dsp','c6970000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6970000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','c6970000-0000-0000-0000-000000000001','Person A','1980-01-01');
-- House-level assignments only: nobody is assigned to the person directly.
insert into staff_assignments(agency_id,user_id,individual_id,site_id)
select 'a6970000-0000-0000-0000-000000000001', u::uuid, null, s::uuid
from (values ('d6970000-0000-0000-0000-000000000003','c6970000-0000-0000-0000-000000000001'),
             ('d6970000-0000-0000-0000-000000000004','c6970000-0000-0000-0000-000000000002')) v(u,s)
where not exists (select 1 from staff_assignments a where a.user_id=v.u::uuid and a.site_id=v.s::uuid and a.individual_id is null);
insert into individual_profiles(agency_id,individual_id,profile) values
 ('a6970000-0000-0000-0000-000000000001','e6970000-0000-0000-0000-000000000001',
  '{"diagnosis":"Epilepsy","implementationStart":"2026-11-15","allergies":[{"allergen":"Latex","reaction":"Hives","status":"resolved"}]}');

insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a6974000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','e6970000-0000-0000-0000-000000000001','c6970000-0000-0000-0000-000000000001','pcsp','pcsp.pdf','fixture/t697.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a6975000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','a6974000-0000-0000-0000-000000000001',
  '{"plan":{"effective_date":"2026-12-01","expiry_date":"2027-11-30"}}');
insert into document_trackable_items(id,agency_id,extraction_id,item_type,title,detail,status) values
 ('a6976000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','diagnosis','Diagnosis: Autism (F84.0)','{"diagnosis":"Autism","icd_code":"F84.0"}','proposed'),
 ('a6976000-0000-0000-0000-000000000002','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','diagnosis','Diagnosis: Epilepsy (G40.909)','{"diagnosis":"epilepsy","icd_code":"G40.909"}','proposed'),
 ('a6976000-0000-0000-0000-000000000003','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: Penicillin','{"allergen":"Penicillin","reaction":"Rash","severity":"Severe"}','proposed'),
 ('a6976000-0000-0000-0000-000000000004','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: Latex','{"allergen":"latex"}','proposed'),
 ('a6976000-0000-0000-0000-000000000005','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: NKDA','{}','proposed'),
 -- Added before this migration: marked activated, never on the chart.
 ('a6976000-0000-0000-0000-000000000006','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','diagnosis','Diagnosis: Asthma','{"diagnosis":"Asthma"}','activated');

create function pg_temp.profile() returns jsonb language sql security definer as
 $$ select profile from public.individual_profiles where individual_id='e6970000-0000-0000-0000-000000000001' $$;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000001')$$,'PM adds a diagnosis');
select is(pg_temp.profile()->>'diagnosis','Epilepsy; Autism (F84.0)','It joins the diagnoses already on the chart');
select is((select detail->>'chart_entry' from document_trackable_items where id='a6976000-0000-0000-0000-000000000001'),'Autism (F84.0)','The item records what it wrote');
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000002')$$,'PM adds a diagnosis already on the chart');
select is(pg_temp.profile()->>'diagnosis','Epilepsy; Autism (F84.0)','It is not duplicated');
select is((select (detail->>'already_on_chart')::boolean from document_trackable_items where id='a6976000-0000-0000-0000-000000000002'),true,'It is flagged already on chart');
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000003')$$,'PM adds an allergy');
select is(pg_temp.profile()->'allergies'->1,'{"allergen":"Penicillin","reaction":"Rash","status":"active","severity":"severe"}'::jsonb,'It is active on the chart with its reaction and severity');
select ok(pg_temp.profile()->'allergiesStamp'->>'createdAt' <> '','The allergy list is stamped');
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000004')$$,'PM adds an allergy the chart has as resolved');
select is((select detail->>'existing_status' from document_trackable_items where id='a6976000-0000-0000-0000-000000000004'),'resolved','The conflict is reported');
select is(pg_temp.profile()->'allergies'->0->>'status','resolved','The resolved allergy is not made active');
select throws_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000005')$$,'P0001',null,'"No known allergies" never becomes an allergen');
select is((select status from document_trackable_items where id='a6976000-0000-0000-0000-000000000005'),'proposed','and stays open');
select is((select count(*)::int from audit_events where agency_id='a6970000-0000-0000-0000-000000000001' and action in ('pcsp.diagnosis_added','pcsp.allergy_added','pcsp.duplicate_skipped')),4,'Every result is in the Activity log');

-- Undo
select lives_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000001')$$,'PM removes the diagnosis it added');
select is(pg_temp.profile()->>'diagnosis','Epilepsy','Only that diagnosis leaves');
reset role;
update individual_profiles set profile=jsonb_set(profile,'{allergies,1,reaction}','"Swelling"') where individual_id='e6970000-0000-0000-0000-000000000001';
set local role authenticated;
select throws_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000003')$$,'P0001','This was changed on the chart since it was added. Edit it on the chart.','An allergy edited on the chart is not removed from here');

-- Items added before
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select place_trackable_item_on_chart('a6976000-0000-0000-0000-000000000006')$$,'P0001','You do not have permission to do that.','A DSP cannot put it on the chart');
select throws_ok($$select place_plan_dates('a6974000-0000-0000-0000-000000000001')$$,'P0001','You do not have permission to do that.','A DSP cannot use the plan dates');
select throws_ok($$select private.place_plan_fact(null, null)$$,'42501',null,'The internal step cannot be called directly');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select place_trackable_item_on_chart('a6976000-0000-0000-0000-000000000006')$$,'PM puts an earlier item on the chart');
select is(pg_temp.profile()->>'diagnosis','Epilepsy; Asthma','It is on the chart');
select throws_ok($$select place_trackable_item_on_chart('a6976000-0000-0000-0000-000000000006')$$,'P0001','There is nothing left to put on the chart from this item.','Once only');

-- Plan dates
select throws_ok($$select place_plan_dates('a6974000-0000-0000-0000-000000000001')$$,'P0001','Approve the PCSP before using its dates.','Not before approval');
select lives_ok($$select approve_extraction('a6974000-0000-0000-0000-000000000001')$$,'PM approves the PCSP');
select is(place_plan_dates('a6974000-0000-0000-0000-000000000001'),'{"implementationEnd":"2027-11-30"}'::jsonb,'Only the blank date is filled');
select is(pg_temp.profile()->>'implementationStart','2026-11-15','A date on the cover page is never changed');

-- T699: the signature sheet
reset role;
insert into documents(id,agency_id,individual_id,title,kind) values
 ('a6977000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','e6970000-0000-0000-0000-000000000001','Person A PCSP','pcsp');
insert into document_versions(id,agency_id,document_id,version_label,status,page_count,effective_on) values
 ('a6978000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','a6977000-0000-0000-0000-000000000001','v1','active',1,'2026-12-01');
insert into acknowledgment_packets(id,agency_id,individual_id,document_version_id,what_acknowledging,starts_on,status) values
 ('a6979000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','e6970000-0000-0000-0000-000000000001','a6978000-0000-0000-0000-000000000001','Person A PCSP v1','2026-12-01','open');
set local role authenticated;
select lives_ok($$select sync_packet_roster('a6979000-0000-0000-0000-000000000001')$$,'PM updates the staff list');
reset role;
select is((select count(*)::int from acknowledgment_rows where packet_id='a6979000-0000-0000-0000-000000000001' and user_id='d6970000-0000-0000-0000-000000000003'),1,'House staff are on the sheet');
select is((select count(*)::int from acknowledgment_rows where packet_id='a6979000-0000-0000-0000-000000000001' and user_id='d6970000-0000-0000-0000-000000000004'),0,'Staff of another house are not');

select * from finish();
rollback;
