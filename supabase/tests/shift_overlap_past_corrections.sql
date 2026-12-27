-- Shifts through the API, as a signed-in scheduler (20261224110000):
--   * an overlap for one person is refused on insert, reassign and publish,
--     whatever reason is sent;
--   * a shift that has ended changes only with a freshly written reason,
--     which is audited with the values before and after, tells nobody they
--     "are scheduled", and cannot be reworded; it cannot be deleted;
--   * a shift still under way is handed over without a correction.
-- Dates are relative to now(), so the suite does not age.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7400000-0000-0000-0000-000000000001','Shift correction agency','SOPC-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7400000-0000-0000-0000-000000000001','a7400000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7400000-0000-0000-0000-000000000001','a7400000-0000-0000-0000-000000000001','b7400000-0000-0000-0000-000000000001','Home E'),
 ('c7400000-0000-0000-0000-000000000002','a7400000-0000-0000-0000-000000000001','b7400000-0000-0000-0000-000000000001','Home F');
insert into auth.users(id,email) values
 ('d7400000-0000-0000-0000-000000000001','sopc-dsp-a@example.invalid'),
 ('d7400000-0000-0000-0000-000000000002','sopc-dsp-b@example.invalid'),
 ('d7400000-0000-0000-0000-000000000005','sopc-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7400000-0000-0000-0000-000000000001'
 where id::text like 'd7400000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7400000-0000-0000-0000-000000000001','d7400000-0000-0000-0000-000000000001','dsp','dsp','c7400000-0000-0000-0000-000000000001'),
 ('a7400000-0000-0000-0000-000000000001','d7400000-0000-0000-0000-000000000002','dsp','dsp','c7400000-0000-0000-0000-000000000001'),
 ('a7400000-0000-0000-0000-000000000001','d7400000-0000-0000-0000-000000000005','manager','program_manager',null);

insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7400000-0000-0000-0000-000000000001','a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000001',
  'd7400000-0000-0000-0000-000000000001','Tomorrow A',now()+interval '1 day',now()+interval '1 day 8 hours','published','d7400000-0000-0000-0000-000000000005'),
 ('f7400000-0000-0000-0000-000000000002','a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000002',
  'd7400000-0000-0000-0000-000000000002','Tomorrow B',now()+interval '1 day 4 hours',now()+interval '1 day 12 hours','published','d7400000-0000-0000-0000-000000000005'),
 ('f7400000-0000-0000-0000-000000000003','a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000001',
  'd7400000-0000-0000-0000-000000000001','Ended',now()-interval '3 days',now()-interval '3 days'+interval '8 hours','published','d7400000-0000-0000-0000-000000000005'),
 ('f7400000-0000-0000-0000-000000000004','a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000001',
  'd7400000-0000-0000-0000-000000000001','Under way',now()-interval '1 hour',now()+interval '3 hours','published','d7400000-0000-0000-0000-000000000005');
delete from notifications where agency_id='a7400000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d7400000-0000-0000-0000-000000000005","role":"authenticated"}', true);

-- ── Overlap ──
select throws_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,overlap_reason) values
    ('a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000002','d7400000-0000-0000-0000-000000000001',
     'Clash',now()+interval '1 day 2 hours',now()+interval '1 day 6 hours','published','d7400000-0000-0000-0000-000000000005','Really needed')$$,
  '23P01', null, 'A scheduler cannot add a double booking, even with a reason');
select throws_ok(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000001', overlap_reason='Really needed', overlap_reason_at=now()
     where id='f7400000-0000-0000-0000-000000000002'$$,
  '23P01', null, 'A scheduler cannot reassign someone into a double booking');
select throws_like(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000001', overlap_reason='Really needed'
     where id='f7400000-0000-0000-0000-000000000002'$$,
  'This person already has an overlapping shift (%). One person cannot work two shifts at once: change the time or the person.',
  'The refusal names the clash and offers no reason as a way through');
select is((select staff_id from hr_shifts where id='f7400000-0000-0000-0000-000000000002'),
  'd7400000-0000-0000-0000-000000000002'::uuid, 'The shift stays with the person who had it');

-- ── A shift that has ended ──
select throws_ok(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000002' where id='f7400000-0000-0000-0000-000000000003'$$,
  '22023', 'This shift has already ended. To correct the record, write the reason for the correction.',
  'Reassigning a past shift without a reason is refused');
