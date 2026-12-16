begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(42);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T269 (20261214090000 + seed 20261214090100): the training course catalog
-- feeds private.training_hours_of() — the recorded hours.
-- D55 (20261214120000): recorded hours never gate. med_admin_cleared is TRUE
-- for these DSPs at every hours total (0, 12, 20); completions still record
-- and total exactly as before.
--
-- Home A: a House Manager, two DSPs, an RN. An administrator and HR seat
-- (agency-wide). Each DSP has one initialed 0 h line and both signatures:
-- under D41 the HOURS were the only thing short — the T269 state.
--
-- Every date is the America/Chicago date, never bare current_date (the CI
-- database runs UTC; after 18:00 Central the UTC date is a day ahead).
insert into agencies (id, name, agency_code, state_code, status) values
 ('a2690000-0000-0000-0000-000000000001','Course catalog agency','T269CAT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b2690000-0000-0000-0000-000000000001','a2690000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c2690000-0000-0000-0000-000000000001','a2690000-0000-0000-0000-000000000001','b2690000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d2690000-0000-0000-0000-000000000001','t269-hm@example.invalid'),
 ('d2690000-0000-0000-0000-000000000002','t269-dsp1@example.invalid'),
 ('d2690000-0000-0000-0000-000000000003','t269-dsp2@example.invalid'),
 ('d2690000-0000-0000-0000-000000000004','t269-rn@example.invalid'),
 ('d2690000-0000-0000-0000-000000000005','t269-admin@example.invalid'),
 ('d2690000-0000-0000-0000-000000000006','t269-hr@example.invalid');
update profiles set full_name='Hana HM' where id='d2690000-0000-0000-0000-000000000001';
update profiles set full_name='Dana Zero' where id='d2690000-0000-0000-0000-000000000002';
update profiles set full_name='Omar Other' where id='d2690000-0000-0000-0000-000000000003';
update profiles set full_name='Rita RN' where id='d2690000-0000-0000-0000-000000000004';
update profiles set full_name='Ada Admin' where id='d2690000-0000-0000-0000-000000000005';
update profiles set full_name='Hal HR' where id='d2690000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000001','manager','house_manager','c2690000-0000-0000-0000-000000000001'),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002','dsp','dsp','c2690000-0000-0000-0000-000000000001'),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000003','dsp','dsp','c2690000-0000-0000-0000-000000000001'),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000004','nurse','nurse','c2690000-0000-0000-0000-000000000001'),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000005','administrator','administrator',null),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000006','hr','hr',null);

insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('f2690000-0000-0000-0000-000000000001','a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002','chk-1-01','c2690000-0000-0000-0000-000000000001','checklist','pending'),
 ('f2690000-0000-0000-0000-000000000002','a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000003','chk-1-01','c2690000-0000-0000-0000-000000000001','checklist','pending');
insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name,hours_total,hours_with_hm,signoff_version) values
 ('a2690000-0000-0000-0000-000000000001','f2690000-0000-0000-0000-000000000001','DZ',(now() at time zone 'America/Chicago')::date - 3,'Hana HM',0,0,1),
 ('a2690000-0000-0000-0000-000000000001','f2690000-0000-0000-0000-000000000002','OO',(now() at time zone 'America/Chicago')::date - 3,'Hana HM',0,0,1);
insert into signature_events(document_type,document_id,field_name,kind,signer_user_id,document_hash,consent_version,agency_id) values
 ('training_checklist','staff:d2690000-0000-0000-0000-000000000002:c2690000-0000-0000-0000-000000000001',
  'line:f2690000-0000-0000-0000-000000000001:v1','initials','d2690000-0000-0000-0000-000000000002','hash-1','v2','a2690000-0000-0000-0000-000000000001'),
 ('training_checklist','staff:d2690000-0000-0000-0000-000000000003:c2690000-0000-0000-0000-000000000001',
  'line:f2690000-0000-0000-0000-000000000002:v1','initials','d2690000-0000-0000-0000-000000000003','hash-2','v2','a2690000-0000-0000-0000-000000000001');
insert into training_countersignatures(agency_id,user_id,site_id,staff_signature_name,staff_signed_at,hm_signature_name,hm_signed_at) values
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002','c2690000-0000-0000-0000-000000000001','Dana Zero',now(),'Hana HM',now()),
 ('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000003','c2690000-0000-0000-0000-000000000001','Omar Other',now(),'Hana HM',now());

