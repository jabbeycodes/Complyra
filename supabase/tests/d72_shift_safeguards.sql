-- D72 + Dimension 2 scheduling safeguards (20261221100000_d72_shift_safeguards_notify.sql):
--   * T602: publishing a shift to someone notifies them at once, with a deep
--     link to the shift; a draft does not; changing the time notifies
--     "changed"; cancelling / taking it off them / deleting it notifies
--     "cancelled";
--   * T585: one person cannot hold two overlapping non-cancelled shifts
--     (drafts count, any house), and a written reason does not change that
--     (20261224110000);
--   * T604: only the person on a published shift can acknowledge it; a
--     manager cannot forge it; a time change clears it; shift_site_names
--     names a house the person cannot otherwise read when they work there;
--   * T588: cancel and delete are audited;
--   * T603: the reminder sweep queues day-before / morning-of / hour-before
--     once each, and tells that house's schedulers about a draft starting
--     within 24 hours.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(33);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7200000-0000-0000-0000-000000000001','Shift safeguards agency','D72S-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7200000-0000-0000-0000-000000000001','a7200000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7200000-0000-0000-0000-000000000001','a7200000-0000-0000-0000-000000000001','b7200000-0000-0000-0000-000000000001','Home A'),
 ('c7200000-0000-0000-0000-000000000002','a7200000-0000-0000-0000-000000000001','b7200000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d7200000-0000-0000-0000-000000000001','d72-dsp-a@example.invalid'),
 ('d7200000-0000-0000-0000-000000000002','d72-dsp-b@example.invalid'),
 ('d7200000-0000-0000-0000-000000000003','d72-hm-a@example.invalid'),
 ('d7200000-0000-0000-0000-000000000004','d72-hm-b@example.invalid'),
 ('d7200000-0000-0000-0000-000000000005','d72-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7200000-0000-0000-0000-000000000001'
 where id::text like 'd7200000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000001','dsp','dsp','c7200000-0000-0000-0000-000000000001'),
 ('a7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000002','dsp','dsp','c7200000-0000-0000-0000-000000000002'),
 ('a7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000003','manager','house_manager','c7200000-0000-0000-0000-000000000001'),
 ('a7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000004','manager','house_manager','c7200000-0000-0000-0000-000000000002'),
 ('a7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000005','manager','program_manager',null);

-- Tue Jan 12 2027, 7:00 AM–3:00 PM Central at Home B (staff member A works away from home).
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7200000-0000-0000-0000-000000000001','a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000002',
  'd7200000-0000-0000-0000-000000000001','Day','2027-01-12T13:00:00Z','2027-01-12T21:00:00Z','published','d7200000-0000-0000-0000-000000000005');

-- ── T602: instant notice ──
select is((select count(*)::int from notifications
  where user_id='d7200000-0000-0000-0000-000000000001' and type='hr.shift_scheduled'
    and entity_id='f7200000-0000-0000-0000-000000000001'), 1,
  'Publishing a shift to someone notifies them at once');
select is((select deep_link from notifications
  where user_id='d7200000-0000-0000-0000-000000000001' and type='hr.shift_scheduled'),
  '/hub/schedule#shift-f7200000-0000-0000-0000-000000000001',
  'The notice opens that exact shift');
select is((select body from notifications
  where user_id='d7200000-0000-0000-0000-000000000001' and type='hr.shift_scheduled'),
  'Tue, Jan 12, 7:00 AM to 3:00 PM at Home B. Open it to see the details and tap Got it.',
  'The notice says when and where on the agency clock');

-- A draft is invisible to staff, so it notifies nobody.
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7200000-0000-0000-0000-000000000002','a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000002',
  'd7200000-0000-0000-0000-000000000002','Evening','2027-01-12T21:00:00Z','2027-01-13T05:00:00Z','scheduled','d7200000-0000-0000-0000-000000000005');
select is((select count(*)::int from notifications where entity_id='f7200000-0000-0000-0000-000000000002'), 0,
  'A draft notifies nobody');
update hr_shifts set status='published' where id='f7200000-0000-0000-0000-000000000002';
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000002' and type='hr.shift_scheduled'
    and user_id='d7200000-0000-0000-0000-000000000002'), 1,
  'Publishing the draft notifies the person then');

-- ── T585: overlap guard ──
select throws_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
    ('a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000001',
     'Clash','2027-01-12T19:00:00Z','2027-01-13T01:00:00Z','published','d7200000-0000-0000-0000-000000000005')$$,
  '23P01', null,
  'An overlapping shift for the same person is refused at any house');
select throws_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
    ('a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000001',
     'Clash draft','2027-01-12T19:00:00Z','2027-01-13T01:00:00Z','scheduled','d7200000-0000-0000-0000-000000000005')$$,
  '23P01', null,
  'A draft overlap is refused too');
select lives_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
    ('a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000001',
     'Back to back','2027-01-12T21:00:00Z','2027-01-13T03:00:00Z','scheduled','d7200000-0000-0000-0000-000000000005')$$,
  'Back-to-back shifts are not an overlap');
select throws_ok(
  $$insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,overlap_reason) values
    ('f7200000-0000-0000-0000-000000000003','a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001',
     'd7200000-0000-0000-0000-000000000001','Hand-off','2027-01-12T20:00:00Z','2027-01-12T21:30:00Z','scheduled',
     'd7200000-0000-0000-0000-000000000005','Hand-off overlap with the next house')$$,
  '23P01', null,
  'A written reason does not let an overlap through');
select is((select count(*)::int from audit_events
  where target_id='f7200000-0000-0000-0000-000000000003'), 0,
  'The refused overlap leaves nothing behind');
