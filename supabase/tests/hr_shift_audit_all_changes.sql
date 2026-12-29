-- 20261229100000_hr_shift_audit_all_changes.sql: every schedule change writes
-- its Activity entry in the same transaction, once.
--   * add, publish, change, cancel, delete, correct: one entry each, by the
--     signed-in person; a notes-only edit writes none;
--   * a posting and the shift a pick-up creates are both logged;
--   * an approved swap logs one change per shift and never shows the moment
--     approve_shift_swap holds the offered shift unassigned;
--   * when the entry cannot be written, the schedule change does not happen.
-- Dates are relative to now(), so the suite does not age.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7690000-0000-0000-0000-000000000001','Shift audit agency','T769-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7690000-0000-0000-0000-000000000001','a7690000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c7690000-0000-0000-0000-000000000001','a7690000-0000-0000-0000-000000000001','b7690000-0000-0000-0000-000000000001','Home');
-- 1 and 2 are DSPs, 4 manages the house.
insert into auth.users (id,email)
select ('d7690000-0000-0000-0000-00000000000'||n)::uuid, 't769-'||n||'@example.invalid' from unnest(array[1,2,4]) n;
update profiles set must_change_password=false, home_agency_id='a7690000-0000-0000-0000-000000000001', full_name='Person '||right(id::text,1)
 where id::text like 'd7690000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
select 'a7690000-0000-0000-0000-000000000001', ('d7690000-0000-0000-0000-00000000000'||n)::uuid,
       (case n when 4 then 'manager' else 'dsp' end)::app_role,
       case n when 4 then 'house_manager' else 'dsp' end, 'c7690000-0000-0000-0000-000000000001'
from unnest(array[1,2,4]) n;
-- Person 1 is trained at the house, so they can pick up its open shifts.
insert into individuals (id,agency_id,site_id,full_name,date_of_birth) values
 ('e7690000-0000-0000-0000-000000000001','a7690000-0000-0000-0000-000000000001','c7690000-0000-0000-0000-000000000001','Test Individual','1980-01-01');
insert into training_checklists (agency_id,individual_id,staff_user_id,staff_name,staff_signed_at,hm_signed_at) values
 ('a7690000-0000-0000-0000-000000000001','e7690000-0000-0000-0000-000000000001','d7690000-0000-0000-0000-000000000001','Person 1',now(),now());

-- Adds one shift: number, person (null = nobody), hours from now, status.
create function pg_temp.add_shift(n int, who int, from_h int, st text) returns void language sql as $$
  insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by) values
   (('f7690000-0000-0000-0000-0000000000'||lpad(n::text,2,'0'))::uuid,'a7690000-0000-0000-0000-000000000001',
    'c7690000-0000-0000-0000-000000000001',('d7690000-0000-0000-0000-00000000000'||who)::uuid,'Shift '||n,
    now()+from_h*interval '1 hour', now()+(from_h+8)*interval '1 hour', st,'d7690000-0000-0000-0000-000000000004');
$$;
-- The entries one shift has, in name order.
create function pg_temp.logged(n int) returns text language sql security definer as $$
  select string_agg(action, ',' order by action) from public.audit_events
   where target_id=('f7690000-0000-0000-0000-0000000000'||lpad(n::text,2,'0'))::uuid;
$$;
create temp table ids(name text primary key, id uuid);
grant all on ids to authenticated;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7690000-0000-0000-0000-000000000004"}',true);

-- Add, publish, change.
select pg_temp.add_shift(1,1,48,'published');
select is(pg_temp.logged(1), 'shift.created', 'Adding a shift logs one entry');
select pg_temp.add_shift(2,null,72,'scheduled');
update hr_shifts set status='published' where id='f7690000-0000-0000-0000-000000000002';
select is(pg_temp.logged(2), 'shift.created,shift.published', 'Publishing a draft is logged as published, not also as changed');
update hr_shifts set notes='Bring keys' where id='f7690000-0000-0000-0000-000000000001';
select is(pg_temp.logged(1), 'shift.created', 'A notes-only edit is not a schedule change');
update hr_shifts set ends_at=ends_at+interval '1 hour' where id='f7690000-0000-0000-0000-000000000001';
select is(pg_temp.logged(1), 'shift.created,shift.updated', 'A new end time is logged as one change');

-- Cancel, delete, correct.
update hr_shifts set status='cancelled' where id='f7690000-0000-0000-0000-000000000002';
select is(pg_temp.logged(2), 'shift.cancelled,shift.created,shift.published', 'A cancel is logged once, not also as changed');
select pg_temp.add_shift(3,null,96,'scheduled');
delete from hr_shifts where id='f7690000-0000-0000-0000-000000000003';
select is(pg_temp.logged(3), 'shift.created,shift.deleted', 'A delete is logged once');
insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by,correction_reason) values
 ('f7690000-0000-0000-0000-000000000004','a7690000-0000-0000-0000-000000000001','c7690000-0000-0000-0000-000000000001',
  'd7690000-0000-0000-0000-000000000001','Past',now()-interval '3 days',now()-interval '3 days'+interval '8 hours','published',
  'd7690000-0000-0000-0000-000000000004','Worked but never entered');
select is(pg_temp.logged(4), 'shift.corrected', 'A past shift added late is logged as a correction only');

-- A bulk fill or copy: one statement, one entry per shift.
insert into hr_shifts (id,agency_id,site_id,title,starts_at,ends_at,status,created_by)
select ('f7690000-0000-0000-0000-00000000001'||n)::uuid,'a7690000-0000-0000-0000-000000000001','c7690000-0000-0000-0000-000000000001',
       'Fill',now()+(20+n)*interval '1 day',now()+(20+n)*interval '1 day'+interval '8 hours','published','d7690000-0000-0000-0000-000000000004'
