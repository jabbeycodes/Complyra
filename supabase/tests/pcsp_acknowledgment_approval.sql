-- pcsp_acknowledgment_approval (20261228090000): approving a filed PCSP's
-- acknowledgment stamps who and when, and the chart's Intake status reads that
-- stamp through one function that repeats the chart's own access rules.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a3810000-0000-0000-0000-000000000001','PCSP approval agency','PCSPAPPR-MO','MO','active'),
 ('a3810000-0000-0000-0000-000000000002','PCSP other agency','PCSPOTHR-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b3810000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c3810000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','b3810000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d3810000-0000-0000-0000-000000000001','pcsp-admin@example.invalid'),
 ('d3810000-0000-0000-0000-000000000002','pcsp-dsp@example.invalid'),
 ('d3810000-0000-0000-0000-000000000003','pcsp-other@example.invalid');
update profiles set must_change_password=false, full_name='Approver One',
  home_agency_id='a3810000-0000-0000-0000-000000000001' where id::text like 'd3810000-%';
update profiles set home_agency_id='a3810000-0000-0000-0000-000000000002' where id='d3810000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a3810000-0000-0000-0000-000000000001','d3810000-0000-0000-0000-000000000001','administrator','administrator',null),
 ('a3810000-0000-0000-0000-000000000001','d3810000-0000-0000-0000-000000000002','dsp','dsp','c3810000-0000-0000-0000-000000000001'),
 ('a3810000-0000-0000-0000-000000000002','d3810000-0000-0000-0000-000000000003','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e3810000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','c3810000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a3810000-0000-0000-0000-000000000001','d3810000-0000-0000-0000-000000000002','e3810000-0000-0000-0000-000000000001','c3810000-0000-0000-0000-000000000001');
insert into documents(id,agency_id,individual_id,title,kind) values
 ('f3810000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','e3810000-0000-0000-0000-000000000001','Plan','pcsp');
insert into document_versions(id,agency_id,document_id,version_label,status,page_count,effective_on) values
 ('f3811000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','f3810000-0000-0000-0000-000000000001','v1','pending_review',1,'2026-12-01');
insert into requirement_definitions(id,agency_id,site_id,individual_id,document_version_id,title,category,due_on) values
 ('f3812000-0000-0000-0000-000000000001','a3810000-0000-0000-0000-000000000001','c3810000-0000-0000-0000-000000000001','e3810000-0000-0000-0000-000000000001','f3811000-0000-0000-0000-000000000001','Acknowledge PCSP','PCSP acknowledgments','2027-06-01'),
 ('f3812000-0000-0000-0000-000000000002','a3810000-0000-0000-0000-000000000001','c3810000-0000-0000-0000-000000000001','e3810000-0000-0000-0000-000000000001','f3811000-0000-0000-0000-000000000001','Another item','Plan','2027-06-01');

create function pg_temp.stamps() returns integer language sql security definer as
 $$ select count(*)::int from private.pcsp_acknowledgment_approvals where requirement_id::text like 'f3812000-%' $$;
create function pg_temp.backdate() returns void language sql security definer as
 $$ update private.pcsp_acknowledgment_approvals set approved_at='2026-01-02T03:04:05Z' where requirement_id='f3812000-0000-0000-0000-000000000001' $$;

-- Who may call it, and that nobody reaches the table around it.
select ok(not has_function_privilege('anon','public.get_pcsp_acknowledgment_approval(uuid)','execute'),'Signed-out callers cannot run it');
select ok(has_function_privilege('authenticated','public.get_pcsp_acknowledgment_approval(uuid)','execute'),'Signed-in staff can run it');
select ok(not has_table_privilege('authenticated','private.pcsp_acknowledgment_approvals','select, insert, update, delete'),'Staff cannot touch the stamps directly');
select ok(not has_function_privilege('authenticated','private.stamp_pcsp_acknowledgment_approval()','execute'),'Staff cannot run the trigger function');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3810000-0000-0000-0000-000000000001"}',true);
select is_empty($$select * from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')$$,'Nothing before the acknowledgment is approved');

update requirement_definitions set title='Acknowledge the PCSP' where id='f3812000-0000-0000-0000-000000000001';
select is(pg_temp.stamps(),0,'Correcting a waiting acknowledgment is not an approval');
update requirement_definitions set status='upcoming' where id='f3812000-0000-0000-0000-000000000002';
select is(pg_temp.stamps(),0,'Approving another kind of requirement leaves no PCSP stamp');

update requirement_definitions set status='upcoming' where id='f3812000-0000-0000-0000-000000000001';
select is(pg_temp.stamps(),1,'Approving the acknowledgment stamps it once');
select results_eq($$select approved_by, approved_at from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')$$,
  $$select 'Approver One'::text, now()$$,'The approver and the time come back');

select pg_temp.backdate();
update requirement_definitions set status='due_soon' where id='f3812000-0000-0000-0000-000000000001';
select is((select approved_at from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')),'2026-01-02T03:04:05Z'::timestamptz,
  'A later status change keeps the original approval time');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3810000-0000-0000-0000-000000000002"}',true);
select ok(private.can_read_individual('a3810000-0000-0000-0000-000000000001','e3810000-0000-0000-0000-000000000001'),'The DSP can read this chart');
select is_empty($$select * from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')$$,'but gets nothing without document upload or review');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3810000-0000-0000-0000-000000000003"}',true);
select is_empty($$select * from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')$$,'Another agency''s administrator gets nothing');

reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
update document_versions set status='archived' where id='f3811000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3810000-0000-0000-0000-000000000001"}',true);
select is_empty($$select * from get_pcsp_acknowledgment_approval('e3810000-0000-0000-0000-000000000001')$$,'An archived plan no longer counts as reviewed');

reset role;
select is((select count(*)::int from pg_trigger where tgname='requirements_stamp_pcsp_approval'),1,'One approval trigger on requirements');
select ok((select relrowsecurity from pg_class where oid='private.pcsp_acknowledgment_approvals'::regclass),'Row security is on for the stamps');
delete from requirement_definitions where id='f3812000-0000-0000-0000-000000000001';
select is(pg_temp.stamps(),0,'The stamp goes with its requirement');

select * from finish();
rollback;