select throws_ok(
  $$update hr_shifts set ends_at=ends_at+interval '1 hour', correction_reason='   ' where id='f7400000-0000-0000-0000-000000000003'$$,
  '22023', null, 'A blank reason is no reason');
select throws_ok(
  $$update hr_shifts set status='cancelled' where id='f7400000-0000-0000-0000-000000000003'$$,
  '22023', null, 'Cancelling a past shift needs a reason too');
select throws_ok(
  $$update hr_shifts set starts_at=now()+interval '5 days', ends_at=now()+interval '5 days 8 hours' where id='f7400000-0000-0000-0000-000000000003'$$,
  '22023', null, 'Moving a past shift into the future does not avoid the reason');
select throws_ok(
  $$delete from hr_shifts where id='f7400000-0000-0000-0000-000000000003'$$,
  '42501', null, 'A past shift cannot be deleted');
select lives_ok(
  $$update hr_shifts set notes='Keys returned' where id='f7400000-0000-0000-0000-000000000003'$$,
  'A note on a past shift still saves');
select lives_ok(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000002', correction_reason='  B covered; A was sick ', correction_reason_at='2000-01-01'
     where id='f7400000-0000-0000-0000-000000000003'$$,
  'A past shift is corrected with a written reason');
select is((select correction_reason from hr_shifts where id='f7400000-0000-0000-0000-000000000003'),
  'B covered; A was sick', 'The reason is kept with the shift');
select ok((select correction_reason_at >= now() from hr_shifts where id='f7400000-0000-0000-0000-000000000003'),
  'The server stamps when it was given, not the caller');
select throws_ok(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000001' where id='f7400000-0000-0000-0000-000000000003'$$,
  '22023', null, 'One reason covers one correction: the next change needs its own');
select lives_ok(
  $$update hr_shifts set notes='Keys returned late', correction_reason='Reworded' where id='f7400000-0000-0000-0000-000000000003'$$,
  'A later note edit saves');
select is((select correction_reason from hr_shifts where id='f7400000-0000-0000-0000-000000000003'),
  'B covered; A was sick', 'but cannot reword the recorded reason');
select throws_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
    ('a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000001','d7400000-0000-0000-0000-000000000001',
     'Late entry',now()-interval '5 days',now()-interval '5 days'+interval '8 hours','published','d7400000-0000-0000-0000-000000000005')$$,
  '22023', null, 'Writing someone onto a past shift needs a reason');
select throws_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,correction_reason) values
    ('a7400000-0000-0000-0000-000000000001','c7400000-0000-0000-0000-000000000002','d7400000-0000-0000-0000-000000000002',
     'Past clash',now()-interval '3 days'+interval '2 hours',now()-interval '3 days'+interval '4 hours','published',
     'd7400000-0000-0000-0000-000000000005','They covered both')$$,
  '23P01', null, 'A correction cannot create a double booking either');

-- ── Under way: an ordinary handover ──
select lives_ok(
  $$update hr_shifts set staff_id='d7400000-0000-0000-0000-000000000002' where id='f7400000-0000-0000-0000-000000000004'$$,
  'A shift still under way is handed over without a correction');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from audit_events
  where target_id='f7400000-0000-0000-0000-000000000003' and action='shift.corrected'), 1,
  'The correction is audited once');
select is(
  (select array[actor_id::text, metadata->>'reason', metadata->'before'->>'staff_id', metadata->'after'->>'staff_id']
     from audit_events where target_id='f7400000-0000-0000-0000-000000000003' and action='shift.corrected'),
  array['d7400000-0000-0000-0000-000000000005','B covered; A was sick',
        'd7400000-0000-0000-0000-000000000001','d7400000-0000-0000-0000-000000000002'],
  'with who did it, why, and who it was before and after');
select is((select count(*)::int from notifications where entity_id='f7400000-0000-0000-0000-000000000003'), 0,
  'Nobody is told they are scheduled for a shift that is over');
select is((select count(*)::int from notifications
  where entity_id='f7400000-0000-0000-0000-000000000004' and type='hr.shift_scheduled'
    and user_id='d7400000-0000-0000-0000-000000000002'), 1,
  'The handover still tells the person taking it');
select lives_ok(
  $$update hr_shifts set staff_id=null where id='f7400000-0000-0000-0000-000000000003'$$,
  'A job with no signed-in person is not asked for a reason');

select * from finish();
rollback;
