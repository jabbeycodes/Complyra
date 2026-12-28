-- D63 (20261217230000_d63_readiness_exclusion_guard.sql; PR #481 review
-- item 1): a Not-applicable readiness exclusion in
-- individual_profiles.profile -> 'readinessExclusions' is enforced at the
-- data layer.
--   * a house manager or nurse — who may write the profile row for their own
--     Overview fields — is refused when the write adds, changes or clears an
--     exclusion (direct update and the PostgREST upsert path), while their
--     own profile saves still succeed;
--   * a PM / administrator is refused without a reason, with a too-short
--     reason, with an unknown or optional-consent key, or with a duplicate;
--   * a valid exclusion is stamped server-side (a forged recorded-by is
--     overwritten, and an unchanged exclusion keeps its stored stamp);
--   * every add and clear is in the Activity log with the actor and the
--     reason, and a client cannot forge those entries;
--   * a save that omits the key keeps the stored exclusions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(31);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a63d0000-0000-0000-0000-000000000001','Readiness agency','D63RDY-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b63d0000-0000-0000-0000-000000000001','a63d0000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c63d0000-0000-0000-0000-000000000001','a63d0000-0000-0000-0000-000000000001','b63d0000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d63d0000-0000-0000-0000-000000000001','d63-admin@example.invalid'),
 ('d63d0000-0000-0000-0000-000000000002','d63-pm@example.invalid'),
 ('d63d0000-0000-0000-0000-000000000003','d63-hm@example.invalid'),
 ('d63d0000-0000-0000-0000-000000000004','d63-nurse@example.invalid');
update profiles set must_change_password=false, home_agency_id='a63d0000-0000-0000-0000-000000000001'
 where id::text like 'd63d0000-%';
update profiles set full_name='Administrator One' where id='d63d0000-0000-0000-0000-000000000001';
update profiles set full_name='Program Manager One' where id='d63d0000-0000-0000-0000-000000000002';
update profiles set full_name='House Manager One' where id='d63d0000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a63d0000-0000-0000-0000-000000000001','d63d0000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a63d0000-0000-0000-0000-000000000001','d63d0000-0000-0000-0000-000000000002','manager','program_manager',null),
 ('a63d0000-0000-0000-0000-000000000001','d63d0000-0000-0000-0000-000000000003','manager','house_manager','c63d0000-0000-0000-0000-000000000001'),
 ('a63d0000-0000-0000-0000-000000000001','d63d0000-0000-0000-0000-000000000004','nurse','nurse','c63d0000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e63d0000-0000-0000-0000-000000000001','a63d0000-0000-0000-0000-000000000001','c63d0000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into individual_profiles(agency_id,individual_id,profile) values
 ('a63d0000-0000-0000-0000-000000000001','e63d0000-0000-0000-0000-000000000001',
  '{"legalName":"Person One","guardians":[],"diagnosis":"","readinessExclusions":[]}');

-- ── House manager ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d63d0000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
-- 1. Their own Overview field still saves.
select lives_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{guardians}', '[{"name":"Guardian A"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'A house manager still saves their contacts');
-- 2. Adding an exclusion (with a reason and a forged recorded-by) is refused.
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}',
    '[{"itemKey":"care-plan","reason":"Not served by this program","recordedBy":"d63d0000-0000-0000-0000-000000000002","recordedByName":"Program Manager One","recordedAt":"2026-12-01T00:00:00Z"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '42501', 'Only a PM or administrator can mark a required item not applicable.',
  'A house manager cannot mark an item N/A, even with a reason');
-- 3. Nor through the PostgREST upsert path.
select throws_ok($$insert into individual_profiles(agency_id,individual_id,profile) values
  ('a63d0000-0000-0000-0000-000000000001','e63d0000-0000-0000-0000-000000000001',
   '{"legalName":"Person One","guardians":[],"readinessExclusions":[{"itemKey":"rights-packet","reason":"Guardian holds rights"}]}')
  on conflict (individual_id) do update set profile = excluded.profile$$,
  '42501', 'Only a PM or administrator can mark a required item not applicable.',
  'nor through an upsert');

-- ── Nurse ──
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d63d0000-0000-0000-0000-000000000004"}',true);
set local role authenticated;
-- 4. Their own Overview field still saves.
select lives_ok($$update individual_profiles set profile = jsonb_set(profile, '{diagnosis}', '"Diabetes"')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'A nurse still saves a diagnosis');
-- 5.
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"health:flu_shot","reason":"Allergy on file"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '42501', 'Only a PM or administrator can mark a required item not applicable.',
  'A nurse cannot mark an item N/A');

-- ── Program manager ──
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d63d0000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
-- 6-10. Refusals.
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"care-plan","reason":"   "}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '23514', 'Give a reason for marking this not applicable (at least 5 characters).',
  'An N/A without a reason is refused at the data layer');
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"care-plan"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '23514', 'Give a reason for marking this not applicable (at least 5 characters).',
  'An N/A with no reason field is refused');
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"care-plan","reason":"n/a"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '23514', 'Give a reason for marking this not applicable (at least 5 characters).',
  'A too-short reason is refused');
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"health:made_up","reason":"Some long reason"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '22023', 'That is not a required readiness item.',
  'An unknown item key is refused');
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"consent:other","reason":"Some long reason"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '22023', 'That is not a required readiness item.',
  'An optional consent type is not in the required set');
-- 11.
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}',
    '[{"itemKey":"care-plan","reason":"Some long reason"},{"itemKey":"care-plan","reason":"Another reason"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '23505', 'This item is already marked not applicable.',
  'A duplicate exclusion is refused');
