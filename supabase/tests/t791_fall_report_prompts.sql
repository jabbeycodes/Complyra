-- T791: a shift note that says someone fell and was hurt asks for an event
-- report, once, tells the right people, and is escalated if ignored.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- The same list as src/data/fallPrompts.cases.ts.
create temp table fall_case (is_fall boolean, note text) on commit drop;
insert into fall_case values
  (true, 'She fell in the bathroom and has a bruise on her knee.'),
  (true, 'Had a fall at 2:15 p.m. Swelling on left wrist, ice applied.'),
  (true, 'Slipped in the shower and hit her head.'),
  (true, 'Staff found him on the floor. Small cut above the eye.'),
  (true, 'She wasn’t hurt at first, but after the fall her ankle was swollen.'),
  (true, 'Staff did not witness the fall. She has a scrape on her elbow.'),
  (true, 'No bleeding, bruise on left knee after she fell.'),
  (true, 'No injuries - bruise found later on arm from the fall.'),
  (true, 'She is a fall risk. Today she tripped on the rug and sprained her ankle.'),
  (true, 'He lost his balance and fell, taken to the ER.'),
  (true, 'FELL OFF THE CURB; BROKE HER WRIST'),
  (true, 'She did not go to the hospital after she fell, but she is sore.'),
  (false, 'She fell in the hallway. No injuries.'),
  (false, 'She fell but was not hurt and denies any pain.'),
  (false, 'He fell. No bruising or swelling, no complaints of pain.'),
  (false, 'No falls or injuries this shift.'),
  (false, 'No slips, trips, or falls. She cut vegetables for dinner.'),
  (false, 'She fell asleep on the couch. Her back was sore this morning.'),
  (false, 'Fall risk plan followed. She has a sore throat.'),
  (false, 'She has not had any recent falls. Bruise on arm from blood draw.'),
  (false, 'Went to the fall festival and scratched a lottery ticket.'),
  (false, 'She almost fell and staff steadied her. She said her knee hurts.'),
  (false, 'Didn''t fall today; pain medication given as ordered.'),
  (false, 'She cooked dinner, brushed her teeth and went to bed.'),
  (false, '');
select is((select count(*)::int from fall_case), 25, 'every case is here');
select is((select string_agg(note, ' | ') from fall_case where private.says_fall_with_injury(note) <> is_fall), null,
  'each note is read the way the app reads it');

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7910000-0000-0000-0000-000000000001','Fall agency','FALLA-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7910000-0000-0000-0000-000000000001','a7910000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7910000-0000-0000-0000-000000000001','a7910000-0000-0000-0000-000000000001','b7910000-0000-0000-0000-000000000001','Home A'),
 ('c7910000-0000-0000-0000-000000000002','a7910000-0000-0000-0000-000000000001','b7910000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7910000-0000-0000-0000-000000000001','fall-admin@example.invalid'),
 ('d7910000-0000-0000-0000-000000000002','fall-hm@example.invalid'),
 ('d7910000-0000-0000-0000-000000000003','fall-dsp@example.invalid'),
 ('d7910000-0000-0000-0000-000000000004','fall-dsp2@example.invalid'),
 ('d7910000-0000-0000-0000-000000000005','fall-hm-b@example.invalid'),
 ('d7910000-0000-0000-0000-000000000006','fall-hr@example.invalid');
update profiles set home_agency_id='a7910000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd7910000-%';
update profiles set full_name='Writer One' where id='d7910000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000002','manager','house_manager','c7910000-0000-0000-0000-000000000001'),
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000003','dsp','dsp','c7910000-0000-0000-0000-000000000001'),
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000004','dsp','dsp','c7910000-0000-0000-0000-000000000001'),
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000005','manager','house_manager','c7910000-0000-0000-0000-000000000002'),
 ('a7910000-0000-0000-0000-000000000001','d7910000-0000-0000-0000-000000000006','manager','hr',null);
