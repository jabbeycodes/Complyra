-- The ISP notes family (20261224160000): built by the migration, closed to
-- other agencies, scoped to the person, and never erased or rewritten.
-- Two agencies. Agency 1 has Home A and Home B, with a DSP at each, an
-- administrator, a house manager at Home A and an HR user. Agency 2 has an
-- administrator. Roles carry the isp.* permissions hosted roles carry.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create function pg_temp.family() returns setof text language sql as $$
  select unnest(array['isp_note_settings','isp_goals','isp_objectives','isp_trackables',
    'isp_trackable_assignments','isp_shift_patterns','isp_shift_assignments','isp_note_expectations',
    'isp_notes','isp_note_trackable_scores','isp_note_amendments','isp_escalations',
    'isp_monthly_reports','isp_monthly_signatures'])
$$;
create function pg_temp.act_as(p_user int) returns text language sql as $$
  select set_config('request.jwt.claims', format('{"role":"authenticated","sub":"d9000000-0000-0000-0000-%s"}', lpad(p_user::text,12,'0')), true)
$$;

-- ---- Built as captured -----------------------------------------------------
select is((select count(*)::int from pg_temp.family() f join pg_class c on c.oid = to_regclass('public.'||f)
  where c.relrowsecurity and c.relforcerowsecurity), 14, 'All 14 tables exist with row level security on and forced');
select is((select count(*)::int from pg_constraint c join pg_temp.family() f on c.conrelid = to_regclass('public.'||f)
  where c.contype in ('p','u','c','f')), 57, 'Every key, check and foreign key is there');
select is((select count(*)::int from pg_index i join pg_temp.family() f on i.indrelid = to_regclass('public.'||f)), 45,
  'Every index is there');
select is((select count(*)::int from pg_trigger t join pg_temp.family() f on t.tgrelid = to_regclass('public.'||f)
  where not t.tgisinternal), 7, 'Every trigger is there');
select is((select count(*)::int from pg_policies p join pg_temp.family() f on p.tablename = f
  where p.schemaname = 'public'), 70, 'Every access rule is there');
select is((select count(*)::int from pg_policies p join pg_temp.family() f on p.tablename = f
  where p.schemaname = 'public' and p.roles <> '{authenticated}'), 0, 'No policy lets a signed-out caller in');
select is((select count(*)::int from pg_temp.family() f
  where not exists (select 1 from pg_policies p where p.tablename = f and p.policyname = 'viewer_account_guard')), 0,
  'Family accounts are refused on every table');
select is((select count(*)::int from pg_temp.family() f cross join unnest(array['anon','authenticated']) r(role)
  cross join unnest(array['DELETE','TRUNCATE']) p(priv) where has_table_privilege(r.role, 'public.'||f, p.priv)), 0,
  'No signed-in or signed-out role can erase from any table');
select is((select count(*)::int from pg_temp.family() f cross join unnest(array['SELECT','INSERT','UPDATE']) p(priv)
  where has_table_privilege('anon', 'public.'||f, p.priv)), 0, 'Signed-out callers cannot read or write any table');
select is((select count(*)::int from pg_temp.family() f where has_table_privilege('service_role', 'public.'||f, 'SELECT')
  and has_table_privilege('service_role', 'public.'||f, 'INSERT') and has_table_privilege('service_role', 'public.'||f, 'UPDATE')
  and has_table_privilege('service_role', 'public.'||f, 'DELETE')), 14, 'Server maintenance keeps full access');

-- ---- Fixture ---------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id, name, agency_code, state_code, status) values
 ('a9000000-0000-0000-0000-000000000001','ISP notes agency 1','ISPN1-MO','MO','active'),
 ('a9000000-0000-0000-0000-000000000002','ISP notes agency 2','ISPN2-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','Program 1'),
 ('b9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000002','Program 2');
insert into sites(id,agency_id,program_id,name) values
 ('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','b9000000-0000-0000-0000-000000000001','Home A'),
 ('c9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000001','b9000000-0000-0000-0000-000000000001','Home B'),
 ('c9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000002','b9000000-0000-0000-0000-000000000002','Home C');
