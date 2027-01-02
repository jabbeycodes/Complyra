-- Approving or rejecting an agency: operator only, once, with a reason, on record.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a3100000-0000-0000-0000-000000000001','Review agency A','REVIEWA-MO','MO','pending'),
 ('a3100000-0000-0000-0000-000000000002','Review agency B','REVIEWB-MO','MO','pending');
insert into auth.users (id, email) values
 ('d3100000-0000-0000-0000-000000000001','review-admin@example.invalid'),
 ('d3100000-0000-0000-0000-000000000002','review-operator@example.invalid'),
 ('d3100000-0000-0000-0000-000000000003','review-former@example.invalid'),
 ('d3100000-0000-0000-0000-000000000004','review-new@example.invalid');
update profiles set must_change_password = false, active = true where id::text like 'd3100000-%';
update profiles set platform_admin = true where id::text like 'd3100000-%' and email <> 'review-admin@example.invalid';
update profiles set active = false where email = 'review-former@example.invalid';
update profiles set must_change_password = true where email = 'review-new@example.invalid';
insert into memberships (agency_id, user_id, role, role_key) values
 ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000001','administrator','administrator');

select ok(not has_function_privilege('anon', 'public.operator_transition_agency(uuid,text,text)', 'execute'), 'signed-out callers cannot review');
select ok(not has_table_privilege('authenticated', 'public.agencies', 'update')
  and not has_any_column_privilege('authenticated', 'public.agencies', 'update'), 'no signed-in account can write to agencies directly');

set local role authenticated;
-- An agency's own administrator.
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000001"}', true);
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','active','Mine')$$, '42501', 'Operator access required.', 'an agency administrator cannot approve their own agency');
select throws_ok($$update agencies set status = 'active' where id = 'a3100000-0000-0000-0000-000000000001'$$, '42501', null, 'or write the status directly');
select throws_ok($$insert into audit_events (agency_id, actor_id, action, target_type, detail) values ('a3100000-0000-0000-0000-000000000001','d3100000-0000-0000-0000-000000000001','agency.status','agency','Forged')$$, '42501', null, 'or forge the log entry');

-- Operator accounts that are not in use.
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000003"}', true);
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','active','Former')$$, '42501', 'Operator access required.', 'a deactivated operator cannot review');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000004"}', true);
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','active','New')$$, '42501', 'Operator access required.', 'nor one still on a temporary password');

-- The operator.
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000002"}', true);
select throws_ok($$update agencies set status = 'active' where id = 'a3100000-0000-0000-0000-000000000001'$$, '42501', null, 'the operator cannot skip the record either');
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','active','  ')$$, 'P0001', 'Add a reason of up to 1,000 characters.', 'a reason is required');
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','pending','Undo')$$, 'P0001', 'Choose approve or reject.', 'only approve or reject');
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-0000000000ff','active','Who')$$, 'P0001', 'Agency not found.', 'an unknown agency is named');
select lives_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','active',' License checked ')$$, 'the operator approves');
select lives_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000002','rejected','Duplicate application')$$, 'the operator rejects');
select results_eq($$select agency_code, status from agencies where id::text like 'a3100000-%' order by 1$$,
  $$values ('REVIEWA-MO','active'), ('REVIEWB-MO','rejected')$$, 'both decisions are saved');
select results_eq($$select actor_id, from_status, to_status, reason from operator_agency_lifecycle where agency_id = 'a3100000-0000-0000-0000-000000000001'$$,
  $$values ('d3100000-0000-0000-0000-000000000002'::uuid, 'pending', 'active', 'License checked')$$, 'with who, from, to and why');
select throws_ok($$select operator_transition_agency('a3100000-0000-0000-0000-000000000001','rejected','Second tab')$$, 'P0001', 'This agency has already been approved.', 'a second tab cannot reject an approved agency');
select throws_like($$select operator_transition_agency('a3100000-0000-0000-0000-000000000002','active','Changed my mind')$$, 'A rejection is final%', 'a rejection is final');
select is((select count(*)::int from operator_agency_lifecycle where agency_id::text like 'a3100000-%'), 2, 'a refused decision leaves no record');

-- What the agency sees.
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3100000-0000-0000-0000-000000000001"}', true);
select is((select count(*)::int from operator_agency_lifecycle), 0, 'agencies cannot read the operator''s record');
select results_eq($$select actor_id, detail from audit_events where action = 'agency.status'$$,
  $$values ('d3100000-0000-0000-0000-000000000002'::uuid, 'Review agency A approved: License checked')$$, 'their Activity log shows their own decision');

-- On record for good, even for the server.
reset role;
select throws_ok($$update operator_agency_lifecycle set reason = 'Edited'$$, 'P0001', 'Agency decisions cannot be changed or removed.', 'a decision cannot be edited');
select throws_ok($$delete from operator_agency_lifecycle$$, 'P0001', 'Agency decisions cannot be changed or removed.', 'or removed');
select * from finish();
rollback;
