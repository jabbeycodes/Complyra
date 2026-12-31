-- ALLERGY <-> ACTIVE MEDICATION: hosted enforcement of the allergy side.
-- T94 stops an order being activated over a recorded allergy. These cases
-- prove the database also refuses to add an allergy that matches a medication
-- already on the MAR (unless the save confirms that medication), and that a
-- DSP, who cannot read orders, still learns which medications are off the MAR.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('ac100000-0000-0000-0000-000000000001','Conflict agency','ACF-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('bc100000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('cc100000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000001','bc100000-0000-0000-0000-000000000001','Home A'),
 ('cc100000-0000-0000-0000-000000000002','ac100000-0000-0000-0000-000000000001','bc100000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('dc100000-0000-0000-0000-000000000001','conflict-nurse@example.invalid'),
 ('dc100000-0000-0000-0000-000000000002','conflict-dsp@example.invalid');
update profiles set must_change_password=false where id::text like 'dc100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('ac100000-0000-0000-0000-000000000001','dc100000-0000-0000-0000-000000000001','nurse','nurse','cc100000-0000-0000-0000-000000000001'),
 ('ac100000-0000-0000-0000-000000000001','dc100000-0000-0000-0000-000000000002','dsp','dsp','cc100000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('ec100000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('ec100000-0000-0000-0000-000000000002','ac100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000002','Person B','1980-01-01');
insert into individual_profiles(agency_id,individual_id,profile) values
 ('ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','{"allergies":[]}');
-- On the MAR: one medication with no order. Off it: one whose order is still a draft.
insert into medication_orders(id,agency_id,individual_id,medication_name,dose,route,schedule,prescriber_name,created_by,created_by_name) values
 ('fc100000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Ibuprofen','200 mg','Oral','BID','Dr. Rao','dc100000-0000-0000-0000-000000000001','Nurse One');
insert into medications(id,agency_id,individual_id,name,source_order_id) values
 ('fc100000-0000-0000-0000-000000000101','ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Amoxicillin',null),
 ('fc100000-0000-0000-0000-000000000102','ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Ibuprofen','fc100000-0000-0000-0000-000000000001'),
 ('fc100000-0000-0000-0000-000000000103','ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','Amoxicillin',null);

create function pg_temp.set_allergies(p_list text, p_confirm text default null) returns void language sql as $$
  insert into public.individual_profiles(agency_id,individual_id,profile) values
   ('ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001',
    jsonb_build_object('allergies', p_list::jsonb)
      || case when p_confirm is null then '{}'::jsonb
              else jsonb_build_object('allergyConflictConfirmed', p_confirm::jsonb) end)
  on conflict (individual_id) do update set profile = excluded.profile;
$$;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dc100000-0000-0000-0000-000000000001"}',true);

-- ── The allergy side ──
select throws_like($$select pg_temp.set_allergies('[{"allergen":" AMOXICILLIN ","status":"active"}]')$$,
  '%Amoxicillin is an active medication%allergy to AMOXICILLIN%', 'An allergy matching a MAR medication is refused, naming both');
select is((select profile->'allergies' from individual_profiles where individual_id='ec100000-0000-0000-0000-000000000001'),
  '[]'::jsonb, 'The refusal saved nothing');
select throws_ok($$select pg_temp.set_allergies('[{"allergen":"Penicillin","status":"active"}]')$$,
  '23514', null, 'A same-class allergy is refused');
select throws_ok($$select pg_temp.set_allergies('[{"allergen":"Penicillin","status":"active"}]','["fc100000-0000-0000-0000-000000000102"]')$$,
  '23514', null, 'Confirming a different medication does not count');
select lives_ok($$select pg_temp.set_allergies('[{"allergen":"Latex","status":"active"},{"allergen":"Amoxicillin","status":"resolved"}]')$$,
  'Unrelated and resolved allergies save as before');
select throws_ok($$select pg_temp.set_allergies('[{"allergen":"Amoxicillin","status":"active"}]')$$,
  '23514', null, 'Making a resolved allergy active again is guarded');
select lives_ok($$select pg_temp.set_allergies('[{"allergen":"Ibuprofen","status":"active"}]')$$,
  'A medication that is not on the MAR does not block (its order is guarded at activation)');
select lives_ok($$select pg_temp.set_allergies('[{"allergen":"Amoxicillin","status":"active"}]','["fc100000-0000-0000-0000-000000000101"]')$$,
  'A save that confirms the named medication records the allergy');
select ok((select not (profile ? 'allergyConflictConfirmed') from individual_profiles where individual_id='ec100000-0000-0000-0000-000000000001'),
  'The confirmation is used once and never stored');
select lives_ok($$select pg_temp.set_allergies('[{"allergen":"amoxicillin","reaction":"Hives","status":"active"},{"allergen":"Latex","status":"active"}]')$$,
  'An allergy already on file does not ask again');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from audit_events where action='allergies.saved_over_medication'
    and actor_id='dc100000-0000-0000-0000-000000000001' and detail like '%Amoxicillin%'),
  1, 'The confirmed conflict is in the Activity log against the person who saved it');

-- ── The medication side: names ──
update individual_profiles set profile='{"allergies":[{"allergen":"Sulfa","status":"active"}]}'
 where individual_id='ec100000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dc100000-0000-0000-0000-000000000001"}',true);
select throws_like($$update medications set name='Bactrim DS' where id='fc100000-0000-0000-0000-000000000101'$$,
  '%Bactrim DS%Sulfa%', 'Renaming a MAR medication into an allergy is refused');
select lives_ok($$update medications set name='Cephalexin' where id='fc100000-0000-0000-0000-000000000101'$$,
  'An unrelated rename still works');
select lives_ok($$update medications set name='Bactrim DS' where id='fc100000-0000-0000-0000-000000000102'$$,
  'A medication whose order is not active is left to the activation gate');

-- ── What a DSP sees ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dc100000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from medication_orders), 0, 'A DSP still cannot read medication orders');
select results_eq($$select medication_id::text, on_mar from medication_mar_status('ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001') order by 1$$,
  $$values ('fc100000-0000-0000-0000-000000000101', true), ('fc100000-0000-0000-0000-000000000102', false)$$,
  'A DSP learns which medications are on the MAR');
select is((select count(*)::int from medication_mar_status('ac100000-0000-0000-0000-000000000001')), 2,
  'Asked for the whole agency, a DSP gets only the people they can read');
select is_empty($$select 1 from medication_mar_status('ac100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002')$$,
  'A person outside their access returns nothing');
reset role;
select ok(not has_function_privilege('anon','public.medication_mar_status(uuid,uuid)','execute'), 'Signed-out callers cannot ask');
select ok(exists (select 1 from pg_trigger where tgname='medication_orders_allergy_lock' and not tgisinternal),
  'Activation and allergy saves take turns per Individual');

select * from finish();
rollback;
