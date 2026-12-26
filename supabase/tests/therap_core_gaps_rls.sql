-- THERAP-CORE-GAPS-1 RLS: hosted enforcement for the batch-1 tables.
-- The PR-review agent asked for hosted RLS tests proving that direct
-- database writes cannot do what the API forbids: cross-user edits and
-- deletes, mutation of an approved event report, forged authorship, and
-- filing a report under the wrong home.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(87);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2700000-0000-0000-0000-000000000001','Gaps agency','GAPS-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b2700000-0000-0000-0000-000000000001','a2700000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c2700000-0000-0000-0000-000000000001','a2700000-0000-0000-0000-000000000001','b2700000-0000-0000-0000-000000000001','Home A'),
 ('c2700000-0000-0000-0000-000000000002','a2700000-0000-0000-0000-000000000001','b2700000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d2700000-0000-0000-0000-000000000001','gaps-dsp@example.invalid'),
 ('d2700000-0000-0000-0000-000000000002','gaps-dsp2@example.invalid'),
 ('d2700000-0000-0000-0000-000000000003','gaps-hm@example.invalid'),
 ('d2700000-0000-0000-0000-000000000004','gaps-nurse@example.invalid'),
 ('d2700000-0000-0000-0000-000000000005','gaps-auditor@example.invalid'),
 ('d2700000-0000-0000-0000-000000000006','gaps-pm@example.invalid');
update profiles set must_change_password=false where id::text like 'd2700000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000001','dsp','dsp','c2700000-0000-0000-0000-000000000001'),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000002','dsp','dsp','c2700000-0000-0000-0000-000000000001'),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000003','manager','house_manager','c2700000-0000-0000-0000-000000000001'),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000004','nurse','nurse',null),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000005','auditor','auditor',null),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000006','manager','program_manager',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e2700000-0000-0000-0000-000000000001','a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('e2700000-0000-0000-0000-000000000002','a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000002','Person B','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001'),
 ('a2700000-0000-0000-0000-000000000001','d2700000-0000-0000-0000-000000000002','e2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001');

-- ── GER: the author files a draft at their Individual's home ──
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id)
  values ('f2700000-0000-0000-0000-000000000001','a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','Fall','High','Slipped in the kitchen.','Dsp One','Dsp One','2026-10-26','d2700000-0000-0000-0000-000000000001')$$,
  'DSP author inserts their own draft GER');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,description,created_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000002','e2700000-0000-0000-0000-000000000001','2026-10-26','Fall','Low','Wrong home.','d2700000-0000-0000-0000-000000000001')$$,
  '23514', null, 'A GER cannot be filed under a home its Individual does not live at');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,description,created_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000002','e2700000-0000-0000-0000-000000000002','2026-10-26','Fall','Low','Other home person.','d2700000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A DSP cannot file a GER for an Individual at another home');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,description,created_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','Fall','Low','Forged author.','d2700000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A GER cannot be authored as someone else');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,description,status,created_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','c2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','Fall','Low','Pre-approved.','approved','d2700000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A GER cannot be inserted already approved');

-- ── GER: another DSP can neither edit nor delete the draft ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update ger_reports set description='Hacked' where id='f2700000-0000-0000-0000-000000000001'$$,
  'Cross-user update runs without error but must touch no row');
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001' and description='Hacked'),0,
  'Another DSP cannot edit the author''s draft');
select lives_ok($$delete from ger_reports where id='f2700000-0000-0000-0000-000000000001'$$,
  'Cross-user delete runs without error but must touch no row');
-- Reporter-only read (20261206120000): this second DSP is assigned to the
-- same Individual, so individual scope passes — only the tightened SELECT
-- policy can keep the house-mate's report out of their hands.
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001'),0,
  'A DSP cannot read a house-mate''s event report at the database layer');

-- ── GER: lifecycle — submit, review, approve, then the body locks ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001'),1,
  'The author still reads their own report after another DSP tried to delete it');
select lives_ok($$update ger_reports set description='Slipped on a wet kitchen floor.' where id='f2700000-0000-0000-0000-000000000001'$$,
  'The author edits their own draft');
select lives_ok($$update ger_reports set status='submitted' where id='f2700000-0000-0000-0000-000000000001'$$,
  'The author submits their draft');
