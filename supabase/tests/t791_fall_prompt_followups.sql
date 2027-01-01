-- T791 follow-ups: the due time in the notice is on the agency's own clock,
-- and a task comment that newly says a fall asks again after a dismissal.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(40);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Agency 1 is on Mountain time. Agency 2 has no time zone set.
insert into agencies (id, name, agency_code, state_code, status, timezone) values
 ('a7920000-0000-0000-0000-000000000001','Mountain agency','FALLM-MO','MO','active','America/Denver'),
 ('a7920000-0000-0000-0000-000000000002','Other agency','FALLO-MO','MO','active',null);
insert into programs (id,agency_id,name) select ('b7920000-0000-0000-0000-00000000000' || n)::uuid, ('a7920000-0000-0000-0000-00000000000' || n)::uuid, 'Program' from generate_series(1,2) n;
insert into sites (id,agency_id,program_id,name) select ('c7920000-0000-0000-0000-00000000000' || n)::uuid, ('a7920000-0000-0000-0000-00000000000' || n)::uuid, ('b7920000-0000-0000-0000-00000000000' || n)::uuid, 'Home' from generate_series(1,2) n;
-- 1 administrator, 2 house manager, 3 writer, 4 another DSP, 5 HR; 6 and 7
-- are the other agency's administrator and writer.
insert into auth.users (id,email) select ('d7920000-0000-0000-0000-00000000000' || n)::uuid, 'fallup' || n || '@example.invalid' from generate_series(1,7) n;
update profiles set home_agency_id = case when right(id::text, 1) in ('6','7') then 'a7920000-0000-0000-0000-000000000002'::uuid else 'a7920000-0000-0000-0000-000000000001'::uuid end,
  active = true, must_change_password = false where id::text like 'd7920000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id) values
 ('a7920000-0000-0000-0000-000000000001','d7920000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a7920000-0000-0000-0000-000000000001','d7920000-0000-0000-0000-000000000002','manager','house_manager','c7920000-0000-0000-0000-000000000001'),
 ('a7920000-0000-0000-0000-000000000001','d7920000-0000-0000-0000-000000000003','dsp','dsp','c7920000-0000-0000-0000-000000000001'),
 ('a7920000-0000-0000-0000-000000000001','d7920000-0000-0000-0000-000000000004','dsp','dsp','c7920000-0000-0000-0000-000000000001'),
 ('a7920000-0000-0000-0000-000000000001','d7920000-0000-0000-0000-000000000005','manager','hr',null),
 ('a7920000-0000-0000-0000-000000000002','d7920000-0000-0000-0000-000000000006','administrator','administrator',null),
 ('a7920000-0000-0000-0000-000000000002','d7920000-0000-0000-0000-000000000007','dsp','dsp','c7920000-0000-0000-0000-000000000002');
select provision_agency_roles(('a7920000-0000-0000-0000-00000000000' || n)::uuid) from generate_series(1,2) n;
-- Persons 1 to 3 are in agency 1; person 4 is in agency 2.
insert into individuals (id,agency_id,site_id,full_name,date_of_birth)
select ('e7920000-0000-0000-0000-00000000000' || n)::uuid, ('a7920000-0000-0000-0000-00000000000' || (1 + n / 4))::uuid,
  ('c7920000-0000-0000-0000-00000000000' || (1 + n / 4))::uuid, 'Person ' || n, '1980-01-01' from generate_series(1,4) n;
insert into isp_scoring_methods (id,agency_id,name,levels,created_by) values
 ('17920000-0000-0000-0000-000000000001','a7920000-0000-0000-0000-000000000001','Yes/No','[]','d7920000-0000-0000-0000-000000000001'),
 ('17920000-0000-0000-0000-000000000002','a7920000-0000-0000-0000-000000000002','Yes/No','[]','d7920000-0000-0000-0000-000000000006');
insert into isp_programs (id,agency_id,individual_id,plan_year,name,effective_on,expires_on,scoring_method_id,status,created_by)
select ('27920000-0000-0000-0000-00000000000' || n)::uuid, ('a7920000-0000-0000-0000-00000000000' || (1 + n / 4))::uuid, ('e7920000-0000-0000-0000-00000000000' || n)::uuid,
  '2026','Program','2026-01-01','2026-12-31', ('17920000-0000-0000-0000-00000000000' || (1 + n / 4))::uuid, 'approved', 'd7920000-0000-0000-0000-000000000001'
from generate_series(1,4) n;
-- Task pt is program p's task t.
insert into isp_program_tasks (id,program_id,title)
select ('37920000-0000-0000-0000-0000000000' || p || t)::uuid, ('27920000-0000-0000-0000-00000000000' || p)::uuid, 'Task ' || t
from generate_series(1,4) p, generate_series(1,2) t;

