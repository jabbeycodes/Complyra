-- auditor_training_records_read: a current auditor holding audit.read reads the
-- agency's staff training records (the nine tables behind a staff training
-- profile) and nothing more: no writes, no other agency, and no other role
-- gains anything from holding audit.read.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7390000-0000-0000-0000-000000000001','Training audit agency','TRNAUD-MO','MO','active'),
 ('a7390000-0000-0000-0000-000000000002','Other agency','TRNOTH-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7390000-0000-0000-0000-000000000001','a7390000-0000-0000-0000-000000000001','Program'),
 ('b7390000-0000-0000-0000-000000000002','a7390000-0000-0000-0000-000000000002','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7390000-0000-0000-0000-000000000001','a7390000-0000-0000-0000-000000000001','b7390000-0000-0000-0000-000000000001','Home A'),
 ('c7390000-0000-0000-0000-000000000002','a7390000-0000-0000-0000-000000000002','b7390000-0000-0000-0000-000000000002','Home B');
insert into auth.users(id,email) values
 ('d7390000-0000-0000-0000-000000000001','ta-staff-a@example.invalid'),
 ('d7390000-0000-0000-0000-000000000002','ta-staff-b@example.invalid'),
 ('d7390000-0000-0000-0000-000000000003','ta-auditor@example.invalid'),
 ('d7390000-0000-0000-0000-000000000004','ta-auditor-ended@example.invalid'),
 ('d7390000-0000-0000-0000-000000000005','ta-pm@example.invalid'),
 ('d7390000-0000-0000-0000-000000000006','ta-other@example.invalid'),
 ('d7390000-0000-0000-0000-000000000007','ta-auditor-inactive@example.invalid');
update profiles set home_agency_id='a7390000-0000-0000-0000-000000000001', active=true, must_change_password=false
 where id::text like 'd7390000-%';
update profiles set home_agency_id='a7390000-0000-0000-0000-000000000002' where id='d7390000-0000-0000-0000-000000000006';
update profiles set active=false where id='d7390000-0000-0000-0000-000000000007';
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','dsp','dsp','c7390000-0000-0000-0000-000000000001',null),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','dsp','dsp','c7390000-0000-0000-0000-000000000001',null),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000003','auditor','auditor',null,current_date + 30),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000004','auditor','auditor',null,current_date - 3),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000005','manager','program_manager',null,null),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','dsp','dsp','c7390000-0000-0000-0000-000000000002',null),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000007','auditor','auditor',null,null);
select provision_agency_roles('a7390000-0000-0000-0000-000000000001');
select provision_agency_roles('a7390000-0000-0000-0000-000000000002');

-- One row per table for staff A and staff B, and for one person in the other agency.
insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('e7390000-0000-0000-0000-000000000001','a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','chk-1-01','c7390000-0000-0000-0000-000000000001','checklist','complete'),
 ('e7390000-0000-0000-0000-000000000002','a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','chk-1-01','c7390000-0000-0000-0000-000000000001','checklist','complete'),
 ('e7390000-0000-0000-0000-000000000006','a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','chk-1-01','c7390000-0000-0000-0000-000000000002','checklist','complete');
insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name) values
 ('a7390000-0000-0000-0000-000000000001','e7390000-0000-0000-0000-000000000001','ST','2026-10-01','Trainer'),
 ('a7390000-0000-0000-0000-000000000001','e7390000-0000-0000-0000-000000000002','ST','2026-10-01','Trainer'),
 ('a7390000-0000-0000-0000-000000000002','e7390000-0000-0000-0000-000000000006','ST','2026-10-01','Trainer');
