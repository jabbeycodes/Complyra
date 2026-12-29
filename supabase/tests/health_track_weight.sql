-- X8 (20261228120000): Weight is a tracker of its own. The widened kind check
-- takes a weigh-in, still takes every earlier kind, and refuses anything else;
-- the shared correction and void paths work on a weigh-in.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4100000-0000-0000-0000-000000000001','Tracker agency','XEIGHT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d4100000-0000-0000-0000-000000000001','x8-dsp@example.invalid'),
 ('d4100000-0000-0000-0000-000000000002','x8-dsp2@example.invalid'),
 ('d4100000-0000-0000-0000-000000000003','x8-hm@example.invalid'),
 ('d4100000-0000-0000-0000-000000000004','x8-auditor@example.invalid');
update profiles set must_change_password=false where id::text like 'd4100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','manager','house_manager','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000004','auditor','auditor',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','e4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);

select lives_ok($$insert into health_track_entries(id,agency_id,individual_id,kind,occurred_on,title,details,recorded_by_user_id)
  values ('f4200000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','weight','2026-12-28','Weight 154.5 lb','{"weightLb":"154.5"}'::jsonb,'d4100000-0000-0000-0000-000000000001')$$,
  'Staff record a weigh-in');
select lives_ok($$insert into health_track_entries(agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id)
  select 'a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',k,'2026-12-28','Entry','d4100000-0000-0000-0000-000000000001'
    from unnest(array['immunization','lab','infection','sleep','intake','elimination','vitals','seizure','menses','skin','glucose','respiratory']) k$$,
  'Every earlier tracker still records');
select throws_ok($$insert into health_track_entries(agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','height','2026-12-28','Entry','d4100000-0000-0000-0000-000000000001')$$,
  '23514', null, 'A tracker that does not exist is refused');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.correct_health_track_entry('f4200000-0000-0000-0000-000000000001','Not mine','weight','2026-12-28','Weight 150 lb','{"weightLb":"150"}'::jsonb,false,'')$$,
  '42501', null, 'Other staff cannot correct a weigh-in they did not record');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000004"}',true);
select throws_ok($$insert into health_track_entries(agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id)
  values ('a4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','weight','2026-12-28','Entry','d4100000-0000-0000-0000-000000000004')$$,
  '42501', null, 'An auditor cannot record a weigh-in');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.correct_health_track_entry('f4200000-0000-0000-0000-000000000001','Misread the scale','weight','2026-12-28','Weight 145.5 lb','{"weightLb":"145.5"}'::jsonb,false,'')$$,
  'The author corrects a weigh-in with a reason');
select is((select details->>'weightLb' from health_track_entry_history where entry_id='f4200000-0000-0000-0000-000000000001'),'154.5',
  'The first weight stays in History');
select lives_ok($$select public.void_health_track_entry('f4200000-0000-0000-0000-000000000001','Wrong Individual')$$,
  'The author voids a weigh-in with a reason');
select isnt((select voided_at from health_track_entries where id='f4200000-0000-0000-0000-000000000001'),null,
  'The voided weigh-in stays on the record');

reset role;
select * from finish();
rollback;
