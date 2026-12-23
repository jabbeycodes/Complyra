-- T650 / T651 / T652 (20261222030000_t650_t652_claim_swap_appointment_reminders.sql):
--   * a blocked person learns an open posting exists and why, never its notes;
--   * only the posting's manager can list who can take it;
--   * a manager posts a swap only for shifts at a house they schedule, the
--     server records who posted it, and both people are told;
--   * appointment reminders reach the right people once per window.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a6500000-0000-0000-0000-000000000001','Claim agency','T650-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6500000-0000-0000-0000-000000000001','a6500000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6500000-0000-0000-0000-000000000001','a6500000-0000-0000-0000-000000000001','b6500000-0000-0000-0000-000000000001','Home A'),
 ('c6500000-0000-0000-0000-000000000002','a6500000-0000-0000-0000-000000000001','b6500000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d6500000-0000-0000-0000-000000000001','t650-hm-a@example.invalid'),
 ('d6500000-0000-0000-0000-000000000002','t650-trained@example.invalid'),
 ('d6500000-0000-0000-0000-000000000003','t650-untrained@example.invalid'),
 ('d6500000-0000-0000-0000-000000000004','t650-dsp-b@example.invalid'),
 ('d6500000-0000-0000-0000-000000000005','t650-hm-b@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6500000-0000-0000-0000-000000000001'
 where id::text like 'd6500000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000001','manager','house_manager','c6500000-0000-0000-0000-000000000001'),
 ('a6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000002','dsp','dsp','c6500000-0000-0000-0000-000000000001'),
 ('a6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000003','dsp','dsp','c6500000-0000-0000-0000-000000000001'),
 ('a6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000004','dsp','dsp','c6500000-0000-0000-0000-000000000002'),
 ('a6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000005','manager','house_manager','c6500000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6500000-0000-0000-0000-000000000001','a6500000-0000-0000-0000-000000000001','c6500000-0000-0000-0000-000000000001','Individual A','1980-01-01');
insert into training_checklists(agency_id,individual_id,staff_user_id,staff_name,staff_signed_at,hm_signed_at) values
 ('a6500000-0000-0000-0000-000000000001','e6500000-0000-0000-0000-000000000001','d6500000-0000-0000-0000-000000000002','Trained',now(),now());

create temp table ids(name text primary key, id uuid);
grant all on ids to authenticated;
set local role authenticated;

-- ── T650 ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into ids select 'open', post_open_shift('c6500000-0000-0000-0000-000000000001','temporary','Evening',
  now()+interval '20 days', now()+interval '20 days 8 hours','{}',null,null,null,'Door code note',1,'first_come','site')$$,
  'The house manager posts a shift');
select is((select blocker from open_shift_candidates((select id from ids where name='open')) where staff_id='d6500000-0000-0000-0000-000000000002'),
  null, 'The manager sees the trained person can take it');
select is((select blocker from open_shift_candidates((select id from ids where name='open')) where staff_id='d6500000-0000-0000-0000-000000000003'),
  'Not trained at this program site yet.', 'The manager sees why the untrained person cannot');
select is((select count(*)::int from open_shift_candidates((select id from ids where name='open')) where staff_id='d6500000-0000-0000-0000-000000000004'),
  0, 'Another house''s staff are not listed');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from open_shift_eligibility() where blocker is null), 1, 'Trained staff may take it');
select is((select shift->>'notes' from open_shift_eligibility()), 'Door code note', 'Trained staff read the posting''s notes');
select throws_ok($$select * from open_shift_candidates((select id from ids where name='open'))$$, '42501', null,
  'Staff cannot list who can take a posting');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from hr_open_shifts), 0, 'The table still hides the posting from untrained staff');
select is((select blocker from open_shift_eligibility()), 'Not trained at this program site yet.', 'They are told it exists and why not');
select is((select shift->>'notes' from open_shift_eligibility()), '', 'They do not see the manager''s notes');
select throws_ok($$select respond_open_shift((select id from ids where name='open'),'pick_up')$$, null, null,
  'Knowing the reason does not let them take it');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from open_shift_eligibility()), 0, 'Staff at another house are not shown it');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select * from open_shift_candidates((select id from ids where name='open'))$$, '42501', null,
  'Another house''s manager cannot list who can take it');

-- ── T651 ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f6500000-0000-0000-0000-000000000001','a6500000-0000-0000-0000-000000000001','c6500000-0000-0000-0000-000000000001',
  'd6500000-0000-0000-0000-000000000002','Day',now()+interval '10 days',now()+interval '10 days 8 hours','published','d6500000-0000-0000-0000-000000000001'),
 ('f6500000-0000-0000-0000-000000000002','a6500000-0000-0000-0000-000000000001','c6500000-0000-0000-0000-000000000001',
  'd6500000-0000-0000-0000-000000000002','Draft day',now()+interval '12 days',now()+interval '12 days 8 hours','scheduled','d6500000-0000-0000-0000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000001')$$,
  '42501', null, 'Staff cannot post a swap for a coworker');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000001')$$,
  '42501', null, 'Another house''s manager cannot post it');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6500000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000003','f6500000-0000-0000-0000-000000000001')$$,
  'P0001', null, 'The shift must be on the named person''s schedule');
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000002')$$,
  'P0001', null, 'A draft shift cannot be swapped');
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000001',null,'d6500000-0000-0000-0000-000000000004')$$,
  '42501', null, 'It cannot be offered to staff the manager does not schedule');
