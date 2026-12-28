-- family_viewer_access.sql — pgTAP for Phase 8 family / guardian access
-- (migration 20261206220000_family_viewer_access.sql).
--
-- The acceptance core is the NEGATIVE set: a viewer reaching another
-- Individual, an unlisted section, or any write must fail closed — at the
-- data layer, whatever the UI shows. Assertions are effect-based where RLS
-- turns a forbidden write into a silent no-op.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(72);

-- ── Fixtures ─────────────────────────────────────────────────────────────
-- Agency A: Home A (Person One, Person Two) and Home B. Agency B: Home X
-- (Person X). Staff: HM Home A, HM Home B, PM, DSP Home A, administrator,
-- Agency B HM. Two not-yet-linked auth users become viewers.
insert into auth.users (id, email) values
  ('fa300000-0000-0000-0000-000000000001','fam-hm-a@example.com'),
  ('fa300000-0000-0000-0000-000000000002','fam-hm-b@example.com'),
  ('fa300000-0000-0000-0000-000000000003','fam-pm@example.com'),
  ('fa300000-0000-0000-0000-000000000004','fam-dsp@example.com'),
  ('fa300000-0000-0000-0000-000000000005','fam-admin@example.com'),
  ('fa300000-0000-0000-0000-000000000006','fam-viewer@example.com'),
  ('fa300000-0000-0000-0000-000000000007','fam-hm-x@example.com'),
  ('fa300000-0000-0000-0000-000000000008','fam-viewer-two@example.com')
on conflict (id) do nothing;

insert into public.agencies (id, name, agency_code, state_code, status) values
  ('fa000000-0000-0000-0000-00000000000a','Family Agency A','FAMVA-MO','MO','active'),
  ('fa000000-0000-0000-0000-00000000000b','Family Agency B','FAMVB-MO','MO','active')
on conflict (id) do nothing;

insert into public.programs (id, agency_id, name) values
  ('fa100000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','Program A'),
  ('fa100000-0000-0000-0000-000000000002','fa000000-0000-0000-0000-00000000000b','Program B')
on conflict (id) do nothing;

insert into public.sites (id, agency_id, program_id, name) values
  ('fa200000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','fa100000-0000-0000-0000-000000000001','Maple House'),
  ('fa200000-0000-0000-0000-000000000002','fa000000-0000-0000-0000-00000000000a','fa100000-0000-0000-0000-000000000001','Birch House'),
  ('fa200000-0000-0000-0000-000000000003','fa000000-0000-0000-0000-00000000000b','fa100000-0000-0000-0000-000000000002','Cedar House')
on conflict (id) do nothing;

update public.profiles set full_name = 'Home A Manager'
  where id = 'fa300000-0000-0000-0000-000000000001';

insert into public.memberships (agency_id, user_id, role, role_key, site_id) values
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000001','manager','house_manager','fa200000-0000-0000-0000-000000000001'),
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000002','manager','house_manager','fa200000-0000-0000-0000-000000000002'),
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000003','manager','program_manager',null),
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000004','dsp','dsp','fa200000-0000-0000-0000-000000000001'),
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000005','administrator','administrator',null),
  ('fa000000-0000-0000-0000-00000000000b','fa300000-0000-0000-0000-000000000007','manager','house_manager','fa200000-0000-0000-0000-000000000003')
on conflict do nothing;

insert into public.staff_assignments (agency_id, user_id, site_id, starts_on) values
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000001','fa200000-0000-0000-0000-000000000001','2020-01-01'),
  ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000002','fa200000-0000-0000-0000-000000000002','2020-01-01'),
  ('fa000000-0000-0000-0000-00000000000b','fa300000-0000-0000-0000-000000000007','fa200000-0000-0000-0000-000000000003','2020-01-01');

insert into public.individuals (id, agency_id, site_id, full_name, date_of_birth) values
  ('fa400000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','fa200000-0000-0000-0000-000000000001','Person One','1980-01-01'),
  ('fa400000-0000-0000-0000-000000000002','fa000000-0000-0000-0000-00000000000a','fa200000-0000-0000-0000-000000000001','Person Two','1981-02-02'),
  ('fa400000-0000-0000-0000-000000000003','fa000000-0000-0000-0000-00000000000b','fa200000-0000-0000-0000-000000000003','Person X','1982-03-03')
on conflict (id) do nothing;

