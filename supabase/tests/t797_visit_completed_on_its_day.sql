-- T797: signed-in staff cannot complete or sign a visit before its own day,
-- nor move a completed visit past the day it was completed.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7970000-0000-0000-0000-000000000001','Visit day agency','VDAY-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7970000-0000-0000-0000-000000000001','a7970000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7970000-0000-0000-0000-000000000001','a7970000-0000-0000-0000-000000000001','b7970000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values ('d7970000-0000-0000-0000-000000000001','vday-hm@example.invalid');
update profiles set must_change_password=false, full_name='House Manager A', home_agency_id='a7970000-0000-0000-0000-000000000001'
 where id='d7970000-0000-0000-0000-000000000001';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7970000-0000-0000-0000-000000000001','d7970000-0000-0000-0000-000000000001','manager','house_manager','c7970000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7970000-0000-0000-0000-000000000001','a7970000-0000-0000-0000-000000000001','c7970000-0000-0000-0000-000000000001','Individual A','1980-01-01');

-- 1 today, 2 ahead, 3 ahead and already completed (as the old rows are), 4 past, 5 ahead for the form.
create temp view day_today as select (now() at time zone 'America/Chicago')::date as d;
grant select on day_today to authenticated;
insert into appointments(id,agency_id,individual_id,starts_on,start_time,end_time,consultant,completed_at)
select ('f7970000-0000-0000-0000-00000000000'||n)::uuid,'a7970000-0000-0000-0000-000000000001','e7970000-0000-0000-0000-000000000001',
  d + offs, '09:00','10:00','Clinic '||n, done
from day_today, (values (1,0,null::timestamptz),(2,6,null),(3,14,now()),(4,-3,null),(5,9,null)) v(n,offs,done);
select is((select count(*)::int from appointments where agency_id='a7970000-0000-0000-0000-000000000001' and completed_at is not null), 1,
  'A backfill with nobody signed in is not checked');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7970000-0000-0000-0000-000000000001"}',true);

select throws_ok($$update appointments set completed_at=now() where id='f7970000-0000-0000-0000-000000000002'$$,
  '23514', null, 'A visit ahead cannot be completed');
select throws_ok($$update appointments set completed_at=now()+interval '30 days' where id='f7970000-0000-0000-0000-000000000002'$$,
  '23514', null, 'nor by sending a later completion time');
select is((select completed_at from appointments where id='f7970000-0000-0000-0000-000000000002'), null, 'It stays scheduled');
select throws_ok($$insert into appointments(agency_id,individual_id,starts_on,start_time,end_time,consultant,completed_at)
  select 'a7970000-0000-0000-0000-000000000001','e7970000-0000-0000-0000-000000000001',d+20,'09:00','10:00','Clinic X',now() from day_today$$,
  '23514', null, 'It cannot be added already completed');
select lives_ok($$update appointments set completed_at=now() where id='f7970000-0000-0000-0000-000000000001'$$, 'A visit today completes');
select lives_ok($$update appointments set completed_at=now() where id='f7970000-0000-0000-0000-000000000004'$$, 'A past visit completes');
select throws_ok($$update appointments set starts_on=(select d+6 from day_today) where id='f7970000-0000-0000-0000-000000000004'$$,
  '23514', null, 'A completed visit cannot be moved past the day it was completed');
select lives_ok($$update appointments set starts_on=(select d-4 from day_today) where id='f7970000-0000-0000-0000-000000000004'$$, 'It can be corrected to an earlier day');
select lives_ok($$update appointments set starts_on=(select d+7 from day_today) where id='f7970000-0000-0000-0000-000000000002'$$, 'An open visit still moves');

select lives_ok($$update appointments set reason='Corrected' where id='f7970000-0000-0000-0000-000000000003'$$, 'A row completed early can still be edited');
select lives_ok($$update appointments set starts_on=(select d from day_today), start_time='13:00', end_time='14:00' where id='f7970000-0000-0000-0000-000000000003'$$,
  'and its date corrected');

select lives_ok($$insert into appointment_consultations(agency_id,individual_id,appointment_id,findings) values
  ('a7970000-0000-0000-0000-000000000001','e7970000-0000-0000-0000-000000000001','f7970000-0000-0000-0000-000000000005','Draft')$$,
  'A draft form can be started before the visit');
select throws_ok($$update appointment_consultations set status='signed', provider_name='Provider A', signed_on=current_date
  where appointment_id='f7970000-0000-0000-0000-000000000005'$$, '23514',
  (select 'This visit is on '||to_char(d+9,'FMMonth FMDD, YYYY')||'. It can be completed from that day. If it already happened, its date needs correcting first.' from day_today),
  'but not signed before it');
select lives_ok($$update appointments set starts_on=(select d-1 from day_today) where id='f7970000-0000-0000-0000-000000000005'$$, 'Its date is corrected to yesterday');
select lives_ok($$update appointment_consultations set status='signed', provider_name='Provider A', signed_on=current_date
  where appointment_id='f7970000-0000-0000-0000-000000000005'$$, 'and then it signs');

select * from finish();
rollback;
