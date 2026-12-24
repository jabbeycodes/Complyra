-- D72 review round 3 (20261221100000_d72_shift_safeguards_notify.sql):
--   * T585 concurrency: the guard takes a per-person advisory transaction
--     lock before its overlap check, so two concurrent overlapping writes
--     for one person cannot both pass;
--   * T585 stale reason: a reason covers the overlap it was written for —
--     moving the shift (time or house) needs a fresh reason, which is
--     audited again even when the words repeat; a notes-only edit keeps it;
--   * swap approval: approve_shift_swap moves both shifts and marks the swap
--     approved in one transaction — a failure part-way leaves everything as
--     it was and tells nobody; success sends each person one notice and no
--     "cancelled" notice; another house's manager cannot approve.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7300000-0000-0000-0000-000000000001','Shift review agency','D72R-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7300000-0000-0000-0000-000000000001','a7300000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7300000-0000-0000-0000-000000000001','a7300000-0000-0000-0000-000000000001','b7300000-0000-0000-0000-000000000001','Home C'),
 ('c7300000-0000-0000-0000-000000000002','a7300000-0000-0000-0000-000000000001','b7300000-0000-0000-0000-000000000001','Home D');
insert into auth.users(id,email) values
 ('d7300000-0000-0000-0000-000000000001','d72r-dsp-a@example.invalid'),
 ('d7300000-0000-0000-0000-000000000002','d72r-dsp-b@example.invalid'),
 ('d7300000-0000-0000-0000-000000000004','d72r-hm-d@example.invalid'),
 ('d7300000-0000-0000-0000-000000000005','d72r-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7300000-0000-0000-0000-000000000001'
 where id::text like 'd7300000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7300000-0000-0000-0000-000000000001','d7300000-0000-0000-0000-000000000001','dsp','dsp','c7300000-0000-0000-0000-000000000001'),
 ('a7300000-0000-0000-0000-000000000001','d7300000-0000-0000-0000-000000000002','dsp','dsp','c7300000-0000-0000-0000-000000000001'),
 ('a7300000-0000-0000-0000-000000000001','d7300000-0000-0000-0000-000000000004','manager','house_manager','c7300000-0000-0000-0000-000000000002'),
 ('a7300000-0000-0000-0000-000000000001','d7300000-0000-0000-0000-000000000005','manager','program_manager',null);

-- ── T585 concurrency: the guard holds a per-person advisory lock ──
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7300000-0000-0000-0000-000000000004','a7300000-0000-0000-0000-000000000001','c7300000-0000-0000-0000-000000000001',
  'd7300000-0000-0000-0000-000000000001','Day','2027-02-10T14:00:00Z','2027-02-10T22:00:00Z','published','d7300000-0000-0000-0000-000000000005');
select ok(exists(
  select 1 from pg_locks
  where locktype = 'advisory' and pid = pg_backend_pid() and granted and objsubid = 1
    and ((classid::bigint << 32) | objid::bigint) = hashtextextended(
      'hr_shift_guard:a7300000-0000-0000-0000-000000000001:d7300000-0000-0000-0000-000000000001', 0)
), 'A guarded write holds the per-person lock until commit, so a concurrent overlapping write waits and then sees it');

-- ── T585: a reason covers only the overlap it was written for ──
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,overlap_reason) values
 ('f7300000-0000-0000-0000-000000000005','a7300000-0000-0000-0000-000000000001','c7300000-0000-0000-0000-000000000002',
  'd7300000-0000-0000-0000-000000000001','Hand-off','2027-02-10T21:00:00Z','2027-02-10T22:30:00Z','published',
  'd7300000-0000-0000-0000-000000000005','Short hand-off');
select isnt((select overlap_reason_at from hr_shifts where id='f7300000-0000-0000-0000-000000000005'), null,
  'The server stamps when the reason was given');
select throws_ok(
  $$update hr_shifts set starts_at='2027-02-10T15:00:00Z' where id='f7300000-0000-0000-0000-000000000005'$$,
  '23P01', null,
  'Moving the shift into a longer overlap needs a fresh reason: the old one does not carry');
select throws_ok(
  $$update hr_shifts set site_id='c7300000-0000-0000-0000-000000000001' where id='f7300000-0000-0000-0000-000000000005'$$,
  '23P01', null,
  'Moving the shift to another house needs a fresh reason too');
select lives_ok(
  $$update hr_shifts set notes='Bring keys' where id='f7300000-0000-0000-0000-000000000005'$$,
  'A notes-only edit keeps the reason');
select is((select overlap_reason from hr_shifts where id='f7300000-0000-0000-0000-000000000005'), 'Short hand-off',
  'The reason is still on the shift after a notes-only edit');
select lives_ok(
  $$update hr_shifts set starts_at='2027-02-10T15:00:00Z', overlap_reason='Covering training' where id='f7300000-0000-0000-0000-000000000005'$$,
  'A move with a fresh reason saves');
