-- YEAR-END LEAVE CARRYOVER: apply_accrual_carryover() existed, but no screen
-- and no schedule ever called it. Proves: the preview shows each person's
-- carried and forfeited hours and writes nothing; HR runs it once per agency
-- and year and a second run is refused; only what was previewed is posted;
-- another agency, a DSP and a direct caller of the old function are refused;
-- a year that has not begun cannot be run; every run is in the activity log
-- and each person is told; the daily sweep reminds HR until it is done; the
-- policy in effect on the boundary governs even if it has ended since, and a
-- policy HR turned off still sets the limit when it was the last one.
-- Dates are relative to this year so the file never goes stale.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

create function pg_temp.y() returns int language sql as
  $$ select extract(year from (now() at time zone 'America/Chicago'))::int $$;
create function pg_temp.today() returns date language sql as
  $$ select (now() at time zone 'America/Chicago')::date $$;
create function pg_temp.act(p_n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub','d7400000-0000-0000-0000-00000000000' || p_n)::text, true) $$;
create function pg_temp.agency(p_n int) returns uuid language sql as
  $$ select ('a7400000-0000-0000-0000-00000000000' || p_n)::uuid $$;
create function pg_temp.staff(p_n int) returns uuid language sql as
  $$ select ('d7400000-0000-0000-0000-00000000000' || p_n)::uuid $$;
create function pg_temp.preview(p_agency int, p_basis text default 'calendar_year', p_year int default null) returns jsonb language sql as
  $$ select public.preview_leave_carryover(pg_temp.agency(p_agency), p_basis, coalesce(p_year, pg_temp.y())) $$;
create function pg_temp.run(p_agency int, p_basis text default 'calendar_year', p_print text default null, p_year int default null) returns jsonb language sql as
  $$ select public.run_leave_carryover(pg_temp.agency(p_agency), p_basis, coalesce(p_year, pg_temp.y()),
       coalesce(p_print, public.preview_leave_carryover(pg_temp.agency(p_agency), p_basis, coalesce(p_year, pg_temp.y())) ->> 'fingerprint')) $$;
create function pg_temp.balance(p_n int, p_type text default 'pto') returns numeric language sql security definer as
  $$ select coalesce(sum(accrued - used + adjustment), 0) from public.hr_accrual_ledger where staff_id = pg_temp.staff(p_n) and leave_type = p_type $$;
create function pg_temp.line(p_view jsonb, p_n int, p_type text default 'pto') returns text language sql as $$
  select concat_ws('/', l ->> 'balance', l ->> 'carried', l ->> 'forfeited', l ->> 'balanceAfter')
  from jsonb_array_elements(p_view -> 'lines') l where l ->> 'staffId' = pg_temp.staff(p_n)::text and l ->> 'leaveType' = p_type $$;

-- Agency 1: HR (1), DSP over the cap (2), under it (3), in the red (4), one
-- who has left (5), a DSP given pay settings (8). Agency 2: administrator (6)
-- and a DSP (7). Agency 3 uses work anniversaries.
insert into agencies (id, name, agency_code, state_code, status)
select pg_temp.agency(n), 'Carryover ' || n, 'LCR' || n || '-MO', 'MO', 'active' from generate_series(1, 3) n;
insert into auth.users(id, email)
select pg_temp.staff(n), 'lcr-' || n || '@example.invalid' from generate_series(1, 9) n;
update profiles set must_change_password = false, full_name = 'Person ' || right(id::text, 1),
  home_agency_id = pg_temp.agency(case when right(id::text, 1) in ('6','7') then 2 when right(id::text, 1) = '9' then 3 else 1 end)
where id::text like 'd7400000-%';
insert into memberships(agency_id, user_id, role, role_key, expires_on) values
 (pg_temp.agency(1), pg_temp.staff(1), 'hr', 'hr', null),
 (pg_temp.agency(1), pg_temp.staff(2), 'dsp', 'dsp', null),
 (pg_temp.agency(1), pg_temp.staff(3), 'dsp', 'dsp', null),
 (pg_temp.agency(1), pg_temp.staff(4), 'dsp', 'dsp', null),
 (pg_temp.agency(1), pg_temp.staff(5), 'dsp', 'dsp', make_date(pg_temp.y() - 1, 12, 20)),
 (pg_temp.agency(1), pg_temp.staff(8), 'dsp', 'dsp', null),
 (pg_temp.agency(2), pg_temp.staff(6), 'administrator', 'administrator', null),
 (pg_temp.agency(2), pg_temp.staff(7), 'dsp', 'dsp', null),
 (pg_temp.agency(3), pg_temp.staff(9), 'administrator', 'administrator', null);
insert into hr_staff_permission_grants(agency_id, staff_id, permission_key, granted_by)
values (pg_temp.agency(1), pg_temp.staff(8), 'hub.manage_pay_settings', pg_temp.staff(1));
insert into hr_accrual_policies(agency_id, leave_type, carryover_cap_hours, carryover_basis, effective_from, active, created_by) values
 (pg_temp.agency(1), 'pto', 40, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), true, pg_temp.staff(1)),
 -- Began after January 1, so it cannot take hours for that January 1.
 (pg_temp.agency(1), 'sick', 0, 'calendar_year', make_date(pg_temp.y(), 1, 2), true, pg_temp.staff(1)),
 (pg_temp.agency(2), 'pto', 10, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), true, pg_temp.staff(6)),
 (pg_temp.agency(3), 'pto', 20, 'anniversary', make_date(pg_temp.y() - 2, 1, 1), true, pg_temp.staff(9));
insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, used, adjustment, balance, note) values
 (pg_temp.agency(1), pg_temp.staff(2), make_date(pg_temp.y() - 1, 6, 1), 'pto', 120, 0, 0, 0, 'earned'),
 (pg_temp.agency(1), pg_temp.staff(2), make_date(pg_temp.y() - 1, 7, 1), 'pto', 0, 20, 0, 0, 'used'),
 (pg_temp.agency(1), pg_temp.staff(2), make_date(pg_temp.y(), 1, 1), 'pto', 5, 0, 0, 0, 'earned this year'),
 (pg_temp.agency(1), pg_temp.staff(2), make_date(pg_temp.y() - 1, 6, 1), 'sick', 30, 0, 0, 0, 'earned'),
 (pg_temp.agency(1), pg_temp.staff(3), make_date(pg_temp.y() - 1, 6, 1), 'pto', 12.5, 0, 0, 0, 'earned'),
 (pg_temp.agency(1), pg_temp.staff(4), make_date(pg_temp.y() - 1, 6, 1), 'pto', 0, 8, 0, 0, 'used'),
 (pg_temp.agency(1), pg_temp.staff(5), make_date(pg_temp.y() - 1, 6, 1), 'pto', 90, 0, 0, 0, 'earned'),
 (pg_temp.agency(2), pg_temp.staff(7), make_date(pg_temp.y() - 1, 6, 1), 'pto', 50, 0, 0, 0, 'earned'),
 (pg_temp.agency(3), pg_temp.staff(9), (pg_temp.today() - interval '13 months')::date, 'pto', 60, 0, 0, 0, 'earned');

-- ── Who may look and who may run ──
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select pg_temp.preview(1)$$, '42501', null, 'a DSP cannot see the preview');
select throws_ok($$select pg_temp.run(1, 'calendar_year', 'x')$$, '42501', null, 'a DSP cannot run carryover');
select pg_temp.act(6);
select throws_ok($$select pg_temp.preview(1)$$, '42501', null, 'another agency''s administrator cannot see the preview');
select throws_ok($$select pg_temp.run(1, 'calendar_year', 'x')$$, '42501', null, 'another agency''s administrator cannot run it');
select pg_temp.act(1);
select throws_ok($$select * from apply_accrual_carryover(pg_temp.agency(1), pg_temp.today())$$, '42501', null,
  'nobody signed in can go around the preview, the once-a-year rule and the log');

-- ── The preview ──
select is(pg_temp.line(pg_temp.preview(1), 2), '100/40/60/45', 'over the cap: 100 becomes 40, 60 are lost, 45 with this year''s 5');
select is(pg_temp.line(pg_temp.preview(1), 3), '12.5/12.5/0/12.5', 'under the cap: everything carries');
select is(jsonb_array_length(pg_temp.preview(1) -> 'lines'), 2,
  'no line for a negative balance, a person who has left, or a policy that began after January 1');
select is(pg_temp.preview(1) ->> 'canRun', 'true', 'this year can be run');
select is(pg_temp.preview(1, 'calendar_year', pg_temp.y() + 1) ->> 'canRun', 'false', 'next year can be previewed but not run');
select is(pg_temp.balance(2), 105::numeric, 'looking changes nothing');
select throws_ok($$select pg_temp.preview(1, 'weekly')$$, 'P0001', null, 'an unknown basis is refused');

