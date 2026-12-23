begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(65);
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
 ('d6970000-0000-0000-0000-000000000004','t697-dsp-b@example.invalid'),
 ('d6970000-0000-0000-0000-000000000005','t697-nurse-b@example.invalid'),
 ('d6970000-0000-0000-0000-000000000006','t697-nurse@example.invalid'),
 ('d6970000-0000-0000-0000-000000000007','t697-pm-left@example.invalid'),
 ('d6970000-0000-0000-0000-000000000008','t697-hm-b@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6970000-0000-0000-0000-000000000001'
 where id::text like 'd6970000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000003','dsp','dsp','c6970000-0000-0000-0000-000000000001'),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000004','dsp','dsp','c6970000-0000-0000-0000-000000000002'),
 -- A nurse and a house manager of the other house only; this house's nurse; a manager whose
 -- account is off. (Program managers read every house, so they are not the scope case.)
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000005','nurse','nurse','c6970000-0000-0000-0000-000000000002'),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000008','manager','house_manager','c6970000-0000-0000-0000-000000000002'),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000006','nurse','nurse',null),
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000007','manager','program_manager',null);
update profiles set active=false where id='d6970000-0000-0000-0000-000000000007';
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6970000-0000-0000-0000-000000000001','a6970000-0000-0000-0000-000000000001','c6970000-0000-0000-0000-000000000001','Person A','1980-01-01');
-- House-level assignments only: nobody is assigned to the person directly.
insert into staff_assignments(agency_id,user_id,individual_id,site_id)
select 'a6970000-0000-0000-0000-000000000001', u::uuid, null, s::uuid
from (values ('d6970000-0000-0000-0000-000000000003','c6970000-0000-0000-0000-000000000001'),
             ('d6970000-0000-0000-0000-000000000004','c6970000-0000-0000-0000-000000000002')) v(u,s)
where not exists (select 1 from staff_assignments a where a.user_id=v.u::uuid and a.site_id=v.s::uuid and a.individual_id is null);
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a6970000-0000-0000-0000-000000000001','d6970000-0000-0000-0000-000000000006',null,'c6970000-0000-0000-0000-000000000001');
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
 ('a6976000-0000-0000-0000-000000000006','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','diagnosis','Diagnosis: Asthma','{"diagnosis":"Asthma"}','activated'),
 ('a6976000-0000-0000-0000-000000000007','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','diagnosis','Diagnosis: Gout','{"diagnosis":"Gout"}','approved'),
 ('a6976000-0000-0000-0000-000000000008','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: Peanut','{"allergen":"Peanut"}','approved'),
 ('a6976000-0000-0000-0000-000000000009','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: Bee sting','{"allergen":"Bee sting","reaction":"Swelling","severity":"Moderate"}','proposed'),
 ('a6976000-0000-0000-0000-000000000010','a6970000-0000-0000-0000-000000000001','a6975000-0000-0000-0000-000000000001','allergy','Allergy: Dust','{"allergen":"Dust"}','proposed');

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
select throws_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000003')$$,'P0001','This was changed on the chart since it was added. Edit it on the chart.','and stays that way on a second try');

