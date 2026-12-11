begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- D49 (20261210150000_isp_manual_draft_discard.sql): a manually created draft
-- ISP program (no source PCSP) is discarded through
-- discard_isp_configuration_draft() with the same rules as a PCSP draft:
--   * a reason is required;
--   * only a draft is discardable — an approved program is refused;
--   * the discard touches only that row (no cascade without a PCSP);
--   * ONE isp.program_discarded Activity entry, worded for a manual draft,
--     and no isp.configuration_discarded entry;
--   * a caller without isp.configure is refused.
-- Parity with src/data/ispManualDraftDiscard.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('d4900000-0000-0000-0000-000000000001','D49 agency','D49-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('d4910000-0000-0000-0000-000000000001','d4900000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('d4920000-0000-0000-0000-000000000001','d4900000-0000-0000-0000-000000000001','d4910000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d4930000-0000-0000-0000-000000000001','d49-admin@example.invalid'),
 ('d4930000-0000-0000-0000-000000000002','d49-dsp@example.invalid');
update profiles set must_change_password=false, home_agency_id='d4900000-0000-0000-0000-000000000001'
 where id::text like 'd4930000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('d4900000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('d4900000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','dsp','dsp','d4920000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('d4940000-0000-0000-0000-000000000001','d4900000-0000-0000-0000-000000000001','d4920000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('d4900000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','d4940000-0000-0000-0000-000000000001','d4920000-0000-0000-0000-000000000001');
insert into isp_scoring_methods(id,agency_id,name,levels) values
 ('d4950000-0000-0000-0000-000000000001','d4900000-0000-0000-0000-000000000001','Yes / No',
  '[{"id":"d4951000-0000-0000-0000-000000000001","caption":"Yes","short_label":"Y","reportable":true,"sort_order":0},
    {"id":"d4951000-0000-0000-0000-000000000002","caption":"No","short_label":"N","reportable":true,"sort_order":1}]');
-- Two manual drafts and an approved manual program (Issue #80 card, no PCSP).
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,scoring_method_id,status) values
 ('d4960000-0000-0000-0000-000000000001','d4900000-0000-0000-0000-000000000001','d4940000-0000-0000-0000-000000000001','2026','Manual draft','2026-01-01','2026-12-31','d4950000-0000-0000-0000-000000000001','draft'),
 ('d4960000-0000-0000-0000-000000000002','d4900000-0000-0000-0000-000000000001','d4940000-0000-0000-0000-000000000001','2026','Another manual draft','2026-01-01','2026-12-31','d4950000-0000-0000-0000-000000000001','draft'),
 ('d4960000-0000-0000-0000-000000000003','d4900000-0000-0000-0000-000000000001','d4940000-0000-0000-0000-000000000001','2025','Approved program','2025-01-01','2025-12-31','d4950000-0000-0000-0000-000000000001','approved');
insert into isp_program_tasks(program_id,title,sort_order) values
 ('d4960000-0000-0000-0000-000000000001','Morning walk',0),
 ('d4960000-0000-0000-0000-000000000003','Evening routine',0);

set local role authenticated;

-- ------------------------------------------- a caller without isp.configure
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select discard_isp_configuration_draft('d4960000-0000-0000-0000-000000000001', 'Not mine')$$,
  'P0001','You do not have permission to edit ISP data.',
  'Staff without isp.configure cannot discard a manual draft');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000001"}',true);

-- -------------------------------------------------------- reason required
select throws_ok($$select discard_isp_configuration_draft('d4960000-0000-0000-0000-000000000001', '   ')$$,
  'P0001','Give a reason for discarding this draft.',
  'Discarding a manual draft without a reason is refused');
select is((select status from isp_programs where id='d4960000-0000-0000-0000-000000000001'),'draft',
  '…and it stays a draft');

-- --------------------------------------------- published is never deletable
select throws_ok($$select discard_isp_configuration_draft('d4960000-0000-0000-0000-000000000003', 'Trying anyway')$$,
  'P0001','Published ISP data is locked. Accepting a new item opens a draft revision.',
  'An approved program cannot be discarded');
select is((select status from isp_programs where id='d4960000-0000-0000-0000-000000000003'),'approved',
  '…and it stays approved');

-- -------------------------------------------------- discard with a reason
select lives_ok($$select discard_isp_configuration_draft('d4960000-0000-0000-0000-000000000001', '  Opened by mistake  ')$$,
  'The administrator discards the manual draft with a reason');
select is((select status from isp_programs where id='d4960000-0000-0000-0000-000000000001'),'discarded',
  'The manual draft is discarded');
select is((select discard_reason || '/' || discarded_by::text || '/' || (discarded_at is not null)::text
           from isp_programs where id='d4960000-0000-0000-0000-000000000001'),
  'Opened by mistake/d4930000-0000-0000-0000-000000000001/true','It records why, who and when');
select is((select status from isp_programs where id='d4960000-0000-0000-0000-000000000002'),'draft',
  'Another manual draft for the same Individual is untouched (no cascade without a PCSP)');
select is((select count(*)::int from audit_events where target_id='d4960000-0000-0000-0000-000000000001'
           and action in ('isp.program_discarded','isp.configuration_discarded')),
  1,'Exactly one Activity entry records the discard');
select is((select action from audit_events where target_id='d4960000-0000-0000-0000-000000000001'
           and action like 'isp.%discarded'),
  'isp.program_discarded','…and it is the program discard entry');
select is((select actor_id::text from audit_events where target_id='d4960000-0000-0000-0000-000000000001'
           and action='isp.program_discarded'),
  'd4930000-0000-0000-0000-000000000001','…with the actor');
select ok((select detail like '%discarded the draft ISP program "Manual draft" for Person A: Opened by mistake. It was never approved and has left the approval queue.'
           from audit_events where target_id='d4960000-0000-0000-0000-000000000001' and action='isp.program_discarded'),
  '…worded for a manual draft, with the reason');
select ok((select detail not like '%configuration%'
           from audit_events where target_id='d4960000-0000-0000-0000-000000000001' and action='isp.program_discarded'),
  '…and no ISP data configuration is mentioned');
select is((select (metadata->>'manual')::boolean from audit_events
           where target_id='d4960000-0000-0000-0000-000000000001' and action='isp.program_discarded'),
  true,'The entry is marked as a manual draft');

-- ------------------------------------------------------ terminal afterwards
select throws_ok($$select approve_isp_program('d4960000-0000-0000-0000-000000000001')$$,
  'P0001','This draft was discarded (Opened by mistake). A discarded draft cannot be approved.',
  'A discarded manual draft cannot be approved');
select throws_ok($$select discard_isp_configuration_draft('d4960000-0000-0000-0000-000000000001', 'Again')$$,
  'P0001','Published ISP data is locked. Accepting a new item opens a draft revision.',
  'A discarded manual draft cannot be discarded twice');

select * from finish();
rollback;