-- ---------------- fixture + seed ----------------
select is((select total from private.training_hours_of('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002')), 0::numeric,
  'fixture: 0 training hours');
select is(private.med_admin_cleared('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002'), true,
  'D55: at 0 recorded hours, lines and signatures in place — the MAR gate is open');
select is((select (permissions ->> 'training.manage_courses')::boolean from agency_roles
            where agency_id='a2690000-0000-0000-0000-000000000001' and template_key='hr'), true,
  'seed: HR holds training.manage_courses');
select is((select (permissions ->> 'training.manage_courses')::boolean from agency_roles
            where agency_id='a2690000-0000-0000-0000-000000000001' and template_key='house_manager'), false,
  'seed: the House Manager does not manage the catalog');
select is((select (permissions ->> 'training.record_attendance')::boolean from agency_roles
            where agency_id='a2690000-0000-0000-0000-000000000001' and template_key='house_manager'), true,
  'seed: the House Manager records attendance');
select is((select (permissions ->> 'training.assign_courses')::boolean from agency_roles
            where agency_id='a2690000-0000-0000-0000-000000000001' and template_key='dsp'), false,
  'seed: a DSP cannot assign courses');

-- ---------------- catalog CRUD is a grant ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, 'HM course', '', 'General', 4, 'hm_led')$$,
  'P0001','You don''t have permission to manage the course catalog.',
  'a House Manager seat (no grant) cannot add a course');
select throws_ok($$insert into training_courses(agency_id,title,credit_hours,delivery_type,status,created_by)
                   values ('a2690000-0000-0000-0000-000000000001','Direct',4,'self_paced','published','d2690000-0000-0000-0000-000000000001')$$,
  '42501', null, 'no direct insert into training_courses');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000006"}',true);
select lives_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, 'Medication basics', 'Rights of administration', 'Medication', 12, 'self_paced')$$,
  'HR adds a self-paced course');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000005"}',true);
select lives_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, 'House orientation', 'With the House Manager', 'Orientation', 8, 'hm_led')$$,
  'the administrator adds an HM-led course');
select lives_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, 'Fire safety', '', 'Safety', 2, 'in_person')$$,
  'the administrator adds an in-person course');
select throws_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, ' medication BASICS ', '', 'General', 1, 'self_paced')$$,
  'P0001','A course with this title is already in the catalog.',
  'one live course per title');
select throws_ok($$select public.save_training_course('a2690000-0000-0000-0000-000000000001', null, 'Odd hours', '', 'General', 1.3, 'self_paced')$$,
  'P0001','Credit hours must be between 0.25 and 40, in quarter hours.',
  'credit hours in quarter hours');
-- Capture the draft's id while a catalog manager is the caller: under the
-- House Manager's RLS the draft is invisible, so an inline
-- (select id from training_courses ...) lookup in that seat returns NULL and
-- the publish check below would stop at "Course not found." before it ever
-- reached the grant check it is meant to prove.
select set_config('t269.med_basics_id', (select id::text from training_courses where title='Medication basics'), true);

-- Drafts are hidden from staff.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from training_courses), 0, 'a DSP does not see draft courses');

-- Publishing is a grant too.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.set_training_course_status(current_setting('t269.med_basics_id')::uuid, 'published')$$,
  'P0001','You don''t have permission to manage the course catalog.',
  'a seat without the grant cannot publish');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000005"}',true);
select lives_ok($$select public.set_training_course_status(id, 'published') from training_courses where agency_id='a2690000-0000-0000-0000-000000000001'$$,
  'the administrator publishes all three');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.set_training_course_status((select id from training_courses where title='Medication basics'), 'archived')$$,
  'P0001','You don''t have permission to manage the course catalog.',
  'a seat without the grant cannot archive a published course');

-- ---------------- assignment ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select public.assign_training_course((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', null)$$,
  'P0001','You don''t have permission to assign courses.',
  'a DSP cannot assign');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.assign_training_course((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date + 7)$$,
  'the House Manager assigns a published course');
select throws_ok($$select public.assign_training_course((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', null)$$,
  'P0001','This course is already assigned to this staff member.',
  'no duplicate assignment');

-- ---------------- completions accrue hours ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, 'I did it')$$,
  'P0001','A self-paced course is completed by the staff member themselves.',
  'nobody completes a self-paced course for someone else');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, '  ')$$,
  'P0001','Confirm you completed the whole course.',
  'a self-paced completion needs the staff member''s confirmation');
