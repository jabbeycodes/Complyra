begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T154 / F-ISP-9 (20261209180000_isp_configuration_task_activity.sql): the ISP
-- data configuration editor's task save (save_isp_configuration_tasks) diffs
-- by task id and logs one Activity entry per removed / added / edited task,
-- with the same actions and sentences as the Issue #80 card editor
-- (save_isp_program_tasks, #441), so an Activity search by task name finds
-- them. A no-op save logs no per-task entry; a pure reorder is not an edit;
-- a revision's first save (published task ids) logs only real changes.
-- Parity with src/data/ispConfigurationTaskActivity.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('f1540000-0000-0000-0000-000000000001','T154 agency','T154-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('f1540000-0000-0000-0001-000000000001','f1540000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('f1540000-0000-0000-0002-000000000001','f1540000-0000-0000-0000-000000000001','f1540000-0000-0000-0001-000000000001','Home A');
insert into auth.users(id,email) values
 ('f1540000-0000-0000-0003-000000000001','t154-admin@example.invalid');
update profiles set must_change_password=false, home_agency_id='f1540000-0000-0000-0000-000000000001', full_name='Admin One'
 where id='f1540000-0000-0000-0003-000000000001';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('f1540000-0000-0000-0000-000000000001','f1540000-0000-0000-0003-000000000001','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('f1540000-0000-0000-0004-000000000001','f1540000-0000-0000-0000-000000000001','f1540000-0000-0000-0002-000000000001','Person A','1980-01-01');
insert into document_uploads(id,agency_id,individual_id,site_id,document_type,original_filename,storage_path,status) values
 ('f1540000-0000-0000-0005-000000000001','f1540000-0000-0000-0000-000000000001','f1540000-0000-0000-0004-000000000001','f1540000-0000-0000-0002-000000000001','pcsp','pcsp-2026.pdf','fixture/t154.pdf','extracted');
insert into document_extractions(id,agency_id,upload_id,extracted_data) values
 ('f1540000-0000-0000-0006-000000000001','f1540000-0000-0000-0000-000000000001','f1540000-0000-0000-0005-000000000001',
  '{"plan":{"effective_date":"2026-10-01","expiry_date":"2027-09-30"}}');

-- The editor's list for a program: what IspConfigurationWorkspace sends back.
create function pg_temp.t154_editor(p uuid) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'instructions', instructions,
           'section', section, 'group_title', group_title, 'scale_key', 'yes_no_refused',
           'frequency', frequency, 'measure_target', measure_target, 'check_schedule', check_schedule,
           'source_item_id', source_item_id) order by sort_order), '[]'::jsonb)
  from public.isp_program_tasks where program_id = p $$;
create function pg_temp.t154_per_task(p uuid) returns int language sql as $$
  select count(*)::int from public.audit_events where target_id = p
  and action in ('isp.program_task_removed','isp.program_task_added','isp.program_task_edited') $$;
create temp table t154 (k text primary key, v jsonb) on commit drop;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f1540000-0000-0000-0003-000000000001"}',true);