insert into public.individual_profiles (agency_id, individual_id, profile) values
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001',
   '{"goesBy":"One","language":"English","dmhId":"SECRET-DMH","diagnosis":"SECRET-DX","medicaidStatus":"active",
     "allergies":[{"allergen":"Peanuts","reaction":"Hives","status":"active"},{"allergen":"Old","reaction":"","status":"resolved"}]}'::jsonb);

insert into public.isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
  ('fa500000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','2026','Cooking goals', current_date - 30, current_date + 300, 'approved'),
  ('fa500000-0000-0000-0000-000000000002','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','2026','Draft goals', current_date - 30, current_date + 300, 'draft'),
  ('fa500000-0000-0000-0000-000000000003','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000002','2026','Person Two goals', current_date - 30, current_date + 300, 'approved');
insert into public.isp_program_tasks (program_id, title, sort_order) values
  ('fa500000-0000-0000-0000-000000000001','Make breakfast', 1),
  ('fa500000-0000-0000-0000-000000000003','Person Two task', 1);

insert into public.appointments (agency_id, individual_id, starts_on, start_time, end_time, consultant, deleted_at) values
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001', current_date + 7, '09:00','10:00','Dr. Future', null),
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001', current_date - 7, '09:00','10:00','Dr. Past', null),
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001', current_date + 8, '09:00','10:00','Dr. Deleted', now()),
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000002', current_date + 7, '09:00','10:00','Dr. Other Person', null);

-- T613: an active order needs its script on file (every path, service writes included).
insert into public.chart_files (id, agency_id, individual_id, kind, name, storage_path) values
  ('fa700000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','prescription','activemed-script.pdf','fa/activemed-script.pdf');
insert into public.medication_orders (id, agency_id, individual_id, medication_name, dose, schedule, schedule_times, status, reason, prescription_file_id) values
  ('fa600000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','Activemed','1 tab','Twice daily','{08:00,21:00}','active','Blood pressure','fa700000-0000-0000-0000-000000000001'),
  ('fa600000-0000-0000-0000-000000000002','fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','Stoppedmed','1 tab','Nightly','{21:00}','discontinued','',null);
insert into public.medications (agency_id, individual_id, name, strength, kind, source_order_id) values
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','Activemed','10 mg','scheduled','fa600000-0000-0000-0000-000000000001'),
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','Stoppedmed','5 mg','scheduled','fa600000-0000-0000-0000-000000000002'),
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000002','Othermed','1 mg','scheduled',null);

-- Unlisted sections, seeded for Person One so a zero count is meaningful.
insert into public.ger_reports (agency_id, site_id, individual_id, event_date, event_type, severity, description) values
  ('fa000000-0000-0000-0000-00000000000a','fa200000-0000-0000-0000-000000000001','fa400000-0000-0000-0000-000000000001', current_date,'Fall','Low','Seeded event');
insert into public.personal_spending_entries (agency_id, site_id, individual_id, entry_date, kind, purpose, amount_cents, recorded_by) values
  ('fa000000-0000-0000-0000-00000000000a','fa200000-0000-0000-0000-000000000001','fa400000-0000-0000-0000-000000000001', current_date,'spend','Groceries', 1200,'fa300000-0000-0000-0000-000000000001');
insert into public.chart_files (agency_id, individual_id, kind, name, storage_path) values
  ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','other','plan.pdf','fa/plan.pdf');

-- ── Who may grant ──────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Guardian Person","relationshipKind":"legal_guardian","username":"guardian.one"}')$$,
  '42501', null, 'A DSP cannot give family access');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Guardian Person","relationshipKind":"legal_guardian","username":"guardian.one"}')$$,
  '42501', null, 'A house manager of another home cannot give family access');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Guardian Person","relationshipKind":"legal_guardian","username":"guardian.one"}')$$,
  '42501', null, 'A program manager cannot give family access (administrator / house manager only)');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000007"}',true);
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Guardian Person","relationshipKind":"legal_guardian","username":"guardian.one"}')$$,
  '42501', null, 'Another agency''s manager cannot give family access');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_config('testing.grant', public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Guardian Person","relationshipKind":"legal_guardian","username":"Guardian.One"}')::text, true)$$,
  'The home''s house manager gives family access');

-- ── Grant record + validation ────────────────────────────────────
select is((select count(*)::int from public.individual_relationships), 1,
  'The house manager reads the relationship record');
