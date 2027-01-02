-- PR #105: a health record that raised an alert waits until someone who
-- oversees care says what they did about it. Proves which records wait, who may
-- review them, and that the note, name and time cannot be faked.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(33);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- 1. Which records raise an alert. src/data/healthReview.test.ts reads these
--    same rows and puts them through the app's rule, so the two cannot drift.
create temp table alert_case(kind text, details jsonb, flagged boolean, alerts boolean);
insert into alert_case values
 ('sleep','{}',false,false),
 ('lab','{}',true,true),
 ('infection','{"confirmedPositive":"yes"}',false,true),
 ('infection','{"confirmedPositive":"no"}',false,false),
 ('seizure','{}',false,true),
 ('seizure','{"entryType":"seizure"}',false,true),
 ('seizure','{"entryType":"no activity"}',false,false),
 ('intake','{"portion":"Refused"}',false,true),
 ('intake','{"entryType":"fluid","portion":"Refused"}',false,false),
 ('intake','{"portion":"All"}',false,false),
 ('elimination','{"bloodPresent":"yes"}',false,true),
 ('elimination','{"entryType":"nonsense","bloodPresent":"yes"}',false,true),
 ('elimination','{"entryType":"urination","bloodPresent":"yes"}',false,false),
 ('vitals','{"temperatureF":"100.4"}',false,true),
 ('vitals','{"temperatureF":"100.3"}',false,false),
 ('vitals','{"temperatureF":"95"}',false,true),
 ('vitals','{"temperatureF":"warm"}',false,false),
 ('vitals','{"temperatureF":" 101 "}',false,true),
 ('vitals','{"systolic":"140"}',false,true),
 ('vitals','{"systolic":"139","diastolic":"89"}',false,false),
 ('vitals','{"systolic":"89"}',false,true),
 ('vitals','{"diastolic":"90"}',false,true),
 ('vitals','{"diastolic":"59"}',false,true),
 ('vitals','{"pulse":"101"}',false,true),
 ('vitals','{"pulse":"100"}',false,false),
 ('vitals','{"pulse":"59"}',false,true),
 ('vitals','{"respirations":"21"}',false,true),
 ('vitals','{"respirations":"11"}',false,true),
 ('vitals','{"respirations":"12"}',false,false),
 ('vitals','{"oxygenSaturation":"91.9"}',false,true),
 ('vitals','{"oxygenSaturation":"92"}',false,false),
 ('vitals','{"oxygenSaturation":""}',false,false),
 ('skin','{"observation":"Open area / breakdown"}',false,true),
 ('skin','{"changeSinceLast":"Worse"}',false,true),
 ('skin','{"changeSinceLast":"Improving"}',false,false),
 ('glucose','{"readingMgDl":"69"}',false,true),
 ('glucose','{"readingMgDl":"70"}',false,false),
 ('glucose','{"readingMgDl":"250"}',false,false),
 ('glucose','{"readingMgDl":"251"}',false,true),
 ('weight','{"weightLb":"90"}',false,false);
select is_empty($$select * from alert_case where private.health_entry_needs_alert(kind, details, flagged) is distinct from alerts$$,
  'the database and the app agree on which records raise an alert');

-- 2. People --------------------------------------------------------------
insert into agencies (id, name, agency_code, state_code, status) values
 ('a1050000-0000-0000-0000-000000000001','Review agency','REVIEW-MO','MO','active'),
 ('a1050000-0000-0000-0000-000000000002','Other agency','REVIEWB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b1050000-0000-0000-0000-000000000001','a1050000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c1050000-0000-0000-0000-000000000001','a1050000-0000-0000-0000-000000000001','b1050000-0000-0000-0000-000000000001','Home A'),
 ('c1050000-0000-0000-0000-000000000002','a1050000-0000-0000-0000-000000000001','b1050000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d1050000-0000-0000-0000-000000000001','rev-dsp@example.invalid'),
 ('d1050000-0000-0000-0000-000000000002','rev-hm-a@example.invalid'),
 ('d1050000-0000-0000-0000-000000000003','rev-hm-b@example.invalid'),
 ('d1050000-0000-0000-0000-000000000004','rev-auditor@example.invalid'),
 ('d1050000-0000-0000-0000-000000000005','rev-admin@example.invalid'),
 ('d1050000-0000-0000-0000-000000000006','rev-other@example.invalid');