-- Sessions first: a signed sheet refuses new ones.
insert into training_sessions(agency_id,user_id,site_id,session_date,hours,hours_with_hm,trainer_user_id,trainer_name,session_type,recorded_by) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001','2026-10-01',2,1,'d7390000-0000-0000-0000-000000000005','Trainer','shadowing','d7390000-0000-0000-0000-000000000005'),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','c7390000-0000-0000-0000-000000000001','2026-10-01',2,1,'d7390000-0000-0000-0000-000000000005','Trainer','shadowing','d7390000-0000-0000-0000-000000000005'),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','c7390000-0000-0000-0000-000000000002','2026-10-01',2,1,'d7390000-0000-0000-0000-000000000006','Trainer','shadowing','d7390000-0000-0000-0000-000000000006');
insert into training_countersignatures(agency_id,user_id,site_id,staff_signature_name,staff_signed_at,hm_signature_name,hm_signed_at) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001','Staff','2026-10-02 15:00+00','Manager','2026-10-03 15:00+00'),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','c7390000-0000-0000-0000-000000000001','Staff','2026-10-02 15:00+00','Manager','2026-10-03 15:00+00'),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','c7390000-0000-0000-0000-000000000002','Staff','2026-10-02 15:00+00','Manager','2026-10-03 15:00+00');
insert into training_sheet_returns(agency_id,user_id,site_id,reason,returned_by,returned_by_name) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001','Date missing','d7390000-0000-0000-0000-000000000005','Manager'),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','c7390000-0000-0000-0000-000000000001','Date missing','d7390000-0000-0000-0000-000000000005','Manager'),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','c7390000-0000-0000-0000-000000000002','Date missing','d7390000-0000-0000-0000-000000000005','Manager');
insert into training_sheet_records(agency_id,user_id,site_id,version,snapshot,content_hash,approved_by,approved_at) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001',1,'{}',repeat('a',64),'d7390000-0000-0000-0000-000000000005','2026-10-03 15:00+00'),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','c7390000-0000-0000-0000-000000000001',1,'{}',repeat('a',64),'d7390000-0000-0000-0000-000000000005','2026-10-03 15:00+00'),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','c7390000-0000-0000-0000-000000000002',1,'{}',repeat('a',64),'d7390000-0000-0000-0000-000000000005','2026-10-03 15:00+00');
insert into training_hours_waivers(agency_id,user_id,period_start,period_end,reason,waived_by,waived_by_name) values
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','2026-10-01','2026-10-31','Prior experience','d7390000-0000-0000-0000-000000000005','Manager'),
 ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','2026-10-01','2026-10-31','Prior experience','d7390000-0000-0000-0000-000000000005','Manager'),
 ('a7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','2026-10-01','2026-10-31','Prior experience','d7390000-0000-0000-0000-000000000005','Manager');
insert into training_courses(id,agency_id,title,credit_hours,delivery_type,status,created_by) values
 ('f7390000-0000-0000-0000-000000000001','a7390000-0000-0000-0000-000000000001','Safe lifting',1,'self_paced','published','d7390000-0000-0000-0000-000000000005'),
 ('f7390000-0000-0000-0000-000000000002','a7390000-0000-0000-0000-000000000002','Safe lifting',1,'self_paced','published','d7390000-0000-0000-0000-000000000006'),
 ('f7390000-0000-0000-0000-000000000003','a7390000-0000-0000-0000-000000000001','Unfinished course',1,'self_paced','draft','d7390000-0000-0000-0000-000000000005'),
 ('f7390000-0000-0000-0000-000000000004','a7390000-0000-0000-0000-000000000001','Fire drill',1,'in_person','published','d7390000-0000-0000-0000-000000000005');
insert into training_course_assignments(agency_id,course_id,user_id,assigned_by) values
 ('a7390000-0000-0000-0000-000000000001','f7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000005'),
 ('a7390000-0000-0000-0000-000000000001','f7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000005'),
 ('a7390000-0000-0000-0000-000000000002','f7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','d7390000-0000-0000-0000-000000000006');
insert into training_course_completions(agency_id,course_id,user_id,completed_on,course_title,delivery_type,hours_credited,recorded_by) values
 ('a7390000-0000-0000-0000-000000000001','f7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','2026-10-04','Safe lifting','self_paced',1,'d7390000-0000-0000-0000-000000000001'),
 ('a7390000-0000-0000-0000-000000000001','f7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000002','2026-10-04','Safe lifting','self_paced',1,'d7390000-0000-0000-0000-000000000002'),
 ('a7390000-0000-0000-0000-000000000002','f7390000-0000-0000-0000-000000000002','d7390000-0000-0000-0000-000000000006','2026-10-04','Safe lifting','self_paced',1,'d7390000-0000-0000-0000-000000000006');