select is((select relationship_kind || '|' || username || '|' || granted_by::text
           from public.individual_relationships),
  'legal_guardian|guardian.one|fa300000-0000-0000-0000-000000000001',
  'The record stores relationship kind, the normalized sign-in name, and who granted it');
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000002',
  '{"personName":"Someone Else","relationshipKind":"parent","username":"guardian.one"}')$$,
  'P0001', 'That username is already used in this agency.', 'A live sign-in name cannot be reused');
select throws_ok($$insert into public.individual_relationships
  (agency_id, individual_id, person_name, relationship_kind, username)
  values ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001','Direct','parent','direct.insert')$$,
  '42501', null, 'Nobody writes relationship records directly — only through the audited functions');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from public.individual_relationships), 0, 'A DSP cannot read family access records');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from public.individual_relationships), 0, 'Another home''s house manager cannot read them');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000005"}',true);
select is(jsonb_array_length(public.viewer_access_list('fa400000-0000-0000-0000-000000000001')), 1,
  'The administrator lists family access from the chart');

-- ── Grant is audited ───────────────────────────────────────────────
reset role;
select ok(exists(select 1 from public.audit_events
  where action = 'viewer.access_granted' and actor_id = 'fa300000-0000-0000-0000-000000000001'
    and target_id = 'fa400000-0000-0000-0000-000000000001'
    and metadata->>'viewerName' = 'Guardian Person'
    and detail like 'Home A Manager gave Guardian Person (legal guardian) read-only family access to Person One%'),
  'Grant writes an audit event naming actor, Individual, viewer and time');

-- ── Token at issuance (F8 run 2: the link must carry the whole token) ──
select is(length(current_setting('testing.grant')::jsonb->>'token'), 64,
  'The issued activation token is 64 characters');
select ok(current_setting('testing.grant')::jsonb->>'token' ~ '^[0-9a-f]{64}$',
  'The issued activation token is lowercase hex');

-- ── Activation ──────────────────────────────────────────────────
select ok(not has_function_privilege('anon','public.viewer_activation_check(text)','EXECUTE'),
  'Anonymous callers cannot check activation links directly (only through the edge function)');
select ok(not has_function_privilege('authenticated','public.viewer_activation_check(text)','EXECUTE'),
  'Signed-in users cannot check activation links directly');
select ok(public.viewer_activation_check(current_setting('testing.grant')::jsonb->>'token'),
  'Opening a live link: the check says it can be used (and does not use it up)');
select ok(not has_function_privilege('authenticated','public.viewer_activation_claim(text,uuid)','EXECUTE'),
  'Signed-in users cannot claim activation links directly');
select ok(not has_function_privilege('anon','public.viewer_activation_finish(uuid,uuid,uuid,boolean)','EXECUTE'),
  'Anonymous callers cannot finish activation');
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(public.viewer_activation_claim(repeat('0', 64), 'fa900000-0000-0000-0000-000000000001'), null,
  'A made-up token claims nothing');
select is(public.viewer_activation_claim(current_setting('testing.grant')::jsonb->>'token',
  'fa900000-0000-0000-0000-000000000001')->>'email', 'guardian.one@famva-mo.complyrer.user',
  'The real token claims the reserved sign-in account');
select ok(public.viewer_activation_finish((current_setting('testing.grant')::jsonb->>'relationshipId')::uuid,
  'fa900000-0000-0000-0000-000000000001','fa300000-0000-0000-0000-000000000006', true),
  'Activation links the new account to the relationship');
select is(public.viewer_activation_claim(current_setting('testing.grant')::jsonb->>'token',
  'fa900000-0000-0000-0000-000000000002'), null, 'An activation link works once');
select ok(not public.viewer_activation_check(current_setting('testing.grant')::jsonb->>'token'),
  'Opening a used link: the check dead-ends it before any form (F8-3)');
select is((select home_agency_id::text || '|' || username || '|' || active::text from public.profiles
           where id = 'fa300000-0000-0000-0000-000000000006'),
  'fa000000-0000-0000-0000-00000000000a|guardian.one|true', 'The viewer account signs in with provider code + username');
select ok(exists(select 1 from public.audit_events where action = 'viewer.activated'
  and actor_id = 'fa300000-0000-0000-0000-000000000006'), 'Activation is audited');

-- ── The viewer's one read path: the agreed section set ─────────
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000006"}',true);
select set_config('testing.home', public.viewer_home()::text, true);
select is(current_setting('testing.home')::jsonb->'profile'->>'fullName', 'Person One',
  'The viewer sees their ONE Individual');
select is((select array_agg(k order by k) from jsonb_object_keys(current_setting('testing.home')::jsonb) k),
  array['agencyName','appointments','medications','profile','programs','viewer'],
  'The view carries only the v1 section set');