select provision_agency_roles('a7910000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7910000-0000-0000-0000-000000000001','a7910000-0000-0000-0000-000000000001','c7910000-0000-0000-0000-000000000001','Person One','1980-01-01'),
 ('e7910000-0000-0000-0000-000000000002','a7910000-0000-0000-0000-000000000001','c7910000-0000-0000-0000-000000000001','Person Two','1980-01-01');
insert into isp_scoring_methods (id, agency_id, name, levels, created_by) values
 ('17910000-0000-0000-0000-000000000001','a7910000-0000-0000-0000-000000000001','Yes/No','[]','d7910000-0000-0000-0000-000000000001');
insert into isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, scoring_method_id, status, created_by)
select ('27910000-0000-0000-0000-00000000000' || n)::uuid, 'a7910000-0000-0000-0000-000000000001', ('e7910000-0000-0000-0000-00000000000' || n)::uuid,
  '2026', 'Program', '2026-01-01', '2026-12-31', '17910000-0000-0000-0000-000000000001', 'approved', 'd7910000-0000-0000-0000-000000000001'
from generate_series(1,2) n;
insert into isp_program_tasks (id, program_id, title) values
 ('37910000-0000-0000-0000-000000000001','27910000-0000-0000-0000-000000000002','Walk');

create function pg_temp.act_as(p_n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub','d7910000-0000-0000-0000-00000000000' || p_n)::text, true);
$$;
create function pg_temp.note(p_id int, p_person int, p_author int, p_day date, p_text text) returns void language sql as $$
  insert into public.shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id)
  values (('47910000-0000-0000-0000-' || lpad(p_id::text, 12, '0'))::uuid, 'a7910000-0000-0000-0000-000000000001',
    ('e7910000-0000-0000-0000-00000000000' || p_person)::uuid, ('27910000-0000-0000-0000-00000000000' || p_person)::uuid, p_day, '7a–3p', p_text,
    ('d7910000-0000-0000-0000-00000000000' || p_author)::uuid);
$$;
create function pg_temp.report(p_id int, p_person int, p_author int, p_day date, p_type text) returns void language sql as $$
  insert into public.ger_reports (id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id)
  values (('57910000-0000-0000-0000-' || lpad(p_id::text, 12, '0'))::uuid, 'a7910000-0000-0000-0000-000000000001', 'c7910000-0000-0000-0000-000000000001',
    ('e7910000-0000-0000-0000-00000000000' || p_person)::uuid, p_day, p_type, 'Moderate', 'What happened.', 'Test Staff', 'Test Staff', p_day, ('d7910000-0000-0000-0000-00000000000' || p_author)::uuid);
$$;
create function pg_temp.told(p_note int, p_kind text) returns text language sql security definer as $$
  select string_agg(right(x.user_id::text, 1), ',' order by x.user_id) from public.notifications x
  join public.fall_report_prompts p on p.id::text = x.entity_id and x.entity_type = 'fall_prompt'
  where p.note_id = ('47910000-0000-0000-0000-' || lpad(p_note::text, 12, '0'))::uuid and x.dedupe_key like 'fall_prompt:%:' || p_kind || ':%';
$$;
create function pg_temp.prompts(p_person int) returns text language sql security definer as $$
  select string_agg(ltrim(right(note_id::text, 12), '0') || ':' || status, ',' order by note_id, created_at) from public.fall_report_prompts
  where individual_id = ('e7910000-0000-0000-0000-00000000000' || p_person)::uuid;
$$;
create function pg_temp.audits(p_action text) returns int language sql security definer as $$
  select count(*)::int from public.audit_events where agency_id = 'a7910000-0000-0000-0000-000000000001' and action = p_action;
$$;
create function pg_temp.sweep(p_after interval) returns int language sql security definer as $$
  select private.sweep_fall_prompts('a7910000-0000-0000-0000-000000000001', now() + p_after);
$$;