select is((select requester_id from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000001',null,'d6500000-0000-0000-0000-000000000003')),
  'd6500000-0000-0000-0000-000000000002'::uuid, 'The house manager posts it on the staff member''s behalf');
select throws_ok($$select * from post_shift_swap_for('d6500000-0000-0000-0000-000000000002','f6500000-0000-0000-0000-000000000001')$$,
  'P0001', 'This shift is already offered for swap.', 'The same shift is not posted twice');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select posted_by from hr_shift_swaps where offered_shift_id='f6500000-0000-0000-0000-000000000001'),
  'd6500000-0000-0000-0000-000000000001'::uuid, 'The server records who posted it');
update hr_shift_swaps set posted_by='d6500000-0000-0000-0000-000000000003' where offered_shift_id='f6500000-0000-0000-0000-000000000001';
select is((select posted_by from hr_shift_swaps where offered_shift_id='f6500000-0000-0000-0000-000000000001'),
  'd6500000-0000-0000-0000-000000000001'::uuid, 'Who posted it cannot be rewritten');
select is((select count(*)::int from audit_events where action='shift_swap.posted_for_staff'
  and actor_id='d6500000-0000-0000-0000-000000000001'), 1, 'It is in the audit log');
select results_eq($$select user_id from notifications where agency_id='a6500000-0000-0000-0000-000000000001' and type='hr.swap_requested' order by user_id$$,
  $$values ('d6500000-0000-0000-0000-000000000002'::uuid), ('d6500000-0000-0000-0000-000000000003'::uuid)$$, 'Both people are told');

-- ── T652: 2:00 p.m. Central on 15 March 2027 is 19:00 UTC ──
-- The second visit is at the same time on purpose, so it is a confirmed overlap (T687).
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by,timezone,overlap_confirmed_at) values
 ('96500000-0000-0000-0000-000000000001','a6500000-0000-0000-0000-000000000001','e6500000-0000-0000-0000-000000000001',
  '2027-03-15','14:00','15:00','Dr. Example','d6500000-0000-0000-0000-000000000001','America/Chicago',null),
 ('96500000-0000-0000-0000-000000000002','a6500000-0000-0000-0000-000000000001','e6500000-0000-0000-0000-000000000001',
  '2027-03-15','14:00','15:00','Dr. Bad Zone','d6500000-0000-0000-0000-000000000001','Nowhere/Else',now());
update appointments set reminders='{two_hours}' where id='96500000-0000-0000-0000-000000000002';
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f6500000-0000-0000-0000-000000000003','a6500000-0000-0000-0000-000000000001','c6500000-0000-0000-0000-000000000001',
  'd6500000-0000-0000-0000-000000000002','Visit day','2027-03-15T14:00:00Z','2027-03-15T22:00:00Z','published','d6500000-0000-0000-0000-000000000001');
create temp view reminded as
 select entity_id, user_id, title, body, deep_link from notifications
 where agency_id='a6500000-0000-0000-0000-000000000001' and type='appointment.reminder';

select is(private.sweep_appointment_reminders('2027-03-12T18:59:00Z'), 0, 'Nothing before the first window');
select is(private.sweep_appointment_reminders('2027-03-12T19:00:00Z'), 2, 'Three days out: the house manager and the person on shift');
select results_eq($$select user_id from reminded order by user_id$$,
  $$values ('d6500000-0000-0000-0000-000000000001'::uuid), ('d6500000-0000-0000-0000-000000000002'::uuid)$$,
  'Staff not on shift, and other houses, are not reminded');
select is((select distinct deep_link from reminded), '/plans/e6500000-0000-0000-0000-000000000001#chart-appointments', 'It opens the chart''s appointments');
select is(private.sweep_appointment_reminders('2027-03-12T19:15:00Z'), 0, 'The next run repeats nothing');
select is(private.sweep_appointment_reminders('2027-03-15T17:00:00Z'), 4, 'Two hours out: both visits, even with an unknown time zone');
select ok(exists(select 1 from reminded where title='Appointment within 2 hours' and body like 'Individual A sees Dr. Example on Mon, Mar 15 at 2:00 PM.%'),
  'The notice names the visit, day and time');
update appointments set completed_at=now() where id='96500000-0000-0000-0000-000000000001';
update appointments set deleted_at=now(), reminders='{day_before}' where id='96500000-0000-0000-0000-000000000002';
select is(private.sweep_appointment_reminders('2027-03-14T19:00:00Z'), 0, 'Completed and removed visits are not reminded');
select throws_ok($$update appointments set reminders='{sometime}' where id='96500000-0000-0000-0000-000000000001'$$, '23514', null,
  'Unknown reminder times are refused');
select ok(not has_function_privilege('authenticated','private.sweep_appointment_reminders(timestamptz)','execute'),
  'Staff cannot run the sweep');

select * from finish();
rollback;
