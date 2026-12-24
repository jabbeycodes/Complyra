-- BINDER-INTEGRITY (20261207090000). Proves, reading every row back:
--   * a binder upload, verification, return for correction, replacement
--     and obtained-date change each write one audit event naming the
--     actor, the staff member whose binder it is, and the document (by its
--     binder label, or its key when the label is not in the binder);
--   * an obtained date saved on a verified file persists on a fresh read
--     and keeps the file verified when a verifier sets it; a non-verifier's
--     change sends the file back to awaiting verification;
--   * a replacement file that does not touch the date keeps the date;
--   * the emergency contact stores an optional address, length-checked.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('b1e00000-0000-0000-0000-000000000001','Binder integrity agency','BINT1-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1e00000-0000-0000-0000-000000000002','b1e00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('b1e00000-0000-0000-0000-000000000003','b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000002','Home A');
insert into auth.users(id,email) values
 ('b1e00000-0000-0000-0000-000000000011','bint-worker@example.invalid'),
 ('b1e00000-0000-0000-0000-000000000012','bint-hr@example.invalid');
update profiles set must_change_password=false,
  home_agency_id='b1e00000-0000-0000-0000-000000000001',
  full_name='Test Worker' where id='b1e00000-0000-0000-0000-000000000011';
update profiles set must_change_password=false,
  home_agency_id='b1e00000-0000-0000-0000-000000000001',
  full_name='Test HR' where id='b1e00000-0000-0000-0000-000000000012';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000011','dsp','dsp','b1e00000-0000-0000-0000-000000000003'),
 ('b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000012','hr','hr',null);
insert into hr_binders(id,agency_id,staff_id,sections) values
 ('b1e00000-0000-0000-0000-000000000021','b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000011',
  '[{"key":"driver-file","title":"Driver file","items":[{"key":"mvr","label":"Motor vehicle record (MVR)","kind":"document","matchKeys":[],"withObtainedDate":true}]}]'::jsonb);

-- ---------------- 1. Upload (worker, own binder) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_binder_documents(id,agency_id,binder_id,staff_id,item_key,file_name,file_size,uploaded_by,uploaded_by_name)
    values ('b1e00000-0000-0000-0000-000000000031','b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000021',
            'b1e00000-0000-0000-0000-000000000011','mvr','mvr.pdf',1000,'b1e00000-0000-0000-0000-000000000011','Test Worker')$$,
  'A staff member uploads their MVR');
reset role;

select is((select count(*)::int from audit_events
           where action='binder.document_uploaded' and target_id='b1e00000-0000-0000-0000-000000000031'),
  1, 'The upload wrote one audit entry against the document');
