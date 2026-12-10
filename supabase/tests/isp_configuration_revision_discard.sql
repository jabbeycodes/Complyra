begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T135 (20261209140000_isp_configuration_revision_discard.sql): a draft
-- revision begins at the first edit (start_isp_configuration_revision), the
-- source stays 'published' while a revision is open, staff keep binding to
-- the published version, and a draft can be discarded (terminal status +
-- who / when / why + audit) without touching the published version.
-- Parity with src/data/ispConfigurationRevision.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a8d00000-0000-0000-0000-000000000001','T135 agency','T135-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b8d00000-0000-0000-0000-000000000001','a8d00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c8d00000-0000-0000-0000-000000000001','a8d00000-0000-0000-0000-000000000001','b8d00000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d8d00000-0000-0000-0000-000000000001','t135-admin@example.invalid'),
 ('d8d00000-0000-0000-0000-000000000002','t135-dsp@example.invalid');
update profiles set must_change_password=false, home_agency_id='a8d00000-0000-0000-0000-000000000001'
 where id::text like 'd8d00000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a8d00000-0000-0000-0000-000000000001','d8d00000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a8d00000-0000-0000-0000-000000000001','d8d00000-0000-0000-0000-000000000002','dsp','dsp','c8d00000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e8d00000-0000-0000-0000-000000000001','a8d00000-0000-0000-0000-000000000001','c8d00000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a8d00000-0000-0000-0000-000000000001','d8d00000-0000-0000-0000-000000000002','e8d00000-0000-0000-0000-000000000001','c8d00000-0000-0000-0000-000000000001');
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a8e00000-0000-0000-0000-000000000001','a8d00000-0000-0000-0000-000000000001','e8d00000-0000-0000-0000-000000000001','c8d00000-0000-0000-0000-000000000001','pcsp','pcsp-2026.pdf','fixture/t135.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a8f00000-0000-0000-0000-000000000001','a8d00000-0000-0000-0000-000000000001','a8e00000-0000-0000-0000-000000000001',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}');

set local role authenticated;

-- ------------------------------------------------- a PUBLISHED configuration
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8d00000-0000-0000-0000-000000000001"}',true);
select lives_ok($t$ do $d$
  declare v uuid;
  begin
    v := open_isp_configuration_draft('a8e00000-0000-0000-0000-000000000001');
    perform save_isp_configuration_tasks(v,
      '[{"title":"Brush teeth","section":"outcome","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb);
    perform publish_isp_configuration(v);
  end $d$ $t$,
  'Fixture: the administrator starts, edits and publishes ISP data');
select is((select count(*)::int from isp_programs where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='approved'),
  1,'One published configuration');
reset role;
create temp table t135_published on commit drop as
  select id, name, effective_on, expires_on, approved_at, updated_at from isp_programs
  where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='approved';
grant select on t135_published to authenticated;
set local role authenticated;

-- ------------------------------------------- leg 1: revision at first edit
select throws_ok($$select start_isp_configuration_revision('a8e00000-0000-0000-0000-000000000001','', '2026-10-01','2027-09-30','[]'::jsonb)$$,
  'P0001','Give the configuration a name.','A refused first save is rolled back as one step');
select is((select count(*)::int from isp_programs where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='draft'),
  0,'…and leaves no draft revision behind');
select is((select count(*)::int from audit_events where action='isp.configuration_revision_started'),
  0,'…and no Activity entry');
select lives_ok($$select start_isp_configuration_revision('a8e00000-0000-0000-0000-000000000001','Revised ISP data','2026-10-01','2027-09-30',
    '[{"title":"Brush teeth twice","section":"outcome","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb)$$,
  'The first save starts the draft revision');
select is((select string_agg(t.title, ',') from isp_program_tasks t join isp_programs p on p.id = t.program_id
           where p.source_upload_id='a8e00000-0000-0000-0000-000000000001' and p.status='draft'),
  'Brush teeth twice','The first edit is applied to the new revision in the same step');
select is((select name from isp_programs where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='draft'),
  'Revised ISP data','The revision carries the edited name');
select is((select count(*)::int from audit_events where action='isp.configuration_revision_started'
           and actor_id='d8d00000-0000-0000-0000-000000000001'),1,'The revision start is logged with the actor');
select throws_ok($$select start_isp_configuration_revision('a8e00000-0000-0000-0000-000000000001','Again','2026-10-01','2027-09-30','[]'::jsonb)$$,
  'P0001','A draft revision is already in progress. Reload to continue it.','A second start never overwrites the open revision');

-- ------------------------------------------------- leg 2: still Published
select is((select s->>'state' from jsonb_array_elements(list_isp_configuration_sources('e8d00000-0000-0000-0000-000000000001')) s),
  'published','The source stays Published while a draft revision exists');
select is((select (s->>'revision_in_progress')::boolean from jsonb_array_elements(list_isp_configuration_sources('e8d00000-0000-0000-0000-000000000001')) s),
  true,'The revision is reported as a secondary state');

-- ------------------------------------- leg 3: staff bind to the published
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8d00000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from isp_programs where individual_id='e8d00000-0000-0000-0000-000000000001' and status='draft'),
  0,'Staff never see the draft revision');
