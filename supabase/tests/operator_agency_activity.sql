-- How much each agency's own people use Complyrer: counts only, operator only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a3300000-0000-0000-0000-000000000001','Activity one','ACTONE-MO','MO','active'),
 ('a3300000-0000-0000-0000-000000000002','Activity two','ACTTWO-MO','MO','pending');
insert into auth.users (id, email) values
 ('d3300000-0000-0000-0000-000000000001','activity-admin@example.invalid'),
 ('d3300000-0000-0000-0000-000000000002','activity-operator@example.invalid'),
 ('d3300000-0000-0000-0000-000000000003','activity-former@example.invalid'),
 ('d3300000-0000-0000-0000-000000000004','activity-admin-two@example.invalid');
update profiles set must_change_password = false, active = true where id::text like 'd3300000-%';
update profiles set platform_admin = true where id::text like 'd3300000-%' and email not like 'activity-admin%';
update profiles set active = false where email = 'activity-former@example.invalid';
insert into memberships (agency_id, user_id, role, role_key) values
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','administrator','administrator'),
 -- So the first one's role can change below.
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000004','administrator','administrator');
-- September 1 to 2, 2026 in Central time is 05:00Z on the 1st to 05:00Z on the 3rd.
insert into audit_events (agency_id, actor_id, action, target_type, detail, created_at) values
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','test','agency','day before','2026-09-01T04:59:59Z'),
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','test','agency','first minute','2026-09-01T05:00:00Z'),
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','test','agency','last second','2026-09-03T04:59:59Z'),
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000001','test','agency','day after','2026-09-03T05:00:00Z'),
 ('a3300000-0000-0000-0000-000000000001','d3300000-0000-0000-0000-000000000002','test','agency','the operator','2026-09-02T12:00:00Z'),
 ('a3300000-0000-0000-0000-000000000001',null,'test','agency','automatic','2026-09-02T12:00:00Z'),
 ('a3300000-0000-0000-0000-000000000002','d3300000-0000-0000-0000-000000000002','test','agency','the operator','2026-09-02T12:00:00Z');

select ok(not has_function_privilege('anon', 'public.operator_agency_activity(date,date)', 'execute'), 'signed-out callers are refused');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3300000-0000-0000-0000-000000000003"}', true);
select throws_ok($$select * from operator_agency_activity('2026-09-01','2026-09-02')$$, '42501', 'Operator access required.', 'a deactivated operator is refused');

-- Every role an agency can give, including its administrator.
reset role;
create temp table refused (role_key text, code text) on commit drop;
grant all on refused to authenticated;
select lives_ok($t$do $x$
declare r record;
begin
  for r in select key as role_key from public.role_templates loop
    begin
      update public.memberships set role_key = r.role_key where user_id = 'd3300000-0000-0000-0000-000000000001';
      perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3300000-0000-0000-0000-000000000001"}', true);
      set local role authenticated;
      perform * from public.operator_agency_activity('2026-09-01','2026-09-02');
      insert into refused values (r.role_key, 'ALLOWED');
    exception when insufficient_privilege then
      insert into refused values (r.role_key, sqlstate);
    end;
    reset role;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  end loop;
end $x$$t$, 'every agency role was tried');
select ok((select count(*) from refused) > 1, 'more than one role was tried');
select is((select count(*)::int from refused where code <> '42501'), 0, 'no agency role can read the counts');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d3300000-0000-0000-0000-000000000002"}', true);
select is((select actions from operator_agency_activity('2026-09-01','2026-09-02') where agency_id = 'a3300000-0000-0000-0000-000000000001'),
  2::bigint, 'whole Central days; the operator and automatic entries are left out');
select is((select count(*)::int from operator_agency_activity('2026-09-01','2026-09-02') where agency_id = 'a3300000-0000-0000-0000-000000000002'),
  0, 'an agency whose people did nothing is not listed');
select is((select actions from operator_agency_activity('2026-09-03','2026-09-03') where agency_id = 'a3300000-0000-0000-0000-000000000001'),
  1::bigint, 'the next day starts where this one ends');
select is((select array_agg(k order by k) from (select distinct jsonb_object_keys(to_jsonb(t)) k from operator_agency_activity('2026-09-01','2026-09-02') t) x),
  array['actions','agency_id'], 'counts only: no names, records or details');
select throws_ok($$select * from operator_agency_activity('2026-09-02','2026-09-01')$$, '22023', null, 'dates the wrong way round');
select throws_ok($$select * from operator_agency_activity(null,'2026-09-01')$$, '22023', null, 'a missing date');
select lives_ok($$select * from operator_agency_activity('2026-01-01','2027-01-01')$$, '366 days is allowed');
select throws_ok($$select * from operator_agency_activity('2026-01-01','2027-01-02')$$, '22023', null, '367 is not');
select is((select provolatile::text from pg_proc where oid = 'public.operator_agency_activity(date,date)'::regprocedure), 's', 'it cannot change anything');
select * from finish();
rollback;
