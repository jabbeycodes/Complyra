-- T687 / T688 (20261222090000_t687_t688_appointment_overlap_notices.sql):
--   * one Individual is not saved into two visits at once without a yes,
--     and a yes does not carry over to a new time;
--   * the right staff are told the moment a visit is scheduled, changed or
--     removed, and the person who did it is not.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a6870000-0000-0000-0000-000000000001','Visit agency','T687-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b6870000-0000-0000-0000-000000000001','a6870000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c6870000-0000-0000-0000-000000000001','a6870000-0000-0000-0000-000000000001','b6870000-0000-0000-0000-000000000001','Home A'),
 ('c6870000-0000-0000-0000-000000000002','a6870000-0000-0000-0000-000000000001','b6870000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d6870000-0000-0000-0000-000000000001','t687-hm@example.invalid'),
 ('d6870000-0000-0000-0000-000000000002','t687-dsp-on@example.invalid'),
 ('d6870000-0000-0000-0000-000000000003','t687-dsp-off@example.invalid'),
 ('d6870000-0000-0000-0000-000000000004','t687-dsp-b@example.invalid');
update profiles set must_change_password=false, home_agency_id='a6870000-0000-0000-0000-000000000001'
 where id::text like 'd6870000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a6870000-0000-0000-0000-000000000001','d6870000-0000-0000-0000-000000000001','manager','house_manager','c6870000-0000-0000-0000-000000000001'),
 ('a6870000-0000-0000-0000-000000000001','d6870000-0000-0000-0000-000000000002','dsp','dsp','c6870000-0000-0000-0000-000000000001'),
 ('a6870000-0000-0000-0000-000000000001','d6870000-0000-0000-0000-000000000003','dsp','dsp','c6870000-0000-0000-0000-000000000001'),
 ('a6870000-0000-0000-0000-000000000001','d6870000-0000-0000-0000-000000000004','dsp','dsp','c6870000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e6870000-0000-0000-0000-000000000001','a6870000-0000-0000-0000-000000000001','c6870000-0000-0000-0000-000000000001','Individual A','1980-01-01'),
 ('e6870000-0000-0000-0000-000000000002','a6870000-0000-0000-0000-000000000001','c6870000-0000-0000-0000-000000000002','Individual B','1980-01-01');
-- 2:00 PM Central on 10 March 2099 is 19:00 UTC: one person works it.
insert into hr_shifts(id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
 ('f6870000-0000-0000-0000-000000000001','a6870000-0000-0000-0000-000000000001','c6870000-0000-0000-0000-000000000001',
  'd6870000-0000-0000-0000-000000000002','Day','2099-03-10T13:00:00Z','2099-03-10T21:00:00Z','published','d6870000-0000-0000-0000-000000000001');
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('96870000-0000-0000-0000-000000000009','a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000002','2099-03-10','14:00','15:00','Dr. Secret');
create temp view told as
 select entity_id::uuid as visit, user_id, type, title, body, deep_link from notifications
 where agency_id='a6870000-0000-0000-0000-000000000001' and type like 'appointment.%' and type <> 'appointment.reminder';
grant select on told to service_role;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d6870000-0000-0000-0000-000000000001"}',true);

-- ── T688: scheduled ──
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,visit_address,created_by) values
 ('96870000-0000-0000-0000-000000000001','a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2099-03-10','14:00','15:00','Dr. Example','1 Main St','d6870000-0000-0000-0000-000000000001')$$,
  'The house manager schedules a visit');
reset role;
select results_eq($$select user_id, type, title from told where visit='96870000-0000-0000-0000-000000000001'$$,
  $$values ('d6870000-0000-0000-0000-000000000002'::uuid,'appointment.scheduled','New appointment')$$,
  'Only the person on shift is told: not the scheduler, not staff who are off');
select is((select body from told where visit='96870000-0000-0000-0000-000000000001'),
  'Individual A sees Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM. Visit at 1 Main St.', 'It says who, with whom, when and where');
select is((select deep_link from told where visit='96870000-0000-0000-0000-000000000001'),
  '/plans/e6870000-0000-0000-0000-000000000001#chart-appointments', 'It opens the chart''s appointments');
set local role authenticated;

-- ── T687: refusal, yes, and what a yes covers ──
select throws_ok($$insert into appointments(agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2099-03-10','14:30','15:30','Dr. Second')$$,
  '23P01', 'This Individual already has an appointment then: Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM.', 'A second visit at the same time is refused in plain words');
select throws_ok($$insert into appointments(agency_id,individual_id,starts_on,start_time,end_time,consultant,timezone) values
 ('a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2099-03-10','13:00','14:00','Dr. Denver','America/Denver')$$,
  '23P01', null, 'The same moment in another time zone is still the same moment');
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by) values
 ('96870000-0000-0000-0000-000000000003','a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2099-03-10','15:00','16:00','Dr. Next','d6870000-0000-0000-0000-000000000001')$$,
  'Back to back is fine');
select throws_ok($$insert into appointments(agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000002','2099-03-10','14:00','15:00','Dr. Probe')$$,
  '42501', null, 'Someone who cannot open the chart learns nothing about its visits');
select lives_ok($$insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,created_by,overlap_confirmed_at) values
 ('96870000-0000-0000-0000-000000000002','a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2099-03-10','14:30','15:00','Dr. Second','d6870000-0000-0000-0000-000000000001','2000-01-01')$$,
  'A confirmed overlap saves');
