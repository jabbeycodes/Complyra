begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- T665 (20261222070000): Staff readiness lists staff who reach the Individual
-- through a house-level assignment, as the chart's training sheets do.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a6650000-0000-0000-0000-000000000001','T665 agency','T665-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6650000-0000-0000-0000-000000000001','a6650000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6650000-0000-0000-0000-000000000001','a6650000-0000-0000-0000-000000000001','b6650000-0000-0000-0000-000000000001','Home A'),
 ('c6650000-0000-0000-0000-000000000002','a6650000-0000-0000-0000-000000000001','b6650000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d6650000-0000-0000-0000-000000000001','t665-pm@example.invalid'),
 ('d6650000-0000-0000-0000-000000000002','t665-house@example.invalid'),
 ('d6650000-0000-0000-0000-000000000003','t665-person@example.invalid'),
 ('d6650000-0000-0000-0000-000000000004','t665-other@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6650000-0000-0000-0000-000000000001'
 where id::text like 'd6650000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000001','manager','program_manager',null),
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000002','dsp','dsp',null),
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000003','dsp','dsp',null),
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000004','dsp','dsp','c6650000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6650000-0000-0000-0000-000000000001','a6650000-0000-0000-0000-000000000001','c6650000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('e6650000-0000-0000-0000-000000000002','a6650000-0000-0000-0000-000000000001','c6650000-0000-0000-0000-000000000001','Person B','1981-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000002',null,'c6650000-0000-0000-0000-000000000001'),
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000003','e6650000-0000-0000-0000-000000000002',null);
insert into isp_programs(id,agency_id,individual_id,plan_year,name,effective_on,expires_on,status,approved_at) values
 ('f6650000-0000-0000-0000-000000000001','a6650000-0000-0000-0000-000000000001','e6650000-0000-0000-0000-000000000001','2026','ISP','2026-01-01','2027-01-01','approved',now());

create function pg_temp.readiness_ids() returns text language sql as $$
  select coalesce(string_agg(right(s->>'user_id', 1), ',' order by s->>'user_id'), '')
  from jsonb_array_elements(isp_configuration_readiness('f6650000-0000-0000-0000-000000000001')->'staff') s;
$$;
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6650000-0000-0000-0000-000000000001"}',true);
select is(pg_temp.readiness_ids(), '2',
  'House-level staff are listed; another house''s staff and a housemate''s own staff are not');

reset role;
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a6650000-0000-0000-0000-000000000001','d6650000-0000-0000-0000-000000000003','e6650000-0000-0000-0000-000000000001',null);
set local role authenticated;
select is(pg_temp.readiness_ids(), '2,3', 'A person-level assignment still counts');

reset role;
delete from staff_assignments where user_id='d6650000-0000-0000-0000-000000000002';
set local role authenticated;
select is(pg_temp.readiness_ids(), '3', 'Turning the house assignment off takes them off the list');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6650000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select isp_configuration_readiness('f6650000-0000-0000-0000-000000000001')$$,
  'P0001', 'You do not have permission to view readiness.', 'Direct support staff still cannot open Staff readiness');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6650000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select isp_configuration_readiness('f6650000-0000-0000-0000-000000000001')$$,
  'P0001', 'ISP data not found.', 'Staff of another house still see nothing');
select * from finish();
rollback;
