-- An event report's sign-off times come from the database, and a report is not
-- submitted without what happened and a signed, dated reporter.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a1030000-0000-0000-0000-000000000001','Stamp agency','STAMP-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1030000-0000-0000-0000-000000000001','a1030000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c1030000-0000-0000-0000-000000000001','a1030000-0000-0000-0000-000000000001','b1030000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d1030000-0000-0000-0000-000000000001','stamp-pm@example.invalid'),
 ('d1030000-0000-0000-0000-000000000002','stamp-dsp@example.invalid'),
 ('d1030000-0000-0000-0000-000000000003','stamp-other-pm@example.invalid');
update profiles set home_agency_id='a1030000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd1030000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a1030000-0000-0000-0000-000000000001','d1030000-0000-0000-0000-000000000001','manager','program_manager',null),
 ('a1030000-0000-0000-0000-000000000001','d1030000-0000-0000-0000-000000000002','dsp','dsp','c1030000-0000-0000-0000-000000000001'),
 ('a1030000-0000-0000-0000-000000000001','d1030000-0000-0000-0000-000000000003','manager','program_manager',null);
select provision_agency_roles('a1030000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e1030000-0000-0000-0000-000000000001','a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a1030000-0000-0000-0000-000000000001','d1030000-0000-0000-0000-000000000002','e1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001');
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
$$;

select pg_temp.act_as('d1030000-0000-0000-0000-000000000002');
set local role authenticated;
insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id) values
 ('f1030000-0000-0000-0000-000000000001','a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low','d1030000-0000-0000-0000-000000000002');

-- 0. A new report arrives as an untouched draft --------------------------
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,status) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','submitted')$$,
  '42501', null, 'a report cannot arrive already submitted, even complete');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,status,reviewed_by_user_id,reviewed_at) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','approved','d1030000-0000-0000-0000-000000000001','2020-01-01')$$,
  '42501', null, 'or already approved');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,reviewed_by_user_id,reviewed_at) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','d1030000-0000-0000-0000-000000000001','2020-01-01')$$,
  '42501', null, 'or with a reviewer and time');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,review_note) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','Looks fine.')$$,
  '42501', null, 'or with a review note nobody wrote');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,resolution_status,closure_note) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','resolved','Healed.')$$,
  '42501', null, 'or already closed by the person reporting it');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,resolution_status) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','in_progress')$$,
  '42501', null, 'or with its follow-up already started');
select throws_ok($$insert into ger_reports(agency_id,site_id,individual_id,event_date,event_type,severity,created_by_user_id,description,reporter_name,reporter_signature,reporter_date,closure_note) values ('a1030000-0000-0000-0000-000000000001','c1030000-0000-0000-0000-000000000001','e1030000-0000-0000-0000-000000000001','2026-12-20','Injury','Low',auth.uid(),'Scraped a knee.','Test Staff','Test Staff','2026-12-20','Healed.')$$,
  '42501', null, 'or with a closure note');