update profiles set must_change_password=false where id::text like 'd1050000-%';
update profiles set full_name='House Manager A' where id='d1050000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000001','dsp','dsp','c1050000-0000-0000-0000-000000000001'),
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000002','manager','house_manager','c1050000-0000-0000-0000-000000000001'),
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000003','manager','house_manager','c1050000-0000-0000-0000-000000000002'),
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000004','auditor','auditor',null),
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000005','administrator','administrator',null),
 ('a1050000-0000-0000-0000-000000000002','d1050000-0000-0000-0000-000000000006','administrator','administrator',null);
select provision_agency_roles('a1050000-0000-0000-0000-000000000001');
select provision_agency_roles('a1050000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e1050000-0000-0000-0000-000000000001','a1050000-0000-0000-0000-000000000001','c1050000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a1050000-0000-0000-0000-000000000001','d1050000-0000-0000-0000-000000000001','e1050000-0000-0000-0000-000000000001','c1050000-0000-0000-0000-000000000001');
insert into health_track_entries(id,agency_id,individual_id,kind,occurred_on,title,details,recorded_by_user_id,created_at) values
 ('f1050000-0000-0000-0000-000000000001','a1050000-0000-0000-0000-000000000001','e1050000-0000-0000-0000-000000000001','vitals','2027-01-01','Temp 102','{"temperatureF":"102"}','d1050000-0000-0000-0000-000000000001','2027-01-01 06:30Z'),
 ('f1050000-0000-0000-0000-000000000002','a1050000-0000-0000-0000-000000000001','e1050000-0000-0000-0000-000000000001','vitals','2027-01-01','Temp 98.6','{"temperatureF":"98.6"}','d1050000-0000-0000-0000-000000000001','2027-01-01 06:30Z'),
 ('f1050000-0000-0000-0000-000000000003','a1050000-0000-0000-0000-000000000001','e1050000-0000-0000-0000-000000000001','seizure','2026-12-20','Seizure','{}','d1050000-0000-0000-0000-000000000001','2026-12-20 12:00Z'),
 ('f1050000-0000-0000-0000-000000000004','a1050000-0000-0000-0000-000000000001','e1050000-0000-0000-0000-000000000001','seizure','2027-01-01','Seizure','{}','d1050000-0000-0000-0000-000000000001','2027-01-01 06:30Z');
