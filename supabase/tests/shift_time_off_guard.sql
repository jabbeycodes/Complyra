-- Approved time off is guarded by the database (20261225220000):
--   * nobody is put on an upcoming shift that touches their approved time off
--     (insert, reassign, move, publish, restore, swap) without a written
--     reason; a blank reason is no reason;
--   * the reason is stamped by the server, audited, covers one person and
--     time, and cannot be reworded or cleared later;
--   * notes, cancelling, taking someone off and past-shift corrections are
--     not asked about time off; pending and denied requests do not count;
--   * training clearance is not judged here;
--   * another agency, another house's manager, a DSP and a signed-out caller
--     are refused with or without a reason, and are not told about the leave.
-- Dates are relative to now(), so the suite does not age.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- A Central wall-clock time, `d` days from today.
create function pg_temp.at(d int, t time) returns timestamptz language sql stable as $$
  select (((now() at time zone 'America/Chicago')::date + d) + t) at time zone 'America/Chicago' $$;
create function pg_temp.day(d int) returns date language sql stable as $$
  select (now() at time zone 'America/Chicago')::date + d $$;

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7800000-0000-0000-0000-000000000001','Time off guard agency','TOGA-MO','MO','active'),
 ('a7800000-0000-0000-0000-000000000002','Other agency','TOGB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7800000-0000-0000-0000-000000000001','a7800000-0000-0000-0000-000000000001','Program'),
 ('b7800000-0000-0000-0000-000000000002','a7800000-0000-0000-0000-000000000002','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7800000-0000-0000-0000-000000000001','a7800000-0000-0000-0000-000000000001','b7800000-0000-0000-0000-000000000001','Home G'),
 ('c7800000-0000-0000-0000-000000000002','a7800000-0000-0000-0000-000000000001','b7800000-0000-0000-0000-000000000001','Home H'),
 ('c7800000-0000-0000-0000-000000000003','a7800000-0000-0000-0000-000000000002','b7800000-0000-0000-0000-000000000002','Home Z');
insert into auth.users(id,email) values
 ('d7800000-0000-0000-0000-000000000001','tog-dsp-a@example.invalid'),
 ('d7800000-0000-0000-0000-000000000002','tog-dsp-b@example.invalid'),
 ('d7800000-0000-0000-0000-000000000003','tog-hm-h@example.invalid'),
 ('d7800000-0000-0000-0000-000000000004','tog-hm-g@example.invalid'),
 ('d7800000-0000-0000-0000-000000000005','tog-pm@example.invalid'),
 ('d7800000-0000-0000-0000-000000000006','tog-other-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7800000-0000-0000-0000-000000000001'
 where id::text like 'd7800000-%';
update profiles set home_agency_id='a7800000-0000-0000-0000-000000000002' where id='d7800000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','dsp','dsp','c7800000-0000-0000-0000-000000000001'),
 ('a7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000002','dsp','dsp','c7800000-0000-0000-0000-000000000001'),
 ('a7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000003','manager','house_manager','c7800000-0000-0000-0000-000000000002'),
 ('a7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000004','manager','house_manager','c7800000-0000-0000-0000-000000000001'),
 ('a7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000005','manager','program_manager',null),
 ('a7800000-0000-0000-0000-000000000002','d7800000-0000-0000-0000-000000000006','manager','program_manager',null);

-- Saved before the time off was approved: a published shift and a draft of A's.
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7800000-0000-0000-0000-000000000001','a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001',
  'd7800000-0000-0000-0000-000000000001','A day 10',pg_temp.at(10,'09:00'),pg_temp.at(10,'15:00'),'published','d7800000-0000-0000-0000-000000000005'),
 ('f7800000-0000-0000-0000-000000000002','a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001',
  'd7800000-0000-0000-0000-000000000001','A draft 11',pg_temp.at(11,'09:00'),pg_temp.at(11,'15:00'),'scheduled','d7800000-0000-0000-0000-000000000005'),
 ('f7800000-0000-0000-0000-000000000003','a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001',
  'd7800000-0000-0000-0000-000000000002','B day 11',pg_temp.at(11,'16:00'),pg_temp.at(11,'22:00'),'published','d7800000-0000-0000-0000-000000000005'),
 ('f7800000-0000-0000-0000-000000000004','a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001',
  'd7800000-0000-0000-0000-000000000002','B ended',pg_temp.at(-5,'09:00'),pg_temp.at(-5,'15:00'),'published','d7800000-0000-0000-0000-000000000005');

-- A is off on days 10 and 11, and was off on day -5. Day 20 is only asked for; day 22 was denied.
insert into hr_time_off_requests(agency_id,site_id,staff_id,kind,starts_on,ends_on,status) values
 ('a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','unpaid',pg_temp.day(10),pg_temp.day(11),'approved'),
 ('a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','unpaid',pg_temp.day(-5),pg_temp.day(-5),'approved'),
 ('a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','unpaid',pg_temp.day(20),pg_temp.day(20),'pending'),
 ('a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','unpaid',pg_temp.day(22),pg_temp.day(22),'denied');