-- 1. A note opens one prompt, for its author ---------------------------------
select pg_temp.act_as(3);
set local role authenticated;
select pg_temp.note(1, 1, 3, '2026-12-10', 'She fell in the hallway. No injuries.');
select is(pg_temp.prompts(1), null, 'a fall without an injury asks for nothing');
select pg_temp.note(2, 1, 3, '2026-12-10', 'She fell in the bathroom and has a bruise on her knee.');
select is(pg_temp.prompts(1), '2:open', 'a fall with an injury opens a prompt');
select is(pg_temp.told(2, 'needed'), '3', 'only the author is told at first');
select is((select title from notifications where entity_type = 'fall_prompt'), 'Event report needed: a fall with an injury', 'the author can read the notice');
select ok((select body like 'Person One: a shift note for Dec 10 says this person fell and was hurt.%' and body not like '%bathroom%' from notifications where entity_type = 'fall_prompt'),
  'the notice says what and by when, and repeats nothing from the note');
select is((select due_at - created_at from fall_report_prompts), interval '24 hours', 'the clock is the High-severity one');
select is(pg_temp.audits('fall_prompt.opened'), 1, 'opening it is on the record');

-- 2. One fall, one prompt -----------------------------------------------------
update shift_notes set summary = 'She fell in the bathroom and has a bruise on her left knee.' where id = '47910000-0000-0000-0000-000000000002';
select is(pg_temp.prompts(1), '2:open', 'editing the note does not ask again');
select pg_temp.act_as(4);
select pg_temp.note(3, 1, 4, '2026-12-11', 'Bruise from the fall is still sore.');
select is(pg_temp.prompts(1), '2:open', 'the next shift mentioning it does not ask again');
select is(pg_temp.audits('fall_prompt.same_fall'), 1, 'but the second mention is on the record');
select is((select count(*)::int from fall_report_prompts), 0, 'another direct support professional does not see it');

-- 3. Who sees it, and who can change it ---------------------------------------
select pg_temp.act_as(2);
select is((select count(*)::int from fall_report_prompts), 1, 'the home''s manager sees it');
select throws_ok($$update fall_report_prompts set status = 'reported'$$, '42501', null, 'nobody closes it by writing to the table');
select throws_ok($$insert into fall_report_prompts (agency_id, individual_id, note_id, note_date, due_at) select agency_id, individual_id, note_id, note_date, now() from fall_report_prompts$$, '42501', null, 'or opens one');
select throws_ok($$delete from fall_report_prompts$$, '42501', null, 'or removes one');
select pg_temp.act_as(5);
select is((select count(*)::int from fall_report_prompts), 0, 'another home''s manager does not');
select pg_temp.act_as(6);
select is((select count(*)::int from fall_report_prompts), 0, 'HR does not');

-- 4. Ignored ------------------------------------------------------------------
select is(pg_temp.sweep('23 hours'), 0, 'nothing is late inside the window');
select is(pg_temp.sweep('25 hours'), 1, 'it is late after it');
select is(pg_temp.told(2, 'overdue'), '1,2,3', 'the administrator, this home''s manager and the author are told; the other home''s manager and HR are not');
select pg_temp.sweep('26 hours');
select is(pg_temp.told(2, 'overdue'), '1,2,3', 'each of them once');
select is(pg_temp.audits('fall_prompt.overdue'), 1, 'the escalation is on the record once');
reset role;
select ok(pg_get_functiondef('private.sweep_all_event_deadlines()'::regprocedure) like '%sweep_event_deadlines(a.id)%sweep_fall_prompts(a.id)%', 'the scheduled sweep does both');
set local role authenticated;

