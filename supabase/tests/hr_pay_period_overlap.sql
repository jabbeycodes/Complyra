-- PP-1: cases of the pay-period overlap guard (hr_pay_periods_no_overlap,
-- 20261219235000) that t457_t459_payroll_integrity.sql does not cover.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

insert into agencies (id, name, agency_code, state_code, status) values
  ('a5200000-0000-0000-0000-000000000001', 'Payroll test agency', 'PAYTESTA-MO', 'MO', 'active');
insert into auth.users (id, email) values
  ('d5200000-0000-0000-0000-000000000001', 'payroll-admin@example.invalid');
update profiles set home_agency_id = 'a5200000-0000-0000-0000-000000000001'
where id = 'd5200000-0000-0000-0000-000000000001';
insert into memberships (agency_id, user_id, role, role_key) values
  ('a5200000-0000-0000-0000-000000000001', 'd5200000-0000-0000-0000-000000000001', 'administrator', 'administrator');
insert into hr_pay_periods (agency_id, starts_on, ends_on, status) values
  ('a5200000-0000-0000-0000-000000000001', '2026-12-04', '2026-12-17', 'exported');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5200000-0000-0000-0000-000000000001"}',true);
set local role authenticated;

select throws_ok(
  format('insert into hr_pay_periods (agency_id, starts_on, ends_on) values (%L, %L, %L)',
    'a5200000-0000-0000-0000-000000000001', starts_on, ends_on),
  '23P01',
  'These dates overlap the pay period Dec 4 – Dec 17, 2026 (exported). Pay periods can''t overlap, so the same time is never approved or paid twice.',
  description
)
from (values
  ('2026-12-01', '2026-12-04', 'A one-day overlap on the first day is refused, and an exported period is named'),
  ('2026-12-06', '2026-12-07', 'A range inside an existing period is refused'),
  ('2026-12-04', '2026-12-17', 'The same range again is refused')
) as examples(starts_on, ends_on, description);

select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2026-11-20', '2026-12-03'),
    ('a5200000-0000-0000-0000-000000000001', '2026-12-18', '2027-01-10')$$,
  'Periods that touch on either side are created, including one across the year end'
);
select throws_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2027-02-01', '2027-02-14'),
    ('a5200000-0000-0000-0000-000000000001', '2027-02-14', '2027-02-27')$$,
  '23P01', null, 'Two overlapping periods in one insert are refused'
);
select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2027-01-12', '2027-01-25')$$,
  'A gap between periods is allowed: Payroll warns about it, nothing is blocked'
);
select throws_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2027-03-02', '2027-03-01')$$,
  '23514', null, 'A period that ends before it starts is still refused by the date-order rule'
);

select * from finish();
rollback;
