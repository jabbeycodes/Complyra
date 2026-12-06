-- H-04 LEAVE LEDGER REVERSALS: the accrual ledger is append-only.
-- Proves: a second entry in the same staff/type/period no longer hits a
-- duplicate key (the one-per-period key is gone); the stored running
-- balance is recomputed from the full chain; the poster is stamped as
-- the actor; a mistaken entry is corrected by a linked reversing entry
-- that returns the balance to its pre-entry value while the original
-- stays, unchanged; a second reversal of the same entry, a reversal of a
-- reversal, a reversal that does not exactly undo its original, and a
-- reversal without a reason are all refused; a repeated submission key
-- is still a duplicate; entries cannot be edited or deleted; and the
-- carryover RPC reads the chain and posts once per boundary.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a9400000-0000-0000-0000-000000000001','Ledger agency','LLRV-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','b9400000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d9400000-0000-0000-0000-000000000001','llrv-emp@example.invalid'),
 ('d9400000-0000-0000-0000-000000000002','llrv-hr@example.invalid'),
 ('d9400000-0000-0000-0000-000000000003','llrv-pm@example.invalid');
update profiles set must_change_password=false, home_agency_id='a9400000-0000-0000-0000-000000000001'
 where id::text like 'd9400000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','dsp','dsp','c9400000-0000-0000-0000-000000000001'),
 ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000002','hr','hr',null),
 ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000003','manager','program_manager',null);

insert into hr_accrual_policies(agency_id,leave_type,tenure_bands,carryover_cap_hours,carryover_basis,effective_from,created_by)
values ('a9400000-0000-0000-0000-000000000001','pto','[]'::jsonb,40,'calendar_year','2026-01-01','d9400000-0000-0000-0000-000000000003');
insert into hr_accrual_ledger(id,agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note)
values ('e9400000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',80,0,0,80,'Opening balance');

-- ── HR posts a mistaken +1h test adjustment in the SAME period ──
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9400000-0000-0000-0000-000000000002"}',true);
set local role authenticated;

select lives_ok($$insert into hr_accrual_ledger(id,agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,submission_key)
  values ('e9400000-0000-0000-0000-000000000002','a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,1,999,'test adjustment','adjustment:form-1')$$,
  'A second entry in the same staff/type/period no longer hits a duplicate key');
select is((select balance from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000002'), 81::numeric,
  'The stored running balance is recomputed from the chain (80 + 1), not trusted from the client');
select is((select created_by from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000002'), 'd9400000-0000-0000-0000-000000000002'::uuid,
  'The poster is stamped as the actor');
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,submission_key)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,1,82,'test adjustment','adjustment:form-1')$$,
  '23505', null, 'The same submission posted twice is still a duplicate');

-- ── Reversal rules ──
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,-1,80,'   ','e9400000-0000-0000-0000-000000000002')$$,
  '23514', null, 'A reversal without a reason is refused');
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,-2,79,'Posted by mistake','e9400000-0000-0000-0000-000000000002')$$,
  '23514', null, 'A reversal that does not exactly undo its original is refused');
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','sick',0,0,-1,-1,'Posted by mistake','e9400000-0000-0000-0000-000000000002')$$,
  '23514', null, 'A reversal must be for the same leave type as its original');
select lives_ok($$insert into hr_accrual_ledger(id,agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id,submission_key)
  values ('e9400000-0000-0000-0000-000000000003','a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-05','pto',0,0,-1,80,'Posted by mistake','e9400000-0000-0000-0000-000000000002','reversal:e9400000-0000-0000-0000-000000000002')$$,
  'HR reverses the mistaken entry with a reason');
select is((select sum(accrued - used + adjustment) from hr_accrual_ledger
  where staff_id='d9400000-0000-0000-0000-000000000001' and leave_type='pto'), 80::numeric,
  'The chain balance is back to the pre-entry value');
select is((select balance from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000003'), 80::numeric,
  'The reversal''s stored running balance is 80');
select is((select period_start from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000003'), '2026-12-01'::date,
  'The reversal is booked to its original''s period');
select is((select created_by from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000003'), 'd9400000-0000-0000-0000-000000000002'::uuid,
  'The reversal records who reversed it');
select is((select count(*)::int from hr_accrual_ledger
  where id='e9400000-0000-0000-0000-000000000002' and adjustment=1 and note='test adjustment'), 1,
  'The original stays in the history, unchanged');
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,-1,79,'Again','e9400000-0000-0000-0000-000000000002')$$,
  '23505', null, 'A second reversal of the same entry is rejected');
select throws_ok($$insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note,reverses_entry_id)
  values ('a9400000-0000-0000-0000-000000000001','d9400000-0000-0000-0000-000000000001','2026-12-01','pto',0,0,1,81,'Undo the undo','e9400000-0000-0000-0000-000000000003')$$,
  '23514', null, 'A reversing entry cannot itself be reversed');

-- ── Append-only: no edits, no deletes from the app ──
select lives_ok($$update hr_accrual_ledger set adjustment=5 where id='e9400000-0000-0000-0000-000000000002'$$,
  'An HR edit attempt runs but must touch no row (no update policy)');
select throws_ok($$delete from hr_accrual_ledger where id='e9400000-0000-0000-0000-000000000002'$$,
  '42501', null, 'An HR delete attempt is refused (no DELETE grant, no delete policy)');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role postgres;
select is((select count(*)::int from hr_accrual_ledger
  where id='e9400000-0000-0000-0000-000000000002' and adjustment=1), 1,
  'The original survived the edit and delete attempts');
select throws_ok($$update hr_accrual_ledger set note='rewritten' where id='e9400000-0000-0000-0000-000000000002'$$,
  '55000', null, 'Even a privileged role cannot edit an entry — the ledger is append-only');
select is((select count(*)::int from pg_constraint
  where conrelid = 'public.hr_accrual_ledger'::regclass and contype = 'u'
    and array_length(conkey, 1) = 4), 0,
  'The one-entry-per-period unique key is gone');

-- ── Carryover reads the chain and posts once per boundary ──
select is((select count(*)::int from public.apply_accrual_carryover('a9400000-0000-0000-0000-000000000001','2027-01-15')), 1,
  'Carryover posts one entry for the boundary');
select is((select adjustment from hr_accrual_ledger
  where staff_id='d9400000-0000-0000-0000-000000000001' and note='carryover 2027'), -40::numeric,
  'Carryover caps the chain balance (80 after the reversal) at 40');
select is((select count(*)::int from public.apply_accrual_carryover('a9400000-0000-0000-0000-000000000001','2027-01-15')), 0,
  'Re-running the carryover is a duplicate and posts nothing');
select is((select sum(accrued - used + adjustment) from hr_accrual_ledger
  where staff_id='d9400000-0000-0000-0000-000000000001' and leave_type='pto'), 40::numeric,
  'The chain balance after carryover is the cap');

select * from finish();
rollback;
