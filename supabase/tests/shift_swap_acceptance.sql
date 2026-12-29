-- 20261229050000_shift_swap_acceptance.sql: the person asked can accept a
-- swap, the server records it, and the board's rules hold for direct writes.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a7680000-0000-0000-0000-000000000001','Swap agency','T768-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7680000-0000-0000-0000-000000000001','a7680000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c7680000-0000-0000-0000-000000000001','a7680000-0000-0000-0000-000000000001','b7680000-0000-0000-0000-000000000001','Home');
-- 1 offers, 2 is asked, 3 is a bystander, 4 manages the house, 5 audits.
insert into auth.users (id,email)
select ('d7680000-0000-0000-0000-00000000000'||n)::uuid, 't768-'||n||'@example.invalid' from generate_series(1,5) n;
update profiles set must_change_password=false, home_agency_id='a7680000-0000-0000-0000-000000000001'
 where id::text like 'd7680000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
select 'a7680000-0000-0000-0000-000000000001', ('d7680000-0000-0000-0000-00000000000'||n)::uuid,
       (case n when 4 then 'manager' when 5 then 'auditor' else 'dsp' end)::app_role,
       case n when 4 then 'house_manager' when 5 then 'auditor' else 'dsp' end,
       'c7680000-0000-0000-0000-000000000001'
from generate_series(1,5) n;
-- Shifts 1-5 belong to person 1 (3 is a draft, 4 has started); 6 is person 2's and overlaps 5; 7 is person 2's own.
insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by)
select ('f7680000-0000-0000-0000-00000000000'||n)::uuid, 'a7680000-0000-0000-0000-000000000001',
       'c7680000-0000-0000-0000-000000000001', ('d7680000-0000-0000-0000-00000000000'||who)::uuid, 'Shift '||n,
       now()+from_h*interval '1 hour', now()+(from_h+8)*interval '1 hour', st, 'd7680000-0000-0000-0000-000000000004'
from (values (1,1,48,'published'),(2,1,96,'published'),(3,1,144,'scheduled'),(4,1,-2,'published'),
             (5,1,192,'published'),(6,2,194,'published'),(7,2,240,'published')) as v(n,who,from_h,st);

create temp table hit(k text primary key, n int);
grant all on hit to authenticated;
set local role authenticated;

-- Offering.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into hr_shift_swaps(id,agency_id,requester_id,offered_shift_id,target_staff_id,accepted_at) values
 ('e7680000-0000-0000-0000-000000000001','a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000002',now())$$,
 'A person offers their shift to a coworker');
select is((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), null,
 'They cannot accept it on the coworker''s behalf');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000001')$$,
 'P0001','This shift is already offered for swap.','The same shift is not offered twice');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000003')$$,
 'P0001','Only a published shift that has not started can be swapped.','A draft cannot be offered');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000004')$$,
 'P0001','Only a published shift that has not started can be swapped.','A shift that has started cannot be offered');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000007')$$,
 '42501',null,'Someone else''s shift is still refused by row-level security');
select lives_ok($$insert into hr_shift_swaps(id,agency_id,requester_id,offered_shift_id,target_staff_id) values
 ('e7680000-0000-0000-0000-000000000002','a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000002',null),
 ('e7680000-0000-0000-0000-000000000005','a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001','f7680000-0000-0000-0000-000000000005','d7680000-0000-0000-0000-000000000002')$$,
 'Two more: one open to everyone, one that overlaps the other person''s shift');
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000002'$$,
 'P0001','This is your own shift. A coworker can claim it.','Nobody claims their own swap');

-- Accepting.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000003"}',true);
with u as (update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000001' returning 1)
 insert into hit select 'bystander', count(*) from u;
select is((select n from hit where k='bystander'), 0, 'A swap offered to one person cannot be taken by another');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000004"}',true);
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000001'$$,
 'P0001','This shift was offered to someone else.','Nor by the manager who decides it');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000002"}',true);
with u as (update hr_shift_swaps set target_staff_id=auth.uid(), offered_shift_id='f7680000-0000-0000-0000-000000000002',
             accepted_at='2020-01-01', decided_by=auth.uid(), decision_note='ok' where id='e7680000-0000-0000-0000-000000000001' returning 1)
 insert into hit select 'asked', count(*) from u;
