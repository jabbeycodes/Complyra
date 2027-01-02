begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T280 / D56 (20261216130000): voiding a course completion is HR/Admin-only,
-- a reason is required, a void never deletes (attribution kept, hours roll
-- back, the assignment reopens), and nobody voids their own completion —
-- HR and administrators included. Enforced in the RPC and again in the
-- frozen-row guard trigger on the void stamp itself.
--
-- One home: a House Manager, a DSP. Agency-wide: an administrator and two
-- HR seats.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a2800000-0000-0000-0000-000000000001','Void ruling agency','T280VOID-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b2800000-0000-0000-0000-000000000001','a2800000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c2800000-0000-0000-0000-000000000001','a2800000-0000-0000-0000-000000000001','b2800000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d2800000-0000-0000-0000-000000000001','t280-hm@example.invalid'),
 ('d2800000-0000-0000-0000-000000000002','t280-dsp@example.invalid'),
 ('d2800000-0000-0000-0000-000000000005','t280-admin@example.invalid'),
 ('d2800000-0000-0000-0000-000000000006','t280-hr1@example.invalid'),
 ('d2800000-0000-0000-0000-000000000007','t280-hr2@example.invalid');
update profiles set full_name='Test HM' where id='d2800000-0000-0000-0000-000000000001';
update profiles set full_name='Test DSP' where id='d2800000-0000-0000-0000-000000000002';
update profiles set full_name='Test Admin' where id='d2800000-0000-0000-0000-000000000005';
update profiles set full_name='Test HR One' where id='d2800000-0000-0000-0000-000000000006';
update profiles set full_name='Test HR Two' where id='d2800000-0000-0000-0000-000000000007';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000001','manager','house_manager','c2800000-0000-0000-0000-000000000001'),
 ('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000002','dsp','dsp','c2800000-0000-0000-0000-000000000001'),
 ('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000005','administrator','administrator',null),
 ('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000006','hr','hr',null),
 ('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000007','hr','hr',null);

-- The seat pin is the ruling, not the grant: even a House Manager whose
-- agency role is given training.manage_courses cannot void.
update agency_roles set permissions = permissions || '{"training.manage_courses":true}'::jsonb
 where agency_id='a2800000-0000-0000-0000-000000000001' and template_key='house_manager';

-- A published self-paced course (12 h), assigned to the DSP.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000005"}',true);
select lives_ok($$select public.save_training_course('a2800000-0000-0000-0000-000000000001', null, 'Medication basics', '', 'Medication', 12, 'self_paced')$$,
  'fixture: the administrator adds a self-paced course');
select lives_ok($$select public.set_training_course_status(id, 'published') from training_courses where agency_id='a2800000-0000-0000-0000-000000000001'$$,
  'fixture: the administrator publishes it');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into training_course_assignments(agency_id,course_id,user_id,assigned_by,assigned_by_name)
select 'a2800000-0000-0000-0000-000000000001', id, 'd2800000-0000-0000-0000-000000000002',
       'd2800000-0000-0000-0000-000000000005', 'Test Admin'
from training_courses where agency_id='a2800000-0000-0000-0000-000000000001';

-- Each of the DSP, the administrator and HR One completes it themselves.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics' and agency_id='a2800000-0000-0000-0000-000000000001'), 'd2800000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, 'I completed the whole course')$$,
  'fixture: the DSP records and attests their self-paced completion');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000005"}',true);
select lives_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics' and agency_id='a2800000-0000-0000-0000-000000000001'), 'd2800000-0000-0000-0000-000000000005', (now() at time zone 'America/Chicago')::date, 'I completed the whole course')$$,
  'fixture: the administrator records their own completion');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000006"}',true);
select lives_ok($$select public.record_training_course_completion((select id from training_courses where title='Medication basics' and agency_id='a2800000-0000-0000-0000-000000000001'), 'd2800000-0000-0000-0000-000000000006', (now() at time zone 'America/Chicago')::date, 'I completed the whole course')$$,
  'fixture: HR One records their own completion');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('t280.dsp_row', (select id::text from training_course_completions where user_id='d2800000-0000-0000-0000-000000000002'), true);
select set_config('t280.admin_row', (select id::text from training_course_completions where user_id='d2800000-0000-0000-0000-000000000005'), true);
select set_config('t280.hr1_row', (select id::text from training_course_completions where user_id='d2800000-0000-0000-0000-000000000006'), true);
select is((select total from private.training_hours_of('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000002')), 12::numeric,
  'fixture: the DSP has 12 hours from the completion');