-- Undo sees a severity edit, in both directions, and still works when nothing changed.
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000009')$$,'PM adds a moderate allergy');
select is((select detail->>'chart_severity' from document_trackable_items where id='a6976000-0000-0000-0000-000000000009'),'moderate','The item records the severity it wrote');
select lives_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000010')$$,'PM adds an allergy with no severity');
reset role;
update individual_profiles set profile=jsonb_set(jsonb_set(profile,'{allergies,2,severity}','"severe"'),'{allergies,3,severity}','"severe"') where individual_id='e6970000-0000-0000-0000-000000000001';
set local role authenticated;
select throws_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000009')$$,'P0001','This was changed on the chart since it was added. Edit it on the chart.','An allergy a nurse made severe is not removed from here');
select throws_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000010')$$,'P0001','This was changed on the chart since it was added. Edit it on the chart.','nor one a nurse gave a severity');
select is(jsonb_array_length(pg_temp.profile()->'allergies'),4,'Both stay on the chart');
reset role;
update individual_profiles set profile=jsonb_set(profile #- '{allergies,3,severity}','{allergies,2,severity}','"moderate"') where individual_id='e6970000-0000-0000-0000-000000000001';
set local role authenticated;
select lives_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000009')$$,'Unedited, it is removed');
select lives_ok($$select remove_placed_record('a6976000-0000-0000-0000-000000000010')$$,'so is one with no severity');
select is(jsonb_array_length(pg_temp.profile()->'allergies'),2,'Only those two leave');

-- A reviewer for one house cannot write another house's chart, by any door.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select activate_trackable_item('a6976000-0000-0000-0000-000000000007')$$,'P0001','Individual not found or outside your assigned access.','The other house''s nurse cannot add a diagnosis');
select throws_ok($$select activate_trackable_item('a6976000-0000-0000-0000-000000000008')$$,'P0001','Individual not found or outside your assigned access.','nor an allergy');
select throws_ok($$select accept_trackable_item('a6976000-0000-0000-0000-000000000007')$$,'P0001','Individual not found or outside your assigned access.','nor through Add');
select throws_ok($$select place_plan_dates('a6974000-0000-0000-0000-000000000001')$$,'P0001','Individual not found or outside your assigned access.','nor the plan dates');
select is(pg_temp.profile()->>'diagnosis','Epilepsy','The chart is unchanged');
reset role;
select is((select status from document_trackable_items where id='a6976000-0000-0000-0000-000000000007'),'approved','and so is the item');
set local role authenticated;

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

-- Plan dates that cannot be right are left for a person.
reset role;
create function pg_temp.dates_with(p_plan jsonb, p_cover jsonb) returns jsonb language plpgsql security definer as $$
begin
  update public.document_extractions set extracted_data=jsonb_build_object('plan',p_plan) where id='a6975000-0000-0000-0000-000000000001';
  update public.individual_profiles set profile=(profile - 'implementationStart' - 'implementationEnd') || p_cover where individual_id='e6970000-0000-0000-0000-000000000001';
  return public.place_plan_dates('a6974000-0000-0000-0000-000000000001');
end $$;
set local role authenticated;
select is(pg_temp.dates_with('{"effective_date":"2027-12-01","expiry_date":"2026-11-30"}','{}'),'{}'::jsonb,'An end before its start fills nothing');
select is(pg_temp.dates_with('{"effective_date":"2026-12-01","expiry_date":"2027-11-30"}','{"implementationStart":"2028-01-01"}'),'{}'::jsonb,'nor an end before the start already on the cover page');
select is(pg_temp.dates_with('{"effective_date":"2026-12-01","expiry_date":"2027-11-30"}','{"implementationEnd":"2026-01-01"}'),'{}'::jsonb,'nor a start after the end already there');
select is(pg_temp.dates_with('{"effective_date":"2026-12-01"}','{"implementationEnd":"next fall"}'),'{}'::jsonb,'nor a date that cannot be compared with the one there');
select is(pg_temp.dates_with('{"effective_date":"2026-02-31","expiry_date":"2027-02-28"}','{}'),'{"implementationEnd":"2027-02-28"}'::jsonb,'February 31 is not a date');
select is(pg_temp.dates_with('{"effective_date":"today","expiry_date":"12/01/2026"}','{}'),'{}'::jsonb,'Only a full calendar date is read');
select is(pg_temp.dates_with('{"effective_date":"2026-12-01","expiry_date":"2026-12-01"}','{}'),'{"implementationEnd":"2026-12-01","implementationStart":"2026-12-01"}'::jsonb,'A one-day range is a range');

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
select is((select count(*)::int from acknowledgment_rows where packet_id='a6979000-0000-0000-0000-000000000001' and user_id='d6970000-0000-0000-0000-000000000007'),0,'A manager whose account is off is not');
select is((select count(*)::int from audit_events where target_id='a6979000-0000-0000-0000-000000000001' and action='acknowledgment.roster_updated'),1,'The change is in the Activity log');
select ok(not has_function_privilege('anon','public.sync_packet_roster(uuid)','execute'),'Signed-out visitors cannot call it');
select ok(not has_function_privilege('authenticated','private.fill_packet_roster(uuid)','execute'),'Nobody calls the internal step directly');

-- Out of scope, without the permission, and once the sheet is closed.
create function pg_temp.signers() returns int language sql security definer as
 $$ select count(*)::int from public.acknowledgment_rows where packet_id='a6979000-0000-0000-0000-000000000001' $$;
delete from acknowledgment_rows where packet_id='a6979000-0000-0000-0000-000000000001' and user_id='d6970000-0000-0000-0000-000000000003';
create temp table before_close on commit drop as select pg_temp.signers() as n;
grant select on before_close to authenticated;
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000008"}',true);
select throws_ok($$select sync_packet_roster('a6979000-0000-0000-0000-000000000001')$$,'P0001','Individual not found or outside your assigned access.','The other house''s manager cannot change this sheet');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000006"}',true);
select throws_ok($$select sync_packet_roster('a6979000-0000-0000-0000-000000000001')$$,'P0001','You do not have permission to do that.','A nurse does not manage signature sheets');
reset role;
update acknowledgment_packets set status='archived' where id='a6979000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select sync_packet_roster('a6979000-0000-0000-0000-000000000001')$$,'P0001','This acknowledgment sheet is locked.','A closed sheet is locked');
select is(pg_temp.signers(),(select n from before_close),'Nobody was added to it');

-- Making a document current still builds its sheet, for a nurse too.
reset role;
insert into document_versions(id,agency_id,document_id,version_label,status,page_count,effective_on) values
 ('a6978000-0000-0000-0000-000000000002','a6970000-0000-0000-0000-000000000001','a6977000-0000-0000-0000-000000000001','v2 draft','pending_review',1,'2026-12-02');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select activate_document_version('a6978000-0000-0000-0000-000000000002')$$,'P0001','Individual not found or outside your assigned access.','The other house''s nurse cannot make it current');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6970000-0000-0000-0000-000000000006"}',true);
select lives_ok($$select activate_document_version('a6978000-0000-0000-0000-000000000002')$$,'A nurse who approves documents still can');
reset role;
select is((select count(*)::int from acknowledgment_rows r join acknowledgment_packets p on p.id=r.packet_id where p.document_version_id='a6978000-0000-0000-0000-000000000002' and r.user_id='d6970000-0000-0000-0000-000000000003'),1,'and its sheet lists the house staff');

select * from finish();
rollback;