-- Puts A (or `staff`) on a new shift as the signed-in caller.
create function pg_temp.place(d int, s time, e time, reason text default null, site text default '1', staff text default '1')
returns uuid language sql as $$
  insert into public.hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,time_off_reason)
  values ('a7800000-0000-0000-0000-000000000001',('c7800000-0000-0000-0000-00000000000'||site)::uuid,
          ('d7800000-0000-0000-0000-00000000000'||staff)::uuid,'New',pg_temp.at(d,s),
          case when e <= s then pg_temp.at(d+1,e) else pg_temp.at(d,e) end,'published',
          'd7800000-0000-0000-0000-000000000005',reason) returning id $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d7800000-0000-0000-0000-000000000005","role":"authenticated"}', true);

-- ── New shifts ──
select throws_ok($$select pg_temp.place(10,'16:00','20:00')$$, '22023',
  'This person has approved time off then. Write the reason they are working it, or choose someone else.',
  'A scheduler cannot put someone on their approved time off through the API');
select throws_ok($$select pg_temp.place(10,'16:00','20:00','   ')$$, '22023', null, 'A blank reason is no reason');
select throws_ok($$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,notes) values
  ('a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','Draft',
   pg_temp.at(10,'16:00'),pg_temp.at(10,'20:00'),'scheduled','d7800000-0000-0000-0000-000000000005','Working approved time off: typed in the notes')$$,
  '22023', null, 'A draft is judged too, and words in the notes are not the recorded reason');
select throws_ok($$select pg_temp.place(9,'23:00','07:00')$$, '22023', null, 'An overnight running into the time off is refused');
select lives_ok($$select pg_temp.place(9,'16:00','00:00')$$, 'A shift ending at midnight the night before is not');
select lives_ok($$select pg_temp.place(12,'09:00','15:00')$$, 'The day after the time off is free');
select lives_ok($$select pg_temp.place(20,'09:00','15:00')$$, 'Time off nobody approved does not count');
select lives_ok($$select pg_temp.place(22,'09:00','15:00')$$, 'Denied time off does not count');
select lives_ok($$select pg_temp.place(10,'16:00','20:00',null,'1','2')$$, 'Someone else can take the hours');
select lives_ok($$insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,time_off_reason,time_off_reason_at) values
  ('f7800000-0000-0000-0000-000000000009','a7800000-0000-0000-0000-000000000001','c7800000-0000-0000-0000-000000000001','d7800000-0000-0000-0000-000000000001','Override',
   pg_temp.at(10,'16:00'),pg_temp.at(10,'20:00'),'published','d7800000-0000-0000-0000-000000000005','  A offered to come in ','2000-01-01')$$,
  'A written reason lets the scheduler go ahead');
select is((select time_off_reason from hr_shifts where id='f7800000-0000-0000-0000-000000000009'), 'A offered to come in',
  'The reason is kept with the shift');
select ok((select time_off_reason_at >= now() from hr_shifts where id='f7800000-0000-0000-0000-000000000009'),
  'The server stamps when it was given, not the caller');
select throws_ok($$select pg_temp.place(10,'18:00','22:00','Really needed')$$, '23P01', null,
  'A time-off reason does not let a double booking through');

-- ── Changing the overridden shift ──
select lives_ok($$update hr_shifts set site_id='c7800000-0000-0000-0000-000000000002' where id='f7800000-0000-0000-0000-000000000009'$$,
  'Same person and time at another house: the reason still stands');
select lives_ok($$update hr_shifts set notes='Bring keys', time_off_reason=null where id='f7800000-0000-0000-0000-000000000009'$$,
  'A note edit saves');
select is((select time_off_reason from hr_shifts where id='f7800000-0000-0000-0000-000000000009'), 'A offered to come in',
  'and cannot clear the recorded reason');
select throws_ok($$update hr_shifts set ends_at=pg_temp.at(10,'21:00') where id='f7800000-0000-0000-0000-000000000009'$$, '22023', null,
  'A new time needs its own reason');
select throws_ok($$update hr_shifts set ends_at=pg_temp.at(10,'21:00'), time_off_reason='A offered to come in' where id='f7800000-0000-0000-0000-000000000009'$$,
  '22023', null, 'Sending the old words without a new stamp is not a new reason');
select lives_ok($$update hr_shifts set ends_at=pg_temp.at(10,'21:00'), time_off_reason='A offered to come in', time_off_reason_at=now()
  where id='f7800000-0000-0000-0000-000000000009'$$, 'The same words given again are');
select lives_ok($$update hr_shifts set staff_id='d7800000-0000-0000-0000-000000000002', starts_at=pg_temp.at(12,'16:00'), ends_at=pg_temp.at(12,'20:00')
  where id='f7800000-0000-0000-0000-000000000009'$$, 'It can be handed to someone who is free');
select is((select time_off_reason from hr_shifts where id='f7800000-0000-0000-0000-000000000009'), null,
  'and the first person''s reason does not follow it');

-- ── Shifts that were there before the approval ──
select lives_ok($$update hr_shifts set notes='Arrange coverage' where id='f7800000-0000-0000-0000-000000000001'$$,
  'Approving time off over a shift leaves its notes editable');