-- 5. A submitted report answers it --------------------------------------------
select pg_temp.act_as(3);
select pg_temp.report(1, 1, 3, '2026-12-10', 'Fall');
select is(pg_temp.prompts(1), '2:open', 'a draft does not close it');
update ger_reports set status = 'submitted' where id = '57910000-0000-0000-0000-000000000001';
select is(pg_temp.prompts(1), '2:reported', 'submitting does');
select is((select ger_report_id from fall_report_prompts), '57910000-0000-0000-0000-000000000001'::uuid, 'and it points at the report');
select is(pg_temp.sweep('48 hours'), 0, 'a reported fall is never late');
select pg_temp.note(4, 1, 3, '2026-12-11', 'Ankle still swollen after the fall.');
select is(pg_temp.prompts(1), '2:reported', 'a note about a fall already reported does not ask');
select pg_temp.note(5, 1, 3, '2026-12-14', 'She fell off the step and cut her hand.');
select is(pg_temp.prompts(1), '2:reported,5:open', 'a later fall asks again');
select pg_temp.report(2, 1, 3, '2026-12-14', 'Behavior incident');
update ger_reports set status = 'submitted' where id = '57910000-0000-0000-0000-000000000002';
select is(pg_temp.prompts(1), '2:reported,5:open', 'a report about something else does not close it');

-- 6. Setting it aside ----------------------------------------------------------
create temp table p5 on commit drop as select id from fall_report_prompts where status = 'open';
grant select on p5 to authenticated;
select throws_ok($$select dismiss_fall_prompt((select id from p5), E' \n ')$$, '23514', 'Say why no event report is needed.', 'a reason is required');
select pg_temp.act_as(4);
select throws_ok($$select dismiss_fall_prompt((select id from p5), 'No')$$, '42501', null, 'someone who neither wrote it nor manages reports cannot');
select pg_temp.act_as(5);
select throws_ok($$select dismiss_fall_prompt((select id from p5), 'No')$$, '42501', null, 'nor another home''s manager');
select pg_temp.act_as(3);
select lives_ok($$select dismiss_fall_prompt((select id from p5), 'Paper cut, not a fall')$$, 'the author can, with a reason');
select is((select dismiss_reason || '/' || dismissed_by_name from fall_report_prompts where id = (select id from p5)), 'Paper cut, not a fall/Writer One', 'who and why are kept');
select is(pg_temp.told(5, 'dismissed'), '1,2', 'and the managers are told');
select throws_ok($$select dismiss_fall_prompt((select id from p5), 'Again')$$, 'P0001', 'This reminder is already closed.', 'only once');
update shift_notes set summary = 'She fell off the step and cut her hand, cleaned and covered.' where id = '47910000-0000-0000-0000-000000000005';
select is(pg_temp.prompts(1), '2:reported,5:dismissed', 'an edit does not bring it back');
update shift_notes set summary = 'Quiet shift.' where id = '47910000-0000-0000-0000-000000000005';
update shift_notes set summary = 'She fell down the stairs and broke her wrist.' where id = '47910000-0000-0000-0000-000000000005';
select is((select count(*)::int from fall_report_prompts where note_id = '47910000-0000-0000-0000-000000000005' and status = 'open'), 1, 'unless the note newly says there was a fall');

-- 7. Task comments count too ---------------------------------------------------
select pg_temp.note(6, 2, 3, '2026-12-14', 'Good day overall.');
insert into shift_note_task_scores (note_id, task_id, level_id, comment) values
 ('47910000-0000-0000-0000-000000000006','37910000-0000-0000-0000-000000000001',gen_random_uuid(),'Tripped on the curb, scraped her elbow');
select is(pg_temp.prompts(2), '6:open', 'a fall written in a task comment asks as well');

-- 8. An author who cannot file --------------------------------------------------
reset role;
update agency_roles set permissions = permissions || '{"ger.create": false}' where agency_id = 'a7910000-0000-0000-0000-000000000001' and template_key = 'dsp';
select pg_temp.act_as(4);
set local role authenticated;
select pg_temp.note(7, 2, 4, '2026-12-20', 'He slipped on ice and hurt his back.');
select is(pg_temp.told(7, 'needed'), '1,2', 'the managers are asked instead');

-- 9. A failure in the check never loses the note ---------------------------------
reset role;
alter function private.says_fall_with_injury(text) rename to says_fall_with_injury_off;
set local role authenticated;
select lives_ok($$select pg_temp.note(8, 2, 4, '2026-12-22', 'He fell and hurt his back.')$$, 'the note still saves');

select * from finish();
rollback;