-- ── The run ──
select throws_ok($$select pg_temp.run(1, 'calendar_year', null, pg_temp.y() + 1)$$, 'P0001', null, 'a year that has not started cannot be run');
select throws_ok($$select pg_temp.run(1, 'calendar_year', null, pg_temp.y() - 1)$$, 'P0001', null, 'a past year cannot be run');
select throws_ok($$select pg_temp.run(1, 'calendar_year', 'stale')$$, 'P0001', null, 'a preview that no longer matches is refused');
select is(pg_temp.balance(2), 105::numeric, 'refused runs change nothing');
select is(pg_temp.run(1) - 'ranAt', '{"people":2,"carriedHours":52.5,"forfeitedHours":60,"ranBy":"Person 1"}'::jsonb, 'HR runs it: 2 people, 52.5 carried, 60 lost');
select is(pg_temp.balance(2), 45::numeric, 'the balance is the cap plus this year''s hours');
select is(pg_temp.balance(3), 12.5::numeric, 'the balance under the cap is unchanged');
select is(pg_temp.balance(4), -8::numeric, 'a negative balance is left alone');
select is(pg_temp.balance(5), 90::numeric, 'a former employee''s balance is left for their final pay');
select is(pg_temp.balance(2, 'sick'), 30::numeric, 'a policy that began later takes nothing');

-- ── Only once ──
select throws_like($$select pg_temp.run(1)$$, '%already%', 'a second run for the year is refused');
select is(pg_temp.preview(1) ->> 'canRun', 'false', 'the preview says so too');
select is(pg_temp.preview(1) #>> '{run,ranBy}', 'Person 1', 'and names who ran it');
select lives_ok($$insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, balance, note)
  values (pg_temp.agency(1), pg_temp.staff(4), make_date(pg_temp.y() - 1, 12, 20), 'pto', 100, 0, 'late entry')$$, 'HR posts a late December entry');
select throws_like($$select pg_temp.run(1)$$, '%already%', 'late entries do not reopen the year');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from apply_accrual_carryover(pg_temp.agency(1), pg_temp.today())), 0, 'the service route is a no-op after the run');
select is((select count(*)::int from hr_accrual_ledger where agency_id = pg_temp.agency(1) and note like 'carryover%'), 2, 'one ledger row per person, never two');
select throws_ok($$insert into private.leave_carryover_runs(agency_id, basis, carryover_year, people, carried_hours, forfeited_hours)
  values (pg_temp.agency(1), 'calendar_year', pg_temp.y(), 0, 0, 0)$$, '23505', null, 'the database itself refuses a second run row');

-- ── Other agencies untouched ──
select is(pg_temp.balance(7), 50::numeric, 'agency 2 is untouched by agency 1''s run');

-- ── The record ──
select is((select count(*)::int from audit_events where agency_id = pg_temp.agency(1) and action = 'leave.carryover_run' and actor_id = pg_temp.staff(1)), 1, 'the run is in the activity log with who ran it');
select is((select detail from audit_events where agency_id = pg_temp.agency(1) and action = 'leave.carryover_run'),
  'Person 1 ran the ' || pg_temp.y() || ' leave carryover: 2 people, 52.5 hours carried over, 60 hours over the limit removed.', 'in plain words');
select is((select body from notifications where user_id = pg_temp.staff(2) and type = 'hr.leave_carryover'),
  'Earned Time Off: 40 hours carried into ' || pg_temp.y() || ', 60 hours over the limit were removed.', 'the person who lost hours is told');
set local role authenticated;
select pg_temp.act(1);
select throws_ok($$insert into audit_events(agency_id, actor_id, action, target_type, target_id, detail)
  values (pg_temp.agency(1), pg_temp.staff(1), 'leave.carryover_run', 'agency', pg_temp.agency(1), 'forged')$$, '42501', null, 'a browser cannot forge the entry');

