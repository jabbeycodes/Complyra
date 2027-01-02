-- 20261230120000_shift_swap_expiry.sql: a swap that can no longer go ahead
-- does not stop its shift being offered again, and one that still can is
-- never called expired. The app's rule is swapExpiredReason.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id,name,agency_code,state_code,status) values
 ('a8070000-0000-0000-0000-000000000001','Expiry agency','T807-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b8070000-0000-0000-0000-000000000001','a8070000-0000-0000-0000-000000000001','Program');
insert into sites (id,agency_id,program_id,name) values
 ('c8070000-0000-0000-0000-000000000001','a8070000-0000-0000-0000-000000000001','b8070000-0000-0000-0000-000000000001','Home');
-- 1 offers, 2 and 3 are asked, 4 manages the house.
insert into auth.users (id,email)
select ('d8070000-0000-0000-0000-00000000000'||n)::uuid, 't807-'||n||'@example.invalid' from generate_series(1,4) n;
update profiles set must_change_password=false, home_agency_id='a8070000-0000-0000-0000-000000000001'
 where id::text like 'd8070000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
select 'a8070000-0000-0000-0000-000000000001', ('d8070000-0000-0000-0000-00000000000'||n)::uuid,
       (case n when 4 then 'manager' else 'dsp' end)::app_role, case n when 4 then 'house_manager' else 'dsp' end,
       'c8070000-0000-0000-0000-000000000001'
from generate_series(1,4) n;
-- Person 1: 1 to 4 are to come, 5 is under way, 6 has ended.
-- 7 (person 2) has ended, 8 (person 3) is under way, 9 (person 2) is to come.
insert into hr_shifts (id,agency_id,site_id,staff_id,title,starts_at,ends_at,status,created_by)
select ('f8070000-0000-0000-0000-00000000000'||n)::uuid, 'a8070000-0000-0000-0000-000000000001',
       'c8070000-0000-0000-0000-000000000001', ('d8070000-0000-0000-0000-00000000000'||who)::uuid, 'Shift '||n,
       now()+from_h*interval '1 hour', now()+(from_h+8)*interval '1 hour', 'published', 'd8070000-0000-0000-0000-000000000004'
from (values (1,1,48),(2,1,72),(3,1,96),(4,1,120),(5,1,-2),(6,1,-48),(7,2,-24),(8,3,-3),(9,2,240)) as v(n,who,from_h);
-- The number of a swap is the number of the shift it offers.
insert into hr_shift_swaps (id,agency_id,requester_id,offered_shift_id,requested_shift_id,target_staff_id)
select ('e8070000-0000-0000-0000-00000000000'||n)::uuid, 'a8070000-0000-0000-0000-000000000001', 'd8070000-0000-0000-0000-000000000001',
       ('f8070000-0000-0000-0000-00000000000'||n)::uuid, ('f8070000-0000-0000-0000-00000000000'||wants)::uuid,
       ('d8070000-0000-0000-0000-00000000000'||asked)::uuid
from (values (1,7,2),(2,7,2),(3,8,3),(4,9,2),(5,null,2),(6,null,2)) as v(n,wants,asked);

-- Offering again, by the owner and by their manager.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8070000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a8070000-0000-0000-0000-000000000001','d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000001')$$,
 'The shift asked for in exchange has passed: the owner can offer theirs again');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a8070000-0000-0000-0000-000000000001','d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000001')$$,
 'P0001','This shift is already offered for swap.','But only once at a time');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a8070000-0000-0000-0000-000000000001','d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000003')$$,
 'P0001','This shift is already offered for swap.','The other shift is under way: that swap can still be decided');
select throws_ok($$insert into hr_shift_swaps(agency_id,requester_id,offered_shift_id) values
 ('a8070000-0000-0000-0000-000000000001','d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000004')$$,
 'P0001','This shift is already offered for swap.','Both shifts are to come: still offered');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8070000-0000-0000-0000-000000000004"}',true);
select lives_ok($$select * from post_shift_swap_for('d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000002')$$,
 'A manager can offer it again for them');
select throws_ok($$select * from post_shift_swap_for('d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000002')$$,
 'P0001','This shift is already offered for swap.','But only once at a time');
select throws_ok($$select * from post_shift_swap_for('d8070000-0000-0000-0000-000000000001','f8070000-0000-0000-0000-000000000003')$$,
 'P0001','This shift is already offered for swap.','Nor while that swap can still be decided');

-- A started shift with someone named can still be decided.
select is((select status from approve_shift_swap('e8070000-0000-0000-0000-000000000005',null)), 'approved',
 'A manager approves a swap whose shift is under way');
select is((select staff_id from hr_shifts where id='f8070000-0000-0000-0000-000000000005'),
 'd8070000-0000-0000-0000-000000000002'::uuid, 'and the shift moves');

-- The rule itself.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
create function pg_temp.expired(p_offered int, p_wants int, p_target int, p_status text default 'pending') returns boolean language sql as $$
  select private.hr_shift_swap_expired(jsonb_populate_record(null::public.hr_shift_swaps, jsonb_build_object(
    'agency_id', 'a8070000-0000-0000-0000-000000000001', 'status', p_status,
    'offered_shift_id', 'f8070000-0000-0000-0000-00000000000'||p_offered,
    'requested_shift_id', 'f8070000-0000-0000-0000-00000000000'||p_wants,
    'target_staff_id', 'd8070000-0000-0000-0000-00000000000'||p_target)));
$$;
select is(pg_temp.expired(6,null,2), true, 'The shift has ended');
select is(pg_temp.expired(5,null,null), true, 'It started before anyone claimed it');
select is(pg_temp.expired(5,null,2), false, 'It started with someone named: still to be decided');
select is(pg_temp.expired(4,7,2), true, 'The shift asked for in exchange has ended');
select is(pg_temp.expired(4,8,2), false, 'The shift asked for in exchange is under way');
select is(pg_temp.expired(4,null,null), false, 'Still to come');
select is(pg_temp.expired(0,null,null), false, 'A shift that cannot be found is never called past');
select is(pg_temp.expired(6,null,2,'denied'), false, 'A decided swap is decided, not expired');
select is((select count(*)::int from hr_shift_swaps where id in
 ('e8070000-0000-0000-0000-000000000001','e8070000-0000-0000-0000-000000000002') and status='pending' and decided_at is null), 2,
 'The expired swaps are kept as they were saved');
select is(has_function_privilege('authenticated','private.hr_shift_swap_expired(public.hr_shift_swaps)','execute'), false,
 'It is not callable from a client');

select * from finish();
rollback;