-- Rows the current viewer can read, table by table.
prepare seen as
select 'training_countersignatures'::text as tbl, count(*)::int as n from training_countersignatures
union all select 'training_course_assignments'::text as tbl, count(*)::int as n from training_course_assignments
union all select 'training_course_completions'::text as tbl, count(*)::int as n from training_course_completions
union all select 'training_hours_waivers'::text as tbl, count(*)::int as n from training_hours_waivers
union all select 'training_requirements'::text as tbl, count(*)::int as n from training_requirements
union all select 'training_sessions'::text as tbl, count(*)::int as n from training_sessions
union all select 'training_sheet_records'::text as tbl, count(*)::int as n from training_sheet_records
union all select 'training_sheet_returns'::text as tbl, count(*)::int as n from training_sheet_returns
union all select 'training_signoffs'::text as tbl, count(*)::int as n from training_signoffs
order by 1;
prepare seen_elsewhere as select coalesce(sum(n),0)::int from (
select count(*) as n from training_countersignatures where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_course_assignments where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_course_completions where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_hours_waivers where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_requirements where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_sessions where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_sheet_records where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_sheet_returns where agency_id='a7390000-0000-0000-0000-000000000002'
union all select count(*) as n from training_signoffs where agency_id='a7390000-0000-0000-0000-000000000002') x;

set local role authenticated;

