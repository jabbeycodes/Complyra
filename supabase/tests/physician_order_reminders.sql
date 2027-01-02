begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000c1','Reminders agency','REMIND-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','b0000000-0000-0000-0000-0000000000c1','Home A'),
 ('c0000000-0000-0000-0000-0000000000c2','a0000000-0000-0000-0000-0000000000c1','b0000000-0000-0000-0000-0000000000c1','Home B');
insert into auth.users(id,email) values
 ('d0000000-0000-0000-0000-0000000000c1','remind-admin@example.invalid'),
 ('d0000000-0000-0000-0000-0000000000c3','remind-dsp@example.invalid');
update profiles set must_change_password=false,home_agency_id='a0000000-0000-0000-0000-0000000000c1'
 where id::text like 'd0000000-0000-0000-0000-0000000000c%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0000000-0000-0000-0000-0000000000c1','d0000000-0000-0000-0000-0000000000c1','administrator','administrator',null),
 ('a0000000-0000-0000-0000-0000000000c1','d0000000-0000-0000-0000-0000000000c3','dsp','dsp','c0000000-0000-0000-0000-0000000000c1');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c1','Due Soon','1980-01-01'),
 ('e0000000-0000-0000-0000-0000000000c2','a0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c1','Overdue Person','1980-01-01'),
 ('e0000000-0000-0000-0000-0000000000c3','a0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c2','Far Out','1980-01-01');

-- Sweep day is fixed: 2026-12-01.
insert into clinical_renewals(agency_id,individual_id,kind,title,next_due_on) values
 ('a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c1','physician_orders','Physician orders / equipment','2026-12-21'),
 ('a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c2','physician_orders','Physician orders / equipment','2026-11-20'),
 ('a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c3','physician_orders','Physician orders / equipment','2027-06-01');
insert into physician_order_requests(id,agency_id,individual_id,status,items,printed_at) values
 ('f0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c1','awaiting_signature','[{"category":"supply","description":"Wipes"}]','2026-11-10 15:00:00-06');

select is(private.reminder_band(20, '[30,14,7]'), 30, '20 days out is the 30-day band');
select is(private.reminder_band(5, '[30,14,7]'), 7, 'A first look at 5 days is the 7-day band only');
select is(private.reminder_band(45, '[30,14,7]'), null, 'Further out than every band: no reminder');
select is(private.reminder_band(-1, '[30,14,7]'), null, 'Overdue has no band');

select is(private.sweep_physician_orders('a0000000-0000-0000-0000-0000000000c1','2026-12-01'), 3, 'Due soon, overdue and one unsigned letter');
select is((select count(*)::int from notifications where type='physician_order.due_soon' and user_id='d0000000-0000-0000-0000-0000000000c1' and dedupe_key like '%:2026-12-21:30:%'),1,'Manager gets the 30-day reminder');
select is((select count(*)::int from notifications where type='physician_order.overdue' and user_id='d0000000-0000-0000-0000-0000000000c1'),1,'Manager gets the overdue notice');
select is((select deep_link from notifications where type='physician_order.overdue' limit 1),'/plans/e0000000-0000-0000-0000-0000000000c2#annuals-heading','Notice opens the chart renewals');
select is((select count(*)::int from notifications where type='physician_order.signature_pending' and user_id='d0000000-0000-0000-0000-0000000000c1'),1,'Letter printed 21 days ago with 14-day follow-up: one reminder');
select is((select count(*)::int from notifications where type like 'physician_order.%' and user_id='d0000000-0000-0000-0000-0000000000c3'),0,'DSPs are not notified');

select private.sweep_physician_orders('a0000000-0000-0000-0000-0000000000c1','2026-12-01');
select is((select count(*)::int from notifications where type like 'physician_order.%'),3,'A second sweep the same day adds nothing');

select private.sweep_physician_orders('a0000000-0000-0000-0000-0000000000c1','2026-12-08');
select is((select count(*)::int from notifications where type='physician_order.signature_pending'),2,'The follow-up repeats each period while unsigned');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000c1"}',true);
select is((select follow_up_on::text from list_open_physician_order_letters('a0000000-0000-0000-0000-0000000000c1')),'2026-11-24','Audit Me sees the open letter and its follow-up date');

select * from finish();
rollback;