-- ── Work anniversaries ──
select pg_temp.act(9);
select is(pg_temp.line(pg_temp.preview(3, 'anniversary'), 9), '60/20/40/20', 'a passed anniversary is due, at the anniversary cap');
select is(jsonb_array_length(pg_temp.preview(3) -> 'lines'), 0, 'and is not part of the calendar run');
select throws_like($$select pg_temp.run(3)$$, '%nothing to carry%', 'an empty run is refused, not recorded');
select lives_ok($$select pg_temp.run(3, 'anniversary')$$, 'the anniversary run posts');
select throws_like($$select pg_temp.run(3, 'anniversary')$$, '%nothing to carry%', 'the same anniversary cannot post twice');
select is(pg_temp.balance(9), 20::numeric, 'and the balance moved once');
-- The anniversary is the first ledger entry, so an older entry moves it.
insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, balance, note)
values (pg_temp.agency(3), pg_temp.staff(9), (pg_temp.today() - interval '15 months')::date, 'pto', 30, 0, 'backdated');
select is(jsonb_array_length(pg_temp.preview(3, 'anniversary') -> 'lines'), 0, 'a backdated entry does not make the same year due again');

-- ── The daily reminder ──
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(not has_function_privilege('authenticated', 'private.sweep_leave_carryover_due(timestamptz)', 'execute'), 'members cannot start the sweep');
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 1, 5, 9, 0, 0, 'America/Chicago'));
select is((select array_agg(right(user_id::text, 1) order by user_id) from notifications where type = 'hr.leave_carryover_due'), array['6'],
  'only the agency that still owes the run is reminded, and only its pay-settings holders');
select is(pg_temp.balance(7), 50::numeric, 'a reminder never moves hours');
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 1, 6, 9, 0, 0, 'America/Chicago'));
select is((select count(*)::int from notifications where type = 'hr.leave_carryover_due'), 1, 'one reminder a month, not one a day');
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 2, 2, 9, 0, 0, 'America/Chicago'));
select is((select count(*)::int from notifications where type = 'hr.leave_carryover_due'), 2, 'and again next month until it is done');
insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, balance, note)
values (pg_temp.agency(1), pg_temp.staff(8), make_date(pg_temp.y() - 1, 6, 1), 'pto', 80, 0, 'earned');
delete from private.leave_carryover_runs where agency_id = pg_temp.agency(1);
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 3, 2, 9, 0, 0, 'America/Chicago'));
select is((select array_agg(right(user_id::text, 1) order by user_id) from notifications where type = 'hr.leave_carryover_due' and agency_id = pg_temp.agency(1)), array['1','8'],
  'someone granted pay settings by name is reminded too');

-- ── A policy that ended after the boundary still governs it ──
insert into agencies (id, name, agency_code, state_code, status) values (pg_temp.agency(4), 'Carryover 4', 'LCR4-MO', 'MO', 'active');
insert into auth.users(id, email) values (pg_temp.staff(0), 'lcr-0@example.invalid');
update profiles set must_change_password = false, full_name = 'Person 0', home_agency_id = pg_temp.agency(4) where id = pg_temp.staff(0);
insert into memberships(agency_id, user_id, role, role_key) values (pg_temp.agency(4), pg_temp.staff(0), 'administrator', 'administrator');
insert into hr_accrual_policies(agency_id, leave_type, carryover_cap_hours, carryover_basis, effective_from, effective_to, active, created_by) values
 (pg_temp.agency(4), 'pto', 40, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), make_date(pg_temp.y(), 1, 1), true, pg_temp.staff(0)),
 (pg_temp.agency(4), 'vacation', 0, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), make_date(pg_temp.y() - 1, 12, 31), true, pg_temp.staff(0)),
 (pg_temp.agency(4), 'sick', 20, 'anniversary', make_date(pg_temp.y() - 1, 1, 1), make_date(pg_temp.y(), 3, 10), true, pg_temp.staff(0));
insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, balance, note) values
 (pg_temp.agency(4), pg_temp.staff(0), make_date(pg_temp.y() - 1, 6, 1), 'pto', 100, 0, 'earned'),
 (pg_temp.agency(4), pg_temp.staff(0), make_date(pg_temp.y() - 1, 6, 1), 'vacation', 30, 0, 'earned'),
 (pg_temp.agency(4), pg_temp.staff(0), make_date(pg_temp.y() - 1, 3, 10), 'sick', 60, 0, 'earned');
-- What the rule gives when HR looks on a chosen day.
create function pg_temp.on_day(p_basis text, p_month int, p_day int) returns text language sql as $$
  select string_agg(concat_ws('/', l.leave_type, l.boundary - make_date(pg_temp.y(), 1, 1), trim_scale(l.carried), trim_scale(l.forfeited)), ' ' order by l.leave_type)
  from private.leave_carryover_lines(pg_temp.agency(4), make_date(pg_temp.y(), p_month, p_day), p_basis) l $$;