select ok(not (current_setting('testing.home')::jsonb->'profile' ?| array['dmhId','diagnosis','medicaidStatus','behaviorSupports']),
  'Identifiers and clinical detail outside the face-sheet subset are not returned');
select ok(position('SECRET' in current_setting('testing.home')) = 0, 'No unlisted profile value leaks into the view');
select is(current_setting('testing.home')::jsonb->'profile'->'allergies', '[{"allergen":"Peanuts","reaction":"Hives"}]'::jsonb,
  'Only active allergies are shown');
select is(jsonb_path_query_array(current_setting('testing.home')::jsonb, '$.programs[*].name'), '["Cooking goals"]'::jsonb,
  'Only approved ISP programs for this Individual are shown');
select is(current_setting('testing.home')::jsonb->'programs'->0->'goals', '["Make breakfast"]'::jsonb,
  'Each program lists its goals');
select is(jsonb_path_query_array(current_setting('testing.home')::jsonb, '$.appointments[*].provider'), '["Dr. Future"]'::jsonb,
  'Only upcoming, not-deleted appointments for this Individual are shown');
select is(jsonb_path_query_array(current_setting('testing.home')::jsonb, '$.medications[*].name'), '["Activemed"]'::jsonb,
  'The medication summary shows current medications only, for this Individual only');
select is(current_setting('testing.home')::jsonb->'medications'->0->'times', '["08:00", "21:00"]'::jsonb,
  'Each medicine shows its dose times beside the frequency (F8-2)');

-- ── Negative: no direct table reads, own Individual included ────
select is((select count(*)::int from public.individuals), 0, 'Viewer reads no individuals rows (own or other)');
select is((select count(*)::int from public.individual_profiles), 0, 'Viewer reads no profile rows directly');
select is((select count(*)::int from public.appointments), 0, 'Viewer reads no appointment rows directly');
select is((select count(*)::int from public.medications), 0, 'Viewer reads no medication rows directly');
select is((select count(*)::int from public.isp_programs), 0, 'Viewer reads no ISP rows directly');
select is((select count(*)::int from public.ger_reports), 0, 'Unlisted section: event reports (GERs) are unreadable');
select is((select count(*)::int from public.personal_spending_entries), 0, 'Unlisted section: personal funds detail is unreadable');
select is((select count(*)::int from public.chart_files), 0, 'Unlisted section: chart documents are unreadable');
select is((select count(*)::int from public.memberships), 0, 'Unlisted section: staff roles are unreadable');
select is((select count(*)::int from public.profiles), 1, 'Staff data: the viewer reads only its own profile row');
select is((select count(*)::int from public.audit_events), 0, 'The Activity log is unreadable');
select is((select count(*)::int from public.individual_relationships), 0, 'Even the viewer''s own grant record is unreadable');
select throws_ok($$select public.viewer_access_list('fa400000-0000-0000-0000-000000000002')$$,
  '42501', null, 'Viewer cannot list another Individual''s family access');

-- ── Negative: every write fails closed ─────────────────────────
select throws_ok($$insert into public.appointments (agency_id, individual_id, starts_on, start_time, end_time, consultant)
  values ('fa000000-0000-0000-0000-00000000000a','fa400000-0000-0000-0000-000000000001', current_date + 3, '09:00','10:00','Viewer write')$$,
  '42501', null, 'Viewer cannot add an appointment, even on their own Individual');
do $$ begin
  update public.individuals set full_name = 'Viewer write' where id = 'fa400000-0000-0000-0000-000000000001';
exception when insufficient_privilege then null; end $$;
select throws_ok($$insert into public.hr_time_off_requests (agency_id, staff_id, kind, starts_on, ends_on)
  values ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000006','pto', current_date, current_date)$$,
  '42501', null, 'Viewer cannot file a self-service time-off request (staff self-insert path)');
select throws_ok($$insert into public.hr_missed_punch_reports (agency_id, staff_id, work_date, claimed_in_at, reason)
  values ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000006', current_date, now(), 'x')$$,
  '42501', null, 'Viewer cannot file a missed-punch report (staff self-insert path)');
do $$ begin
  update public.profiles set full_name = 'Renamed by viewer' where id = 'fa300000-0000-0000-0000-000000000006';
exception when insufficient_privilege then null; end $$;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('care-plan-docs', 'viewer-upload.pdf')$$,
  '42501', null, 'Viewer cannot upload a file');
