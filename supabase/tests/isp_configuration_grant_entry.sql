begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T134 (20261209100000_isp_configuration_grant_entry.sql): the per-person
-- isp.configure grant opens the chart's ISP data entry — list the PCSPs a
-- configuration builds from, start one, open a draft revision of a published
-- one — and nothing else. Never granted / granted / revoked, plus scope.
-- Parity with src/data/ispConfigurationGrantEntry.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a7d00000-0000-0000-0000-000000000001','T134 agency','T134-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7d00000-0000-0000-0000-000000000001','a7d00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7d00000-0000-0000-0000-000000000001','a7d00000-0000-0000-0000-000000000001','b7d00000-0000-0000-0000-000000000001','Home A'),
 ('c7d00000-0000-0000-0000-000000000002','a7d00000-0000-0000-0000-000000000001','b7d00000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7d00000-0000-0000-0000-000000000001','t134-admin@example.invalid'),
 ('d7d00000-0000-0000-0000-000000000002','t134-dsp@example.invalid'),
 ('d7d00000-0000-0000-0000-000000000003','t134-dsp-b@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7d00000-0000-0000-0000-000000000001'
 where id::text like 'd7d00000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7d00000-0000-0000-0000-000000000001','d7d00000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a7d00000-0000-0000-0000-000000000001','d7d00000-0000-0000-0000-000000000002','dsp','dsp','c7d00000-0000-0000-0000-000000000001'),
 ('a7d00000-0000-0000-0000-000000000001','d7d00000-0000-0000-0000-000000000003','dsp','dsp','c7d00000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7d00000-0000-0000-0000-000000000001','a7d00000-0000-0000-0000-000000000001','c7d00000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a7d00000-0000-0000-0000-000000000001','d7d00000-0000-0000-0000-000000000002','e7d00000-0000-0000-0000-000000000001','c7d00000-0000-0000-0000-000000000001');
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a7e00000-0000-0000-0000-000000000001','a7d00000-0000-0000-0000-000000000001','e7d00000-0000-0000-0000-000000000001','c7d00000-0000-0000-0000-000000000001','pcsp','pcsp-2026.pdf','fixture/t134.pdf','extracted'),
 ('a7e00000-0000-0000-0000-000000000002','a7d00000-0000-0000-0000-000000000001','e7d00000-0000-0000-0000-000000000001','c7d00000-0000-0000-0000-000000000001','pcsp','pcsp-bad.pdf','fixture/t134-bad.pdf','rejected');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a7f00000-0000-0000-0000-000000000001','a7d00000-0000-0000-0000-000000000001','a7e00000-0000-0000-0000-000000000001',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}');

set local role authenticated;

-- ------------------------------------------------------------ never granted
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')$$,
  'P0001','You do not have permission to edit ISP data.','Never granted: a DSP cannot list ISP data sources');
select throws_ok($$select open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000001')$$,
  'P0001','You do not have permission to edit ISP data.','Never granted: a DSP cannot start ISP data');

-- ------------------------------------------------------------------ granted
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_pipeline_permission_grant('d7d00000-0000-0000-0000-000000000002','isp.configure',true)$$,
  'Administrator grants the in-scope DSP Edit and publish ISP data');
select lives_ok($$select set_pipeline_permission_grant('d7d00000-0000-0000-0000-000000000003','isp.configure',true)$$,
  'Administrator grants an out-of-scope DSP the same permission');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000002"}',true);
select is((select jsonb_agg(s->>'state' order by s->>'file_name')::text
           from jsonb_array_elements(list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')) s),
  '["none"]','Granted: the PCSP shows with no configuration yet (the rejected upload is not offered)');
select lives_ok($$select open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000001')$$,
  'Granted: the DSP starts ISP data from the PCSP');
select is((select status || '/' || effective_on::text from isp_programs where source_upload_id='a7e00000-0000-0000-0000-000000000001'),
  'draft/2026-10-01','The start is a DRAFT configuration dated from the plan');
select is((select count(*)::int from audit_events where action='isp.configuration_opened'
           and actor_id='d7d00000-0000-0000-0000-000000000002'),1,'Starting is logged with the actor');
select is(open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000001'),
  (select id from isp_programs where source_upload_id='a7e00000-0000-0000-0000-000000000001' and status='draft'),
  'Opening again returns the same draft (no duplicate)');
select is((select s->>'state' from jsonb_array_elements(list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')) s),
  'draft','The source now shows a draft');
select lives_ok($$select save_isp_configuration_tasks(
    (select id from isp_programs where source_upload_id='a7e00000-0000-0000-0000-000000000001' and status='draft'),
    '[{"title":"Brush teeth","section":"outcome","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb)$$,
  'Granted: the DSP edits the draft tasks');
select lives_ok($$select publish_isp_configuration(
    (select id from isp_programs where source_upload_id='a7e00000-0000-0000-0000-000000000001' and status='draft'))$$,
  'Granted: the DSP publishes');
select is((select s->>'state' from jsonb_array_elements(list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')) s),
  'published','The source now shows the published configuration');
select lives_ok($$select open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000001')$$,
  'Granted: Edit on a published configuration opens a draft revision');
select is((select count(*)::int from isp_program_tasks t join isp_programs p on p.id = t.program_id
           where p.source_upload_id='a7e00000-0000-0000-0000-000000000001' and p.status='draft' and t.title='Brush teeth'),
  1,'The revision starts from the published tasks');
select throws_ok($$select open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000002')$$,
  'P0001','This PCSP was rejected. Upload a corrected plan to set up ISP data.','A rejected PCSP cannot start ISP data');

-- ------------------------------------------------------------ out of scope
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')$$,
  'P0001','Individual not found or outside your assigned access.','A grant does not reach charts outside the holder''s site scope');

-- ------------------------------------------------------------------ revoked
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select set_pipeline_permission_grant('d7d00000-0000-0000-0000-000000000002','isp.configure',false)$$,
  'Administrator revokes the grant');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7d00000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select list_isp_configuration_sources('e7d00000-0000-0000-0000-000000000001')$$,
  'P0001','You do not have permission to edit ISP data.','Revoked: the DSP can no longer list ISP data sources');
select throws_ok($$select open_isp_configuration_draft('a7e00000-0000-0000-0000-000000000001')$$,
  'P0001','You do not have permission to edit ISP data.','Revoked: the DSP can no longer open a draft');

select * from finish();
rollback;