select is(pg_temp.on_day('calendar_year', 2, 1), 'pto/0/40/60',
  'in effect on January 1 and ended since: its limit applies; one that ended December 31 takes nothing');
select is(pg_temp.on_day('calendar_year', 1, 1), 'pto/0/40/60', 'the same list as on January 1 itself');
select is(pg_temp.on_day('anniversary', 6, 1), 'sick/' || (make_date(pg_temp.y(), 3, 10) - make_date(pg_temp.y(), 1, 1)) || '/20/40',
  'a policy whose last day was the anniversary still governs it');
update hr_accrual_policies set effective_to = make_date(pg_temp.y(), 3, 9) where agency_id = pg_temp.agency(4) and leave_type = 'sick';
select is(pg_temp.on_day('anniversary', 6, 1), null, 'one that ended the day before the anniversary does not');
update hr_accrual_policies set active = false where agency_id = pg_temp.agency(4) and leave_type = 'pto';
select is(pg_temp.on_day('calendar_year', 2, 1), 'pto/0/40/60',
  'turned off by HR: it was the last policy, so its limit still carries the balance');
update hr_accrual_policies set active = true where agency_id = pg_temp.agency(4) and leave_type = 'pto';
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 2, 1, 9, 0, 0, 'America/Chicago'));
select is((select count(*)::int from notifications where type = 'hr.leave_carryover_due' and agency_id = pg_temp.agency(4)), 1, 'HR is reminded about it');
set local role authenticated;
select pg_temp.act(0);
select lives_ok($$select pg_temp.run(4)$$, 'and HR can run it');
select is(pg_temp.balance(0), 40::numeric, 'which leaves the limit');
select throws_like($$select pg_temp.run(4)$$, '%already%', 'once');
reset role;

-- ── A policy HR turned off: the balance is kept, under the last policy's limit ──
-- Agency 5. Each leave type is one way a policy stops being active.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into agencies (id, name, agency_code, state_code, status) values (pg_temp.agency(5), 'Carryover 5', 'LCR5-MO', 'MO', 'active');
insert into auth.users(id, email) select ('d7400000-0000-0000-0000-00000000001' || n)::uuid, 'lcr-1' || n || '@example.invalid' from generate_series(0, 2) n;
update profiles set must_change_password = false, full_name = 'Agency five ' || right(id::text, 1), home_agency_id = pg_temp.agency(5)
where id::text like 'd7400000-0000-0000-0000-00000000001%';
insert into memberships(agency_id, user_id, role, role_key) values
 (pg_temp.agency(5), 'd7400000-0000-0000-0000-000000000010', 'administrator', 'administrator'),
 (pg_temp.agency(5), 'd7400000-0000-0000-0000-000000000011', 'dsp', 'dsp'),
 (pg_temp.agency(5), 'd7400000-0000-0000-0000-000000000012', 'dsp', 'dsp');
insert into hr_accrual_policies(id, agency_id, leave_type, carryover_cap_hours, carryover_basis, effective_from, effective_to, active, created_by) values
 -- Two were turned off; the later one is the last policy.
 ('e7400000-0000-0000-0000-000000000002', pg_temp.agency(5), 'pto', 10, 'calendar_year', make_date(pg_temp.y() - 3, 1, 1), null, false, 'd7400000-0000-0000-0000-000000000010'),
 ('e7400000-0000-0000-0000-000000000001', pg_temp.agency(5), 'pto', 40, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), null, false, 'd7400000-0000-0000-0000-000000000010'),
 -- Turned off and replaced in January, before HR ran the carryover.
 ('e7400000-0000-0000-0000-000000000003', pg_temp.agency(5), 'sick', 24, 'calendar_year', make_date(pg_temp.y() - 1, 1, 1), null, false, 'd7400000-0000-0000-0000-000000000010'),
 ('e7400000-0000-0000-0000-000000000004', pg_temp.agency(5), 'sick', 0, 'calendar_year', make_date(pg_temp.y(), 1, 10), null, true, 'd7400000-0000-0000-0000-000000000010'),
 -- The active one governs, even over one that started later and was turned off.
 ('e7400000-0000-0000-0000-000000000005', pg_temp.agency(5), 'vacation', 0, 'calendar_year', make_date(pg_temp.y() - 1, 12, 1), null, false, 'd7400000-0000-0000-0000-000000000010'),
 ('e7400000-0000-0000-0000-000000000006', pg_temp.agency(5), 'vacation', 16, 'calendar_year', make_date(pg_temp.y() - 3, 1, 1), null, true, 'd7400000-0000-0000-0000-000000000010');
