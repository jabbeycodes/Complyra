-- T493 (20261220120000): health tracker entries are voided with a reason,
-- never hard-deleted. Proves the void path's authorization, the server-side
-- stamp, that a voided record is frozen, and that direct writes cannot fake
-- or skip the void.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);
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
 ('d4930000-0000-0000-0000-000000000004','void-hm2@example.invalid'),
 ('d4930000-0000-0000-0000-000000000005','void-auditor@example.invalid');
update profiles set must_change_password=false where id::text like 'd4930000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000001','dsp','dsp','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','dsp','dsp','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000003','manager','house_manager','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000004','manager','house_manager','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000005','auditor','auditor',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001','Person A','1980-01-01'),
 ('e4930000-0000-0000-0000-000000000002','a4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001','Person B','1981-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001'),
 ('a4930000-0000-0000-0000-000000000001','d4930000-0000-0000-0000-000000000002','e4930000-0000-0000-0000-000000000001','c4930000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000001"}',true);

select lives_ok($$insert into health_track_entries(id,agency_id,individual_id,kind,occurred_on,title,details,recorded_by_user_id)
  values ('f4930000-0000-0000-0000-000000000001','a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','vitals','2026-12-19','Temp 98.6°F','{"timeOfDay":"08:30","temperatureF":"98.6"}'::jsonb,'d4930000-0000-0000-0000-000000000001'),
         ('f4930000-0000-0000-0000-000000000002','a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','elimination','2026-12-19','Bowel movement','{"bloodPresent":"yes","painNoted":"no"}'::jsonb,'d4930000-0000-0000-0000-000000000001'),
         ('f4930000-0000-0000-0000-000000000003','a4930000-0000-0000-0000-000000000001','e4930000-0000-0000-0000-000000000001','sleep','2026-12-19','Slept 7h','{}'::jsonb,'d4930000-0000-0000-0000-000000000001')$$,
  'A DSP records three health entries at their home');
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

-- Full freeze (review of PR #507): a voided entry can never be re-pointed
-- at another Individual, agency, author, or creation time.
select throws_ok($$update health_track_entries set individual_id='e4930000-0000-0000-0000-000000000002' where id='f4930000-0000-0000-0000-000000000001'$$,
  null, null, 'A voided entry cannot be re-pointed at another Individual');

-- The void guard must hold on its own, not only through the general
-- ownership guard, so that guard is switched off for these checks (this
-- whole test rolls back).
reset role;
alter table public.health_track_entries disable trigger health_track_entries_ownership_guard;
set local role authenticated;
select throws_ok($$update health_track_entries set individual_id='e4930000-0000-0000-0000-000000000002' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'The void guard alone refuses moving a voided entry to another Individual');
select throws_ok($$update health_track_entries set recorded_by_user_id='d4930000-0000-0000-0000-000000000003' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'The void guard alone refuses re-attributing who recorded a voided entry');
select throws_ok($$update health_track_entries set created_at=created_at - interval '1 day' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'The void guard alone refuses rewriting when a voided entry was recorded');
select throws_ok($$update health_track_entries set agency_id='a4930000-0000-0000-0000-000000000009' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'The void guard alone refuses moving a voided entry to another agency');
select throws_ok($$update health_track_entries set voided_by=null where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'Who voided an entry cannot be erased while that profile exists');
select throws_ok($$update health_track_entries set voided_by='d4930000-0000-0000-0000-000000000003' where id='f4930000-0000-0000-0000-000000000001'$$,
  'P0001', 'A voided health record cannot be changed.', 'Who voided an entry cannot be rewritten');
reset role;
alter table public.health_track_entries enable trigger health_track_entries_ownership_guard;
set local role authenticated;

-- voided_by still goes null through its FK when the voider's profile is
-- removed, and the rest of the void stays intact.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4930000-0000-0000-0000-000000000004"}',true);
do $$ begin perform public.void_health_track_entry('f4930000-0000-0000-0000-000000000003','Logged twice.'); end $$;
reset role;
-- Fixture cleanup only: joining the agency auto-enrolled this test account
-- in site-group message threads etc., and those rows hold plain (no-action)
-- FKs to profiles that would block removing the account. Clear any such
-- referencing rows (never health_track_entries, whose voided_by FK is the
-- path under test) so the delete exercises the on-delete-set-null path.
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.profiles'::regclass
      and c.confdeltype in ('a', 'r')
      and array_length(c.conkey, 1) = 1
      and c.conrelid <> 'public.health_track_entries'::regclass
  loop
    execute format('delete from %s where %I = %L', r.tbl, r.col, 'd4930000-0000-0000-0000-000000000004');
  end loop;
end $$;
select lives_ok($$delete from auth.users where id='d4930000-0000-0000-0000-000000000004'$$,
  'Removing the voider''s account still works (voided_by goes null through its FK)');
select is((select count(*)::int from health_track_entries where id='f4930000-0000-0000-0000-000000000003'
  and voided_by is null and voided_at is not null and void_reason='Logged twice.'),1,
  'The entry stays voided with its reason after the voider''s profile is removed');
select is((select count(*)::int from health_track_entries where individual_id='e4930000-0000-0000-0000-000000000001'),3,
  'Every voided entry is still on the record, under the same Individual');

select * from finish();
rollback;
