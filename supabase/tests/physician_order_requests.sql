begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);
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

-- The letter can only close against verified signed evidence (PR #319).
-- With nothing filed anywhere, recording a signature is refused.
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'P0001',null,'No filed signed copy: recording the signature is refused');

set local role service_role;
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000b2','a0000000-0000-0000-0000-0000000000b1','c0000000-0000-0000-0000-0000000000b1','Person B','1980-01-01');
insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000c1','Other agency','OTHER-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','b0000000-0000-0000-0000-0000000000c1','Home C');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','c0000000-0000-0000-0000-0000000000c1','Person C','1980-01-01');
insert into clinical_renewals(id,agency_id,individual_id,kind,title,interval_months,next_due_on) values
 ('f0000000-0000-0000-0000-0000000000b1','a0000000-0000-0000-0000-0000000000b1','e0000000-0000-0000-0000-0000000000b1','physician_orders','Physician orders / equipment',12,'2027-01-01');
insert into chart_files(id,agency_id,individual_id,kind,name,storage_path,renewal_id,evidence_kind,created_at) values
 ('f1000000-0000-0000-0000-0000000000b2','a0000000-0000-0000-0000-0000000000b1','e0000000-0000-0000-0000-0000000000b2','renewal','signed-b.pdf','fixture/signed-b.pdf',null,'physician_orders',now()),
 ('f1000000-0000-0000-0000-0000000000c1','a0000000-0000-0000-0000-0000000000c1','e0000000-0000-0000-0000-0000000000c1','renewal','signed-c.pdf','fixture/signed-c.pdf',null,'physician_orders',now()),
 ('f1000000-0000-0000-0000-0000000000b1','a0000000-0000-0000-0000-0000000000b1','e0000000-0000-0000-0000-0000000000b1','renewal','signed-old.pdf','fixture/signed-old.pdf','f0000000-0000-0000-0000-0000000000b1','physician_orders','2026-01-01T00:00:00Z');
set local role authenticated;

-- A renewal row on its own is not evidence: it must hold a filed copy.
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'P0001',null,'A renewal with no filed copy cannot close the letter');

-- Another Individual's copy is not evidence for this letter, whether it
-- sits on the renewal pointer or is passed to the RPC directly; neither
-- is another agency's copy.
set local role service_role;
update clinical_renewals set file_id='f1000000-0000-0000-0000-0000000000b2' where id='f0000000-0000-0000-0000-0000000000b1';
set local role authenticated;
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'P0001',null,'Another Individual''s signed copy on the pointer is refused');
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22',null,'f1000000-0000-0000-0000-0000000000b2')$$,'P0001',null,'Passing another Individual''s file explicitly is refused');
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22',null,'f1000000-0000-0000-0000-0000000000c1')$$,'P0001',null,'Passing another agency''s file explicitly is refused');

-- A copy filed before this letter was printed (a prior cycle's scan)
-- cannot close it either.
set local role service_role;
update clinical_renewals set file_id='f1000000-0000-0000-0000-0000000000b1' where id='f0000000-0000-0000-0000-0000000000b1';
set local role authenticated;
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'P0001',null,'A copy filed before the letter was printed is refused');

select is((select next_due_on from clinical_renewals where id='f0000000-0000-0000-0000-0000000000b1'),'2027-01-01'::date,'A refused close leaves the renewal due date alone');
select is((select last_uploaded_on from clinical_renewals where id='f0000000-0000-0000-0000-0000000000b1'),null::date,'A refused close records no completed date');

-- Exact evidence: this Individual's copy, filed on this renewal after
-- the letter was printed. The letter closes and links that exact file.
set local role service_role;
insert into chart_files(id,agency_id,individual_id,kind,name,storage_path,renewal_id,evidence_kind) values
 ('f1000000-0000-0000-0000-0000000000b3','a0000000-0000-0000-0000-0000000000b1','e0000000-0000-0000-0000-0000000000b1','renewal','signed-a.pdf','fixture/signed-a.pdf','f0000000-0000-0000-0000-0000000000b1',null);
update clinical_renewals set file_id='f1000000-0000-0000-0000-0000000000b3' where id='f0000000-0000-0000-0000-0000000000b1';
set local role authenticated;
select throws_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'P0001',null,'A file without an explicit physician-order evidence type cannot close the letter');
set local role service_role;
update chart_files set evidence_kind='physician_orders' where id='f1000000-0000-0000-0000-0000000000b3';
set local role authenticated;
select lives_ok($$select record_physician_order_signed((select id from t_req),'2026-09-22')$$,'Signed copy recorded against filed evidence');
select is((select status from physician_order_requests where id=(select id from t_req)),'signed','Letter is signed');
select is((select signed_file_id from physician_order_requests where id=(select id from t_req)),'f1000000-0000-0000-0000-0000000000b3'::uuid,'The letter links the exact filed copy');
select is((select count(*)::int from individual_physician_orders where individual_id='e0000000-0000-0000-0000-0000000000b1' and status='active' and source='annual_order' and last_signed_on='2026-09-22'),3,'Every signed line is on the order list with its signed date');

-- The renewal moves in the same transaction as the letter, once.
select is((select last_uploaded_on from clinical_renewals where id='f0000000-0000-0000-0000-0000000000b1'),'2026-09-22'::date,'Closing the letter dates the renewal from the signature');
select is((select next_due_on from clinical_renewals where id='f0000000-0000-0000-0000-0000000000b1'),'2027-09-22'::date,'Closing the letter moves the next due date a year on');
select is((select count(*)::int from audit_events where action='renewal.renewed' and target_id='f0000000-0000-0000-0000-0000000000b1'),1,'The renewal is in Activity once');

-- A second letter closes against an explicitly passed file, without the
-- renewal pointer being moved to it first.
create temp table t_req2 as
select (save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1',
  '{"name":"Dr. Test"}','{}',
  '[{"category":"supply","description":"Vinyl gloves"}]') ->> 'id')::uuid as id;
grant select on t_req2 to authenticated;
select lives_ok($$select mark_physician_order_request_printed((select id from t_req2))$$,'Second letter printed');
set local role service_role;
insert into chart_files(id,agency_id,individual_id,kind,name,storage_path,renewal_id,evidence_kind) values
 ('f1000000-0000-0000-0000-0000000000b4','a0000000-0000-0000-0000-0000000000b1','e0000000-0000-0000-0000-0000000000b1','renewal','signed-a2.pdf','fixture/signed-a2.pdf','f0000000-0000-0000-0000-0000000000b1','physician_orders');
set local role authenticated;
select lives_ok($$select record_physician_order_signed((select id from t_req2),'2026-09-23',null,'f1000000-0000-0000-0000-0000000000b4')$$,'Explicit exact file closes the second letter');
select is((select signed_file_id from physician_order_requests where id=(select id from t_req2)),'f1000000-0000-0000-0000-0000000000b4'::uuid,'Second letter links the explicitly passed copy');
select is((select file_id from clinical_renewals where id='f0000000-0000-0000-0000-0000000000b1'),'f1000000-0000-0000-0000-0000000000b4'::uuid,'The renewal points at the copy that closed the letter');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000b3"}',true);
select throws_ok($$select save_physician_order_request(null,'e0000000-0000-0000-0000-0000000000b1','{}','{}','[{"description":"Wipes"}]')$$,'P0001',null,'DSP cannot write letters');

select * from finish();
rollback;
