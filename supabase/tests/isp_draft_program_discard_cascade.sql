begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(42);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T146 / F-ISP-1 + T151 / F-ISP-6 (20261209170000_isp_draft_program_discard_cascade.sql):
--   * discarding a configuration draft cascades to every draft program from
--     the same PCSP (same reason / actor / time, an Activity entry per program)
--     and takes it out of the approval queue;
--   * approving a discarded, or orphaned, program is refused at the data
--     layer: by the RPC, and by the table trigger for a stale direct UPDATE;
--   * the Issue #80 task editor logs every removed / added / edited task;
--   * a live draft program still approves normally.
-- Parity with src/data/ispDraftProgramCascade.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a9d00000-0000-0000-0000-000000000001','T146 agency','T146-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9d00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c9d00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','b9d00000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d9d00000-0000-0000-0000-000000000001','t146-admin@example.invalid'),
 ('d9d00000-0000-0000-0000-000000000002','t146-dsp@example.invalid');
update profiles set must_change_password=false, home_agency_id='a9d00000-0000-0000-0000-000000000001'
 where id::text like 'd9d00000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9d00000-0000-0000-0000-000000000001','d9d00000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a9d00000-0000-0000-0000-000000000001','d9d00000-0000-0000-0000-000000000002','dsp','dsp','c9d00000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9d00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','c9d00000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a9d00000-0000-0000-0000-000000000001','d9d00000-0000-0000-0000-000000000002','e9d00000-0000-0000-0000-000000000001','c9d00000-0000-0000-0000-000000000001');
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('a9e00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','e9d00000-0000-0000-0000-000000000001','c9d00000-0000-0000-0000-000000000001','pcsp','pcsp-2026.pdf','fixture/t146.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('a9f00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','a9e00000-0000-0000-0000-000000000001',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}');
insert into isp_scoring_methods(id,agency_id,name,levels) values
 ('a9a00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','Yes / No',
  '[{"id":"a9a10000-0000-0000-0000-000000000001","caption":"Yes","short_label":"Y","reportable":true,"sort_order":0},
    {"id":"a9a10000-0000-0000-0000-000000000002","caption":"No","short_label":"N","reportable":true,"sort_order":1}]');

-- A legacy orphan, as it can already exist in data: a second draft program
-- from the same PCSP, created BEFORE a sibling draft was discarded by the
-- pre-cascade discard (which only touched the one row).
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,scoring_method_id,status,source_upload_id,created_at,discarded_at,discard_reason) values
 ('a9b00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','e9d00000-0000-0000-0000-000000000001','2026','Legacy orphan','2026-01-01','2026-12-31','a9a00000-0000-0000-0000-000000000001','draft','a9e00000-0000-0000-0000-000000000001', now() - interval '2 hours', null, ''),
 ('a9b00000-0000-0000-0000-000000000002','a9d00000-0000-0000-0000-000000000001','e9d00000-0000-0000-0000-000000000001','2026','Old discarded config','2026-01-01','2026-12-31','a9a00000-0000-0000-0000-000000000001','discarded','a9e00000-0000-0000-0000-000000000001', now() - interval '2 hours', now() - interval '1 hour', 'Legacy discard');
insert into isp_program_tasks(program_id,title,sort_order) values
 ('a9b00000-0000-0000-0000-000000000001','Orphan task',0);

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9d00000-0000-0000-0000-000000000001"}',true);

-- ---------------------------------------- leg 1: legacy orphan is refused
select throws_ok($$select approve_isp_program('a9b00000-0000-0000-0000-000000000001')$$,
  'P0001','This draft came from ISP data that was discarded. It cannot be approved.',
  'An already-orphaned draft (its configuration was discarded) cannot be approved through the RPC');
select throws_ok($$update isp_programs set status='approved', approved_at=now() where id='a9b00000-0000-0000-0000-000000000001'$$,
  'P0001','This draft came from ISP data that was discarded. It cannot be approved.',
  '…nor by a stale client''s direct UPDATE');