select lives_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, 'I completed the whole course myself.')$$,
  'the DSP completes the self-paced course');
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, 'Again')$$,
  'P0001','This course is already recorded as completed for this staff member.',
  'a completion is a record, not a toggle: no second one');
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='House orientation'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, null)$$,
  'P0001','Only the person who led the session can record attendance for this course.',
  'a DSP cannot record their own HM-led attendance');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='House orientation'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, null)$$,
  'P0001','Only a House Manager can record an HM-led course — the hours count as hours with the House Manager.',
  'an RN cannot record an HM-led course');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select results_eq($$select total, with_hm from private.training_hours_of('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002')$$,
  $$values (12::numeric, 0::numeric)$$,
  'the self-paced completion accrues 12 hours, none with the House Manager');
select is(private.med_admin_cleared('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002'), true,
  'D55: 12 recorded hours — still open');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.record_training_course_completion((select id from training_courses where title='House orientation'), 'd2690000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date - 1, null)$$,
  'the House Manager records attendance at the session they led');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select results_eq($$select total, with_hm from private.training_hours_of('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002')$$,
  $$values (20::numeric, 8::numeric)$$,
  'HM-led hours land in the House Manager subtotal: 20 total, 8 with the HM');
select is(private.med_admin_cleared('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002'), true,
  'D55: 20 recorded hours — open (hours never moved the verdict)');
select is(private.med_admin_cleared('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000003'), true,
  'D55: another DSP at 0 hours is open too');
select is((select trainer_user_id from training_course_completions where course_title='House orientation'),
  'd2690000-0000-0000-0000-000000000001'::uuid, 'the House Manager is recorded as the trainer');

-- ---------------- frozen records + voiding ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000002"}',true);
select throws_ok($$update training_course_completions set hours_credited = 40$$,
  '42501', null, 'no direct update of a completion');
select throws_ok($$select public.void_training_course_completion((select id from training_course_completions where course_title='House orientation'), 'Not mine')$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'a DSP cannot void a completion someone else recorded');
-- T280 / D56: voiding is HR/Admin-only — the DSP can no longer void even the
-- self-paced completion they recorded; HR voids it (full rules in
-- supabase/tests/training_course_void_hr_admin.sql).
select throws_ok($$select public.void_training_course_completion((select id from training_course_completions where course_title='Medication basics'), 'Completed the wrong module')$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'D56: the DSP cannot void their own completion');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000006"}',true);
select lives_ok($$select public.void_training_course_completion((select id from training_course_completions where course_title='Medication basics'), 'Completed the wrong module')$$,
  'HR voids the DSP''s completion with a reason');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select total from private.training_hours_of('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002')), 8::numeric,
  'voided hours no longer count; the record is kept');

-- ---------------- archived courses keep history ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000005"}',true);
select lives_ok($$select public.set_training_course_status((select id from training_courses where title='House orientation'), 'archived')$$,
  'the administrator archives the HM-led course');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2690000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.record_training_course_completion((select id from training_courses where title='House orientation'), 'd2690000-0000-0000-0000-000000000003', (now() at time zone 'America/Chicago')::date, null)$$,
  'P0001','This course is archived — it no longer takes new completions.',
  'an archived course takes no new completions');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select with_hm from private.training_hours_of('a2690000-0000-0000-0000-000000000001','d2690000-0000-0000-0000-000000000002')), 8::numeric,
  'hours earned on the archived course keep counting');

-- ---------------- Activity ----------------
select is((select count(*)::int from audit_events
            where agency_id='a2690000-0000-0000-0000-000000000001'
              and action in ('training.course_created','training.course_published','training.course_archived',
                             'training.course_assigned','training.course_completed','training.course_completion_voided')),
  3 + 3 + 1 + 1 + 2 + 1,
  'every catalog write is in the Activity log (3 created, 3 published, 1 archived, 1 assigned, 2 completed, 1 voided)');

select * from finish();
rollback;