-- ---------------- current auditor: reads ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from training_requirements where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s checklist lines');
select is((select count(*)::int from training_signoffs where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s line sign-offs');
select is((select count(*)::int from training_countersignatures where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s sheet signatures');
select is((select count(*)::int from training_sessions where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s training sessions');
select is((select count(*)::int from training_sheet_returns where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s sheets sent back for correction');
select is((select count(*)::int from training_sheet_records where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s approved sheet records');
select is((select count(*)::int from training_hours_waivers where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s hours waivers');
select is((select count(*)::int from training_course_assignments where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s course assignments');
select is((select count(*)::int from training_course_completions where agency_id='a7390000-0000-0000-0000-000000000001'),2,
  'An auditor reads every staff member''s course completions');

-- ---------------- current auditor: refusals ----------------
select results_eq('seen_elsewhere','values (0)','An auditor reads no training record in another agency');
select is((select count(*)::int from training_courses where status='draft'),0,'An auditor sees no unpublished course');
select throws_ok($$insert into training_requirements(agency_id,user_id,topic_id,site_id,source)
  values ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','chk-1-02','c7390000-0000-0000-0000-000000000001','checklist')$$,
  '42501',null,'An auditor cannot add a checklist line');
select throws_ok($$insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name)
  values ('a7390000-0000-0000-0000-000000000001','e7390000-0000-0000-0000-000000000001','AU','2026-10-01','Auditor')$$,
  '42501',null,'An auditor cannot sign off a line');
select throws_ok($$insert into training_countersignatures(agency_id,user_id,site_id,hm_signature_name,hm_signed_at)
  values ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000005','c7390000-0000-0000-0000-000000000001','Auditor',now())$$,
  '42501',null,'An auditor cannot countersign a sheet');
select throws_ok($$insert into training_sessions(agency_id,user_id,site_id,session_date,hours,trainer_user_id,trainer_name,session_type,recorded_by)
  values ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000005','c7390000-0000-0000-0000-000000000001','2026-10-05',1,'d7390000-0000-0000-0000-000000000005','Trainer','shadowing','d7390000-0000-0000-0000-000000000003')$$,
  '42501',null,'An auditor cannot log a session for a staff member');
select throws_ok($$insert into training_sheet_records(agency_id,user_id,site_id,version,snapshot,content_hash,approved_by,approved_at)
  values ('a7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001',2,'{}',repeat('b',64),'d7390000-0000-0000-0000-000000000003','2026-10-03 15:00+00')$$,
  '42501',null,'An auditor cannot add an approved sheet record');
select throws_ok($$select return_training_sheet('d7390000-0000-0000-0000-000000000001','c7390000-0000-0000-0000-000000000001','No','{}')$$,
  'P0001','Only a House Manager, PM or administrator can return a training sheet.','An auditor cannot send a sheet back');
select throws_ok($$select waive_training_hours('d7390000-0000-0000-0000-000000000001','2026-11-01','2026-11-30','No')$$,
  'P0001','Only a House Manager or RN can waive a training-hours shortfall.','An auditor cannot waive training hours');
select throws_ok($$select assign_training_course('f7390000-0000-0000-0000-000000000001','d7390000-0000-0000-0000-000000000001',null)$$,
  'P0001','You don''t have permission to assign courses.','An auditor cannot assign a course');
select throws_ok($$select record_training_course_completion('f7390000-0000-0000-0000-000000000004','d7390000-0000-0000-0000-000000000001',current_date - 3,null)$$,
  'P0001','Only the person who led the session can record attendance for this course.','An auditor cannot record a completion');
-- Every row is readable here, so a change or removal that reached one would count it.
do $$
declare t text; n int; touched int := 0;
begin
  foreach t in array array['training_countersignatures','training_course_assignments','training_course_completions','training_hours_waivers','training_requirements','training_sessions','training_sheet_records','training_sheet_returns','training_signoffs'] loop
    begin
      execute format('update %I set id = gen_random_uuid()', t);
      get diagnostics n = row_count; touched := touched + n;
    exception when insufficient_privilege then null; end;
    begin
      execute format('delete from %I', t);
      get diagnostics n = row_count; touched := touched + n;
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('test.touched', touched::text, true);
end $$;
select is(current_setting('test.touched'),'0','An auditor changes and deletes no training record');

-- ---------------- ended and deactivated auditors ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000004"}',true);
select results_eq('seen',$$values ('training_countersignatures',0),('training_course_assignments',0),('training_course_completions',0),('training_hours_waivers',0),('training_requirements',0),('training_sessions',0),('training_sheet_records',0),('training_sheet_returns',0),('training_signoffs',0)$$,
  'An auditor whose access has ended reads no training records');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000007"}',true);
select results_eq('seen',$$values ('training_countersignatures',0),('training_course_assignments',0),('training_course_completions',0),('training_hours_waivers',0),('training_requirements',0),('training_sessions',0),('training_sheet_records',0),('training_sheet_returns',0),('training_signoffs',0)$$,
  'A deactivated auditor reads no training records');

-- ---------------- audit.read without the auditor role ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000005"}',true);
select ok((select private.has_permission('a7390000-0000-0000-0000-000000000001','audit.read')) and not (select private.reads_as_auditor('a7390000-0000-0000-0000-000000000001')),
  'A program manager holds audit.read and still does not read as an auditor');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000001"}',true);
select results_eq('seen',$$values ('training_countersignatures',1),('training_course_assignments',1),('training_course_completions',1),('training_hours_waivers',1),('training_requirements',1),('training_sessions',1),('training_sheet_records',1),('training_sheet_returns',1),('training_signoffs',1)$$,
  'A staff member reads only their own training records');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"audit.read":true}'::jsonb
 where agency_id='a7390000-0000-0000-0000-000000000001' and template_key='dsp';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000001"}',true);
select results_eq('seen',$$values ('training_countersignatures',1),('training_course_assignments',1),('training_course_completions',1),('training_hours_waivers',1),('training_requirements',1),('training_sessions',1),('training_sheet_records',1),('training_sheet_returns',1),('training_signoffs',1)$$,
  'Given audit.read, a staff member still reads only their own training records');

-- ---------------- auditor whose audit.read was removed ----------------
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"audit.read":false}'::jsonb
 where agency_id='a7390000-0000-0000-0000-000000000001' and template_key='auditor';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7390000-0000-0000-0000-000000000003"}',true);
select results_eq('seen',$$values ('training_countersignatures',0),('training_course_assignments',0),('training_course_completions',0),('training_hours_waivers',0),('training_requirements',0),('training_sessions',0),('training_sheet_records',0),('training_sheet_returns',0),('training_signoffs',0)$$,
  'An auditor without audit.read reads no training records');

select * from finish();
rollback;
