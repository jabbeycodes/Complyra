-- LEAVE BALANCE OF RECORD: the balance is the sum of every ledger entry
-- (20261205170000), whatever order the entries were posted or dated in.
-- Proves, at the data layer: a time-off request is checked against that sum,
-- so hours the year-end carryover removed cannot be requested, hours entered
-- late for last year can, and a reversed entry stops counting; approving paid
-- leave charges the balance in the same write that approves it, once, and
-- cancelling gives back only what was charged; unpaid, denied and
-- self-approved requests charge nothing.
-- Dates are relative to this year so the file never goes stale.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

create function pg_temp.y() returns int language sql as
  $$ select extract(year from (now() at time zone 'America/Chicago'))::int $$;
create function pg_temp.agency() returns uuid language sql as
  $$ select 'a7500000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.who(p_n int) returns uuid language sql as
  $$ select ('d7500000-0000-0000-0000-00000000000' || p_n)::uuid $$;
create function pg_temp.act(p_n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',pg_temp.who(p_n))::text, true) $$;
-- One day of leave next year, p_day days into June.
create function pg_temp.ask(p_kind text, p_hours numeric, p_day int) returns uuid language sql as $$
  select (public.submit_time_off_request(pg_temp.agency(), 'c7500000-0000-0000-0000-000000000001', p_kind, d, d, '',
    jsonb_build_array(jsonb_build_object('day_date', d, 'hours', p_hours)))).id
  from (select make_date(pg_temp.y() + 1, 6, p_day) as d) x $$;
create function pg_temp.decide(p_id uuid, p_status text, p_by int) returns void language sql as $$
  update public.hr_time_off_requests set status = p_status, decided_by = pg_temp.who(p_by), decided_at = now() where id = p_id $$;
create function pg_temp.cancel(p_id uuid, p_by int) returns void language sql as $$
  update public.hr_time_off_requests set status = 'cancelled', cancelled_by = pg_temp.who(p_by), cancelled_at = now(), cancel_reason = 'Plans changed' where id = p_id $$;
create function pg_temp.bal(p_n int, p_kind text default 'pto') returns numeric language sql as $$
  select coalesce(sum(accrued - used + adjustment), 0) from public.hr_accrual_ledger
  where staff_id = pg_temp.who(p_n) and leave_type = p_kind $$;

insert into agencies (id, name, agency_code, state_code, status) values
 (pg_temp.agency(), 'Leave balance agency', 'LVBR-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b7500000-0000-0000-0000-000000000001', pg_temp.agency(), 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c7500000-0000-0000-0000-000000000001', pg_temp.agency(), 'b7500000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email)
 select pg_temp.who(n), 'lvbr-' || n || '@example.invalid' from generate_series(1, 5) n;
update profiles set must_change_password = false, home_agency_id = pg_temp.agency() where id::text like 'd7500000-%';
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 (pg_temp.agency(), pg_temp.who(1), 'hr', 'hr', null),
 (pg_temp.agency(), pg_temp.who(2), 'manager', 'house_manager', 'c7500000-0000-0000-0000-000000000001'),
 (pg_temp.agency(), pg_temp.who(3), 'dsp', 'dsp', 'c7500000-0000-0000-0000-000000000001'),
 (pg_temp.agency(), pg_temp.who(4), 'dsp', 'dsp', 'c7500000-0000-0000-0000-000000000001'),
 (pg_temp.agency(), pg_temp.who(5), 'dsp', 'dsp', 'c7500000-0000-0000-0000-000000000001');
insert into hr_accrual_policies (agency_id, leave_type, tenure_bands, carryover_cap_hours, carryover_basis, effective_from, created_by) values
 (pg_temp.agency(), 'pto', '[]', 40, 'calendar_year', make_date(pg_temp.y() - 2, 1, 1), pg_temp.who(1));
-- 3: over the cap, with 5 hours already earned this year. 4: a mistaken entry
-- dated before a later one. 5: 40 hours of PTO.
insert into hr_accrual_ledger (agency_id, staff_id, period_start, leave_type, accrued, used, adjustment, balance, note) values
 (pg_temp.agency(), pg_temp.who(3), make_date(pg_temp.y() - 1, 6, 1), 'pto', 100, 0, 0, 0, 'earned'),
 (pg_temp.agency(), pg_temp.who(3), make_date(pg_temp.y(), 1, 2), 'pto', 5, 0, 0, 0, 'earned'),
 (pg_temp.agency(), pg_temp.who(4), make_date(pg_temp.y() - 1, 3, 1), 'sick', 30, 0, 0, 0, 'typed twice'),
 (pg_temp.agency(), pg_temp.who(4), make_date(pg_temp.y() - 1, 4, 1), 'sick', 10, 0, 0, 0, 'earned'),
 (pg_temp.agency(), pg_temp.who(5), make_date(pg_temp.y(), 1, 2), 'pto', 40, 0, 0, 0, 'earned');

set local role authenticated;

-- ── The carryover removes hours, and they can no longer be requested ──
select pg_temp.act(1);
select public.run_leave_carryover(pg_temp.agency(), 'calendar_year', pg_temp.y(),
  public.preview_leave_carryover(pg_temp.agency(), 'calendar_year', pg_temp.y())->>'fingerprint');
select is(pg_temp.bal(3), 45::numeric, 'Carryover: 100 becomes 40, plus this year''s 5');
select pg_temp.act(3);
select throws_ok($$select pg_temp.ask('pto', 24, 1), pg_temp.ask('pto', 24, 2)$$, '23514',
  'Not enough pto balance. Available: 21h. Requested: 24h.', 'Hours the carryover removed cannot be requested');
select lives_ok($$select pg_temp.ask('pto', 24, 3), pg_temp.ask('pto', 21, 4)$$, 'every hour that carried over can be');

-- Rule 4 of #576: last year's hours entered after the run stay as entered.
select pg_temp.act(1);
insert into hr_accrual_ledger (agency_id, staff_id, period_start, leave_type, accrued, used, adjustment, balance, note) values
 (pg_temp.agency(), pg_temp.who(3), make_date(pg_temp.y() - 1, 12, 20), 'pto', 8, 0, 0, 0, 'late December');
select pg_temp.act(3);
select lives_ok($$select pg_temp.ask('pto', 8, 5)$$, 'Last year''s hours entered after the run can be requested');
select throws_ok($$select pg_temp.ask('pto', 1, 6)$$, '23514',
  'Not enough pto balance. Available: 0h. Requested: 1h.', 'and nothing past them');

-- ── A reversal is dated with its original, behind newer entries ──
select pg_temp.act(1);
insert into hr_accrual_ledger (agency_id, staff_id, period_start, leave_type, accrued, used, adjustment, balance, note, reverses_entry_id)
 select agency_id, staff_id, period_start, leave_type, 0, 0, -30, 0, 'Typed twice', id
 from hr_accrual_ledger where note = 'typed twice';
select pg_temp.act(4);
select throws_ok($$select pg_temp.ask('sick', 11, 1)$$, '23514',
  'Not enough sick balance. Available: 10h. Requested: 11h.', 'Hours HR reversed cannot be requested');

-- ── Approving paid leave charges it, in the same write ──
select pg_temp.act(5);
select set_config('test.paid', pg_temp.ask('pto', 16, 1)::text, true);
select set_config('test.unpaid', pg_temp.ask('unpaid', 8, 2)::text, true);
select set_config('test.denied', pg_temp.ask('pto', 8, 3)::text, true);
select is(pg_temp.bal(5), 40::numeric, 'Asking charges nothing');
select pg_temp.act(2);
select pg_temp.decide(current_setting('test.denied')::uuid, 'denied', 2);
select pg_temp.decide(current_setting('test.unpaid')::uuid, 'approved', 2);
select is((select count(*)::int from hr_accrual_ledger where staff_id = pg_temp.who(5)), 1, 'A denied request and unpaid leave charge nothing, in any bank');
select pg_temp.decide(current_setting('test.paid')::uuid, 'approved', 2);
select is(pg_temp.bal(5), 24::numeric, 'Approving 16 hours of PTO charges 16 hours, with no second write');
select results_eq($$select used, note, created_by, period_start from hr_accrual_ledger where submission_key = 'time-off:' || current_setting('test.paid') || ':debit'$$,
  $$select 16::numeric, 'time-off ' || current_setting('test.paid'), pg_temp.who(2), (now() at time zone 'America/Chicago')::date$$,
  'The charge names the request, the approver and today''s agency date');
select throws_ok($$insert into hr_accrual_ledger (agency_id, staff_id, period_start, leave_type, used, balance, submission_key)
  values (pg_temp.agency(), pg_temp.who(5), current_date, 'pto', 16, 0, 'time-off:' || current_setting('test.paid') || ':debit')$$,
  '23505', null, 'The same request cannot be charged twice');
update hr_time_off_requests set decision_note = 'Enjoy' where id = current_setting('test.paid')::uuid;
select is(pg_temp.bal(5), 24::numeric, 'A later note on the approved request charges nothing more');
select pg_temp.act(5);
select set_config('test.rest', pg_temp.ask('pto', 23, 8)::text, true);
select throws_ok($$select pg_temp.ask('pto', 2, 9)$$, '23514',
  'Not enough pto balance. Available: 1h. Requested: 2h.', 'Approved hours cannot be requested again');
select pg_temp.cancel(current_setting('test.rest')::uuid, 5);

-- ── Cancelling gives back what was charged, and only that ──
select pg_temp.act(2);
select pg_temp.cancel(current_setting('test.paid')::uuid, 2);
select is(pg_temp.bal(5), 40::numeric, 'Cancelling approved PTO gives the 16 hours back');
select pg_temp.cancel(current_setting('test.unpaid')::uuid, 2);
select is(pg_temp.bal(5), 40::numeric, 'Cancelling unpaid leave gives nothing back');
select pg_temp.act(5);
select set_config('test.pending', pg_temp.ask('pto', 8, 10)::text, true);
select pg_temp.cancel(current_setting('test.pending')::uuid, 5);
select is(pg_temp.bal(5), 40::numeric, 'Cancelling a request nobody had approved gives nothing back');

-- An approval from before this rule, whose second write was lost: made with
-- the charge switched off, as it was then.
select set_config('test.uncharged', pg_temp.ask('pto', 8, 11)::text, true);
reset role;
alter table public.hr_time_off_requests disable trigger hr_time_off_requests_charge;
set local role authenticated;
select pg_temp.act(2);
select pg_temp.decide(current_setting('test.uncharged')::uuid, 'approved', 2);
reset role;
alter table public.hr_time_off_requests enable trigger hr_time_off_requests_charge;
set local role authenticated;
select is((select status from hr_time_off_requests where id = current_setting('test.uncharged')::uuid), 'approved', 'An old approval that was never charged');
select pg_temp.cancel(current_setting('test.uncharged')::uuid, 2);
select is(pg_temp.bal(5), 40::numeric, 'gives back no hours it never took');

-- ── Nobody charges by hand from a browser what they may not approve ──
select pg_temp.act(5);
select throws_ok($$select private.charge_time_off()$$, '42501', null, 'The charge cannot be called from the app');

select * from finish();
rollback;