insert into hr_accrual_ledger(agency_id, staff_id, period_start, leave_type, accrued, balance, note)
select pg_temp.agency(5), ('d7400000-0000-0000-0000-00000000001' || t.n)::uuid, make_date(pg_temp.y() - 1, 6, 1), t.leave_type, t.hours, 0, 'earned'
from (values (1, 'pto', 100), (1, 'sick', 30), (1, 'vacation', 20), (2, 'pto', 12)) t(n, leave_type, hours);
create function pg_temp.five(p_basis text default 'calendar_year') returns text language sql security definer as $$
  select string_agg(concat_ws('/', right(l.staff_id::text, 1), l.leave_type, trim_scale(l.carried), trim_scale(l.forfeited)), ' ' order by l.staff_id, l.leave_type)
  from private.leave_carryover_lines(pg_temp.agency(5), pg_temp.today(), p_basis) l $$;
create function pg_temp.left_of(p_n int, p_type text) returns numeric language sql security definer as $$
  select sum(accrued - used + adjustment) from public.hr_accrual_ledger
  where staff_id = ('d7400000-0000-0000-0000-00000000001' || p_n)::uuid and leave_type = p_type $$;

select is(pg_temp.five(), '1/pto/40/60 1/sick/24/6 1/vacation/16/4 2/pto/12/0',
  'the last policy sets the limit, a January replacement does not, an active one always comes first');
select is(pg_temp.five('anniversary'), null, 'and only on the last policy''s own basis');
update hr_accrual_policies set effective_to = make_date(pg_temp.y() - 1, 12, 31) where id = 'e7400000-0000-0000-0000-000000000001';
select is(pg_temp.five(), '1/sick/24/6 1/vacation/16/4',
  'a last policy with an end date before January 1 takes nothing, and an older one does not step in');
update hr_accrual_policies set effective_to = null where id = 'e7400000-0000-0000-0000-000000000001';
select private.sweep_leave_carryover_due(make_timestamptz(pg_temp.y(), 1, 12, 9, 0, 0, 'America/Chicago'));
select is((select count(*)::int from notifications where type = 'hr.leave_carryover_due' and agency_id = pg_temp.agency(5)), 1, 'HR is reminded');
select is(pg_temp.left_of(1, 'pto'), 100::numeric, 'turning a policy off, looking and reminding all leave the balance alone');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d7400000-0000-0000-0000-000000000010"}', true);
select is((select string_agg(concat_ws('/', l ->> 'leaveType', l ->> 'policyActive', pg_temp.y() - left(l ->> 'policyStartsOn', 4)::int), ' ' order by l ->> 'leaveType')
  from jsonb_array_elements(pg_temp.preview(5) -> 'lines') l where l ->> 'staffId' like '%11'),
  'pto/false/1 sick/false/1 vacation/true/3', 'the preview says which policy set each limit, and whether it is turned off');
select is(pg_temp.run(5) - 'ranAt' - 'ranBy', '{"people":2,"carriedHours":92,"forfeitedHours":70}'::jsonb, 'HR runs it');
select is(array[pg_temp.left_of(1, 'pto'), pg_temp.left_of(1, 'sick'), pg_temp.left_of(1, 'vacation'), pg_temp.left_of(2, 'pto')],
  array[40, 24, 16, 12]::numeric[], 'balances are kept up to the limit, in full when under it');
select throws_like($$select pg_temp.run(5)$$, '%already%', 'a second run is refused');
reset role;
update hr_accrual_policies set active = true where id = 'e7400000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from apply_accrual_carryover(pg_temp.agency(5), pg_temp.today())), 0, 'turning the policy back on does not make the year due again');
select is(pg_temp.left_of(1, 'pto'), 40::numeric, 'and nothing more is taken');
select is((select string_agg(concat_ws('/', l ->> 'leave_type', right(l ->> 'policy_id', 1), l ->> 'policy_active', l ->> 'cap'), ' ' order by l ->> 'leave_type')
  from audit_events e, jsonb_array_elements(e.metadata -> 'lines') l
  where e.agency_id = pg_temp.agency(5) and e.action = 'leave.carryover_run' and l ->> 'staff_id' like '%11'),
  'pto/1/false/40 sick/3/false/24 vacation/6/true/16', 'the activity log records the policy and limit behind each line, and that it was off');

select * from finish();
rollback;