-- An agency may grant review to a DSP: that person then reads what they review.
reset role;
update agency_roles set permissions = permissions || '{"ger.review": true}' where agency_id='a2700000-0000-0000-0000-000000000001' and template_key='dsp';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001'),1,
  'A DSP the agency lets review event reports can read them');
reset role;
update agency_roles set permissions = permissions || '{"ger.review": false}' where agency_id='a2700000-0000-0000-0000-000000000001' and template_key='dsp';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001'),1,
  'A house manager reads the house event report list');
select throws_ok($$update ger_reports set description='Rewritten by a manager' where id='f2700000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A submitted report''s body cannot be edited, even by a manager');
select throws_ok($$update ger_reports set status='approved', reviewed_by_user_id='d2700000-0000-0000-0000-000000000001', reviewed_at=now() where id='f2700000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A review cannot forge a different reviewer');
-- Audit C5 (20261201120000): a house manager no longer approves; a
-- program manager or higher does (founder rule 2026-09-25).
select throws_ok($$update ger_reports set status='approved', review_note='Reviewed.', reviewed_by_user_id='d2700000-0000-0000-0000-000000000003', reviewed_at=now() where id='f2700000-0000-0000-0000-000000000001'$$,
  '23514', null, 'A house manager cannot approve an event report');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000006"}',true);
select lives_ok($$update ger_reports set status='approved', review_note='Reviewed.', reviewed_by_user_id='d2700000-0000-0000-0000-000000000006', reviewed_at=now() where id='f2700000-0000-0000-0000-000000000001'$$,
  'A program manager approves as themselves');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000003"}',true);
select throws_ok($$update ger_reports set description='Changed after approval' where id='f2700000-0000-0000-0000-000000000001'$$,
  '23514', null, 'An approved report''s body is immutable at the database layer');
select throws_ok($$update ger_reports set review_note='Changed after approval' where id='f2700000-0000-0000-0000-000000000001'$$,
  '23514', null, 'An approved report''s review record is immutable');
select lives_ok($$update ger_reports set resolution_status='in_progress', assigned_manager_user_id='d2700000-0000-0000-0000-000000000003', resolution_due_on='2026-10-30' where id='f2700000-0000-0000-0000-000000000001'$$,
  'Follow-up on an approved report can still be worked');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000001"}',true);
select lives_ok($$delete from ger_reports where id='f2700000-0000-0000-0000-000000000001'$$,
  'Author delete of an approved report runs without error but must touch no row');
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001'),1,
  'An approved report cannot be deleted by its author');

-- ── Behavior entries: author-owned, manager override ──
select lives_ok($$insert into behavior_entries(id,agency_id,individual_id,occurred_on,behavior,intensity,recorded_by_user_id)
  values ('f2700000-0000-0000-0000-000000000002','a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','Verbal outbursts','Moderate','d2700000-0000-0000-0000-000000000001')$$,
  'DSP records a behavior entry');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update behavior_entries set behavior='Hacked' where id='f2700000-0000-0000-0000-000000000002'$$,
  'Cross-user behavior update runs without error but must touch no row');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002' and behavior='Hacked'),0,
  'Another DSP cannot edit a behavior entry');
select lives_ok($$delete from behavior_entries where id='f2700000-0000-0000-0000-000000000002'$$,
  'Cross-user behavior delete runs without error but must touch no row');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002'),1,
  'Another DSP cannot delete a behavior entry');
select throws_ok($$insert into behavior_entries(agency_id,individual_id,occurred_on,behavior,recorded_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','Forged','d2700000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A behavior entry cannot be recorded as someone else');

-- ── Health entries + nurse scope ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into health_track_entries(id,agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id)
values ('f2700000-0000-0000-0000-000000000003','a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000002','lab','2026-10-26','A1C','d2700000-0000-0000-0000-000000000003');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from health_track_entries where individual_id='e2700000-0000-0000-0000-000000000002'),1,
  'A nurse reads health entries agency-wide, across homes');
select throws_ok($$insert into health_track_entries(agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000002','lab','2026-10-26','Nurse entry','d2700000-0000-0000-0000-000000000004')$$,
  '42501', null, 'A nurse cannot add health entries at a home they are not assigned to');
select is((select count(*)::int from ger_reports where individual_id='e2700000-0000-0000-0000-000000000001'),1,
  'A nurse reads event reports agency-wide');

-- ── Nurse cross-home scope, behavior + health entries (clinical-integrity
--    fix): nurses keep agency-wide READ, but in-place UPDATE is limited to
--    the caller's own home scope like INSERT and DELETE. Cross-home changes
--    go through the correction RPCs below ──
select lives_ok($$update behavior_entries set outcome='De-escalated after nurse review' where id='f2700000-0000-0000-0000-000000000002'$$,
  'A nurse direct update of a behavior entry at another home runs but must touch no row');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002' and outcome='De-escalated after nurse review'),0,
  'A nurse can no longer overwrite a behavior entry at another home in place');
