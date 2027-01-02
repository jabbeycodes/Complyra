begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000b1','Letters agency','LETTERS-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0000000-0000-0000-0000-0000000000b1','a0000000-0000-0000-0000-0000000000b1','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0000000-0000-0000-0000-0000000000b1','a0000000-0000-0000-0000-0000000000b1','b0000000-0000-0000-0000-0000000000b1','Home A');
insert into auth.users(id,email) values
 ('d0000000-0000-0000-0000-0000000000b1','letters-admin@example.invalid'),
 ('d0000000-0000-0000-0000-0000000000b3','letters-dsp@example.invalid');
update profiles set must_change_password=false,home_agency_id='a0000000-0000-0000-0000-0000000000b1'
 where id::text like 'd0000000-0000-0000-0000-0000000000b%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0000000-0000-0000-0000-0000000000b1','d0000000-0000-0000-0000-0000000000b1','administrator','administrator',null),
 ('a0000000-0000-0000-0000-0000000000b1','d0000000-0000-0000-0000-0000000000b3','dsp','dsp','c0000000-0000-0000-0000-0000000000b1');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000b1','a0000000-0000-0000-0000-0000000000b1','c0000000-0000-0000-0000-0000000000b1','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a0000000-0000-0000-0000-0000000000b1','d0000000-0000-0000-0000-0000000000b3','e0000000-0000-0000-0000-0000000000b1','c0000000-0000-0000-0000-0000000000b1');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000b1"}',true);

select throws_ok($$select save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1','{}','{}','[]')$$,'P0001','Add at least one order to the letter.','A letter needs at least one order');

create temp table t_req as
select (save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1',
  '{"name":"Dr. Test"}','{"intro":"Please renew"}',
  '[{"category":"supplies","description":"Vinyl gloves"},{"category":"equipment","description":"Hoyer lift and slings"},{"category":"supply","description":"  "}]') ->> 'id')::uuid as id;
grant select on t_req to authenticated;

select is((select status from physician_order_requests where id=(select id from t_req)),'draft','New letter is a draft');
select is((select jsonb_array_length(items) from physician_order_requests where id=(select id from t_req)),2,'Blank lines are dropped');
select is((select items->0->>'category' from physician_order_requests where id=(select id from t_req)),'supply','Categories are normalized');
select throws_ok($$select save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1','{}','{}','[{"description":"Wipes"}]')$$,'23505',null,'Only one open letter per Individual');
select throws_ok($$select record_physician_order_signed((select id from t_req),current_date)$$,'P0001',null,'A draft cannot be recorded as signed');

select lives_ok($$select mark_physician_order_request_printed((select id from t_req))$$,'Printing works');
select is((select status from physician_order_requests where id=(select id from t_req)),'awaiting_signature','Printed letter awaits signature');
select lives_ok($$select save_physician_order_request((select id from t_req),'e0000000-0000-0000-0000-0000000000b1',null,null,'[{"category":"supply","description":"Vinyl gloves"},{"category":"equipment","description":"Hoyer lift and slings"},{"category":"diet","description":"Meals crushed"}]')$$,'Editing after printing works');
select is((select status from physician_order_requests where id=(select id from t_req)),'draft','Editing after printing returns the letter to draft');
select lives_ok($$select mark_physician_order_request_printed((select id from t_req))$$,'Reprint');

select lives_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'Signed copy recorded');
select is((select count(*)::int from individual_physician_orders where individual_id='e0000000-0000-0000-0000-0000000000b1' and status='active' and source='annual_order' and last_signed_on='2026-09-22'),3,'Every signed line is on the order list with its signed date');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000b3"}',true);
select throws_ok($$select save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1','{}','{}','[{"description":"Wipes"}]')$$,'P0001',null,'DSP cannot write letters');

select * from finish();
rollback;
