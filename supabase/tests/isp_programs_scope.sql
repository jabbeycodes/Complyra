begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Audit S2 (20261201110000): ISP programs and tasks follow the Individual's
-- access. One agency, Home A and Home B. A DSP at Home A, the Home A house
-- manager, HR, and a program manager (agency-wide).
insert into agencies (id, name, agency_code, state_code, status) values
 ('a3000000-0000-0000-0000-000000000001','ISP scope agency','ISPSCOPE-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b3000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c3000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001','b3000000-0000-0000-0000-000000000001','Home A'),
 ('c3000000-0000-0000-0000-000000000002','a3000000-0000-0000-0000-000000000001','b3000000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d3000000-0000-0000-0000-000000000001','isp-dsp@example.invalid'),
 ('d3000000-0000-0000-0000-000000000002','isp-hm@example.invalid'),
 ('d3000000-0000-0000-0000-000000000003','isp-hr@example.invalid'),
 ('d3000000-0000-0000-0000-000000000004','isp-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a3000000-0000-0000-0000-000000000001'
 where id::text like 'd3000000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a3000000-0000-0000-0000-000000000001','d3000000-0000-0000-0000-000000000001','dsp','dsp','c3000000-0000-0000-0000-000000000001'),
 ('a3000000-0000-0000-0000-000000000001','d3000000-0000-0000-0000-000000000002','manager','house_manager','c3000000-0000-0000-0000-000000000001'),
 ('a3000000-0000-0000-0000-000000000001','d3000000-0000-0000-0000-000000000003','hr','hr',null),
 ('a3000000-0000-0000-0000-000000000001','d3000000-0000-0000-0000-000000000004','manager','program_manager',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e3000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001','c3000000-0000-0000-0000-000000000001','Home A Person','1980-01-01'),
 ('e3000000-0000-0000-0000-000000000002','a3000000-0000-0000-0000-000000000001','c3000000-0000-0000-0000-000000000002','Home B Person','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a3000000-0000-0000-0000-000000000001','d3000000-0000-0000-0000-000000000001','e3000000-0000-0000-0000-000000000001','c3000000-0000-0000-0000-000000000001');
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,status) values
 ('f3000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001','e3000000-0000-0000-0000-000000000001','2026','Home A goals',current_date - 30,current_date + 300,'approved'),
 ('f3000000-0000-0000-0000-000000000002','a3000000-0000-0000-0000-000000000001','e3000000-0000-0000-0000-000000000002','2026','Home B goals',current_date - 30,current_date + 300,'approved');
insert into isp_program_tasks(program_id,title,sort_order) values
 ('f3000000-0000-0000-0000-000000000001','Home A task',1),
 ('f3000000-0000-0000-0000-000000000002','Home B task',1);

set local role authenticated;

-- DSP at Home A
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3000000-0000-0000-0000-000000000001"}',true);
select results_eq($$select name from isp_programs order by name$$, array['Home A goals'],
  'A Home A DSP reads only Home A ISP programs');
select results_eq($$select title from isp_program_tasks order by title$$, array['Home A task'],
  'A Home A DSP reads only Home A ISP tasks');

-- House manager at Home A
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3000000-0000-0000-0000-000000000002"}',true);
select results_eq($$select name from isp_programs order by name$$, array['Home A goals'],
  'A Home A house manager reads only Home A ISP programs');

-- HR has no care-record access
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3000000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from isp_programs), 0, 'HR reads no ISP programs');
select is((select count(*)::int from isp_program_tasks), 0, 'HR reads no ISP tasks');

-- Program manager is agency-wide
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3000000-0000-0000-0000-000000000004"}',true);
select results_eq($$select name from isp_programs order by name$$, array['Home A goals','Home B goals'],
  'A program manager reads every home''s ISP programs');
select lives_ok($$update isp_programs set name = 'Home B goals' where id = 'f3000000-0000-0000-0000-000000000002'$$,
  'A program manager can still edit an ISP program');

-- A DSP cannot reach Home B by id, even for writes
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d3000000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from isp_programs where id = 'f3000000-0000-0000-0000-000000000002'), 0,
  'A Home A DSP cannot read a Home B program by id');
update isp_programs set name = 'tampered' where id = 'f3000000-0000-0000-0000-000000000002';
reset role;
select is((select name from isp_programs where id = 'f3000000-0000-0000-0000-000000000002'), 'Home B goals',
  'A Home A DSP cannot change a Home B program');

select * from finish();
rollback;