reset role;
-- The legacy rows are fixture only; clear them so the live flow below starts clean.
delete from isp_programs where id::text like 'a9b00000-%';
set local role authenticated;

-- ------------------------------------- leg 2: discard cascades to the program
select lives_ok($t$ do $d$
  declare v uuid;
  begin
    v := open_isp_configuration_draft('a9e00000-0000-0000-0000-000000000001');
    perform save_isp_configuration_tasks(v,
      '[{"title":"Brush teeth","section":"outcome","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb);
  end $d$ $t$,
  'Fixture: the administrator starts a configuration draft with one task');
reset role;
create temp table t146_cfg on commit drop as
  select id from isp_programs where source_upload_id='a9e00000-0000-0000-0000-000000000001' and status='draft';
-- A sibling draft generated from the same PCSP (e.g. a duplicate left by a
-- race) — the cascade must take it too.
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,scoring_method_id,status,source_upload_id) values
 ('a9c00000-0000-0000-0000-000000000001','a9d00000-0000-0000-0000-000000000001','e9d00000-0000-0000-0000-000000000001','2026','Sibling draft','2026-01-01','2026-12-31','a9a00000-0000-0000-0000-000000000001','draft','a9e00000-0000-0000-0000-000000000001');
insert into isp_program_tasks(program_id,title,sort_order) values
 ('a9c00000-0000-0000-0000-000000000001','Sibling task',0);
-- An unrelated manual Issue #80 draft (no PCSP) must be untouched.
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,scoring_method_id,status) values
 ('a9c00000-0000-0000-0000-000000000002','a9d00000-0000-0000-0000-000000000001','e9d00000-0000-0000-0000-000000000001','2026','Manual draft','2026-01-01','2026-12-31','a9a00000-0000-0000-0000-000000000001','draft');
grant select on t146_cfg to authenticated;
set local role authenticated;

select is((select count(*)::int from isp_programs where individual_id='e9d00000-0000-0000-0000-000000000001' and status='draft'),
  3,'Before the discard: the configuration draft, its sibling and the manual draft are in the approval queue');
select lives_ok($$select discard_isp_configuration_draft((select id from t146_cfg), 'Wrong PCSP')$$,
  'The configuration draft is discarded');
select is((select status from isp_programs where id=(select id from t146_cfg)),'discarded','The configuration draft is discarded');
select is((select status from isp_programs where id='a9c00000-0000-0000-0000-000000000001'),'discarded',
  'The linked draft program from the same PCSP is discarded in the same operation');
select is((select count(distinct (discard_reason, discarded_by, discarded_at))::int from isp_programs
           where id in ((select id from t146_cfg), 'a9c00000-0000-0000-0000-000000000001')),
  1,'Both carry the SAME reason, actor and timestamp');
select is((select discard_reason || '/' || discarded_by::text from isp_programs where id='a9c00000-0000-0000-0000-000000000001'),
  'Wrong PCSP/d9d00000-0000-0000-0000-000000000001','…which is the configuration''s reason and actor');
select is((select status from isp_programs where id='a9c00000-0000-0000-0000-000000000002'),'draft',
  'A manual draft not generated from the PCSP is untouched');
select is((select count(*)::int from isp_programs where individual_id='e9d00000-0000-0000-0000-000000000001' and status='draft'),
  1,'After the discard only the manual draft is left in the approval queue');
select is((select count(*)::int from audit_events where action='isp.program_discarded'
           and target_id in ((select id from t146_cfg), 'a9c00000-0000-0000-0000-000000000001')
           and actor_id='d9d00000-0000-0000-0000-000000000001' and detail like '%Wrong PCSP%'),
  2,'An Activity entry records each program''s discard with actor and reason');
select is((select (metadata->>'cascade')::boolean from audit_events where action='isp.program_discarded'
           and target_id='a9c00000-0000-0000-0000-000000000001'),
  true,'The sibling''s entry is marked as part of the cascade');