select is((select id from isp_programs where individual_id='e8d00000-0000-0000-0000-000000000001' and status='approved'),
  (select id from t135_published),'Staff still read the published version');
select throws_ok($$select discard_isp_configuration_draft(
    (select id from isp_programs where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='approved'), 'Not mine')$$,
  'P0001','You do not have permission to edit ISP data.','Staff cannot discard');

-- --------------------------------------------------------- leg 4: discard
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8d00000-0000-0000-0000-000000000001"}',true);
reset role;
create temp table t135_draft on commit drop as
  select id from isp_programs where source_upload_id='a8e00000-0000-0000-0000-000000000001' and status='draft';
grant select on t135_draft to authenticated;
set local role authenticated;
select throws_ok($$select discard_isp_configuration_draft((select id from t135_draft), '   ')$$,
  'P0001','Give a reason for discarding this draft.','A reason is required');
select lives_ok($$select discard_isp_configuration_draft((select id from t135_draft), 'Opened by mistake')$$,
  'The editor discards the draft revision');
select is((select status || '/' || discard_reason || '/' || discarded_by::text || '/' || (discarded_at is not null)::text
           from isp_programs where id=(select id from t135_draft)),
  'discarded/Opened by mistake/d8d00000-0000-0000-0000-000000000001/true',
  'The discard is recorded on the row: terminal status, reason, who, when');
select is((select count(*)::int from audit_events where action='isp.configuration_discarded'
           and target_id=(select id from t135_draft) and detail like '%Opened by mistake%'),
  1,'The discard is in the Activity log with the reason');
select is((select row(p.id, p.name, p.effective_on, p.expires_on, p.approved_at, p.updated_at, p.status)::text
           from isp_programs p where p.id=(select id from t135_published)),
  (select row(id, name, effective_on, expires_on, approved_at, updated_at, 'approved'::text)::text from t135_published),
  'The published version is unchanged after the discard');
select is((select string_agg(t.title, ',') from isp_program_tasks t where t.program_id=(select id from t135_published)),
  'Brush teeth','The published tasks are unchanged');
select is((select (s->>'revision_in_progress')::boolean || '/' || (s->>'state') || '/' || (s->>'program_id')
           from jsonb_array_elements(list_isp_configuration_sources('e8d00000-0000-0000-0000-000000000001')) s),
  'false/published/' || (select id from t135_published)::text,
  'The discarded draft is gone from the workspace list');
select throws_ok($$select discard_isp_configuration_draft((select id from t135_draft), 'Again')$$,
  'P0001','Published ISP data is locked. Accepting a new item opens a draft revision.','A discarded draft is terminal');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8d00000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from isp_programs where individual_id='e8d00000-0000-0000-0000-000000000001' and status='discarded'),
  0,'Staff never see a discarded draft');

select * from finish();
rollback;