-- ---------------- 1. HR/Admin-only ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.void_training_course_completion(current_setting('t280.dsp_row')::uuid, 'Completed the wrong module')$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'a DSP cannot void even the completion they recorded and attested');
select throws_ok($$select public.void_training_course_completion(current_setting('t280.admin_row')::uuid, 'Not theirs')$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'a DSP cannot void someone else''s completion');
select throws_ok($$update training_course_completions set voided_at = now(), voided_by = auth.uid(), void_reason = 'x' where id = current_setting('t280.dsp_row')::uuid$$,
  '42501', null, 'a DSP cannot stamp a void directly on the table');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.void_training_course_completion(current_setting('t280.dsp_row')::uuid, 'Wrong staff member')$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'a House Manager holding training.manage_courses still cannot void (the seat is pinned, not the grant)');

-- ---------------- 2. reason required ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000006"}',true);
select throws_ok($$select public.void_training_course_completion(current_setting('t280.dsp_row')::uuid, '   ')$$,
  'P0001','Write why this completion is being voided.',
  'HR cannot void with a blank reason');
select throws_ok($$select public.void_training_course_completion(current_setting('t280.dsp_row')::uuid, null)$$,
  'P0001','Write why this completion is being voided.',
  'HR cannot void with no reason');

-- ---------------- 4. nobody voids their own ----------------
select throws_ok($$select public.void_training_course_completion(current_setting('t280.hr1_row')::uuid, 'Mine, recorded twice')$$,
  'P0001','Nobody can void their own course completion — another HR or administrator seat must.',
  'HR cannot void their own completion');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.void_training_course_completion(current_setting('t280.admin_row')::uuid, 'Mine, recorded twice')$$,
  'P0001','Nobody can void their own course completion — another HR or administrator seat must.',
  'an administrator cannot void their own completion');
select lives_ok($$select public.void_training_course_completion(current_setting('t280.hr1_row')::uuid, 'Recorded for the wrong module')$$,
  'an administrator voids HR''s completion (not their own)');

-- ---------------- 3. HR voids; the record stays, hours roll back, assignment reopens ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2800000-0000-0000-0000-000000000006"}',true);
select lives_ok($$select public.void_training_course_completion(current_setting('t280.dsp_row')::uuid, 'Completed the wrong module')$$,
  'HR voids the DSP''s completion with a reason');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from training_course_completions where id = current_setting('t280.dsp_row')::uuid), 1,
  'the voided completion is kept, not deleted');
select results_eq(
  $$select voided_by, voided_at is not null, void_reason from training_course_completions where id = current_setting('t280.dsp_row')::uuid$$,
  $$values ('d2800000-0000-0000-0000-000000000006'::uuid, true, 'Completed the wrong module'::text)$$,
  'the voided record carries voided-by, voided-on and the reason');
select is((select total from private.training_hours_of('a2800000-0000-0000-0000-000000000001','d2800000-0000-0000-0000-000000000002')), 0::numeric,
  'the voided completion''s hours roll back');
select ok(
  exists (select 1 from training_course_assignments a
          where a.user_id='d2800000-0000-0000-0000-000000000002' and a.agency_id='a2800000-0000-0000-0000-000000000001')
  and not exists (select 1 from training_course_completions x
          where x.user_id='d2800000-0000-0000-0000-000000000002' and x.voided_at is null),
  'the assignment stands with no standing completion — it is open again');
select is((select count(*)::int from audit_events
            where agency_id='a2800000-0000-0000-0000-000000000001' and action='training.course_completion_voided'), 2,
  'both voids are in the Activity log');

-- ---------------- guard trigger: the stamp itself is checked ----------------
-- Even a privileged writer that bypasses the RPC cannot stamp a self-void or
-- a void by a non-HR/Admin seat.
select throws_ok($$update training_course_completions set voided_at = now(), voided_by = 'd2800000-0000-0000-0000-000000000005', void_reason = 'self' where id = current_setting('t280.admin_row')::uuid$$,
  'P0001','Nobody can void their own course completion — another HR or administrator seat must.',
  'guard: a void stamped by the staff member themselves is refused');
select throws_ok($$update training_course_completions set voided_at = now(), voided_by = 'd2800000-0000-0000-0000-000000000001', void_reason = 'not HR' where id = current_setting('t280.admin_row')::uuid$$,
  'P0001','Only HR or an administrator can void a course completion.',
  'guard: a void stamped by a non-HR/Admin seat is refused');
select throws_ok($$update training_course_completions set voided_at = now(), voided_by = 'd2800000-0000-0000-0000-000000000006', void_reason = '  ' where id = current_setting('t280.admin_row')::uuid$$,
  '23514', null,
  'guard: a void stamp with a blank reason is refused');

select * from finish();
rollback;