create function pg_temp.act_as(p_n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub','d1050000-0000-0000-0000-00000000000' || p_n)::text, true);
$$;
create function pg_temp.waiting(p_agency int default 1) returns text language sql as $$
  select string_agg(right(id::text, 1), ',' order by id) from public.health_entries_to_review(('a1050000-0000-0000-0000-00000000000' || p_agency)::uuid);
$$;
create function pg_temp.review(p_n int, p_note text) returns uuid language sql as $$
  select public.review_health_track_entry(('f1050000-0000-0000-0000-00000000000' || p_n)::uuid, p_note);
$$;

-- The shared demo sign-in (#720) is held per request, not per table, so a review is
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
select is(pg_temp.demo_request('d1050000-0000-0000-0000-000000000002', $q$select public.review_health_track_entry('f1050000-0000-0000-0000-000000000001','Called the nurse.')$q$), 'saved', 'a manager outside the demo reviews a record');
insert into private.demo_agencies (agency_id) values ('a1050000-0000-0000-0000-000000000001');
select is(pg_temp.demo_request('d1050000-0000-0000-0000-000000000002', $q$select public.review_health_track_entry('f1050000-0000-0000-0000-000000000001','Called the nurse.')$q$), '25006', 'the same manager in the shared demo cannot');
select is(pg_temp.demo_request('d1050000-0000-0000-0000-000000000002', $q$do $x$ begin if (select count(*) from public.health_entries_to_review('a1050000-0000-0000-0000-000000000001')) <> 2 then raise exception 'no list'; end if; end $x$$q$), 'saved', 'but still sees what is waiting');
delete from private.demo_agencies where agency_id = 'a1050000-0000-0000-0000-000000000001';

-- 3. Who sees the list ---------------------------------------------------
select ok(not has_function_privilege('anon','public.health_entries_to_review(uuid,uuid)','execute')
  and not has_function_privilege('anon','public.review_health_track_entry(uuid,text)','execute'), 'signed-out callers reach neither');
set local role authenticated;
select pg_temp.act_as(2);
select is(pg_temp.waiting(), '1,4', 'the home''s manager sees what raised an alert; records from before this began are not asked for');
select pg_temp.act_as(5);
select is(pg_temp.waiting(), '1,4', 'so does an administrator');
select pg_temp.act_as(3);
select is(pg_temp.waiting(), null, 'another home''s manager does not');
select pg_temp.act_as(1);
select is(pg_temp.waiting(), null, 'nor the DSP, who cannot review');
select pg_temp.act_as(6);
select is(pg_temp.waiting(1), null, 'nor another agency''s administrator');

-- 4. Who may review ------------------------------------------------------
select throws_ok($$select pg_temp.review(1,'Seen')$$, '42501', null, 'another agency cannot review');
select pg_temp.act_as(1);
select throws_ok($$select pg_temp.review(1,'Seen')$$, '42501', null, 'the DSP who wrote it cannot');
select pg_temp.act_as(3);
select throws_ok($$select pg_temp.review(1,'Seen')$$, '42501', null, 'another home''s manager cannot');
select pg_temp.act_as(4);
select throws_ok($$select pg_temp.review(1,'Seen')$$, '42501', null, 'an auditor cannot');
select pg_temp.act_as(2);
select throws_ok($$select pg_temp.review(2,'Seen')$$, 'P0001', 'This health record does not need review.', 'a normal record cannot be signed off');
select throws_ok($$select pg_temp.review(1,'  ')$$, 'P0001', 'Say what was done about this record.', 'a note is needed');
select throws_ok($$select pg_temp.review(1,repeat('x',501))$$, 'P0001', null, 'of a readable length');
select lives_ok($$select pg_temp.review(1,' Called the nurse. ')$$, 'the home''s manager reviews it');
select is((select note || '|' || reviewed_by_name || '|' || (reviewed_at > now() - interval '1 minute') from health_track_reviews), 'Called the nurse.|House Manager A|true', 'kept with their name and the database''s time');
select is(pg_temp.waiting(), '4', 'it leaves the list');
select throws_ok($$select pg_temp.review(1,'Seen twice')$$, 'P0001', 'This health record does not need review.', 'a completed review cannot be recorded again');
select throws_ok($$insert into health_track_reviews(agency_id,entry_id,individual_id,note,reviewed_by,reviewed_by_name) select agency_id,id,individual_id,'x',recorded_by_user_id,'Someone' from health_track_entries where right(id::text,1)='4'$$, '42501', null, 'a review cannot be written directly');
select throws_ok($$update health_track_reviews set note='changed'$$, '42501', null, 'changed');
select throws_ok($$delete from health_track_reviews$$, '42501', null, 'or deleted');
select pg_temp.act_as(4);
select is((select count(*)::int from health_track_reviews), 1, 'an auditor can read it');
select pg_temp.act_as(3);
select is((select count(*)::int from health_track_reviews), 0, 'another home cannot');

-- 5. Corrections ---------------------------------------------------------
select pg_temp.act_as(2);
select correct_health_track_entry('f1050000-0000-0000-0000-000000000004','Wrong box','seizure','2027-01-01','No seizure activity','{"entryType":"no activity"}'::jsonb,false,'');
select is(pg_temp.waiting(), '4', 'correcting a record to normal does not clear it');
select lives_ok($$select pg_temp.review(4,'Checked with staff. No seizure.')$$, 'it is reviewed');
select is(pg_temp.waiting(), null, 'and then clears');

-- 6. Voided and discharged -----------------------------------------------
select lives_ok($$select void_health_track_entry('f1050000-0000-0000-0000-000000000003','Wrong person')$$, 'a record is voided');
select throws_ok($$select pg_temp.review(3,'Seen')$$, 'P0001', null, 'a voided record is not reviewed');
select pg_temp.act_as(5);
select discharge_individual('e1050000-0000-0000-0000-000000000001','moved_to_another_provider','Moved');
select throws_ok($$select pg_temp.review(2,'Seen')$$, '42501', null, 'nor a discharged person''s');
reset role;
select has_trigger('public','health_track_reviews','zz_discharged_read_only','the chart guard covers the new table');
select * from finish();
rollback;