select is((select actor_id::text from audit_events
           where action='binder.document_uploaded' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'b1e00000-0000-0000-0000-000000000011', 'The upload entry names the uploader as actor');
select is((select detail from audit_events
           where action='binder.document_uploaded' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'Test Worker uploaded Motor vehicle record (MVR) (mvr.pdf) to Test Worker''s binder.',
  'The upload entry names actor, document, and whose binder');
select is((select metadata->>'staff_id' from audit_events
           where action='binder.document_uploaded' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'b1e00000-0000-0000-0000-000000000011', 'The upload entry carries the subject staff id');

-- ---------------- 2. Verify (HR) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_binder_documents set status='verified', verified_by_name='Test HR'
    where id='b1e00000-0000-0000-0000-000000000031'$$,
  'HR verifies the MVR');
reset role;
select is((select count(*)::int from audit_events
           where action='binder.document_verified' and target_id='b1e00000-0000-0000-0000-000000000031'),
  1, 'The verification wrote one audit entry');
select is((select actor_id::text from audit_events
           where action='binder.document_verified' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'b1e00000-0000-0000-0000-000000000012', 'The verification entry names the verifier as actor');
select is((select detail from audit_events
           where action='binder.document_verified' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'Test HR verified Motor vehicle record (MVR) (mvr.pdf) in Test Worker''s binder.',
  'The verification entry names verifier, document, and whose binder');

-- ---------------- 3. Obtained date saved on the verified file (HR) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_binder_documents set obtained_on='2026-11-01' where id='b1e00000-0000-0000-0000-000000000031'$$,
  'HR saves the obtained date on the verified MVR');
reset role;
select is((select obtained_on::text from hr_binder_documents where id='b1e00000-0000-0000-0000-000000000031'),
  '2026-11-01', 'The obtained date reads back on a fresh select');
select is((select status from hr_binder_documents where id='b1e00000-0000-0000-0000-000000000031'),
  'verified', 'A verifier''s date correction keeps the file verified');
select is((select detail from audit_events
           where action='binder.document_date_changed' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'Test HR set the obtained date on Test Worker''s Motor vehicle record (MVR) (was not set). New date: Nov 01, 2026.',
  'The date change is audited with the old and new date');

-- ---------------- 4. Non-verifier changes the verified date ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_binder_documents set obtained_on='2026-11-02' where id='b1e00000-0000-0000-0000-000000000031'$$,
  'The staff member changes the date on their verified MVR');
reset role;
select is((select status from hr_binder_documents where id='b1e00000-0000-0000-0000-000000000031'),
  'on_file', 'A non-verifier''s date change sends the file back to awaiting verification');
select is((select verified_by from hr_binder_documents where id='b1e00000-0000-0000-0000-000000000031'),
  null, 'The verifier stamp is cleared with it');
select ok((select detail from audit_events
           where action='binder.document_date_changed' and target_id='b1e00000-0000-0000-0000-000000000031'
             and actor_id='b1e00000-0000-0000-0000-000000000011')
          like '%(was Nov 01, 2026). New date: Nov 02, 2026. The file is awaiting verification again.',
  'The reset is stated in the audit entry');

-- ---------------- 5. Return for correction (HR) ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000012"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_binder_documents set status='returned', return_note='Pull a current MVR'
    where id='b1e00000-0000-0000-0000-000000000031'$$,
  'HR returns the MVR for correction');
reset role;
select is((select detail from audit_events
           where action='binder.document_returned' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'Test HR returned Motor vehicle record (MVR) (mvr.pdf) to Test Worker for correction. Note: Pull a current MVR',
  'The return entry names HR, the document, the staff member, and the note');
select is((select actor_id::text from audit_events
           where action='binder.document_returned' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'b1e00000-0000-0000-0000-000000000012', 'The return entry names HR as actor');

-- ---------------- 6. Replacement file keeps the date ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_binder_documents set file_name='mvr-current.pdf', file_size=2000
    where id='b1e00000-0000-0000-0000-000000000031'$$,
  'The staff member replaces the returned MVR');
reset role;
select is((select detail from audit_events
           where action='binder.document_replaced' and target_id='b1e00000-0000-0000-0000-000000000031'),
  'Test Worker replaced the file for Motor vehicle record (MVR) (mvr-current.pdf) in Test Worker''s binder. Obtained Nov 02, 2026.',
  'The replacement is audited');
select is((select obtained_on::text from hr_binder_documents where id='b1e00000-0000-0000-0000-000000000031'),
  '2026-11-02', 'A replacement that does not touch the date keeps it');

-- ---------------- 7. Label fallback ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_binder_documents(id,agency_id,binder_id,staff_id,item_key,file_name,uploaded_by)
    values ('b1e00000-0000-0000-0000-000000000032','b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000021',
            'b1e00000-0000-0000-0000-000000000011','extra-form','extra.pdf','b1e00000-0000-0000-0000-000000000011')$$,
  'An upload for an item not in the binder snapshot still lands');
reset role;
select is((select detail from audit_events
           where action='binder.document_uploaded' and target_id='b1e00000-0000-0000-0000-000000000032'),
  'Test Worker uploaded extra-form (extra.pdf) to Test Worker''s binder.',
  'The audit entry falls back to the item key when no label is found');

-- ---------------- 8. Emergency contact address ----------------
select has_column('public', 'hr_emergency_contacts', 'address', 'Emergency contacts carry an address column');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"b1e00000-0000-0000-0000-000000000011"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_emergency_contacts(agency_id,staff_id,contact_name,relationship,phone,address,updated_by)
    values ('b1e00000-0000-0000-0000-000000000001','b1e00000-0000-0000-0000-000000000011','Test Contact','Sibling',
            '573-555-0101','12 Elm St, Columbia, MO 65201','b1e00000-0000-0000-0000-000000000011')$$,
  'A staff member saves an emergency contact with an address');
select throws_ok(
  $$update hr_emergency_contacts set address=repeat('x', 501)
    where staff_id='b1e00000-0000-0000-0000-000000000011'$$,
  '23514', null, 'An address over 500 characters is refused');
reset role;

select * from finish();
rollback;
