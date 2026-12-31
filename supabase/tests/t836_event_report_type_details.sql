-- T836: the answers to an event type's questions save with a draft, lock when
-- the report is submitted, and can be corrected only after it is returned.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a8360000-0000-0000-0000-000000000001','Details agency','DETLA-MO','MO','active');
insert into programs (id,agency_id,name) values ('b8360000-0000-0000-0000-000000000001','a8360000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c8360000-0000-0000-0000-000000000001','a8360000-0000-0000-0000-000000000001','b8360000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d8360000-0000-0000-0000-000000000001','det-pm@example.invalid'),
 ('d8360000-0000-0000-0000-000000000002','det-dsp@example.invalid'),
 ('d8360000-0000-0000-0000-000000000003','det-dsp2@example.invalid');
update profiles set home_agency_id='a8360000-0000-0000-0000-000000000001', active=true, must_change_password=false where id::text like 'd8360000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a8360000-0000-0000-0000-000000000001','d8360000-0000-0000-0000-000000000001','manager','program_manager',null),
 ('a8360000-0000-0000-0000-000000000001','d8360000-0000-0000-0000-000000000002','dsp','dsp','c8360000-0000-0000-0000-000000000001'),
 ('a8360000-0000-0000-0000-000000000001','d8360000-0000-0000-0000-000000000003','dsp','dsp','c8360000-0000-0000-0000-000000000001');
select provision_agency_roles('a8360000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e8360000-0000-0000-0000-000000000001','a8360000-0000-0000-0000-000000000001','c8360000-0000-0000-0000-000000000001','Person One','1980-01-01');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p_user)::text, true);
$$;
create function pg_temp.details() returns jsonb language sql security definer as $$
  select type_details from public.ger_reports where id = 'f8360000-0000-0000-0000-000000000001';
$$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
select pg_temp.act_as('d8360000-0000-0000-0000-000000000002');
select lives_ok($$insert into ger_reports(id,agency_id,site_id,individual_id,event_date,event_type,severity,description,reporter_name,reporter_signature,reporter_date,created_by_user_id)
  values ('f8360000-0000-0000-0000-000000000001','a8360000-0000-0000-0000-000000000001','c8360000-0000-0000-0000-000000000001','e8360000-0000-0000-0000-000000000001',
  current_date,'Fall','Low','Slipped.','R','R',current_date,'d8360000-0000-0000-0000-000000000002')$$, 'the app from before this change can still save a fall');
select is(pg_temp.details(), '{}'::jsonb, 'with nothing answered');
select lives_ok($$update ger_reports set type_details='{"hurt":"No"}' where id='f8360000-0000-0000-0000-000000000001'$$, 'the author answers on a draft');
select is(pg_temp.details(), '{"hurt":"No"}'::jsonb, 'and it is kept');
select throws_ok($$update ger_reports set type_details='[]' where id='f8360000-0000-0000-0000-000000000001'$$, '23514', null, 'only answers by key are taken');

select pg_temp.act_as('d8360000-0000-0000-0000-000000000003');
update ger_reports set type_details='{"hurt":"Yes"}' where id='f8360000-0000-0000-0000-000000000001';
select is(pg_temp.details(), '{"hurt":"No"}'::jsonb, 'another DSP cannot change the answers');

select pg_temp.act_as('d8360000-0000-0000-0000-000000000002');
select lives_ok($$update ger_reports set status='submitted', type_details='{"hurt":"No","head":"No"}' where id='f8360000-0000-0000-0000-000000000001'$$, 'answers can be finished as it is submitted');
select pg_temp.act_as('d8360000-0000-0000-0000-000000000001');
select throws_ok($$update ger_reports set type_details='{"hurt":"Yes"}' where id='f8360000-0000-0000-0000-000000000001'$$,
  '23514', 'A submitted event report can no longer be edited.', 'a manager cannot rewrite a submitted answer');
select throws_ok($$update ger_reports set status='approved', reviewed_by_user_id='d8360000-0000-0000-0000-000000000001', reviewed_at=now(), type_details='{}' where id='f8360000-0000-0000-0000-000000000001'$$,
  '23514', 'A submitted event report can no longer be edited.', 'nor in the same write as a decision');
select lives_ok($$update ger_reports set status='returned', review_note='Check the head', reviewed_by_user_id='d8360000-0000-0000-0000-000000000001', reviewed_at=now() where id='f8360000-0000-0000-0000-000000000001'$$, 'it can be returned');
select pg_temp.act_as('d8360000-0000-0000-0000-000000000002');
select lives_ok($$update ger_reports set type_details='{"hurt":"No","head":"Not sure"}' where id='f8360000-0000-0000-0000-000000000001'$$, 'and then corrected by its author');
select is(pg_temp.details(), '{"hurt":"No","head":"Not sure"}'::jsonb, 'with the correction kept');
reset role;
select ok(not has_function_privilege('authenticated', 'private.ger_reports_type_details_guard()', 'execute'), 'the guard is not callable');
select * from finish();
rollback;