select lives_ok($$update health_track_entries set note='Reviewed by nurse' where id='f2700000-0000-0000-0000-000000000003'$$,
  'A nurse direct update of a health entry at another home runs but must touch no row');
select is((select count(*)::int from health_track_entries where id='f2700000-0000-0000-0000-000000000003' and note='Reviewed by nurse'),0,
  'A nurse can no longer overwrite a health entry at another home in place');
select throws_ok($$insert into behavior_entries(agency_id,individual_id,occurred_on,behavior,recorded_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000002','2026-10-26','Nurse entry','d2700000-0000-0000-0000-000000000004')$$,
  '42501', null, 'A nurse cannot add behavior entries at a home they are not assigned to');
select lives_ok($$delete from behavior_entries where id='f2700000-0000-0000-0000-000000000002'$$,
  'A nurse delete of a behavior entry at another home runs but must touch no row');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002'),1,
  'A nurse cannot delete a behavior entry at a home they are not assigned to');
-- T493 (20261220120000): hard DELETE is withdrawn from every caller —
-- removal is a void with a reason (void_health_track_entry).
select throws_ok($$delete from health_track_entries where id='f2700000-0000-0000-0000-000000000003'$$,
  '42501', null, 'A nurse cannot hard-delete a health entry (no caller can; removal is a void)');
select is((select count(*)::int from health_track_entries where id='f2700000-0000-0000-0000-000000000003'),1,
  'A nurse cannot delete a health entry at a home they are not assigned to');

-- ── The correction path: cross-home changes need a rationale, preserve the
--    original version, and land in an immutable history record ──
select throws_ok($$select public.correct_behavior_entry('f2700000-0000-0000-0000-000000000002','  ','2026-10-26','','Verbal outbursts','',null,'Moderate','','De-escalated after nurse review')$$,
  'P0001', null, 'A behavior correction without a rationale is rejected');
select lives_ok($$select public.correct_behavior_entry('f2700000-0000-0000-0000-000000000002','Outcome confirmed with the home team by phone.','2026-10-26','','Verbal outbursts','',null,'Moderate','','De-escalated after nurse review')$$,
  'A nurse corrects a behavior entry at another home through the correction path');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002' and outcome='De-escalated after nurse review'),1,
  'The correction applies the corrected values to the entry');
select is((select count(*)::int from behavior_entry_history where entry_id='f2700000-0000-0000-0000-000000000002'
  and behavior='Verbal outbursts' and outcome='' and is_correction
  and correction_rationale='Outcome confirmed with the home team by phone.'
  and replaced_by='d2700000-0000-0000-0000-000000000004'),1,
  'The correction preserves the original behavior version with its rationale and author');
select throws_ok($$select public.correct_health_track_entry('f2700000-0000-0000-0000-000000000003','','lab','2026-10-26','A1C','{}'::jsonb,false,'Reviewed by nurse')$$,
  'P0001', null, 'A health correction without a rationale is rejected');
select lives_ok($$select public.correct_health_track_entry('f2700000-0000-0000-0000-000000000003','Result verified against the lab portal.','lab','2026-10-26','A1C','{}'::jsonb,false,'Reviewed by nurse')$$,
  'A nurse corrects a health entry at another home through the correction path');
select is((select count(*)::int from health_track_entries where id='f2700000-0000-0000-0000-000000000003' and note='Reviewed by nurse'),1,
  'The correction applies the corrected values to the health entry');
select is((select count(*)::int from health_track_entry_history where entry_id='f2700000-0000-0000-0000-000000000003'
  and note='' and is_correction
  and correction_rationale='Result verified against the lab portal.'
  and replaced_by='d2700000-0000-0000-0000-000000000004'),1,
  'The correction preserves the original health version with its rationale and author');

