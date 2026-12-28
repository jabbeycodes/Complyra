-- T94 MEDICATION ORDER ALLERGY GATE + DRAFT DISCARD: hosted enforcement.
-- A partner retest ordered a drug the chart records an ACTIVE allergy to and
-- got no warning and no block, and the dangerous draft could not be removed.
-- These cases prove the database itself (not only the app) refuses to
-- activate a matching order without a recorded override, still catches an
-- allergy recorded AFTER the draft was written, leaves non-matching orders
-- on the unchanged path, and lets a draft be discarded — never activated or
-- linked to the MAR afterwards.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a9400000-0000-0000-0000-000000000001','Allergy gate agency','ALG-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','b9400000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d9400000-0000-0000-0000-000000000001','allergy-nurse@example.invalid'),
 ('d9400000-0000-0000-0000-000000000002','allergy-pm@example.invalid');
update profiles set must_change_password=false where id::text like 'd9400000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','nurse','nurse','c9400000-0000-0000-0000-000000000001'),
 ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000002','manager','program_manager',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','c9400000-0000-0000-0000-000000000001','Person A','1980-01-01');
-- The chart: an ACTIVE penicillin-class allergy, and a RESOLVED sulfa one.
insert into individual_profiles(agency_id,individual_id,profile) values
 ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001',
  '{"allergies":[{"allergen":"Amoxicillin","reaction":"Hives","status":"active"},{"allergen":"Sulfa","reaction":"Rash","status":"resolved"}]}');
-- Drafts: a matching antibiotic, a non-matching medication, a combination
-- that only matches once a later allergy is recorded, and one to discard.
insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,schedule,prescriber_name,created_by,created_by_name) values
 ('f9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Amoxicillin','500 mg','Oral','BID','Dr. Rao','d9400000-0000-0000-0000-000000000001','Nurse One'),
 ('f9400000-0000-0000-0000-000000000002','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Metformin','500 mg','Oral','BID','Dr. Rao','d9400000-0000-0000-0000-000000000001','Nurse One'),
 ('f9400000-0000-0000-0000-000000000003','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Ciprofloxacin','250 mg','Oral','BID','Dr. Rao','d9400000-0000-0000-0000-000000000001','Nurse One'),
 ('f9400000-0000-0000-0000-000000000004','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Ampicillin','500 mg','Oral','BID','Dr. Rao','d9400000-0000-0000-0000-000000000001','Nurse One');
-- D61: every fixture order carries its prescription (script), so the
-- activation cases below exercise their own rule, not the script gate.
insert into chart_files(id,agency_id,individual_id,kind,name,mime,storage_path) values
 ('f9400000-0000-0000-0000-000000000901','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','prescription','script-1.pdf','application/pdf','a9400000-0000-0000-0000-000000000001/e9400000-0000-0000-0000-000000000001/chart/f9400000-0000-0000-0000-000000000901/script-1.pdf'),
 ('f9400000-0000-0000-0000-000000000902','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','prescription','script-2.pdf','application/pdf','a9400000-0000-0000-0000-000000000001/e9400000-0000-0000-0000-000000000001/chart/f9400000-0000-0000-0000-000000000902/script-2.pdf'),
 ('f9400000-0000-0000-0000-000000000903','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','prescription','script-3.pdf','application/pdf','a9400000-0000-0000-0000-000000000001/e9400000-0000-0000-0000-000000000001/chart/f9400000-0000-0000-0000-000000000903/script-3.pdf'),
 ('f9400000-0000-0000-0000-000000000904','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','prescription','script-4.pdf','application/pdf','a9400000-0000-0000-0000-000000000001/e9400000-0000-0000-0000-000000000001/chart/f9400000-0000-0000-0000-000000000904/script-4.pdf');
update medication_orders set prescription_file_id='f9400000-0000-0000-0000-000000000901' where id='f9400000-0000-0000-0000-000000000001';
update medication_orders set prescription_file_id='f9400000-0000-0000-0000-000000000902' where id='f9400000-0000-0000-0000-000000000002';
update medication_orders set prescription_file_id='f9400000-0000-0000-0000-000000000903' where id='f9400000-0000-0000-0000-000000000003';
update medication_orders set prescription_file_id='f9400000-0000-0000-0000-000000000904' where id='f9400000-0000-0000-0000-000000000004';
-- MAR projection for each (the app writes these before flipping status).
insert into medications(id,agency_id,individual_id,name,source_order_id) values
 ('f9400000-0000-0000-0000-000000000101','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Amoxicillin','f9400000-0000-0000-0000-000000000001'),
 ('f9400000-0000-0000-0000-000000000102','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Metformin','f9400000-0000-0000-0000-000000000002'),
 ('f9400000-0000-0000-0000-000000000103','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Ciprofloxacin','f9400000-0000-0000-0000-000000000003'),
 ('f9400000-0000-0000-0000-000000000104','a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Ampicillin','f9400000-0000-0000-0000-000000000004');
insert into med_inventory(agency_id,individual_id,medication_id,dose_times) values
 ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','f9400000-0000-0000-0000-000000000101',ARRAY['08:00','20:00']),
 ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','f9400000-0000-0000-0000-000000000102',ARRAY['08:00','20:00']),
 ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','f9400000-0000-0000-0000-000000000103',ARRAY['08:00','20:00']),
 ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','f9400000-0000-0000-0000-000000000104',ARRAY['08:00','20:00']);

-- ── The match rule itself ──
select is(private.medication_allergy_conflicts('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Amoxicillin'),
  ARRAY['Amoxicillin'], 'Same drug name matches the active allergy');
select is(private.medication_allergy_conflicts('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Augmentin 875 mg'),
  ARRAY['Amoxicillin'], 'A brand name that contains the allergen matches');