select is((select n from hit where k='asked'), 1, 'The person asked can accept');
select is((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), now(), 'The server stamps when');
select is((select offered_shift_id from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'),
 'f7680000-0000-0000-0000-000000000001'::uuid, 'Accepting cannot point the swap at another shift');
select is((select status from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), 'pending', 'It still waits for a manager');
select is((select coalesce(decided_by::text, decision_note) from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), null,
 'A yes cannot be dressed up as a decision');
select is((select staff_id from hr_shifts where id='f7680000-0000-0000-0000-000000000001'),
 'd7680000-0000-0000-0000-000000000001'::uuid, 'Nobody''s schedule changes yet');
with u as (update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000001' returning 1)
 insert into hit select 'again', count(*) from u;
select is((select n from hit where k='again'), 0, 'It is accepted once');
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000005'$$,
 'P0001','You already work during this shift.','A swap that would double-book them cannot be accepted');
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid(), requested_shift_id='f7680000-0000-0000-0000-000000000005'
 where id='e7680000-0000-0000-0000-000000000002'$$,
 'P0001','The shift asked for in exchange is not available.','A counter-offer must be their own shift');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000003"}',true);
with u as (update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000002' returning 1)
 insert into hit select 'open', count(*) from u;
select is((select n from hit where k='open'), 1, 'An open swap can still be claimed by anyone');
select isnt((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000002'), null, 'Claiming records the yes too');

-- A shift taken off the schedule after it was offered.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update hr_shifts set status='cancelled' where id in ('f7680000-0000-0000-0000-000000000005','f7680000-0000-0000-0000-000000000006');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000002"}',true);
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000005'$$,
 'P0001','This shift can no longer be swapped. It has started or is off the schedule.','A cancelled shift cannot be accepted');

-- A yes covers the shift as it was.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000004"}',true);
update hr_shifts set notes='Bring keys' where id='f7680000-0000-0000-0000-000000000001';
select isnt((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), null, 'A note on the shift keeps the yes');
update hr_shifts set starts_at=starts_at+interval '1 hour' where id='f7680000-0000-0000-0000-000000000001';
select is((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), null, 'Moving the shift clears it');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000001'$$,
 'They can accept the new time');

-- An exchange cannot be dropped; an auditor changes nothing.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by)
select ('f7680000-0000-0000-0000-00000000000'||n)::uuid, 'a7680000-0000-0000-0000-000000000001', 'c7680000-0000-0000-0000-000000000001',
       'd7680000-0000-0000-0000-000000000001', 'Shift '||n, now()+h*interval '1 hour', now()+(h+8)*interval '1 hour', 'published',
       'd7680000-0000-0000-0000-000000000004' from (values (8,240),(9,300)) v(n,h);
insert into hr_shift_swaps (id,agency_id,requester_id,offered_shift_id,requested_shift_id,target_staff_id) values
 ('e7680000-0000-0000-0000-000000000008','a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001',
  'f7680000-0000-0000-0000-000000000008','f7680000-0000-0000-0000-000000000007','d7680000-0000-0000-0000-000000000002'),
 ('e7680000-0000-0000-0000-000000000009','a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000001',
  'f7680000-0000-0000-0000-000000000009',null,null);
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000002"}',true);
select lives_ok($$update hr_shift_swaps set target_staff_id=auth.uid(), requested_shift_id=null where id='e7680000-0000-0000-0000-000000000008'$$,
 'A same-time trade can be accepted: the shift given up is no clash');
select is((select requested_shift_id from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000008'),
 'f7680000-0000-0000-0000-000000000007'::uuid, 'Accepting cannot drop what was asked for in exchange');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000005"}',true);
select throws_ok($$update hr_shift_swaps set target_staff_id=auth.uid() where id='e7680000-0000-0000-0000-000000000009'$$,
 '42501',null,'An auditor cannot claim a swap');

-- A shift that changed hands: the old offer does not block the new owner.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000004"}',true);
update hr_shifts set staff_id='d7680000-0000-0000-0000-000000000003' where id='f7680000-0000-0000-0000-000000000009';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000003"}',true);
select lives_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a7680000-0000-0000-0000-000000000001','d7680000-0000-0000-0000-000000000003','f7680000-0000-0000-0000-000000000009')$$,
 'The person who has the shift now can offer it');

-- Cancelling and deciding still work.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000001"}',true);
select lives_ok($$update hr_shift_swaps set status='cancelled', target_staff_id='d7680000-0000-0000-0000-000000000003'
 where id='e7680000-0000-0000-0000-000000000005'$$, 'The person who offered it can cancel');
select is((select target_staff_id from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000005'),
 'd7680000-0000-0000-0000-000000000002'::uuid, 'Cancelling does not rewrite who was asked');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7680000-0000-0000-0000-000000000004"}',true);
select is((select status from approve_shift_swap('e7680000-0000-0000-0000-000000000001',null)), 'approved', 'The house manager approves it');
select is((select staff_id from hr_shifts where id='f7680000-0000-0000-0000-000000000001'),
 'd7680000-0000-0000-0000-000000000002'::uuid, 'The shift moves to the person who accepted');
select is((select accepted_at from hr_shift_swaps where id='e7680000-0000-0000-0000-000000000001'), now(), 'The recorded yes is kept');

select * from finish();
rollback;
