-- T493 (20261220120000): health tracker entries are voided with a reason,
-- never hard-deleted. Proves the void path's authorization, the server-side
-- stamp, that a voided record is frozen, and that direct writes cannot fake
-- or skip the void.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4930000-0000-0000-0000-000000000001','Void agency','VOID-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','b4930000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d4930000-0000-0000-0000-000000000001','void-dsp@example.invalid'),
 ('d4930000-0000-0000-0000-000000000002','void-dsp2@example.invalid'),
 ('d4930000-0000-0000-0000-000000000003','void-hm@example.invalid'),
 ('d4930000-0000-0000-0000-000000000005','void-auditor@example.invalid');
update profiles set must_change_password=false where id::text like 'd4930000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000001','dsp','dsp','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','dsp','dsp','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000003','manager','house_manager','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000005','auditor','auditor',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','e4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000001"}',true);

select lives_ok($$insert into health_track_entries(id,agency_id,individual_id,kind,occurred_on,title,details,recorded_by_user_id)
  values ('f4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','vitals','2026-12-19','Temp 98.6°F','{"timeOfDay":"08:30","temperatureF":"98.6"}'::jsonb,'d4930000-0000-0000-0000-000000000001'),
         ('f4930000-0000-0000-0000-000000000002','a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','elimination','2026-12-19','Bowel movement','{"bloodPresent":"yes","painNoted":"no"}'::jsonb,'d4930000-0000-0000-0000-000000000001')$$,
  'A DSP records two health entries at their home');
select throws_ok($$insert into health_track_entries(agency_id,individual_id,kind,occurred_on,title,recorded_by_user_id,voided_at,void_reason)
  values ('a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','sleep','2026-12-19','Pre-voided','d4930000-0000-0000-0000-000000000001',now(),'x')$$,
  '42501', null, 'An entry cannot be recorded as already voided');
select throws_ok($$delete from health_track_entries where id='f4930000-0000-0000-0000-000000000001'$$,
  '42501', null, 'The author cannot hard-delete a health entry');
select throws_ok($$update health_track_entries set voided_at=now(), void_reason='Skipping the path' where id='f4930000-0000-0000-0000-000000000001'$$,
  '42501', null, 'A direct update cannot void an entry outside the void path');
select throws_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000001','   ')$$,
  'P0001', null, 'A void without a reason is rejected');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000001','Not mine')$$,
  '42501', null, 'Another DSP cannot void an entry they did not record');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000001','Auditor attempt')$$,
  '42501', null, 'An auditor cannot void a health entry');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000001','  Recorded for the wrong Individual.  ')$$,
  'The author voids their own entry with a reason');
select is((select count(*)::int from health_track_entries where id='f4930000-0000-0000-0000-000000000001'
  and voided_at is not null and voided_by='d4930000-0000-0000-0000-000000000001'
  and void_reason='Recorded for the wrong Individual.'),1,
  'The voided entry stays on the record, stamped with the voider and the trimmed reason');
select throws_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000001','Again')$$,
  'P0001', null, 'An entry cannot be voided twice');
select throws_ok($$select public.correct_health_track_entry('f4930000-0000-0000-0000-000000000001','Fixing a voided entry','vitals','2026-12-19','Temp 99°F','{"temperatureF":"99"}'::jsonb,false,'')$$,
  'P0001', null, 'A voided entry cannot be corrected');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000003"}',true);
select throws_ok($$update health_track_entries set note='Manager tweak' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', null, 'A house manager cannot edit a voided entry in place');
select throws_ok($$update health_track_entries set voided_at=null, voided_by=null, void_reason=null where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', null, 'A voided entry cannot be un-voided');
select lives_ok($$select public.void_health_track_entry('f4930000-0000-0000-0000-000000000002','Duplicate of an earlier entry.')$$,
  'A house manager voids a DSP''s entry at their home');
select is((select voided_by from health_track_entries where id='f4930000-0000-0000-0000-000000000002'),
  'd4930000-0000-0000-0000-000000000003'::uuid,
  'The void is stamped with the manager who made it');
select is((select count(*)::int from health_track_entries where individual_id='e4930000-0000-0000-0000-000000000001'),2,
  'Both voided entries are still on the record');

select * from finish();
rollback;