select is((select count(*)::int from audit_events where action='isp.configuration_discarded'
           and target_id=(select id from t146_cfg)),
  1,'The configuration discard entry is still written');
select is((select count(*)::int from audit_events a join isp_programs p on p.id = a.target_id
           where a.action='isp.program_discarded' and p.id=(select id from t146_cfg) and a.created_at = p.discarded_at),
  1,'The Activity entry carries the discard timestamp');
select is((select (s->>'state') from jsonb_array_elements(list_isp_configuration_sources('e9d00000-0000-0000-0000-000000000001')) s),
  'none','The chart''s configuration list no longer offers the draft');

-- ----------------------- leg 3: approving a discarded program is refused
select throws_ok($$select approve_isp_program((select id from t146_cfg))$$,
  'P0001','This draft was discarded (Wrong PCSP). A discarded draft cannot be approved.',
  'The RPC refuses to approve a discarded program');
select throws_ok($$update isp_programs set status='approved', approved_by=auth.uid(), approved_at=now() where id=(select id from t146_cfg)$$,
  'P0001','This ISP draft was discarded. It is kept as history and cannot be changed or approved.',
  'A stale UI''s direct UPDATE cannot approve it either (table trigger)');
select throws_ok($$update isp_programs set status='draft' where id='a9c00000-0000-0000-0000-000000000001'$$,
  'P0001','This ISP draft was discarded. It is kept as history and cannot be changed or approved.',
  'A discarded program cannot be revived to draft');
select throws_ok($$update isp_programs set name='Renamed' where id='a9c00000-0000-0000-0000-000000000001'$$,
  'P0001','This ISP draft was discarded. It is kept as history and cannot be changed or approved.',
  'A discarded program''s fields are frozen');
select throws_ok($$delete from isp_program_tasks where program_id='a9c00000-0000-0000-0000-000000000001'$$,
  'P0001','This ISP draft was discarded. Its tasks are kept as history and cannot be changed.',
  'A discarded program''s tasks cannot be deleted directly');
select throws_ok($$insert into isp_program_tasks(program_id,title,sort_order) values ('a9c00000-0000-0000-0000-000000000001','Sneaked in',1)$$,
  'P0001','This ISP draft was discarded. Its tasks are kept as history and cannot be changed.',
  '…nor added to');
select throws_ok($$select save_isp_program_tasks('a9c00000-0000-0000-0000-000000000001','[]'::jsonb)$$,
  'P0001','This ISP draft was discarded. Its tasks are kept as history and cannot be changed.',
  '…nor replaced through the task editor RPC');
select is((select status || '/' || (select count(*) from isp_program_tasks t where t.program_id = p.id)::text
           from isp_programs p where p.id='a9c00000-0000-0000-0000-000000000001'),
  'discarded/1','The discarded program and its task are intact after every refused write');

-- --------------------------------- leg 4: task removal is logged (T151)
select lives_ok($$select save_isp_program_tasks('a9c00000-0000-0000-0000-000000000002',
    '[{"title":"Morning walk","instructions":""},{"title":"Evening call","instructions":"Call family"}]'::jsonb)$$,
  'The manual draft gets two tasks');
select is((select count(*)::int from audit_events where action='isp.program_task_added'
           and target_id='a9c00000-0000-0000-0000-000000000002'),
  2,'Each added task is logged');
reset role;
create temp table t146_tasks on commit drop as
  select id, title from isp_program_tasks where program_id='a9c00000-0000-0000-0000-000000000002';
grant select on t146_tasks to authenticated;
set local role authenticated;
select lives_ok(format($$select save_isp_program_tasks('a9c00000-0000-0000-0000-000000000002',
    '[{"id":"%s","title":"Morning walk (20 min)","instructions":""}]'::jsonb)$$,
    (select id from t146_tasks where title='Morning walk')),
  'The editor removes one task and edits the other');