-- --------------------------------------------- fixture: a draft with 3 tasks
select lives_ok($t$ do $d$
  declare v uuid;
  begin
    v := open_isp_configuration_draft('f1540000-0000-0000-0005-000000000001');
    perform save_isp_configuration_tasks(v,
      '[{"title":"Brush teeth","section":"outcome","group_title":"Daily living","scale_key":"yes_no_refused","frequency":"daily"},
        {"title":"Take evening walk","section":"outcome","group_title":"Daily living","scale_key":"yes_no_refused","frequency":"daily"},
        {"title":"Fold laundry","section":"outcome","group_title":"Daily living","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb);
  end $d$ $t$,
  'Fixture: the administrator starts a configuration draft with three tasks');
reset role;
insert into t154 select 'draft', to_jsonb(id) from isp_programs
  where source_upload_id='f1540000-0000-0000-0005-000000000001' and status='draft';
insert into t154 select 'walk', to_jsonb(id) from isp_program_tasks where title='Take evening walk';
insert into t154 select 'fold', to_jsonb(id) from isp_program_tasks where title='Fold laundry';
insert into t154 select 'brush', to_jsonb(id) from isp_program_tasks where title='Brush teeth';
insert into t154 select 'before', to_jsonb(pg_temp.t154_per_task((select (v#>>'{}')::uuid from t154 where k='draft')))
  from (select 1) x;
-- Remove "Brush teeth", edit "Take evening walk", keep "Fold laundry", add "Water the plants".
insert into t154 select 'edit', (
  select jsonb_agg(case when e->>'title'='Take evening walk' then jsonb_set(e, '{title}', '"Take evening walk (20 min)"') else e end)
  from jsonb_array_elements(pg_temp.t154_editor((select (v#>>'{}')::uuid from t154 where k='draft'))) e
  where e->>'title' <> 'Brush teeth')
  || '[{"title":"Water the plants","section":"outcome","group_title":"Daily living","scale_key":"yes_no_refused","frequency":"daily"}]'::jsonb;
grant select on t154 to authenticated;
set local role authenticated;

-- ------------------------------------- leg 1: remove + edit + add, per task
select is((select (v#>>'{}')::int from t154 where k='before'), 3,
  'Fixture: the first save logged the three tasks as added');
select lives_ok($$select save_isp_configuration_tasks((select (v#>>'{}')::uuid from t154 where k='draft'), (select v from t154 where k='edit'))$$,
  'The configuration editor saves a remove + edit + add');
select is(pg_temp.t154_per_task((select (v#>>'{}')::uuid from t154 where k='draft')) - 3, 3,
  'Exactly three per-task entries were written');
select is((select detail from audit_events where action='isp.program_task_removed'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  'Admin One removed the task "Brush teeth" from the draft ISP program "ISP data — pcsp-2026.pdf" for Person A.',
  'The removal is logged with the card editor''s sentence');
select is((select metadata->>'task_id' from audit_events where action='isp.program_task_removed'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  (select v#>>'{}' from t154 where k='brush'), '…naming the removed task''s id');
select is((select detail from audit_events where action='isp.program_task_edited'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  'Admin One edited the task "Take evening walk (20 min)" (previously "Take evening walk") in the draft ISP program "ISP data — pcsp-2026.pdf" for Person A.',
  'The edit is logged with the card editor''s sentence');
select is((select metadata->>'title_before' || ' | ' || (metadata->'changed')::text from audit_events where action='isp.program_task_edited'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  'Take evening walk | ["title"]', '…with the title before and the changed fields');
select is((select count(*)::int from audit_events where action='isp.program_task_edited'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')
           and detail ilike '%Take evening walk"%'),
  1, 'An Activity search for the OLD task name finds the configuration edit (#443 nit)');
select is((select count(*)::int from audit_events where action='isp.program_task_added'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')
           and detail = 'Admin One added the task "Water the plants" to the draft ISP program "ISP data — pcsp-2026.pdf" for Person A.'),
  1, 'The addition is logged with the card editor''s sentence');
select is((select count(*)::int from audit_events where actor_id='f1540000-0000-0000-0003-000000000001'
           and action in ('isp.program_task_removed','isp.program_task_added','isp.program_task_edited')
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  6, 'Every per-task entry carries the actor');
-- The Activity search the retest used (hostedApi.searchActivity: detail ILIKE).
select is((select count(*)::int from audit_events where agency_id='f1540000-0000-0000-0000-000000000001'
           and detail ilike '%Brush teeth%' and action='isp.program_task_removed'), 1,
  'An Activity search for the removed task''s name finds its removal');
select is((select count(*)::int from audit_events where agency_id='f1540000-0000-0000-0000-000000000001'
           and detail ilike '%Take evening walk (20 min)%'), 1,
  'An Activity search for the edited task''s name finds its edit');
select is((select (metadata->>'added') || '/' || (metadata->>'edited') || '/' || (metadata->>'removed') from audit_events
           where action='isp.configuration_edited' and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')
           and metadata->>'removed' = '1'),
  '1/1/1', 'The aggregate configuration_edited entry is still written, with the counts');
select is((select id::text from isp_program_tasks where title='Take evening walk (20 min)'),
  (select v#>>'{}' from t154 where k='walk'), 'The edited task keeps its id (edited in place)');
select is((select id::text from isp_program_tasks where title='Fold laundry'),
  (select v#>>'{}' from t154 where k='fold'), 'The unchanged task keeps its id');
select is((select string_agg(title, ',' order by sort_order) from isp_program_tasks
           where program_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  'Take evening walk (20 min),Fold laundry,Water the plants', 'The draft holds the edited list, in order');

-- --------------------------------------------- leg 2: a no-op save is silent
reset role;
update t154 set v = to_jsonb(pg_temp.t154_per_task((select (v#>>'{}')::uuid from t154 where k='draft'))) where k='before';
insert into t154 select 'same', pg_temp.t154_editor((select (v#>>'{}')::uuid from t154 where k='draft'));
insert into t154 select 'reversed', (select jsonb_agg(e order by o desc) from jsonb_array_elements((select v from t154 where k='same')) with ordinality as x(e, o));
insert into t154 select 'weekly', (select jsonb_agg(case when e->>'title'='Fold laundry' then jsonb_set(e, '{frequency}', '"weekly"') else e end)
  from jsonb_array_elements((select v from t154 where k='same')) e);
set local role authenticated;
select lives_ok($$select save_isp_configuration_tasks((select (v#>>'{}')::uuid from t154 where k='draft'), (select v from t154 where k='same'))$$,
  'Saving the editor''s list unchanged succeeds');
select is(pg_temp.t154_per_task((select (v#>>'{}')::uuid from t154 where k='draft')),
  (select (v#>>'{}')::int from t154 where k='before'), 'A no-op save writes no per-task entries');
select lives_ok($$select save_isp_configuration_tasks((select (v#>>'{}')::uuid from t154 where k='draft'), (select v from t154 where k='reversed'))$$,
  'A pure reorder saves');
select is(pg_temp.t154_per_task((select (v#>>'{}')::uuid from t154 where k='draft')),
  (select (v#>>'{}')::int from t154 where k='before'), '…and is not logged as per-task edits');
select is((select string_agg(title, ',' order by sort_order) from isp_program_tasks
           where program_id=(select (v#>>'{}')::uuid from t154 where k='draft')),
  'Water the plants,Fold laundry,Take evening walk (20 min)', '…but the new order is stored');
-- (The 'weekly' list was captured before the reorder; its order differs, which is fine.)
select lives_ok($$select save_isp_configuration_tasks((select (v#>>'{}')::uuid from t154 where k='draft'), (select v from t154 where k='weekly'))$$,
  'A frequency change saves');
select is((select count(*)::int from audit_events where action='isp.program_task_edited'
           and target_id=(select (v#>>'{}')::uuid from t154 where k='draft')
           and detail like '%edited the task "Fold laundry"%' and metadata->'changed' = '["frequency"]'::jsonb),
  1, 'A configuration-only field change (frequency) is a per-task edit');

-- ------------------------- leg 3: a revision's first save logs real changes
select lives_ok($$select publish_isp_configuration((select (v#>>'{}')::uuid from t154 where k='draft'))$$,
  'The configuration is published');
reset role;
insert into t154 select 'rev', (select jsonb_agg(case when e->>'title'='Water the plants' then jsonb_set(e, '{title}', '"Water the plants on Mondays"') else e end)
  from jsonb_array_elements(pg_temp.t154_editor((select (v#>>'{}')::uuid from t154 where k='draft'))) e);
set local role authenticated;
select lives_ok($$select start_isp_configuration_revision('f1540000-0000-0000-0005-000000000001','Revised ISP data','2026-10-01','2027-09-30',
    (select v from t154 where k='rev'))$$,
  'The first save of a published version''s edit starts a revision (editor sends the PUBLISHED task ids)');
select is((select string_agg(a.action || ':' || (a.metadata->>'title'), ',') from audit_events a join isp_programs p on p.id = a.target_id
           where p.source_upload_id='f1540000-0000-0000-0005-000000000001' and p.status='draft'
           and a.action in ('isp.program_task_removed','isp.program_task_added','isp.program_task_edited')),
  'isp.program_task_edited:Water the plants on Mondays',
  'Only the real change is logged: one edit, not remove-all / add-all');
select is((select count(*)::int from isp_program_tasks t join isp_programs p on p.id = t.program_id
           where p.source_upload_id='f1540000-0000-0000-0005-000000000001' and p.status='draft'),
  3, 'The revision holds the three tasks');

select * from finish();
rollback;
