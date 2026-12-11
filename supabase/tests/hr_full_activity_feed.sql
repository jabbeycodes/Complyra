-- D50 (founder decision, 2026-12-10): the HR role reads the FULL agency
-- Activity feed — the same audit_events rows an administrator reads,
-- ISP configuration entries included — and word search over it returns the
-- administrator's result set. Every other role's scoping is unchanged.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('f5d50000-0000-0000-0000-000000000001','HR feed agency','D50FEED-MO','MO','active'),
 ('f5d50000-0000-0000-0000-000000000002','Other agency','D50OTHR-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('f5d50000-0000-0000-0000-000000000011','f5d50000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('f5d50000-0000-0000-0000-000000000021','f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-000000000011','Home A');
insert into auth.users(id,email) values
 ('f5d50000-0000-0000-0000-0000000000a1','d50-admin@example.invalid'),
 ('f5d50000-0000-0000-0000-0000000000a2','d50-hr@example.invalid'),
 ('f5d50000-0000-0000-0000-0000000000a3','d50-house-manager@example.invalid'),
 ('f5d50000-0000-0000-0000-0000000000a4','d50-dsp-reader@example.invalid'),
 ('f5d50000-0000-0000-0000-0000000000a5','d50-dsp-actor@example.invalid');
update profiles set home_agency_id='f5d50000-0000-0000-0000-000000000001' where id::text like 'f5d50000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a1','administrator','administrator',null),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a2','hr','hr',null),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a3','manager','house_manager','f5d50000-0000-0000-0000-000000000021'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a4','dsp','dsp','f5d50000-0000-0000-0000-000000000021'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','dsp','dsp','f5d50000-0000-0000-0000-000000000021');

-- Activity entries written by someone other than every reader below: one
-- workforce, one care, three ISP configuration, one password reset — plus
-- an ISP configuration entry in ANOTHER agency.
insert into audit_events(agency_id,actor_id,action,target_type,detail) values
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','timeclock.clock_in','hr_punch','D50 fixture: clocked in at Home A.'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','individual.photo_added','individual','D50 fixture: photo added to a care record.'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','isp.configuration_opened','isp_program','D50 fixture: started ISP data for a person from "plan.pdf".'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','isp.configuration_edited','isp_program','D50 fixture: saved 2 task(s) in the draft ISP data "Test ISP data".'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','isp.configuration_discarded','isp_program','D50 fixture: discarded the draft configuration of the ISP data for a person.'),
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a5','member.password_reset','profile','D50 fixture: requested a password reset.'),
 ('f5d50000-0000-0000-0000-000000000002',null,'isp.configuration_opened','isp_program','D50 fixture: another agency''s ISP data.');

select ok(exists(select 1 from pg_policies where tablename='audit_events' and policyname='audit_select_hr_full'
  and permissive='PERMISSIVE' and cmd='SELECT'), 'D50: the HR full-feed read policy is in place');

-- The administrator's feed and word search (the reference result sets).
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a1"}',true);
set local role authenticated;
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'),
  array['individual.photo_added','isp.configuration_discarded','isp.configuration_edited','isp.configuration_opened','member.password_reset','timeclock.clock_in'],
  'An administrator reads the whole agency feed');
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'
     and (action ilike '%isp%' or detail ilike '%isp%') and (action ilike '%configuration%' or detail ilike '%configuration%')),
  array['isp.configuration_discarded','isp.configuration_edited','isp.configuration_opened'],
  'An administrator''s word search for "isp configuration"');
reset role;

-- HR: the same rows, and the same search result.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a2"}',true);
set local role authenticated;
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'),
  array['individual.photo_added','isp.configuration_discarded','isp.configuration_edited','isp.configuration_opened','member.password_reset','timeclock.clock_in'],
  'D50: HR reads the same agency-wide feed as the administrator');
select is((select count(*)::int from audit_events where action like 'isp.configuration_%'
  and agency_id='f5d50000-0000-0000-0000-000000000001'), 3,
  'D50: HR reads the ISP configuration entries');
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'
     and (action ilike '%isp%' or detail ilike '%isp%') and (action ilike '%configuration%' or detail ilike '%configuration%')),
  array['isp.configuration_discarded','isp.configuration_edited','isp.configuration_opened'],
  'D50: HR''s word search returns the administrator''s result set');
select is((select count(*)::int from audit_events where agency_id='f5d50000-0000-0000-0000-000000000002'), 0,
  'D50: HR never reads another agency''s feed');
reset role;

-- Every other role keeps its scoping.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a3"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where detail like 'D50 fixture:%'), 0,
  'Unchanged: a house manager reads none of the feed written by others');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_staff_permission_grants(agency_id,staff_id,permission_key,granted_by) values
 ('f5d50000-0000-0000-0000-000000000001','f5d50000-0000-0000-0000-0000000000a3','activity.read','f5d50000-0000-0000-0000-0000000000a1');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a3"}',true);
set local role authenticated;
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'),
  array['timeclock.clock_in'],
  'Unchanged: a non-HR person granted activity.read still reads only the workforce slice');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a4"}',true);
set local role authenticated;
select is((select count(*)::int from audit_events where detail like 'D50 fixture:%'), 0,
  'Unchanged: a DSP reads none of the feed written by others');
reset role;

-- HR without activity.read keeps only what it read before (its own entries
-- and the password-reset history the HR role always had).
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update agency_roles set permissions = permissions || '{"activity.read":false}'::jsonb
where agency_id='f5d50000-0000-0000-0000-000000000001' and template_key='hr';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"f5d50000-0000-0000-0000-0000000000a2"}',true);
set local role authenticated;
select is(
  (select array_agg(action order by action) from audit_events where detail like 'D50 fixture:%'),
  array['member.password_reset'],
  'D50 rides on activity.read: with it turned off for the role, HR does not read the feed');
select is((select count(*)::int from audit_events where action like 'isp.configuration_%'), 0,
  'and reads no ISP configuration entries');
reset role;

select * from finish();
rollback;