select is(private.medication_allergy_conflicts('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Ampicillin'),
  ARRAY['Amoxicillin'], 'Another member of the same drug class matches');
select is(private.medication_allergy_conflicts('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Metformin'),
  '{}'::text[], 'An unrelated medication does not match');
select is(private.medication_allergy_conflicts('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Bactrim DS'),
  '{}'::text[], 'A RESOLVED allergy does not match');

-- ── New drafts start with no override / discard state ──
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9400000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,created_by,allergy_override_reason,allergy_override_by,allergy_override_at)
  values ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Amoxicillin','d9400000-0000-0000-0000-000000000001','pre-approved','d9400000-0000-0000-0000-000000000001',now())$$,
  '42501', null, 'A draft cannot be inserted with a pre-written allergy override');
select throws_ok($$insert into medication_orders(agency_id,individual_id,medication_name,status,created_by,discarded_by,discarded_at)
  values ('a9400000-0000-0000-0000-000000000001','e9400000-0000-0000-0000-000000000001','Amoxicillin','discarded','d9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001',now())$$,
  '42501', null, 'An order cannot be inserted already discarded');

-- ── Activation gate on a matching order ──
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000101', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A matching order cannot be activated without an override');
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000101', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now(),
    allergy_override_reason='  ', allergy_override_by='d9400000-0000-0000-0000-000000000001', allergy_override_at=now(), allergy_override_allergens='{Amoxicillin}' where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A blank override reason is refused');
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000101', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now(),
    allergy_override_reason='Prescriber confirmed', allergy_override_by='d9400000-0000-0000-0000-000000000002', allergy_override_at=now(), allergy_override_allergens='{Amoxicillin}' where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'An override cannot be recorded in another user''s name');
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000101', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now(),
    allergy_override_reason='Prescriber confirmed', allergy_override_by='d9400000-0000-0000-0000-000000000001', allergy_override_at=now() where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'An override must name the matched allergy');
select throws_ok($$update medication_orders set allergy_override_reason='sneaky' where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'Override fields cannot be written on a draft outside activation');
select lives_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000101', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now(),
    allergy_override_reason='Prescriber confirmed prior tolerance', allergy_override_by='d9400000-0000-0000-0000-000000000001', allergy_override_by_name='Nurse One', allergy_override_at=now(), allergy_override_allergens='{Amoxicillin}' where id='f9400000-0000-0000-0000-000000000001'$$,
  'A matching order activates with a recorded override reason');
select is((select allergy_override_reason from medication_orders where id='f9400000-0000-0000-0000-000000000001'),
  'Prescriber confirmed prior tolerance', 'The override reason is stored on the order');
select throws_ok($$update medication_orders set allergy_override_reason='rewritten' where id='f9400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'The override record cannot be rewritten afterwards');

-- ── Non-matching order: unchanged path ──
select lives_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000102', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f9400000-0000-0000-0000-000000000002'$$,
  'A non-matching order activates exactly as before (no override needed)');

-- ── Allergy recorded AFTER the draft still blocks activation ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update individual_profiles
   set profile = jsonb_set(profile, '{allergies}', profile->'allergies' || '[{"allergen":"Fluoroquinolones","reaction":"Tendon pain","status":"active"}]'::jsonb)
 where individual_id='e9400000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9400000-0000-0000-0000-000000000001"}',true);
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000103', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now() where id='f9400000-0000-0000-0000-000000000003'$$,
  '23514', null, 'An allergy recorded after the draft was written still blocks activation');

-- ── Discard a draft ──
select throws_ok($$update medication_orders set status='discarded', discarded_by='d9400000-0000-0000-0000-000000000002', discarded_at=now() where id='f9400000-0000-0000-0000-000000000004'$$,
  '23514', null, 'A discard cannot be recorded in another user''s name');
select throws_ok($$update medication_orders set status='discarded', discarded_by='d9400000-0000-0000-0000-000000000001', discarded_at=now(), medication_id='f9400000-0000-0000-0000-000000000104' where id='f9400000-0000-0000-0000-000000000004'$$,
  '23514', null, 'A discarded draft cannot link a MAR medication');
select lives_ok($$update medication_orders set status='discarded', discarded_by='d9400000-0000-0000-0000-000000000001', discarded_by_name='Nurse One', discarded_at=now(), discard_reason='Entered in error' where id='f9400000-0000-0000-0000-000000000004'$$,
  'The nurse discards a draft as themselves');
select throws_ok($$update medication_orders set status='active', medication_id='f9400000-0000-0000-0000-000000000104', activated_by='d9400000-0000-0000-0000-000000000001', activated_by_name='Nurse One', activated_at=now(),
    allergy_override_reason='x', allergy_override_by='d9400000-0000-0000-0000-000000000001', allergy_override_at=now(), allergy_override_allergens='{Amoxicillin}' where id='f9400000-0000-0000-0000-000000000004'$$,
  '23514', null, 'A discarded order can never be activated');
select throws_ok($$update medication_orders set discard_reason='rewritten' where id='f9400000-0000-0000-0000-000000000004'$$,
  '23514', null, 'The discard record cannot be rewritten');
select throws_ok($$update medication_orders set status='discarded', discarded_by='d9400000-0000-0000-0000-000000000001', discarded_at=now() where id='f9400000-0000-0000-0000-000000000002'$$,
  '23514', null, 'An ACTIVE order cannot be discarded (discontinue it instead)');
select throws_ok($$delete from medication_orders where id='f9400000-0000-0000-0000-000000000004'$$,
  '42501', null, 'Orders are still never hard-deleted');

select * from finish();
rollback;