insert into auth.users(id,email)
 select ('d9000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, 'ispn-'||i||'@example.invalid' from generate_series(1,6) i;
update profiles set must_change_password=false,
  home_agency_id=case when id='d9000000-0000-0000-0000-000000000006' then 'a9000000-0000-0000-0000-000000000002'::uuid else 'a9000000-0000-0000-0000-000000000001'::uuid end
 where id::text like 'd9000000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000001','dsp','dsp','c9000000-0000-0000-0000-000000000001'),
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000002','dsp','dsp','c9000000-0000-0000-0000-000000000002'),
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000003','administrator','administrator',null),
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000004','manager','house_manager','c9000000-0000-0000-0000-000000000001'),
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000005','hr','hr',null),
 ('a9000000-0000-0000-0000-000000000002','d9000000-0000-0000-0000-000000000006','administrator','administrator',null);
update agency_roles set permissions = permissions
  || case when template_key='administrator' then '{"isp.manage_plan":true,"isp.record_notes":true,"isp.review_monthly":true,"isp.message_staff":true}'::jsonb
          when template_key='house_manager' then '{"isp.record_notes":true,"isp.review_monthly":true,"isp.message_staff":true}'::jsonb
          when template_key='dsp' then '{"isp.record_notes":true}'::jsonb else '{}'::jsonb end
 where agency_id::text like 'a9000000-%';
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('e9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000002','Person B','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001'),
 ('a9000000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000002','e9000000-0000-0000-0000-000000000002','c9000000-0000-0000-0000-000000000002');
-- One full chain about Person A (Home A), ids ...f9..NN.
insert into isp_note_settings(agency_id) values ('a9000000-0000-0000-0000-000000000001');
insert into isp_goals(id,agency_id,individual_id,title,effective_from) values
 ('f9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','Goal A',current_date);
insert into isp_objectives(id,agency_id,goal_id,title) values
 ('f9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000001','Objective A');
insert into isp_trackables(id,agency_id,objective_id,name,measurement_method) values
 ('f9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000002','Trackable A','count');
insert into isp_trackable_assignments(trackable_id,user_id) values
 ('f9000000-0000-0000-0000-000000000003','d9000000-0000-0000-0000-000000000001');
insert into isp_shift_patterns(id,agency_id,site_id,name,start_time,end_time) values
 ('f9000000-0000-0000-0000-000000000004','a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001','Day','07:00','15:00');
insert into isp_shift_assignments(id,agency_id,site_id,shift_pattern_id,work_date,user_id) values
 ('f9000000-0000-0000-0000-000000000005','a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000004',current_date,'d9000000-0000-0000-0000-000000000001');
insert into isp_note_expectations(id,agency_id,site_id,individual_id,assignment_id,work_date,shift_pattern_id,user_id,due_at) values
 ('f9000000-0000-0000-0000-000000000006','a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000005',current_date,'f9000000-0000-0000-0000-000000000004','d9000000-0000-0000-0000-000000000001',now());
insert into isp_notes(id,agency_id,individual_id,site_id,work_date,author_user_id,services_provided,status) values
 ('f9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000001','Filed note','submitted'),
 ('f9000000-0000-0000-0000-000000000008','a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000001','Draft note','draft');
insert into isp_note_trackable_scores(note_id,trackable_id,score_count) values
 ('f9000000-0000-0000-0000-000000000007','f9000000-0000-0000-0000-000000000003',3),
 ('f9000000-0000-0000-0000-000000000008','f9000000-0000-0000-0000-000000000003',1);
insert into isp_note_amendments(id,agency_id,note_id,author_user_id,reason) values
 ('f9000000-0000-0000-0000-000000000009','a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000007','d9000000-0000-0000-0000-000000000001','Wrong time');
insert into isp_escalations(agency_id,expectation_id,kind,to_user_id,message) values
 ('a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000006','nudge','d9000000-0000-0000-0000-000000000001','Note due');
insert into isp_monthly_reports(id,agency_id,individual_id,service_month,due_on) values
 ('f9000000-0000-0000-0000-000000000010','a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','2026-12-01','2027-01-10');
insert into isp_monthly_signatures(report_id,role,user_id,signer_name) values
 ('f9000000-0000-0000-0000-000000000010','preparer','d9000000-0000-0000-0000-000000000004','Test HM');