from generate_series(0,2) n;
select is(pg_temp.logged(10)||'|'||pg_temp.logged(11)||'|'||pg_temp.logged(12), 'shift.created|shift.created|shift.created',
 'Filling three shifts logs three entries');

-- Postings and pick-ups.
insert into ids select 'open', post_open_shift('c7690000-0000-0000-0000-000000000001','temporary','Evening',
  now()+interval '10 days',now()+interval '10 days 8 hours','{}',null,null,null,'',1,'first_come','site');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7690000-0000-0000-0000-000000000001"}',true);
select is(respond_open_shift((select id from ids where name='open'),'pick_up'), 'picked_up', 'A DSP picks up the posting');

-- Swaps: 5 (person 1) for 6 (person 2) at the same hours; 7 (person 1) given away.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7690000-0000-0000-0000-000000000004"}',true);
select pg_temp.add_shift(5,1,120,'published');
select pg_temp.add_shift(6,2,120,'published');
select pg_temp.add_shift(7,1,144,'published');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_shift_swaps (id,agency_id,requester_id,offered_shift_id,target_staff_id,requested_shift_id) values
 ('e7690000-0000-0000-0000-000000000011','a7690000-0000-0000-0000-000000000001','d7690000-0000-0000-0000-000000000001',
  'f7690000-0000-0000-0000-000000000005','d7690000-0000-0000-0000-000000000002','f7690000-0000-0000-0000-000000000006'),
 ('e7690000-0000-0000-0000-000000000012','a7690000-0000-0000-0000-000000000001','d7690000-0000-0000-0000-000000000001',
  'f7690000-0000-0000-0000-000000000007','d7690000-0000-0000-0000-000000000002',null);
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7690000-0000-0000-0000-000000000004"}',true);
select lives_ok($$select * from approve_shift_swap('e7690000-0000-0000-0000-000000000011')$$, 'A manager approves an exchange');
select lives_ok($$select * from approve_shift_swap('e7690000-0000-0000-0000-000000000012')$$, 'and a shift given away');
select is(pg_temp.logged(5), 'shift.created,shift.updated', 'The offered shift logs one change, not one per step');
select is(pg_temp.logged(6), 'shift.created,shift.updated', 'The shift given in exchange logs one change');
select is(pg_temp.logged(7), 'shift.created,shift.updated', 'A shift given away logs one change');

-- Outside a swap, taking the person off is a change like any other.
update hr_shifts set staff_id=null where id='f7690000-0000-0000-0000-000000000006';
select is(pg_temp.logged(6), 'shift.created,shift.updated,shift.updated', 'Unassigning someone by hand is logged');

-- What the entries say.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from audit_events where agency_id='a7690000-0000-0000-0000-000000000001'
   and target_type in ('hr_shift','hr_open_shift') and actor_id is distinct from 'd7690000-0000-0000-0000-000000000004'
   and not (action='shift.created' and actor_id='d7690000-0000-0000-0000-000000000001')), 0,
 'Every entry names the signed-in person');
select is((select count(*)::int from audit_events where agency_id='a7690000-0000-0000-0000-000000000001'
   and action='shift.created' and actor_id='d7690000-0000-0000-0000-000000000001'), 1, 'The pick-up is logged once, by the DSP');
select is((select array_agg(target_type||' '||(target_id=(select id from ids where name='open'))::text) from audit_events
   where agency_id='a7690000-0000-0000-0000-000000000001' and action='open_shift.posted'),
 array['hr_open_shift true'], 'The posting is logged once, against the posting');
select is((select detail from audit_events where target_id='f7690000-0000-0000-0000-000000000001' and action='shift.created'),
 'Shift added: '||private.shift_when(now()+interval '48 hours',now()+interval '56 hours')||' at Home for Person 1',
 'An entry says when, where and who');
select is((select string_agg(concat_ws(' to ', coalesce(metadata->'before'->>'staff_id','nobody'), coalesce(metadata->>'staff_id','nobody')), ', ') from audit_events
   where target_id='f7690000-0000-0000-0000-000000000005' and action='shift.updated'),
 'd7690000-0000-0000-0000-000000000001 to d7690000-0000-0000-0000-000000000002',
 'The exchange records who had the offered shift and who has it now');
select is((select string_agg(concat_ws(' to ', coalesce(metadata->'before'->>'staff_id','nobody'), coalesce(metadata->>'staff_id','nobody')), ', ') from audit_events
   where target_id='f7690000-0000-0000-0000-000000000007' and action='shift.updated'),
 'd7690000-0000-0000-0000-000000000001 to d7690000-0000-0000-0000-000000000002',
 'So does a shift given away');

-- No entry, no change.
create function pg_temp.refuse_audit() returns trigger language plpgsql as $$
begin raise exception 'audit refused' using errcode='P0001'; end $$;
create trigger t769_refuse before insert on audit_events for each row
 when (new.agency_id='a7690000-0000-0000-0000-000000000001') execute function pg_temp.refuse_audit();
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7690000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select pg_temp.add_shift(8,1,400,'published')$$, 'P0001', 'audit refused', 'If the entry cannot be written the add is refused');
select is((select count(*)::int from hr_shifts where id='f7690000-0000-0000-0000-000000000008'), 0, 'and no shift is left behind');
select throws_ok($$update hr_shifts set ends_at=ends_at+interval '1 hour' where id='f7690000-0000-0000-0000-000000000001'$$,
 'P0001', 'audit refused', 'A change is refused the same way');

select * from finish();
rollback;
