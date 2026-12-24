-- H-C1 follow-up: manager punch adds/edits are audited (PR #400), but the
-- audit detail named neither the manager nor the staff member, so the
-- Activity log showed an anonymous event. Proves the audit rows written by
-- add_punch_for_staff / edit_punch name the actor and the target staff
-- member in both the detail text and the metadata.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('aac20000-0000-0000-0000-000000000001','Attribution agency','HC1B-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('bac20000-0000-0000-0000-000000000001','aac20000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('cac20000-0000-0000-0000-000000000001','aac20000-0000-0000-0000-000000000001','bac20000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('dac20000-0000-0000-0000-000000000002','hc1b-hm@example.invalid'),
 ('dac20000-0000-0000-0000-000000000003','hc1b-dsp@example.invalid');
update profiles set must_change_password = false, home_agency_id = 'aac20000-0000-0000-0000-000000000001'
 where id::text like 'dac20000-%';
update profiles set full_name='Test Manager'
 where id='dac20000-0000-0000-0000-000000000002';
update profiles set full_name='Test Staff'
 where id='dac20000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('aac20000-0000-0000-0000-000000000001','dac20000-0000-0000-0000-000000000002','manager','house_manager','cac20000-0000-0000-0000-000000000001'),
 ('aac20000-0000-0000-0000-000000000001','dac20000-0000-0000-0000-000000000003','dsp','dsp','cac20000-0000-0000-0000-000000000001');

-- The manager adds a punch for the staff member.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac20000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok(
  $$select add_punch_for_staff('dac20000-0000-0000-0000-000000000003','out', now() - interval '1 hour', 'Forgot to clock out')$$,
  'A house manager adds a punch for their staff member');
reset role;

select ok((select detail like '%Test Manager%' and detail like '%Test Staff%'
           from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_added'),
  'The punch-added audit detail names the manager and the staff member');
select ok((select detail like '%' || to_char((now() - interval '1 hour') at time zone 'America/Chicago', 'FMHH12:MI AM') || '%'
           from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_added'),
  'The time in the sentence is the home''s local time');
select is((select metadata->>'actor_name' from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_added'),
  'Test Manager', 'The punch-added audit metadata names the actor');
select is((select metadata->>'staff_name' from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_added'),
  'Test Staff', 'The punch-added audit metadata names the staff member');

-- The manager edits that punch.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"dac20000-0000-0000-0000-000000000002"}',true);
set local role authenticated;
select lives_ok(
  $$select edit_punch((select id from hr_punches where staff_id='dac20000-0000-0000-0000-000000000003' and source='manager'),
                      'out', now() - interval '2 hours', 'Shift log shows an earlier end')$$,
  'A house manager edits the added punch');
reset role;

select ok((select detail like '%Test Manager%' and detail like '%Test Staff%'
           from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_edited'),
  'The punch-edited audit detail names the manager and the staff member');
select is((select count(*)::int from audit_events
           where agency_id='aac20000-0000-0000-0000-000000000001' and action='timeclock.punch_edited'
             and actor_id='dac20000-0000-0000-0000-000000000002'
             and target_type='hr_punch' and target_id is not null
             and metadata->>'staff_name'='Test Staff'),
  1, 'The punch-edited audit row carries actor, target and the staff name');

select * from finish();
rollback;
