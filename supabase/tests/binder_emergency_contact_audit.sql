-- BINDER-CONTACT-AUDIT (20261207120000). Proves, reading every row back:
--   * adding a binder emergency contact writes one audit event naming the
--     actor, the staff member whose binder it is, and the contact;
--   * an address change writes exactly one event, attributed to the editor,
--     with the old and new address in the detail and the metadata;
--   * a save that changes nothing (same values, blank vs missing alternate
--     phone) writes no event;
--   * a multi-field change is one event listing every changed field;
--   * removing the contact writes one event with what was removed.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('b2e00000-0000-0000-0000-000000000001','Contact audit agency','BCAU1-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b2e00000-0000-0000-0000-000000000002','b2e00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('b2e00000-0000-0000-0000-000000000003','b2e00000-0000-0000-0000-000000000001','b2e00000-0000-0000-0000-000000000002','Home A');
insert into auth.users(id,email) values
 ('b2e00000-0000-0000-0000-000000000011','bcau-worker@example.invalid'),
 ('b2e00000-0000-0000-0000-000000000012','bcau-hr@example.invalid');
update profiles set must_change_password=false,
  home_agency_id='b2e00000-0000-0000-0000-000000000001',
  full_name='Test Worker' where id='b2e00000-0000-0000-0000-000000000011';
update profiles set must_change_password=false,
  home_agency_id='b2e00000-0000-0000-0000-000000000001',
  full_name='Test HR' where id='b2e00000-0000-0000-0000-000000000012';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('b2e00000-0000-0000-0000-000000000001','b2e00000-0000-0000-0000-000000000011','dsp','dsp','b2e00000-0000-0000-0000-000000000003'),
 ('b2e00000-0000-0000-0000-000000000001','b2e00000-0000-0000-0000-000000000012','hr','hr',null);

select has_trigger('public', 'hr_emergency_contacts', 'hr_emergency_contacts_audit',
  'Emergency contacts carry the audit trigger');

-- ---------------- 1. Added (worker, own binder) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b2e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_emergency_contacts(id,agency_id,staff_id,contact_name,relationship,phone,address,updated_by)
    values ('b2e00000-0000-0000-0000-000000000041','b2e00000-0000-0000-0000-000000000001','b2e00000-0000-0000-0000-000000000011',
            'Test Contact','Sibling','573-555-0101','12 Elm St, Columbia, MO 65201','b2e00000-0000-0000-0000-000000000011')$$,
  'A staff member saves their emergency contact');
reset role;

select is((select count(*)::int from audit_events
           where action='binder.emergency_contact_added' and target_id='b2e00000-0000-0000-0000-000000000041'),
  1, 'Adding the contact wrote one audit entry against the contact');
select is((select actor_id::text from audit_events
           where action='binder.emergency_contact_added' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'b2e00000-0000-0000-0000-000000000011', 'The added entry names the staff member as actor');
select is((select detail from audit_events
           where action='binder.emergency_contact_added' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'Test Worker added the emergency contact in Test Worker''s binder: Test Contact (Sibling) · 573-555-0101 · 12 Elm St, Columbia, MO 65201.',
  'The added entry names actor, whose binder, and the contact');
select is((select metadata->>'staff_id' from audit_events
           where action='binder.emergency_contact_added' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'b2e00000-0000-0000-0000-000000000011', 'The added entry carries the subject staff id');
select is((select target_type from audit_events
           where action='binder.emergency_contact_added' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'hr_emergency_contact', 'The entry targets the emergency contact');

-- ---------------- 2. Address change (HR) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b2e00000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_emergency_contacts
       set contact_name='Test Contact', relationship='Sibling', phone='573-555-0101', alternate_phone=null,
           address='34 Oak Ave, Columbia, MO 65203', updated_by='b2e00000-0000-0000-0000-000000000012'
     where id='b2e00000-0000-0000-0000-000000000041'$$,
  'HR changes the contact''s address (full-row save, as the binder form sends it)');
reset role;

select is((select count(*)::int from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  1, 'The address change wrote exactly one audit entry');
select is((select actor_id::text from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'b2e00000-0000-0000-0000-000000000012', 'The change entry names HR as actor');
select is((select detail from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'Test HR changed the emergency contact in Test Worker''s binder: address from "12 Elm St, Columbia, MO 65201" to "34 Oak Ave, Columbia, MO 65203".',
  'The change entry states the old and new address and nothing else');
select is((select metadata->'changes'->'address'->>'from' from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  '12 Elm St, Columbia, MO 65201', 'Metadata carries the old address');
select is((select metadata->'changes'->'address'->>'to' from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  '34 Oak Ave, Columbia, MO 65203', 'Metadata carries the new address');
select is((select metadata->'changed_fields' from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'),
  '["address"]'::jsonb, 'Only the address is listed as changed');

-- ---------------- 3. No-op saves ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b2e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_emergency_contacts
       set contact_name='Test Contact', relationship='Sibling', phone='573-555-0101',
           address='34 Oak Ave, Columbia, MO 65203', updated_by='b2e00000-0000-0000-0000-000000000011'
     where id='b2e00000-0000-0000-0000-000000000041'$$,
  'The staff member re-saves the contact unchanged');
select lives_ok(
  $$update hr_emergency_contacts set alternate_phone='' where id='b2e00000-0000-0000-0000-000000000041'$$,
  'A blank alternate phone replaces a missing one');
reset role;
select is((select count(*)::int from audit_events where target_id='b2e00000-0000-0000-0000-000000000041'),
  2, 'Saves that change nothing write no audit entry');

-- ---------------- 4. Several fields at once ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b2e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_emergency_contacts set relationship='Parent', phone='573-555-0199', alternate_phone='573-555-0102'
     where id='b2e00000-0000-0000-0000-000000000041'$$,
  'The staff member changes relationship, phone and alternate phone');
reset role;
select is((select count(*)::int from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'
             and actor_id='b2e00000-0000-0000-0000-000000000011'),
  1, 'A multi-field save is one audit entry');
select is((select detail from audit_events
           where action='binder.emergency_contact_updated' and target_id='b2e00000-0000-0000-0000-000000000041'
             and actor_id='b2e00000-0000-0000-0000-000000000011'),
  'Test Worker changed the emergency contact in Test Worker''s binder: relationship from "Sibling" to "Parent"; phone from "573-555-0101" to "573-555-0199"; alternate phone from not set to "573-555-0102".',
  'Every changed field is listed with its old and new value');

-- ---------------- 5. Removed (HR) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b2e00000-0000-0000-0000-000000000012"}',true);
-- The app has no delete path and members hold no DELETE grant, so the row is
-- removed as the database owner with HR's session: the trigger must still
-- attribute it.
select lives_ok(
  $$delete from hr_emergency_contacts where id='b2e00000-0000-0000-0000-000000000041'$$,
  'The emergency contact is removed');
select is((select actor_id::text from audit_events
           where action='binder.emergency_contact_removed' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'b2e00000-0000-0000-0000-000000000012', 'The removal entry names HR as actor');
select is((select detail from audit_events
           where action='binder.emergency_contact_removed' and target_id='b2e00000-0000-0000-0000-000000000041'),
  'Test HR removed the emergency contact from Test Worker''s binder (was Test Contact (Parent) · 573-555-0199 · 573-555-0102 · 34 Oak Ave, Columbia, MO 65203).',
  'The removal entry records what was removed');
select is((select count(*)::int from audit_events where target_id='b2e00000-0000-0000-0000-000000000041'),
  4, 'Added, address change, multi-field change, removal: four entries in all');

select * from finish();
rollback;