select throws_ok($$select public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Viewer Friend","relationshipKind":"family_member","username":"viewer.friend"}')$$,
  '42501', null, 'Viewer cannot grant access to anyone');
select throws_ok($$select public.viewer_access_revoke((current_setting('testing.grant')::jsonb->>'relationshipId')::uuid, '')$$,
  '42501', null, 'Viewer cannot change access records');

reset role;
select is((select full_name from public.individuals where id = 'fa400000-0000-0000-0000-000000000001'), 'Person One',
  'An update attempt by the viewer changes nothing on the chart');
select is((select full_name from public.profiles where id = 'fa300000-0000-0000-0000-000000000006'), 'Guardian Person',
  'The viewer cannot even rename its own profile');

-- ── Staff and viewer accounts never mix ─────────────────────────
select throws_ok($$insert into public.memberships (agency_id, user_id, role, role_key, site_id)
  values ('fa000000-0000-0000-0000-00000000000a','fa300000-0000-0000-0000-000000000006','dsp','dsp','fa200000-0000-0000-0000-000000000001')$$,
  '42501', 'A family access account cannot hold a staff role.', 'A viewer account can never be given a staff role');
select throws_ok($$update public.individual_relationships set viewer_user_id = 'fa300000-0000-0000-0000-000000000004'
  where id = (current_setting('testing.grant')::jsonb->>'relationshipId')::uuid$$,
  '42501', 'A staff account cannot be used for family access.', 'A staff account can never be linked as a viewer');

-- ── Relationship change and revoke are audited; revoke ends access
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.viewer_access_update((current_setting('testing.grant')::jsonb->>'relationshipId')::uuid,
  '{"relationshipKind":"parent"}')$$, 'The house manager records a relationship change');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.viewer_access_revoke((current_setting('testing.grant')::jsonb->>'relationshipId')::uuid, '')$$,
  '42501', null, 'Another home''s house manager cannot revoke');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.viewer_access_revoke((current_setting('testing.grant')::jsonb->>'relationshipId')::uuid, 'Guardianship ended')$$,
  'The house manager revokes access');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000006"}',true);
select is(public.viewer_home(), null, 'After revoke the viewer sees nothing');
reset role;
select is((select active from public.profiles where id = 'fa300000-0000-0000-0000-000000000006'), false,
  'Revoke switches the account off so it cannot sign in');
select is((select string_agg(action, ',' order by action) from public.audit_events
  where target_id = 'fa400000-0000-0000-0000-000000000001' and action in ('viewer.relationship_changed','viewer.access_revoked')
    and actor_id = 'fa300000-0000-0000-0000-000000000001'),
  'viewer.access_revoked,viewer.relationship_changed', 'Relationship change and revoke are audit-stamped with the actor');

-- ── The guard covers every table ───────────────────────────────────
select is((
  select coalesce(string_agg(c.relname::text, ', ' order by c.relname), '')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','p') and c.relrowsecurity and c.relname <> 'profiles'
    and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
      and p.policyname = 'viewer_account_guard' and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL')),
  '', 'Every RLS table carries the restrictive viewer guard (new tables: select private.apply_viewer_guard_all())');

-- ── Sibling kind; New link issues a fresh 64-char token, audited ───
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"fa300000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_config('testing.sibling', public.viewer_access_grant('fa400000-0000-0000-0000-000000000001',
  '{"personName":"Sibling Person","relationshipKind":"sibling","username":"sibling.one"}')::text, true)$$,
  'A sibling can be given family access');
select lives_ok($$select set_config('testing.renewed', public.viewer_access_renew(
  (current_setting('testing.sibling')::jsonb->>'relationshipId')::uuid)::text, true)$$,
  'New link issues a fresh link for a waiting grant');
reset role;
select is(length(current_setting('testing.renewed')::jsonb->>'token'), 64, 'The new link carries a 64-character token');
select ok(not public.viewer_activation_check(current_setting('testing.sibling')::jsonb->>'token')
  and public.viewer_activation_check(current_setting('testing.renewed')::jsonb->>'token'),
  'After New link the earlier link dead-ends and the new one opens');
select ok(exists(select 1 from public.audit_events where action = 'viewer.activation_renewed'
  and actor_id = 'fa300000-0000-0000-0000-000000000001'
  and detail like 'Home A Manager sent Sibling Person (sibling) a new family access activation link%'),
  'New link is audit-stamped with the actor and the sibling label');

select * from finish();
rollback;