-- Rows each caller can see, across the whole family.
create function pg_temp.visible() returns text language plpgsql as $$
declare f text; n int; o text[] := '{}';
begin
  for f in select * from pg_temp.family() loop
    execute format('select count(*) from public.%I', f) into n;
    if n > 0 then o := o || (f||'='||n); end if;
  end loop;
  return array_to_string(o, ' ');
end $$;

set local role authenticated;
-- ---- Another agency --------------------------------------------------------
select pg_temp.act_as(6);
select is(pg_temp.visible(), '', 'An administrator at another agency sees nothing in any of the 14 tables');
select throws_ok($$insert into isp_goals(agency_id,individual_id,title,effective_from) values
  ('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','x',current_date)$$,
  '42501', null, 'They cannot add a goal to this agency');
select throws_ok($$insert into isp_notes(agency_id,individual_id,site_id,work_date,author_user_id) values
  ('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000006')$$,
  '42501', null, 'They cannot add a note to this agency');
select throws_ok($$insert into isp_note_amendments(agency_id,note_id,author_user_id,reason) values
  ('a9000000-0000-0000-0000-000000000002','f9000000-0000-0000-0000-000000000007','d9000000-0000-0000-0000-000000000006','x')$$,
  '42501', null, 'They cannot file a correction under their own agency against this agency''s note');
select throws_ok($$insert into isp_note_trackable_scores(note_id,trackable_id,score_count) values
  ('f9000000-0000-0000-0000-000000000007','f9000000-0000-0000-0000-000000000003',9)$$,
  '42501', null, 'They cannot score this agency''s note');
select throws_ok($$insert into isp_monthly_signatures(report_id,role,signer_name) values
  ('f9000000-0000-0000-0000-000000000010','pm','x')$$, '42501', null, 'They cannot sign this agency''s monthly report');
update isp_goals set title='tampered';
update isp_monthly_reports set status='finalized';
update isp_note_settings set note_grace_minutes=999;

-- ---- Another home in the same agency ---------------------------------------
select pg_temp.act_as(2);
select is(pg_temp.visible(), 'isp_note_settings=1',
  'A DSP at another home sees the agency settings and nothing about the person');
