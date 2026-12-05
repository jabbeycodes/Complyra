begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into agencies (id, name, agency_code, state_code, status) values
  ('a5200000-0000-0000-0000-000000000001', 'Payroll test agency', 'PAYTESTA-MO', 'MO', 'active'),
  ('a5200000-0000-0000-0000-000000000002', 'Other test agency', 'PAYTESTB-MO', 'MO', 'active');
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
  '23P01', 'This range overlaps the exported pay period (2026-12-04 to 2026-12-17).', description
)
from (values
  ('2026-12-01', '2026-12-04', 'Rejects partial overlap at the start'),
  ('2026-12-10', '2026-12-23', 'Rejects partial overlap at the end'),
  ('2026-12-06', '2026-12-07', 'Rejects a range inside the existing period'),
  ('2026-12-01', '2026-12-20', 'Rejects a range containing the existing period'),
  ('2026-12-04', '2026-12-17', 'Rejects the exact same range')
) as examples(starts_on, ends_on, description);

select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2026-11-20', '2026-12-03'),
    ('a5200000-0000-0000-0000-000000000001', '2026-12-18', '2026-12-27')$$,
  'Accepts adjacent periods on both sides'
);
select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2026-12-28', '2027-01-10')$$,
  'Accepts a period spanning the year boundary'
);
select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2027-01-12', '2027-01-25')$$,
  'Accepts a period after a coverage gap'
);
select throws_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2027-01-27', '2027-01-26')$$,
  '23514', null, 'Still rejects reversed date ranges'
);
reset role;

select lives_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000002', '2026-12-04', '2026-12-17')$$,
  'Accepts the same range in another agency'
);
select throws_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000002', '2027-02-01', '2027-02-14'),
    ('a5200000-0000-0000-0000-000000000002', '2027-02-14', '2027-02-27')$$,
  '23P01', null, 'Rejects overlapping dates within one bulk insert'
);

-- Simulate a period already present before the migration.
alter table hr_pay_periods disable trigger hr_pay_periods_reject_overlap;
insert into hr_pay_periods (agency_id, starts_on, ends_on) values
  ('a5200000-0000-0000-0000-000000000001', '2026-12-10', '2026-12-23');
alter table hr_pay_periods enable trigger hr_pay_periods_reject_overlap;
select lives_ok(
  $$update hr_pay_periods set status = 'locked'
    where agency_id = 'a5200000-0000-0000-0000-000000000001' and starts_on = '2026-12-10'$$,
  'Permits a status change for a legacy overlap'
);
select throws_ok(
  $$insert into hr_pay_periods (agency_id, starts_on, ends_on) values
    ('a5200000-0000-0000-0000-000000000001', '2026-12-10', '2026-12-10')$$,
  '23P01', 'This range overlaps the exported pay period (2026-12-04 to 2026-12-17).',
  'Rejects new overlaps even when legacy collisions exist'
);

select * from finish();
rollback;