select ok((select overlap_confirmed_at > '2020-01-01' and overlap_confirmed_by='d6870000-0000-0000-0000-000000000001'
  from appointments where id='96870000-0000-0000-0000-000000000002'), 'The server writes who confirmed it and when');
select lives_ok($$update appointments set reason='Follow-up' where id='96870000-0000-0000-0000-000000000002'$$,
  'Editing the words does not ask again');
select throws_ok($$update appointments set start_time='14:15' where id='96870000-0000-0000-0000-000000000002'$$, '23P01', null,
  'A new time needs its own yes');
select lives_ok($$update appointments set starts_on='2099-03-20' where id='96870000-0000-0000-0000-000000000002'$$, 'Moving it clear is fine');
select is((select overlap_confirmed_at from appointments where id='96870000-0000-0000-0000-000000000002'), null, 'and clears the confirmation');
select lives_ok($$update appointments set overlap_confirmed_at=now() where id='96870000-0000-0000-0000-000000000002'$$, 'A stray stamp is accepted');
select is((select overlap_confirmed_at from appointments where id='96870000-0000-0000-0000-000000000002'), null, 'but never recorded');
reset role;
select is((select count(*)::int from audit_events where action='appointment.overlap_confirmed'
  and target_id='96870000-0000-0000-0000-000000000002' and actor_id='d6870000-0000-0000-0000-000000000001'), 1, 'The overlap is in the audit log once');

-- ── T688: moved to a day nobody is scheduled, then removed ──
select results_eq($$select user_id from told where visit='96870000-0000-0000-0000-000000000002' and type='appointment.changed' order by user_id$$,
  $$values ('d6870000-0000-0000-0000-000000000002'::uuid), ('d6870000-0000-0000-0000-000000000003'::uuid)$$,
  'With nobody scheduled for the new day, the home''s staff are told; other homes are not');
select is((select distinct body from told where visit='96870000-0000-0000-0000-000000000002' and type='appointment.changed'),
  'Individual A now sees Dr. Second on Fri, Mar 20, 2099, 2:30 PM to 3:00 PM. Before: Dr. Second on Tue, Mar 10, 2099, 2:30 PM to 3:00 PM.', 'It says the new time and the old one');
set local role authenticated;
update appointments set deleted_at=now() where id='96870000-0000-0000-0000-000000000001';
reset role;
select is((select title||': '||body from told where visit='96870000-0000-0000-0000-000000000001' and type='appointment.cancelled'),
  'Appointment cancelled: Individual A no longer sees Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM.', 'Removing it tells the person on shift');
select is((select count(*)::int from told where user_id='d6870000-0000-0000-0000-000000000001' and visit::text like '96870000-%'
  and visit<>'96870000-0000-0000-0000-000000000009'), 0, 'The person who made the changes is not sent them');

-- ── What stays quiet ──
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant) values
 ('96870000-0000-0000-0000-000000000004','a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001','2020-01-06','09:00','10:00','Dr. Past');
select is((select count(*)::int from told where visit='96870000-0000-0000-0000-000000000004'), 0, 'A visit written down after the fact tells nobody');
-- Dated 2099, so nobody is signed in for this one: staff cannot complete a visit before its day (T797).
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update appointments set completed_at=now() where id='96870000-0000-0000-0000-000000000003';
select is((select count(*)::int from told where visit='96870000-0000-0000-0000-000000000003' and type<>'appointment.scheduled'), 0, 'Completing a visit is not a change');
select is(private.appointment_zone('Nowhere/Else'), 'America/Chicago', 'An unknown zone is read as Central');
select is((select private.appointment_when(jsonb_populate_record(null::appointments,
    '{"starts_on":"2099-03-10","start_time":"14:00","end_time":"15:00","timezone":"America/Denver"}'))),
  'Tue, Mar 10, 2099, 2:00 PM to 3:00 PM Mountain time', 'A visit outside Central time names its zone');
-- T664 ends a deactivated person's membership the day before.
update memberships set expires_on=current_date - 2 where user_id='d6870000-0000-0000-0000-000000000002';
select ok(not exists (select 1 from private.appointment_audience('a6870000-0000-0000-0000-000000000001','e6870000-0000-0000-0000-000000000001',
    'c6870000-0000-0000-0000-000000000001','d6870000-0000-0000-0000-000000000002','2099-03-10T19:00:00Z','2099-03-10T20:00:00Z',current_date,true) as u(user_id)
  where u.user_id='d6870000-0000-0000-0000-000000000002'), 'Someone whose access has ended is not told, even if still on the shift or the scheduler');
select ok(not has_function_privilege('authenticated','private.appointment_audience(uuid,uuid,uuid,uuid,timestamptz,timestamptz,date,boolean)','execute'),
  'Staff cannot list who is told');

-- The reminders still follow the save notice.
select is(private.sweep_appointment_reminders('2099-03-20T18:30:00Z'), 1, 'Two hours before the moved visit, the house manager is reminded');

select * from finish();
rollback;