select throws_ok(
  $$update hr_shifts set staff_id='d7200000-0000-0000-0000-000000000001', overlap_reason='Covering both'
     where id='f7200000-0000-0000-0000-000000000002' and starts_at='2027-01-12T21:00:00Z'$$,
  '23P01', null,
  'Reassigning into an overlap is refused, reason or not');
select lives_ok(
  $$insert into hr_shifts(agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
    ('a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001','d7200000-0000-0000-0000-000000000001',
     'Cancelled clash','2027-01-12T19:00:00Z','2027-01-13T01:00:00Z','cancelled','d7200000-0000-0000-0000-000000000005')$$,
  'A cancelled row never counts as an overlap');

-- ── T604: acknowledgement ──
update hr_shifts set acknowledged_at=now() where id='f7200000-0000-0000-0000-000000000001';
select is((select acknowledged_at from hr_shifts where id='f7200000-0000-0000-0000-000000000001'), null,
  'A plain update cannot forge the acknowledgement');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d7200000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok($$select * from public.acknowledge_shift('f7200000-0000-0000-0000-000000000001')$$, '42501', null,
  'Someone else cannot acknowledge the shift');
select set_config('request.jwt.claims', '{"sub":"d7200000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select isnt((select acknowledged_at from public.acknowledge_shift('f7200000-0000-0000-0000-000000000001')), null,
  'The person on the shift acknowledges it');
select is((select site_name from public.shift_site_names(array['c7200000-0000-0000-0000-000000000002']::uuid[])),
  'Home B', 'shift_site_names names the house of the caller''s own shift');
select is((select count(*)::int from public.shift_site_names(array['c7200000-0000-0000-0000-000000000099']::uuid[])),
  0, 'shift_site_names names nothing it should not');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select isnt((select acknowledged_at from hr_shifts where id='f7200000-0000-0000-0000-000000000001'), null,
  'The acknowledgement is stored');

-- A time change: "changed" notice, acknowledgement cleared.
update hr_shifts set starts_at='2027-01-12T14:00:00Z', ends_at='2027-01-12T20:00:00Z'
 where id='f7200000-0000-0000-0000-000000000001';
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000001' and type='hr.shift_changed'), 1,
  'Changing the time notifies the person');
select is((select acknowledged_at from hr_shifts where id='f7200000-0000-0000-0000-000000000001'), null,
  'A time change clears the acknowledgement');
-- A notes-only edit says nothing.
update hr_shifts set notes='Bring keys' where id='f7200000-0000-0000-0000-000000000001';
select is((select count(*)::int from notifications where entity_id='f7200000-0000-0000-0000-000000000001'), 2,
  'A notes-only edit notifies nobody');

-- ── T603: reminders ──
-- Mon Jan 11, 9:00 AM Central: day-before for the 8:00 AM Tuesday shift.
select is(private.sweep_shift_reminders('2027-01-11T15:00:00Z') >= 1, true, 'The sweep queues reminders');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000001' and type='hr.shift_reminder'
    and dedupe_key like 'shift_reminder:%:day_before:%'), 1,
  'Day-before reminder queued');
select is(private.sweep_shift_reminders('2027-01-11T15:05:00Z'), 0, 'A second sweep queues nothing new');
-- Tue Jan 12, 7:30 AM Central: hour-before for the 8:00 AM start; morning-of
-- goes to the 3:00 PM evening shift only.
select private.sweep_shift_reminders('2027-01-12T13:30:00Z');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000001' and dedupe_key like 'shift_reminder:%:hour_before:%'), 1,
  'Hour-before reminder queued');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000001' and dedupe_key like 'shift_reminder:%:morning_of:%'), 0,
  'No morning-of reminder for a start before 10:00 AM');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000002' and dedupe_key like 'shift_reminder:%:morning_of:%'), 1,
  'Morning-of reminder for the afternoon start');

-- The scheduler's end: a draft starting in the next 24 hours at Home A.
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7200000-0000-0000-0000-000000000004','a7200000-0000-0000-0000-000000000001','c7200000-0000-0000-0000-000000000001',
  'd7200000-0000-0000-0000-000000000002','Overnight','2027-01-13T05:00:00Z','2027-01-13T13:00:00Z','scheduled','d7200000-0000-0000-0000-000000000005');
select private.sweep_shift_reminders('2027-01-12T15:00:00Z');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000004' and type='hr.shift_unpublished_soon'
    and user_id in ('d7200000-0000-0000-0000-000000000003','d7200000-0000-0000-0000-000000000005')), 2,
  'The house''s manager and the program manager hear about the unpublished draft');
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000004' and type='hr.shift_unpublished_soon'
    and user_id='d7200000-0000-0000-0000-000000000004'), 0,
  'Another house''s manager does not');

-- ── T588 + T602: cancel and delete ──
update hr_shifts set status='cancelled' where id='f7200000-0000-0000-0000-000000000002';
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000002' and type='hr.shift_cancelled'
    and user_id='d7200000-0000-0000-0000-000000000002'), 1,
  'Cancelling notifies the person');
select is((select count(*)::int from audit_events
  where target_id='f7200000-0000-0000-0000-000000000002' and action='shift.cancelled'), 1,
  'The cancellation is audited');
delete from hr_shifts where id='f7200000-0000-0000-0000-000000000001';
select is((select count(*)::int from notifications
  where entity_id='f7200000-0000-0000-0000-000000000001' and type='hr.shift_cancelled'), 1,
  'Deleting a published shift tells the person it is cancelled');
select is((select count(*)::int from audit_events
  where target_id='f7200000-0000-0000-0000-000000000001' and action='shift.deleted'), 1,
  'The deletion is audited');

select * from finish();
rollback;