create function pg_temp.act_as(p_n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub','d7920000-0000-0000-0000-00000000000' || p_n)::text, true);
$$;
create function pg_temp.note_id(p_id int) returns uuid language sql as $$ select ('47920000-0000-0000-0000-' || lpad(p_id::text, 12, '0'))::uuid; $$;
create function pg_temp.scores(p_id int, p_person int, p_one text, p_two text) returns void language sql as $$
  insert into public.shift_note_task_scores (note_id, task_id, level_id, comment)
  select pg_temp.note_id(p_id), ('37920000-0000-0000-0000-0000000000' || p_person || t)::uuid, gen_random_uuid(), c
  from (values (1, p_one), (2, p_two)) v(t, c) where c is not null;
$$;
-- The two saves the app makes: the note, then its comments. An edit replaces
-- every comment, whether or not it changed.
create function pg_temp.save(p_id int, p_person int, p_author int, p_day date, p_text text, p_one text default null, p_two text default null) returns void language plpgsql as $$
begin
  update public.shift_notes set summary = p_text, note_date = p_day, updated_at = now() where id = pg_temp.note_id(p_id);
  if found then
    delete from public.shift_note_task_scores where note_id = pg_temp.note_id(p_id);
  else
    insert into public.shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id)
    values (pg_temp.note_id(p_id), ('a7920000-0000-0000-0000-00000000000' || (1 + p_person / 4))::uuid, ('e7920000-0000-0000-0000-00000000000' || p_person)::uuid,
      ('27920000-0000-0000-0000-00000000000' || p_person)::uuid, p_day, '7a–3p', p_text, ('d7920000-0000-0000-0000-00000000000' || p_author)::uuid);
  end if;
  perform pg_temp.scores(p_id, p_person, p_one, p_two);
end $$;
create function pg_temp.prompts(p_person int) returns text language sql security definer as $$
  select string_agg(ltrim(right(note_id::text, 12), '0') || ':' || status, ',' order by note_id, status desc) from public.fall_report_prompts
  where individual_id = ('e7920000-0000-0000-0000-00000000000' || p_person)::uuid;
$$;
create function pg_temp.open_prompt(p_person int) returns uuid language sql security definer as $$
  select id from public.fall_report_prompts where status = 'open' and individual_id = ('e7920000-0000-0000-0000-00000000000' || p_person)::uuid;
$$;
create function pg_temp.told(p_prompt uuid, p_kind text) returns text language sql security definer as $$
  select string_agg(right(user_id::text, 1), ',' order by user_id) from public.notifications where dedupe_key like 'fall_prompt:' || p_prompt || ':' || p_kind || ':%';
$$;
create function pg_temp.body(p_prompt uuid) returns text language sql security definer as $$
  select body from public.notifications where dedupe_key like 'fall_prompt:' || p_prompt || ':needed:%' limit 1;
$$;
create function pg_temp.due(p_prompt uuid, p_zone text) returns text language sql security definer as $$
  select to_char(due_at at time zone p_zone, 'Mon FMDD, FMHH12:MI AM') from public.fall_report_prompts where id = p_prompt;
$$;
create function pg_temp.sweep(p_after interval) returns int language sql security definer as $$
  select private.sweep_fall_prompts('a7920000-0000-0000-0000-000000000001', now() + p_after);
$$;
create function pg_temp.set_zone(p_n int, p_zone text) returns void language sql security definer as $$
  update public.agencies set timezone = p_zone where id = ('a7920000-0000-0000-0000-00000000000' || p_n)::uuid;
$$;

-- 1. The agency's own clock ----------------------------------------------------
select pg_temp.act_as(3);
set local role authenticated;
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.');
select is(substring(pg_temp.body(pg_temp.open_prompt(1)) from 'report by (.*), or say'), pg_temp.due(pg_temp.open_prompt(1), 'America/Denver') || ' Mountain time',
  'the due time is on the agency''s clock, and says which');
select is(pg_temp.sweep('23 hours 59 minutes'), 0, 'a time zone does not move the deadline itself: not late a minute before');
select is(pg_temp.sweep('24 hours 1 minute'), 1, 'and late a minute after');
select pg_temp.act_as(7);
select pg_temp.save(2, 4, 7, '2026-12-10', 'He fell and cut his hand.');
select is(substring(pg_temp.body(pg_temp.open_prompt(4)) from 'report by (.*), or say'), pg_temp.due(pg_temp.open_prompt(4), 'America/Chicago'),
  'an agency with no time zone set reads Central, as before');
select dismiss_fall_prompt(pg_temp.open_prompt(4), 'Paper cut');
select pg_temp.set_zone(2, 'Not/AZone');
select pg_temp.save(3, 4, 7, '2026-12-14', 'He fell and hurt his knee.');
select is(substring(pg_temp.body(pg_temp.open_prompt(4)) from 'report by (.*), or say'), pg_temp.due(pg_temp.open_prompt(4), 'America/Chicago'),
  'a time zone the server does not know reads Central, and still asks');