-- 1. Blanks --------------------------------------------------------------
select throws_ok($$update ger_reports set status='submitted' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Before this report is submitted, add: what happened, the reporter''s name, the reporter''s signature, the report date.', 'a blank report is refused and says what is missing');
update ger_reports set description='Scraped a knee.', reporter_name='Test Staff', reporter_date='2026-12-20', reporter_signature='  ' where id='f1030000-0000-0000-0000-000000000001';
select throws_ok($$update ger_reports set status='submitted' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Before this report is submitted, add: the reporter''s signature.', 'spaces are not a signature');
select throws_ok($$update ger_reports set status='submitted', reporter_signature='Test Staff', description='' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', null, 'a field cannot be blanked in the same save');
select lives_ok($$update ger_reports set investigation_required=investigation_required, witnesses='None' where id='f1030000-0000-0000-0000-000000000001'$$, 'an unfinished draft still saves');
select lives_ok($$update ger_reports set status='submitted', reporter_signature='Test Staff' where id='f1030000-0000-0000-0000-000000000001'$$, 'a complete report is submitted');

reset role;
-- The shared demo sign-in (#720) is held per request, not per table, so an event report's sign-off is
-- covered without a policy of its own. One request as the API makes it; always
-- undone; answers 'saved' or the code that refused it.
create function pg_temp.demo_request(p_user text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
  set local role authenticated;
  perform public.require_live_auth_session();
  execute p_sql;
  raise exception 'saved' using errcode = 'ZZ001';
exception when others then
  return case when sqlstate = 'ZZ001' then 'saved' else sqlstate end;
end;
$$;
select is(pg_temp.demo_request('d1030000-0000-0000-0000-000000000001', $q$update public.ger_reports set status='returned', review_note='Say where.', reviewed_by_user_id='d1030000-0000-0000-0000-000000000001' where id='f1030000-0000-0000-0000-000000000001'$q$), 'saved', 'a manager outside the demo reviews a report');
insert into private.demo_agencies (agency_id) values ('a1030000-0000-0000-0000-000000000001');
select is(pg_temp.demo_request('d1030000-0000-0000-0000-000000000001', $q$update public.ger_reports set status='returned', review_note='Say where.', reviewed_by_user_id='d1030000-0000-0000-0000-000000000001' where id='f1030000-0000-0000-0000-000000000001'$q$), '25006', 'the same manager in the shared demo cannot');
delete from private.demo_agencies where agency_id = 'a1030000-0000-0000-0000-000000000001';

set local role authenticated;

-- 2. Review time ---------------------------------------------------------
select pg_temp.act_as('d1030000-0000-0000-0000-000000000001');
select lives_ok($$update ger_reports set status='returned', review_note='Say where.', reviewed_by_user_id='d1030000-0000-0000-0000-000000000001', reviewed_at='2020-01-01' where id='f1030000-0000-0000-0000-000000000001'$$, 'a manager returns it with a made-up time');
select is((select reviewed_at from ger_reports where id='f1030000-0000-0000-0000-000000000001'), now(), 'the review carries the database''s time');
select pg_temp.act_as('d1030000-0000-0000-0000-000000000002');
update ger_reports set status='submitted' where id='f1030000-0000-0000-0000-000000000001';
select is((select status from ger_reports where id='f1030000-0000-0000-0000-000000000001'), 'submitted', 'a returned report can be sent in again');
select pg_temp.act_as('d1030000-0000-0000-0000-000000000001');
update ger_reports set status='approved', review_note='ok', reviewed_by_user_id='d1030000-0000-0000-0000-000000000001', reviewed_at=null where id='f1030000-0000-0000-0000-000000000001';
select is((select reviewed_at from ger_reports where id='f1030000-0000-0000-0000-000000000001'), now(), 'an approval with no time sent is stamped too');

-- The review cannot be rewritten once it is approved. The workflow guard
-- (20261027120000) refuses the whole save, so nothing is left to restore.
select throws_ok($$update ger_reports set reviewed_at='2020-01-01' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'the approver cannot backdate the approval');
select throws_ok($$update ger_reports set reviewed_at='2020-01-01', investigation_notes='Called the family.' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'or hide the new time in a follow-up edit');
select throws_ok($$update ger_reports set status='approved', reviewed_at='2020-01-01' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'or send the approval again with an old time');
select pg_temp.act_as('d1030000-0000-0000-0000-000000000003');
select throws_ok($$update ger_reports set reviewed_by_user_id='d1030000-0000-0000-0000-000000000003' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'a second manager cannot take over the review');
select throws_ok($$update ger_reports set status='approved', reviewed_by_user_id='d1030000-0000-0000-0000-000000000003', reviewed_at=now() where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'or approve it again as themselves');
select throws_ok($$update ger_reports set reviewed_by_user_id=null, reviewed_at=null where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'or clear who reviewed it');
select throws_ok($$update ger_reports set review_note='Changed.' where id='f1030000-0000-0000-0000-000000000001'$$,
  '23514', 'Review fields may only change through a review decision.', 'or reword the review note');
select lives_ok($$update ger_reports set investigation_notes='Called the family.' where id='f1030000-0000-0000-0000-000000000001'$$, 'a second manager can still work the follow-up');
select is((select concat_ws(' ', status, reviewed_by_user_id, reviewed_at = now(), review_note) from ger_reports where id='f1030000-0000-0000-0000-000000000001'),
  'approved d1030000-0000-0000-0000-000000000001 t ok', 'the approval is as the approver left it');
select pg_temp.act_as('d1030000-0000-0000-0000-000000000001');

-- 3. Closing time and who ------------------------------------------------
update ger_reports set resolved_by_user_id='d1030000-0000-0000-0000-000000000003', resolved_at='2020-01-01'
 where id='f1030000-0000-0000-0000-000000000001';
select is((select resolved_by_user_id is null and resolved_at is null from ger_reports where id='f1030000-0000-0000-0000-000000000001'),
  true, 'a closer and time cannot be planted before resolution');
select lives_ok($$update ger_reports set resolution_status='resolved', closure_note='Healed.', resolved_by_user_id='d1030000-0000-0000-0000-000000000001', resolved_at='2020-01-01' where id='f1030000-0000-0000-0000-000000000001'$$, 'a manager closes it with an old time');
select is((select resolved_at from ger_reports where id='f1030000-0000-0000-0000-000000000001'), now(), 'the closing carries the database''s time');
select is((select resolved_by_user_id::text from ger_reports where id='f1030000-0000-0000-0000-000000000001'), 'd1030000-0000-0000-0000-000000000001', 'and the person who closed it');
select lives_ok($$update ger_reports set resolved_at='2019-01-01', resolved_by_user_id='d1030000-0000-0000-0000-000000000002' where id='f1030000-0000-0000-0000-000000000001'$$, 'the closing is edited again');
select is((select resolved_by_user_id::text || ' ' || (resolved_at = now())::text from ger_reports where id='f1030000-0000-0000-0000-000000000001'), 'd1030000-0000-0000-0000-000000000001 true', 'it cannot be backdated or reassigned afterwards');
select pg_temp.act_as('d1030000-0000-0000-0000-000000000003');
update ger_reports set resolved_at='2018-01-01', resolved_by_user_id='d1030000-0000-0000-0000-000000000003', closure_note='Checked again.' where id='f1030000-0000-0000-0000-000000000001';
select is((select resolved_by_user_id::text || ' ' || (resolved_at = now())::text from ger_reports where id='f1030000-0000-0000-0000-000000000001'), 'd1030000-0000-0000-0000-000000000001 true', 'a second manager cannot take over the original sign-off');
update ger_reports set resolution_status='in_progress' where id='f1030000-0000-0000-0000-000000000001';
select is((select resolution_status from ger_reports where id='f1030000-0000-0000-0000-000000000001'), 'in_progress', 'it can still be reopened');
update ger_reports set resolved_by_user_id='d1030000-0000-0000-0000-000000000003', resolved_at='2017-01-01'
 where id='f1030000-0000-0000-0000-000000000001';
select is((select resolved_by_user_id::text || ' ' || (resolved_at = now())::text from ger_reports where id='f1030000-0000-0000-0000-000000000001'),
  'd1030000-0000-0000-0000-000000000001 true', 'reopening cannot rewrite the earlier sign-off');
reset role;
select * from finish();
rollback;