-- ── History is immutable for callers: no rewrite, no delete, no forge ──
select throws_ok($$update behavior_entry_history set correction_rationale='Forged' where entry_id='f2700000-0000-0000-0000-000000000002'$$,
  '42501', null, 'A preserved version cannot be rewritten');
select is((select count(*)::int from behavior_entry_history where correction_rationale='Forged'),0,
  'No history row carries a forged rationale');
select throws_ok($$delete from behavior_entry_history where entry_id='f2700000-0000-0000-0000-000000000002'$$,
  '42501', null, 'A preserved version cannot be deleted');
select is((select count(*)::int from behavior_entry_history where entry_id='f2700000-0000-0000-0000-000000000002'),1,
  'The preserved behavior version is still there');
select throws_ok($$insert into behavior_entry_history(entry_id,agency_id,individual_id,occurred_on,occurred_at_time,behavior,antecedent,intensity,intervention_used,outcome,entry_created_at)
  values ('f2700000-0000-0000-0000-000000000002','a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','2026-10-26','','Forged','','Moderate','','',now())$$,
  '42501', null, 'A preserved version cannot be forged by a direct insert');

-- ── Same-home in-place editing is unchanged, and it preserves versions too ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000003"}',true);
select lives_ok($$update behavior_entries set outcome='Manager follow-up noted' where id='f2700000-0000-0000-0000-000000000002'$$,
  'A house manager still edits an entry at their own home in place');
select is((select count(*)::int from behavior_entries where id='f2700000-0000-0000-0000-000000000002' and outcome='Manager follow-up noted'),1,
  'The house manager in-place edit applies');
select is((select count(*)::int from behavior_entry_history where entry_id='f2700000-0000-0000-0000-000000000002'),2,
  'The in-place edit also preserves the version it replaced');
select is((select count(*)::int from behavior_entry_history where entry_id='f2700000-0000-0000-0000-000000000002'
  and not is_correction and correction_rationale is null and outcome='De-escalated after nurse review'),1,
  'A direct in-place edit is preserved without a correction rationale');

-- ── Behavior plans are manager-owned; auditors are read-only ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into behavior_plans(agency_id,individual_id,target_behaviors,created_by_user_id)
  values ('a2700000-0000-0000-0000-000000000001','e2700000-0000-0000-0000-000000000001','Outbursts','d2700000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A DSP cannot create a behavior plan');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d2700000-0000-0000-0000-000000000005"}',true);
select is((select count(*)::int from ger_reports),1,
  'An auditor reads event reports (see everything, read-only)');
select lives_ok($$update ger_reports set description='Auditor edit' where id='f2700000-0000-0000-0000-000000000001'$$,
  'Auditor update runs without error but must touch no row');
select is((select count(*)::int from ger_reports where id='f2700000-0000-0000-0000-000000000001' and description='Auditor edit'),0,
  'An auditor cannot change an event report');

-- ── PM permission backfill: the DPM merge must not strip the batch-1 keys ──
-- The DPM-merge migration (20260916060000) runs after the permission seed
-- and replaces the program_manager template/matrix rows with its frozen
-- 2026-09-16 pack, which predates the six batch-1 keys. The follow-on
-- backfill migration (20261027201000) must restore them at the template
-- level so every agency provisioned from the templates carries them.
reset role;