select throws_ok($$update hr_shifts set status='published' where id='f7800000-0000-0000-0000-000000000002'$$, '22023', null,
  'Publishing a draft onto approved time off needs a reason');
select lives_ok($$update hr_shifts set status='published', time_off_reason='No one else is trained' where id='f7800000-0000-0000-0000-000000000002'$$,
  'and publishes with one');
select throws_ok($$update hr_shifts set staff_id='d7800000-0000-0000-0000-000000000001' where id='f7800000-0000-0000-0000-000000000003'$$, '22023', null,
  'Reassigning a shift onto approved time off needs a reason');
select lives_ok($$update hr_shifts set status='cancelled' where id='f7800000-0000-0000-0000-000000000001'$$, 'Cancelling asks nothing');
select throws_ok($$update hr_shifts set status='published' where id='f7800000-0000-0000-0000-000000000001'$$, '22023', null,
  'Restoring it while they are off needs a reason');
select lives_ok($$update hr_shifts set staff_id=null where id='f7800000-0000-0000-0000-000000000002'$$, 'Taking the person off asks nothing');

-- ── Swap ──
reset role;
insert into hr_shift_swaps(id,agency_id,offered_shift_id,requester_id,target_staff_id,status) values
 ('e7800000-0000-0000-0000-000000000001','a7800000-0000-0000-0000-000000000001','f7800000-0000-0000-0000-000000000003',
  'd7800000-0000-0000-0000-000000000002','d7800000-0000-0000-0000-000000000001','pending');
set local role authenticated;
select throws_ok($$select approve_shift_swap('e7800000-0000-0000-0000-000000000001','ok')$$, '22023', null,
  'A swap cannot put someone on their approved time off');
select is((select staff_id from hr_shifts where id='f7800000-0000-0000-0000-000000000003'), 'd7800000-0000-0000-0000-000000000002'::uuid,
  'and the shift stays where it was');

-- ── Past shifts: the record is corrected, time off is not asked about ──
select lives_ok($$update hr_shifts set staff_id='d7800000-0000-0000-0000-000000000001', correction_reason='A came in after all'
  where id='f7800000-0000-0000-0000-000000000004'$$, 'A past shift is corrected onto someone who was off, with the correction reason alone');
select throws_ok($$update hr_shifts set starts_at=pg_temp.at(10,'09:00'), ends_at=pg_temp.at(10,'15:00'), correction_reason='Wrong week'
  where id='f7800000-0000-0000-0000-000000000004'$$, '22023', 'This person has approved time off then. Write the reason they are working it, or choose someone else.',
  'A correction reason does not move a past shift onto coming time off');

-- ── Who may override ──
select set_config('request.jwt.claims', '{"sub":"d7800000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select lives_ok($$select pg_temp.place(11,'06:00','08:00','House manager reason')$$, 'The house''s own manager may override with a reason');
select throws_ok($$select pg_temp.place(11,'08:00','08:30')$$, '22023', null, 'and is refused without one');
select set_config('request.jwt.claims', '{"sub":"d7800000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_like($$select pg_temp.place(10,'16:00','20:00','Reason','1')$$, '%row-level security%', 'Another house''s manager cannot, reason or not');
select set_config('request.jwt.claims', '{"sub":"d7800000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_like($$select pg_temp.place(10,'16:00','20:00','Reason')$$, '%row-level security%', 'A DSP cannot schedule, reason or not');
select throws_like($$select pg_temp.place(10,'21:00','22:00')$$, '%row-level security%', 'and is not told the person has time off');
select set_config('request.jwt.claims', '{"sub":"d7800000-0000-0000-0000-000000000006","role":"authenticated"}', true);
select throws_like($$select pg_temp.place(10,'16:00','20:00','Reason')$$, '%row-level security%', 'Another agency''s manager cannot, reason or not');
select throws_like($$select pg_temp.place(10,'21:00','22:00')$$, '%row-level security%', 'and is not told the person has time off');
update hr_shifts set status='published', time_off_reason='Reason' where id='f7800000-0000-0000-0000-000000000001';
select is((select count(*)::int from hr_shifts where agency_id='a7800000-0000-0000-0000-000000000001'), 0, 'nor can they see the schedule');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select pg_temp.place(10,'16:00','20:00','Reason')$$, '42501', null, 'A signed-out caller cannot, reason or not');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select status from hr_shifts where id='f7800000-0000-0000-0000-000000000001'), 'cancelled', 'The other agency''s update changed nothing');
select is((select array[actor_id::text, metadata->>'reason', metadata->>'staff_id'] from audit_events
  where target_id='f7800000-0000-0000-0000-000000000002' and action='shift.time_off_override'),
  array['d7800000-0000-0000-0000-000000000005','No one else is trained','d7800000-0000-0000-0000-000000000001'],
  'The override is audited with who, why and for whom');
select is((select count(*)::int from audit_events where target_id='f7800000-0000-0000-0000-000000000009' and action='shift.time_off_override'), 2,
  'once for each reason given');
select throws_ok($$select pg_temp.place(10,'21:00','22:00')$$, '22023', null, 'A server key is held to the same rule');

select * from finish();
rollback;