select dismiss_fall_prompt(pg_temp.open_prompt(4), 'Old injury');
select pg_temp.set_zone(2, 'America/Phoenix');
select pg_temp.save(4, 4, 7, '2026-12-18', 'He fell and hurt his back.');
select is(substring(pg_temp.body(pg_temp.open_prompt(4)) from 'report by (.*), or say'), pg_temp.due(pg_temp.open_prompt(4), 'America/Phoenix') || ' Arizona time',
  'each agency has its own');

-- 2. A comment that newly says a fall, after a dismissal ------------------------
select pg_temp.act_as(3);
select throws_ok($$select dismiss_fall_prompt(pg_temp.open_prompt(1), E' \n ')$$, '23514', 'Say why no event report is needed.', 'a blank reason is refused');
select dismiss_fall_prompt(pg_temp.open_prompt(1), 'Old bruise, no fall today');
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.', 'Walked to the mailbox');
select is(pg_temp.prompts(1), '1:dismissed', 'adding a comment about something else does not ask again');
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.', 'Tripped on the curb and scraped her elbow');
select is(pg_temp.prompts(1), '1:open,1:dismissed', 'a comment that newly says a fall does');
select is(pg_temp.told(pg_temp.open_prompt(1), 'needed'), '3', 'and its author is told again');
select is((select dismiss_reason from fall_report_prompts where status = 'dismissed' and individual_id = 'e7920000-0000-0000-0000-000000000001'), 'Old bruise, no fall today', 'the first answer stays on the record');
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.', 'Tripped on the curb and scraped her elbow', 'Also slipped in the hall and hurt her hip');
select is(pg_temp.prompts(1), '1:open,1:dismissed', 'while it is open, nothing asks twice');

-- Who may answer the new one.
select pg_temp.act_as(4);
select is((select count(*)::int from fall_report_prompts), 0, 'another direct support professional cannot see it');
select throws_ok($$select dismiss_fall_prompt(pg_temp.open_prompt(1), 'No')$$, '42501', null, 'or close it');
select pg_temp.act_as(5);
select is((select count(*)::int from fall_report_prompts), 0, 'HR cannot see it');
select throws_ok($$select dismiss_fall_prompt(pg_temp.open_prompt(1), 'No')$$, '42501', null, 'or close it');
select pg_temp.act_as(6);
select is((select count(*)::int from fall_report_prompts where agency_id = 'a7920000-0000-0000-0000-000000000001'), 0, 'another agency''s administrator cannot see it');
select throws_ok($$select dismiss_fall_prompt(pg_temp.open_prompt(1), 'No')$$, '42501', null, 'or close it');
select throws_ok($$select dismiss_fall_prompt(null, 'No')$$, '42501', null, 'a reminder that does not exist reads the same');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select dismiss_fall_prompt(pg_temp.open_prompt(1), 'No')$$, '42501', null, 'a session with no user cannot close it');
reset role;
select ok(not has_function_privilege('anon', 'public.dismiss_fall_prompt(uuid, text)', 'execute')
  and not has_table_privilege('anon', 'public.fall_report_prompts', 'select'), 'signed out, there is nothing to call or read');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated']) r
  where n.nspname = 'private' and p.proname in ('agency_clock_time', 'note_fall_parts', 'forget_unsaid_falls', 'check_note_for_fall', 'notify_fall_prompt', 'shift_notes_fall_prompt', 'shift_note_scores_fall_prompt')
    and has_function_privilege(r, p.oid, 'execute')), 0, 'the helpers cannot be called directly');
select is((select count(*)::int from pg_proc where proname = 'check_note_for_fall'), 1, 'and the old check is gone');
set local role authenticated;