select throws_ok($$insert into isp_notes(agency_id,individual_id,site_id,work_date,author_user_id) values
  ('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'They cannot write a note about someone they do not support');
select throws_ok($$insert into isp_note_amendments(agency_id,note_id,author_user_id,reason) values
  ('a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000007','d9000000-0000-0000-0000-000000000002','x')$$,
  '42501', null, 'They cannot correct a note about someone they do not support');
select pg_temp.act_as(5);
-- Shift patterns and assignments are the staff schedule; they name no person supported.
select is(pg_temp.visible(), 'isp_note_settings=1 isp_shift_patterns=1 isp_shift_assignments=1',
  'HR sees the settings and the staff schedule, and no plan, note, escalation or report');

-- ---- The person's own DSP --------------------------------------------------
select pg_temp.act_as(1);
select is(pg_temp.visible(),
  'isp_note_settings=1 isp_goals=1 isp_objectives=1 isp_trackables=1 isp_trackable_assignments=1 isp_shift_patterns=1 isp_shift_assignments=1 isp_note_expectations=1 isp_notes=2 isp_note_trackable_scores=2 isp_note_amendments=1 isp_escalations=1 isp_monthly_reports=1 isp_monthly_signatures=1',
  'The person''s DSP sees the whole chain');
select lives_ok($$insert into isp_notes(id,agency_id,individual_id,site_id,work_date,author_user_id,status) values
  ('f9000000-0000-0000-0000-000000000011','a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000001','submitted')$$,
  'They can file a note');
select lives_ok($$insert into isp_note_trackable_scores(note_id,trackable_id,score_count) values
  ('f9000000-0000-0000-0000-000000000011','f9000000-0000-0000-0000-000000000003',2)$$, 'They can score it');
select lives_ok($$insert into isp_note_amendments(agency_id,note_id,author_user_id,reason) values
  ('a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000011','d9000000-0000-0000-0000-000000000001','Correction')$$,
  'They can correct it with an amendment');
select throws_ok($$insert into isp_notes(agency_id,individual_id,site_id,work_date,author_user_id) values
  ('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001',current_date,'d9000000-0000-0000-0000-000000000004')$$,
  '42501', null, 'They cannot file a note in someone else''s name');
select throws_ok($$insert into isp_note_amendments(agency_id,note_id,author_user_id,reason) values
  ('a9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000007','d9000000-0000-0000-0000-000000000004','x')$$,
  '42501', null, 'They cannot file a correction in someone else''s name');
select throws_ok($$update isp_notes set services_provided='rewritten' where id='f9000000-0000-0000-0000-000000000007'$$,
  'P0001', null, 'They cannot rewrite a filed note');
select throws_ok($$update isp_note_amendments set reason='rewritten'$$, '42501', null, 'They cannot rewrite a correction');
select lives_ok($$update isp_notes set services_provided='Draft, continued' where id='f9000000-0000-0000-0000-000000000008'$$,
  'They can continue their own draft');
update isp_note_trackable_scores set score_count=99;
select results_eq($$select score_count from isp_note_trackable_scores order by score_count$$, array[2,3,99],
  'They can change the score on a draft, not on a filed note');
select throws_ok($$insert into isp_goals(agency_id,individual_id,title,effective_from) values
  ('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001','x',current_date)$$,
  '42501', null, 'They cannot add a goal');

-- ---- Nobody erases ---------------------------------------------------------
select throws_ok($$delete from isp_notes$$, '42501', null, 'A DSP cannot erase a note');
select pg_temp.act_as(3);
select throws_ok($$delete from isp_notes$$, '42501', null, 'An administrator cannot erase a note');
select throws_ok($$delete from isp_note_trackable_scores$$, '42501', null, 'An administrator cannot erase a score');
select throws_ok($$delete from isp_note_amendments$$, '42501', null, 'An administrator cannot erase a correction');
select throws_ok($$delete from isp_goals$$, '42501', null, 'An administrator cannot erase a goal and the scores under it');
select throws_ok($$delete from isp_shift_patterns$$, '42501', null, 'An administrator cannot erase a shift pattern and the notes due under it');
select throws_ok($$delete from isp_monthly_reports$$, '42501', null, 'An administrator cannot erase a monthly report');
select throws_ok($$truncate isp_notes cascade$$, '42501', null, 'An administrator cannot empty the table');
select lives_ok($$update isp_goals set status='discontinued' where id='f9000000-0000-0000-0000-000000000001'$$,
  'An administrator can discontinue a goal instead');

-- ---- Draft and house manager -----------------------------------------------
select pg_temp.act_as(4);
update isp_notes set author_user_id='d9000000-0000-0000-0000-000000000004', status='submitted' where status='draft';
select throws_ok($$insert into isp_note_trackable_scores(note_id,trackable_id,score_count) values
  ('f9000000-0000-0000-0000-000000000011','f9000000-0000-0000-0000-000000000003',9)$$,
  '42501', null, 'A house manager cannot add scores to a DSP''s note');
select lives_ok($$insert into isp_shift_assignments(agency_id,site_id,shift_pattern_id,work_date,user_id) values
  ('a9000000-0000-0000-0000-000000000001','c9000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000004',current_date+1,'d9000000-0000-0000-0000-000000000001')$$,
  'A house manager can schedule their own home');
select lives_ok($$update isp_monthly_reports set status='finalized'$$, 'A house manager can finalize a monthly report');
select throws_ok($$update isp_monthly_reports set status='draft'$$, 'P0001', null, 'A finalized report cannot be reopened');

reset role;
select is((select author_user_id from isp_notes where id='f9000000-0000-0000-0000-000000000008'), 'd9000000-0000-0000-0000-000000000001'::uuid,
  'Nobody else took over the draft');
select is((select title from isp_goals), 'Goal A', 'The other agency''s goal edit changed nothing');
select is((select note_grace_minutes from isp_note_settings), 0, 'The other agency''s settings edit changed nothing');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select count(*) from isp_notes$$, '42501', null, 'A signed-out caller cannot read notes');
reset role;
select * from finish();
rollback;