select is((select count(*)::int from audit_events where action='isp.program_task_removed'
           and target_id='a9c00000-0000-0000-0000-000000000002'
           and actor_id='d9d00000-0000-0000-0000-000000000001'
           and metadata->>'task_id' = (select id from t146_tasks where title='Evening call')::text
           and metadata->>'title' = 'Evening call'
           and detail like '%removed the task "Evening call" from the draft ISP program "Manual draft"%'
           and created_at is not null),
  1,'The removal is in the Activity log: actor, time, which task, which program');
select is((select count(*)::int from audit_events where action='isp.program_task_edited'
           and target_id='a9c00000-0000-0000-0000-000000000002'
           and metadata->>'title_before' = 'Morning walk' and metadata->>'title' = 'Morning walk (20 min)'),
  1,'The edit is logged with before and after');
-- #443 retest nit (20261210090000): the edit names the previous title, so an
-- Activity search for the OLD name (detail ILIKE) finds it.
select ok((select detail from audit_events where action='isp.program_task_edited'
           and target_id='a9c00000-0000-0000-0000-000000000002'
           and metadata->>'title_before' = 'Morning walk')
  like '% edited the task "Morning walk (20 min)" (previously "Morning walk") in the draft ISP program %',
  'The card editor''s edit sentence names the previous title');
select is((select count(*)::int from audit_events where action='isp.program_task_edited'
           and target_id='a9c00000-0000-0000-0000-000000000002'
           and detail ilike '%Morning walk"%' and detail ilike '%previously%'),
  1,'An Activity search for the OLD task name finds the card edit');
select is((select id from isp_program_tasks where program_id='a9c00000-0000-0000-0000-000000000002'),
  (select id from t146_tasks where title='Morning walk'),
  'The kept task keeps its id (its recorded scores survive), instead of the old delete-all and re-insert');

-- ------------------------------ leg 5: a live draft still approves normally
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9d00000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select approve_isp_program('a9c00000-0000-0000-0000-000000000002')$$,
  'P0001','Only a PM or administrator can approve ISP programs.',
  'Staff in scope cannot approve a program');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9d00000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select approve_isp_program('a9c00000-0000-0000-0000-000000000002')$$,
  'The administrator approves the live draft program');
select is((select status || '/' || approved_by::text || '/' || (approved_at is not null)::text
           from isp_programs where id='a9c00000-0000-0000-0000-000000000002'),
  'approved/d9d00000-0000-0000-0000-000000000001/true','It is approved with who and when');
select is((select count(*)::int from audit_events where action='isp.program_approved'
           and target_id='a9c00000-0000-0000-0000-000000000002'),
  1,'The approval is in the Activity log');
select throws_ok($$select approve_isp_program('a9c00000-0000-0000-0000-000000000002')$$,
  'P0001','This program is already approved.','Approving twice is refused');

-- A configuration started again from the same PCSP after the discard is NOT
-- an orphan, and its publish still works (and still requires acknowledgement).
select lives_ok($t$ do $d$
  declare v uuid;
  begin
    v := open_isp_configuration_draft('a9e00000-0000-0000-0000-000000000001');
    perform save_isp_configuration_tasks(v,
      '[{"title":"Brush teeth","section":"outcome","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb);
    perform approve_isp_program(v);
  end $d$ $t$,
  'A fresh configuration from the same PCSP approves through the program surface');
select is((select requires_acknowledgement from isp_programs
           where source_upload_id='a9e00000-0000-0000-0000-000000000001' and status='approved'),
  true,'A PCSP-generated program approved on the program surface still requires staff acknowledgement');
select is((select status from isp_programs where id='a9c00000-0000-0000-0000-000000000002'),
  'superseded','…and it supersedes the prior approved program for the plan year');
select is((select count(*)::int from isp_programs where status='discarded'
           and source_upload_id='a9e00000-0000-0000-0000-000000000001'),
  2,'The discarded history is unchanged');

-- Staff never see discarded programs.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9d00000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from isp_programs where individual_id='e9d00000-0000-0000-0000-000000000001' and status='discarded'),
  0,'Staff never see a discarded program');

select * from finish();
rollback;