-- 12. A valid exclusion, with a forged stamp.
select lives_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}',
    '[{"itemKey":"health:flu_shot","reason":"  Physician-documented allergy ","recordedBy":"d63d0000-0000-0000-0000-000000000003","recordedByName":"Someone Else","recordedAt":"2020-01-01T00:00:00Z"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'A PM marks an item N/A with a reason');

reset role;
-- 13-16. Stamped by the server; the forged stamp is gone.
select is((select profile->'readinessExclusions'->0->>'recordedBy' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 'd63d0000-0000-0000-0000-000000000002',
  'recordedBy is the caller, not the value the client sent');
select is((select profile->'readinessExclusions'->0->>'recordedByName' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 'Program Manager One',
  'recordedByName comes from the caller''s profile');
select isnt((select profile->'readinessExclusions'->0->>'recordedAt' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), '2020-01-01T00:00:00Z',
  'recordedAt is the server time');
select is((select profile->'readinessExclusions'->0->>'reason' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 'Physician-documented allergy',
  'the reason is stored trimmed');
-- 17-18. Activity log.
select is((select count(*)::int from audit_events
  where agency_id='a63d0000-0000-0000-0000-000000000001' and action='readiness.exclusion_marked'
    and actor_id='d63d0000-0000-0000-0000-000000000002' and target_id='e63d0000-0000-0000-0000-000000000001'
    and metadata->>'item_key'='health:flu_shot' and metadata->>'reason'='Physician-documented allergy'), 1,
  'The N/A is in the Activity log with the actor and the reason');
select matches((select detail from audit_events where action='readiness.exclusion_marked'
    and agency_id='a63d0000-0000-0000-0000-000000000001'),
  '^Program Manager One marked Flu immunization not applicable for Person One''s chart readiness\. Reason: Physician-documented allergy$',
  'The Activity entry names the actor, the item, the Individual and the reason');
-- 19. Refusals left no Activity entries.
select is((select count(*)::int from audit_events
  where agency_id='a63d0000-0000-0000-0000-000000000001' and action like 'readiness.%'), 1,
  'Refused writes leave nothing in the Activity log');

-- ── House manager again: the stored exclusion rides along on their saves ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d63d0000-0000-0000-0000-000000000003"}',true);
set local role authenticated;
-- 20. Resending the unchanged exclusion (as the app does) with a forged stamp saves...
select lives_ok($$update individual_profiles
  set profile = jsonb_set(jsonb_set(profile, '{guardians}', '[{"name":"Guardian B"}]'),
    '{readinessExclusions}', '[{"itemKey":"health:flu_shot","reason":"Physician-documented allergy","recordedBy":"d63d0000-0000-0000-0000-000000000003","recordedByName":"House Manager One","recordedAt":"2020-01-01T00:00:00Z"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'A house manager''s save that carries the unchanged exclusion succeeds');
-- 21. A save that omits the key.
select lives_ok($$update individual_profiles
  set profile = (profile - 'readinessExclusions') || '{"guardians":[{"name":"Guardian C"}]}'
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'A house manager''s save that omits the exclusions succeeds');
-- 22. Clearing is refused.
select throws_ok($$update individual_profiles set profile = jsonb_set(profile, '{readinessExclusions}', '[]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '42501', 'Only a PM or administrator can mark a required item not applicable.',
  'A house manager cannot clear an N/A');
-- 23. Changing the reason is refused.
select throws_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"health:flu_shot","reason":"A different reason"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  '42501', 'Only a PM or administrator can mark a required item not applicable.',
  'A house manager cannot rewrite an N/A reason');
-- 24. Activity entries cannot be forged.
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type,target_id,detail)
  values ('a63d0000-0000-0000-0000-000000000001','d63d0000-0000-0000-0000-000000000003','readiness.exclusion_marked',
    'individual','e63d0000-0000-0000-0000-000000000001','forged')$$,
  '42501', null, 'A client cannot write a readiness Activity entry');

reset role;
-- 25-27. The stored exclusion and its PM stamp survived the house manager's saves.
select is((select jsonb_array_length(profile->'readinessExclusions') from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 1,
  'The exclusion is kept when a save omits it');
select is((select profile->'readinessExclusions'->0->>'recordedBy' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 'd63d0000-0000-0000-0000-000000000002',
  'An unchanged exclusion keeps its stored stamp');
select is((select profile->'guardians'->0->>'name' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001'), 'Guardian C',
  'The house manager''s own field saved');

-- ── Administrator ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d63d0000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
-- 28. Clear the flu shot and mark a required consent in one save.
select lives_ok($$update individual_profiles
  set profile = jsonb_set(profile, '{readinessExclusions}', '[{"itemKey":"consent:service","reason":"Guardian signs at the county office"}]')
  where individual_id='e63d0000-0000-0000-0000-000000000001'$$,
  'An administrator clears one N/A and marks a required consent N/A');
reset role;
-- 29-31.
select is((select count(*)::int from audit_events
  where agency_id='a63d0000-0000-0000-0000-000000000001' and action='readiness.exclusion_cleared'
    and actor_id='d63d0000-0000-0000-0000-000000000001'
    and metadata->>'item_key'='health:flu_shot' and metadata->>'previous_reason'='Physician-documented allergy'), 1,
  'Counting an item again is in the Activity log with the actor and the old reason');
select is((select count(*)::int from audit_events
  where agency_id='a63d0000-0000-0000-0000-000000000001' and action='readiness.exclusion_marked'
    and actor_id='d63d0000-0000-0000-0000-000000000001' and metadata->>'item_key'='consent:service'), 1,
  'The administrator''s consent N/A is logged');
select is((select profile->'readinessExclusions' from individual_profiles
  where individual_id='e63d0000-0000-0000-0000-000000000001')->0->>'recordedByName', 'Administrator One',
  'The new exclusion carries the administrator''s server stamp');

select * from finish();
rollback;