-- Dismissing the second one covers everything the note says by then.
select pg_temp.act_as(3);
create temp table second on commit drop as select pg_temp.open_prompt(1) as id;
select dismiss_fall_prompt((select id from second), 'Same old bruise');
select is(pg_temp.told((select id from second), 'dismissed'), '1,2', 'the managers are told when the writer closes it');
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.', 'Tripped on the curb and scraped her elbow', 'Also slipped in the hall and hurt her hip');
select is(pg_temp.prompts(1), '1:dismissed,1:dismissed', 'saving the same words again does not bring it back');
select pg_temp.save(1, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her left knee.', 'Tripped on the curb, scraped her elbow, cleaned it', 'Also slipped in the hall and hurt her hip');
select is(pg_temp.prompts(1), '1:dismissed,1:dismissed', 'nor does rewording them');
select pg_temp.save(1, 1, 3, '2026-12-10', 'Quiet shift.', null, 'Also slipped in the hall and hurt her hip');
select pg_temp.save(1, 1, 3, '2026-12-10', 'Quiet shift.', 'Walked well', 'Also slipped in the hall and hurt her hip');
select is(pg_temp.prompts(1), '1:dismissed,1:dismissed', 'nor does taking some of them out');
select pg_temp.save(1, 1, 3, '2026-12-10', 'Quiet shift.', 'She fell off the porch and broke her wrist', 'Also slipped in the hall and hurt her hip');
select is(pg_temp.prompts(1), '1:open,1:dismissed,1:dismissed', 'a comment that stopped saying a fall and says one again does');
select pg_temp.act_as(2);
select dismiss_fall_prompt(pg_temp.open_prompt(1), 'Checked in person');
select is((select count(*)::int from fall_report_prompts where individual_id = 'e7920000-0000-0000-0000-000000000001' and status = 'open'), 0, 'a manager can close it');
reset role;
select is((select count(*)::int from notifications n join fall_report_prompts p on n.dedupe_key like 'fall_prompt:' || p.id || ':dismissed:%' where p.dismiss_reason = 'Checked in person'), 0, 'and nobody is told, because a manager did it');
set local role authenticated;

-- 3. One fall, one reminder, across notes and reports ---------------------------
select pg_temp.act_as(3);
select pg_temp.save(5, 2, 3, '2026-12-10', 'She fell and has a sore hip.');
select dismiss_fall_prompt(pg_temp.open_prompt(2), 'Sore from exercise');
select pg_temp.save(6, 2, 3, '2026-12-11', 'She fell on the ramp and cut her lip.');
select is(pg_temp.prompts(2), '5:dismissed,6:open', 'the next day''s note asks about its own fall');
select pg_temp.save(5, 2, 3, '2026-12-10', 'She fell and has a sore hip.', 'Fell on the ramp and cut her lip');
select is(pg_temp.prompts(2), '5:dismissed,6:open', 'a comment about a fall already being asked about does not ask twice');
insert into ger_reports (id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id) values
 ('57920000-0000-0000-0000-000000000001','a7920000-0000-0000-0000-000000000001','c7920000-0000-0000-0000-000000000001','e7920000-0000-0000-0000-000000000002','2026-12-11','Fall','Moderate','What happened.','Test Staff','Test Staff','2026-12-20','d7920000-0000-0000-0000-000000000003');
update ger_reports set status = 'submitted' where id = '57920000-0000-0000-0000-000000000001';
select pg_temp.save(5, 2, 3, '2026-12-10', 'She fell and has a sore hip.', 'Fell on the ramp and cut her lip', 'Bruise from the fall on her chin');
select is(pg_temp.prompts(2), '5:dismissed,6:reported', 'nor one that has its report');

-- 4. Statements split between the note and a comment ------------------------------
select pg_temp.save(7, 3, 3, '2026-12-10', 'She fell in the hall.', 'Bruise on her arm');
select is(pg_temp.prompts(3), '7:open', 'a fall in the note and the injury in a comment count together');
select dismiss_fall_prompt(pg_temp.open_prompt(3), 'Bruise is from a blood draw');
select pg_temp.save(7, 3, 3, '2026-12-10', 'She fell in the hall.', 'Bruise on her arm, fading');
select is(pg_temp.prompts(3), '7:dismissed', 'and stay answered together');
select pg_temp.save(7, 3, 3, '2026-12-10', 'She fell in the hall.', 'Bruise on her arm, fading', 'She fell again and hit her head');
select is(pg_temp.prompts(3), '7:open,7:dismissed', 'until a comment says a fall with an injury by itself');

-- 5. Falls dismissed before this change, and comments saved one at a time ---------
select dismiss_fall_prompt(pg_temp.open_prompt(3), 'Bumped, no fall');
update shift_note_task_scores set comment = 'She fell again and hit her head, ice applied' where task_id = '37920000-0000-0000-0000-000000000032';
select is(pg_temp.prompts(3), '7:dismissed,7:dismissed', 'rewording one comment in place does not ask again');
update shift_note_task_scores set comment = 'Calm evening' where task_id = '37920000-0000-0000-0000-000000000032';
update shift_note_task_scores set comment = 'She slid off the bed and cut her foot' where task_id = '37920000-0000-0000-0000-000000000032';
select is(pg_temp.prompts(3), '7:open,7:dismissed,7:dismissed', 'one that newly says a fall does');
select dismiss_fall_prompt(pg_temp.open_prompt(3), 'Old cut');
select is((select count(*)::int from fall_report_prompts where status = 'dismissed' and said_when_dismissed = '{}'), 0, 'every dismissal keeps which parts of the note it answered');
select ok((select bool_and(array_to_string(said_when_dismissed, ' ') !~* 'fell|cut|bed') from fall_report_prompts where status = 'dismissed'), 'but none of the note''s words');

select * from finish();
rollback;