select is((select permissions->'ger.create' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries ger.create after the full chain');
select is((select permissions->'ger.review' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries ger.review after the full chain');
select is((select permissions->'ger.resolve' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries ger.resolve after the full chain');
select is((select permissions->'behavior.record' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries behavior.record after the full chain');
select is((select permissions->'behavior.plan' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries behavior.plan after the full chain');
select is((select permissions->'health.record' from public.role_templates where key='program_manager'),'true'::jsonb,
  'Program Manager template carries health.record after the full chain');

select is((select permissions->'ger.create' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries ger.create after the full chain');
select is((select permissions->'ger.review' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries ger.review after the full chain');
select is((select permissions->'ger.resolve' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries ger.resolve after the full chain');
select is((select permissions->'behavior.record' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries behavior.record after the full chain');
select is((select permissions->'behavior.plan' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries behavior.plan after the full chain');
select is((select permissions->'health.record' from public.role_permission_matrix where role_key='program_manager'),'true'::jsonb,
  'Program Manager permission matrix carries health.record after the full chain');

select is((select (permissions->>'ger.create')::boolean and not (permissions->>'ger.review')::boolean
    and (permissions->>'ger.resolve')::boolean and (permissions->>'behavior.record')::boolean
    and (permissions->>'behavior.plan')::boolean and (permissions->>'health.record')::boolean
    from public.role_templates where key='house_manager'), true,
  'House Manager template keeps its five batch-1 keys; ger.review is program manager and up (audit C5)');

-- Provisioning: a fresh agency copies the cured templates.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a2700000-0000-0000-0000-000000000099','Backfill agency','PMBK-MO','MO','active');
select public.provision_agency_roles('a2700000-0000-0000-0000-000000000099');

select is((select permissions->'ger.create' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries ger.create');
select is((select permissions->'ger.review' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries ger.review');
select is((select permissions->'ger.resolve' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries ger.resolve');
select is((select permissions->'behavior.record' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries behavior.record');
select is((select permissions->'behavior.plan' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries behavior.plan');
select is((select permissions->'health.record' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'),'true'::jsonb,
  'A newly provisioned agency''s Program Manager role carries health.record');

select is((select (permissions->>'ger.create')::boolean and not (permissions->>'ger.review')::boolean
    and (permissions->>'ger.resolve')::boolean and (permissions->>'behavior.record')::boolean
    and (permissions->>'behavior.plan')::boolean and (permissions->>'health.record')::boolean
    from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='house_manager'), true,
  'A newly provisioned agency''s House Manager role keeps its five keys; no ger.review (audit C5)');
select is((select (permissions->>'ger.create')::boolean and not (permissions->>'ger.review')::boolean
    and not (permissions->>'ger.resolve')::boolean and (permissions->>'behavior.record')::boolean
    and not (permissions->>'behavior.plan')::boolean and (permissions->>'health.record')::boolean
    from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='dsp'), true,
  'A newly provisioned agency''s DSP role carries the designed batch-1 values');
select is((select count(*)::int from public.agency_roles
    where agency_id='a2700000-0000-0000-0000-000000000099' and template_key in ('auditor','hr')
      and ((permissions->>'ger.create')::boolean or (permissions->>'ger.review')::boolean
        or (permissions->>'ger.resolve')::boolean or (permissions->>'behavior.record')::boolean
        or (permissions->>'behavior.plan')::boolean or (permissions->>'health.record')::boolean)), 0,
  'Auditor and HR roles hold none of the six batch-1 keys');

-- Guard: recreate the pre-fix state on this agency's rows, with one
-- explicit agency choice that must win, then re-apply the backfill's
-- agency_roles updates verbatim — absent keys are filled with the
-- canonical values, the explicit choice is left untouched.
update public.agency_roles
set permissions = permissions - 'ger.create' - 'ger.review' - 'ger.resolve'
  - 'behavior.record' - 'behavior.plan' - 'health.record'
where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager';
update public.agency_roles
set permissions = (permissions - 'ger.resolve') || '{"ger.review": true}'::jsonb
where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='dsp';

update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('ger.create', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', true), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'ger.create');
update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('ger.review', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', false), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'ger.review');
update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('ger.resolve', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', false), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'ger.resolve');
update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('behavior.record', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', true), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'behavior.record');
update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('behavior.plan', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', false), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'behavior.plan');
update public.agency_roles a
set permissions = a.permissions || jsonb_build_object('health.record', d.enabled)
from (values
  ('administrator', true),
  ('program_manager', true), ('house_manager', true), ('nurse', true),
  ('dsp', true), ('hr', false), ('auditor', false)
) as d(role_key, enabled)
where a.template_key = d.role_key and not (a.permissions ? 'health.record');

select is((select (permissions->>'ger.create')::boolean and (permissions->>'ger.review')::boolean
    and (permissions->>'ger.resolve')::boolean and (permissions->>'behavior.record')::boolean
    and (permissions->>'behavior.plan')::boolean and (permissions->>'health.record')::boolean
    from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='program_manager'), true,
  'Re-applying the backfill restores all six keys on a stripped Program Manager role row');
select is((select permissions->'ger.review' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='dsp'),'true'::jsonb,
  'An explicit agency choice (DSP ger.review enabled) survives the backfill');
select is((select permissions->'ger.resolve' from public.agency_roles where agency_id='a2700000-0000-0000-0000-000000000099' and template_key='dsp'),'false'::jsonb,
  'An absent key (DSP ger.resolve) is filled with its canonical value');

select * from finish();
rollback;