select lives_ok(
  $$update hr_shifts set ends_at='2027-02-10T22:45:00Z', overlap_reason='Covering training', overlap_reason_at=clock_timestamp()
     where id='f7300000-0000-0000-0000-000000000005'$$,
  'A move with the same words given again (new stamp) saves');
select is((select count(*)::int from audit_events
  where target_id='f7300000-0000-0000-0000-000000000005' and action='shift.overlap_override'), 3,
  'Every freshly given reason is audited, including repeated words');

-- ── Swap approval: one transaction ──
-- A and B trade same-time shifts at Home C. B also has a reasoned hand-off
-- at Home D that overlaps A's shift, so the last step of the trade fails.
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f7300000-0000-0000-0000-000000000001','a7300000-0000-0000-0000-000000000001','c7300000-0000-0000-0000-000000000001',
  'd7300000-0000-0000-0000-000000000001','Swap A','2027-02-09T14:00:00Z','2027-02-09T22:00:00Z','published','d7300000-0000-0000-0000-000000000005'),
 ('f7300000-0000-0000-0000-000000000002','a7300000-0000-0000-0000-000000000001','c7300000-0000-0000-0000-000000000001',
  'd7300000-0000-0000-0000-000000000002','Swap B','2027-02-09T14:00:00Z','2027-02-09T22:00:00Z','published','d7300000-0000-0000-0000-000000000005');
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,overlap_reason) values
 ('f7300000-0000-0000-0000-000000000003','a7300000-0000-0000-0000-000000000001','c7300000-0000-0000-0000-000000000002',
  'd7300000-0000-0000-0000-000000000002','Late hand-off','2027-02-09T20:00:00Z','2027-02-09T23:00:00Z','published',
  'd7300000-0000-0000-0000-000000000005','Late hand-off');
insert into hr_shift_swaps(id,agency_id,requester_id,offered_shift_id,requested_shift_id,target_staff_id,status) values
 ('e7300000-0000-0000-0000-000000000001','a7300000-0000-0000-0000-000000000001','d7300000-0000-0000-0000-000000000001',
  'f7300000-0000-0000-0000-000000000001','f7300000-0000-0000-0000-000000000002','d7300000-0000-0000-0000-000000000002','pending');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d7300000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select throws_ok($$select * from public.approve_shift_swap('e7300000-0000-0000-0000-000000000001')$$, '42501', null,
  'Another house''s manager cannot approve the swap');
select set_config('request.jwt.claims', '{"sub":"d7300000-0000-0000-0000-000000000005","role":"authenticated"}', true);
select throws_ok($$select * from public.approve_shift_swap('e7300000-0000-0000-0000-000000000001')$$, '23P01', null,
  'A swap that fails part-way raises');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select staff_id from hr_shifts where id='f7300000-0000-0000-0000-000000000001'),
  'd7300000-0000-0000-0000-000000000001'::uuid, 'After the failure the offered shift is still the requester''s, never left open');
select is((select staff_id from hr_shifts where id='f7300000-0000-0000-0000-000000000002'),
  'd7300000-0000-0000-0000-000000000002'::uuid, 'After the failure the requested shift is unchanged');
select is((select status from hr_shift_swaps where id='e7300000-0000-0000-0000-000000000001'), 'pending',
  'After the failure the swap is still pending');
select is((select count(*)::int from notifications
  where entity_id in ('f7300000-0000-0000-0000-000000000001','f7300000-0000-0000-0000-000000000002')
    and type <> 'hr.shift_scheduled'), 0,
  'A failed swap tells nobody their shift was cancelled');

-- Clear B's clash; the swap now goes through in one step.
update hr_shifts set status='cancelled' where id='f7300000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d7300000-0000-0000-0000-000000000005","role":"authenticated"}', true);
select is((select status from public.approve_shift_swap('e7300000-0000-0000-0000-000000000001', 'Family event')), 'approved',
  'The program manager approves the swap');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(
  (select array[(select staff_id from hr_shifts where id='f7300000-0000-0000-0000-000000000001'),
                (select staff_id from hr_shifts where id='f7300000-0000-0000-0000-000000000002')]),
  array['d7300000-0000-0000-0000-000000000002'::uuid, 'd7300000-0000-0000-0000-000000000001'::uuid],
  'Each person now holds the other''s shift');
select is((select count(*)::int from notifications
  where entity_id in ('f7300000-0000-0000-0000-000000000001','f7300000-0000-0000-0000-000000000002')
    and type = 'hr.shift_cancelled'), 0,
  'Nobody is told "Your shift was cancelled" for a swap');
select is(
  (select array_agg(user_id::text || ' ' || entity_id order by user_id) from notifications
    where entity_id in ('f7300000-0000-0000-0000-000000000001','f7300000-0000-0000-0000-000000000002')
      and title = 'Your shift swap was approved'),
  array['d7300000-0000-0000-0000-000000000001 f7300000-0000-0000-0000-000000000002',
        'd7300000-0000-0000-0000-000000000002 f7300000-0000-0000-0000-000000000001'],
  'Each person gets exactly one "swap approved" notice for the shift they now work');

select * from finish();
rollback;
