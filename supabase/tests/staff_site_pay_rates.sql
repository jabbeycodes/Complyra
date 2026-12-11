-- D53: per-site pay rates (hr_staff_site_pay_rates). Proves, reading every
-- row back: money is stored exactly (numeric(12,4), no float rounding); one
-- rate per person per site; a rate must be more than 0 and under 10,000; the
-- site must belong to the agency and the person must be a member; only
-- hub.manage_pay_settings holders write; the staff member reads their own
-- rates and a coworker does not; the server stamps who changed a rate; a
-- rate cannot be moved to another person or site; and every set / change /
-- removal is in the Activity log with the old and new rate shown in full.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('d5300000-0000-0000-0000-000000000001','D53 pay rate agency','D53RATE-MO','MO','active'),
 ('d5300000-0000-0000-0000-000000000002','D53 other agency','D53OTHR-MO','MO','active');
insert into programs (id, agency_id, name) values
 ('d5300000-0000-0000-0000-000000000011','d5300000-0000-0000-0000-000000000001','Program'),
 ('d5300000-0000-0000-0000-000000000012','d5300000-0000-0000-0000-000000000002','Other program');
insert into sites (id, agency_id, program_id, name) values
 ('d5300000-0000-0000-0000-000000000021','d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000011','Maple House'),
 ('d5300000-0000-0000-0000-000000000022','d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000011','Oak House'),
 ('d5300000-0000-0000-0000-000000000023','d5300000-0000-0000-0000-000000000002','d5300000-0000-0000-0000-000000000012','Elsewhere House');
insert into auth.users (id, email) values
 ('d5300000-0000-0000-0000-000000000031','d53-dsp@example.invalid'),
 ('d5300000-0000-0000-0000-000000000032','d53-coworker@example.invalid'),
 ('d5300000-0000-0000-0000-000000000033','d53-hr@example.invalid'),
 ('d5300000-0000-0000-0000-000000000034','d53-hm@example.invalid'),
 ('d5300000-0000-0000-0000-000000000035','d53-outsider@example.invalid');
update profiles set must_change_password = false,
  home_agency_id = 'd5300000-0000-0000-0000-000000000001'
  where id::text like 'd5300000-0000-0000-0000-00000000003%';
update profiles set full_name = 'Dana Split' where id = 'd5300000-0000-0000-0000-000000000031';
update profiles set full_name = 'Casey Coworker' where id = 'd5300000-0000-0000-0000-000000000032';
update profiles set full_name = 'Harper HR' where id = 'd5300000-0000-0000-0000-000000000033';
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000031','dsp','dsp','d5300000-0000-0000-0000-000000000021'),
 ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000032','dsp','dsp','d5300000-0000-0000-0000-000000000021'),
 ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000033','hr','hr',null),
 ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000034','manager','house_manager','d5300000-0000-0000-0000-000000000021');
-- The outsider belongs to the OTHER agency only.
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('d5300000-0000-0000-0000-000000000002','d5300000-0000-0000-0000-000000000035','dsp','dsp','d5300000-0000-0000-0000-000000000023');

-- 1-3. Shape: the table exists, money is exact numeric, RLS is forced.
select has_table('public', 'hr_staff_site_pay_rates', 'The per-site pay rate table exists');
select col_type_is('public', 'hr_staff_site_pay_rates', 'hourly_rate', 'numeric(12,4)',
  'The rate is stored as exact numeric(12,4), never a float');
select ok((select relrowsecurity and relforcerowsecurity from pg_class
           where oid = 'public.hr_staff_site_pay_rates'::regclass),
  'Row level security is enabled and forced');

-- 4-6. HR (hub.manage_pay_settings) sets two different rates for one DSP.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000033"}',true);
set local role authenticated;
select lives_ok(
  $$insert into hr_staff_site_pay_rates (id, agency_id, staff_id, site_id, hourly_rate, updated_by)
    values ('d5300000-0000-0000-0000-000000000041','d5300000-0000-0000-0000-000000000001',
            'd5300000-0000-0000-0000-000000000031','d5300000-0000-0000-0000-000000000021','17.50',
            'd5300000-0000-0000-0000-000000000032')$$,
  'HR sets the DSP''s rate at Maple House');
select lives_ok(
  $$insert into hr_staff_site_pay_rates (id, agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000042','d5300000-0000-0000-0000-000000000001',
            'd5300000-0000-0000-0000-000000000031','d5300000-0000-0000-0000-000000000022','19.3755')$$,
  'HR sets a different rate for the same DSP at Oak House');
select results_eq(
  $$select site_id::text, hourly_rate::text from hr_staff_site_pay_rates
    where staff_id = 'd5300000-0000-0000-0000-000000000031' order by hourly_rate$$,
  $$values ('d5300000-0000-0000-0000-000000000021', '17.5000'),
           ('d5300000-0000-0000-0000-000000000022', '19.3755')$$,
  'Both rates are stored exactly, one per site, with no float rounding');

-- 7-11. Constraints.
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000031',
            'd5300000-0000-0000-0000-000000000021','18.00')$$,
  '23505', null, 'A second rate for the same person at the same site is refused');
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000032',
            'd5300000-0000-0000-0000-000000000021','0')$$,
  '23514', null, 'A $0 rate is refused (no rate = no row)');
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000032',
            'd5300000-0000-0000-0000-000000000021','10000')$$,
  '23514', null, 'A rate of 10,000 or more is refused');
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000032',
            'd5300000-0000-0000-0000-000000000023','16.00')$$,
  '23503', null, 'A site from another agency is refused');
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000035',
            'd5300000-0000-0000-0000-000000000021','16.00')$$,
  '42501', null, 'A person who is not a member of the agency cannot be given a rate');

-- 12-13. Attribution is stamped by the server, not trusted from the client.
reset role;
select is((select updated_by::text from hr_staff_site_pay_rates where id = 'd5300000-0000-0000-0000-000000000041'),
  'd5300000-0000-0000-0000-000000000033', 'The server records HR as the one who set the rate');
select is((select count(*)::int from audit_events
           where action = 'payroll.pay_rate_set' and target_type = 'hr_staff_site_pay_rate'
             and target_id = 'd5300000-0000-0000-0000-000000000041'
             and actor_id = 'd5300000-0000-0000-0000-000000000033'
             and detail = 'Pay rate for Dana Split at Maple House set to $17.50/hr.'),
  1, 'Setting a rate writes an attributed Activity entry naming the person, site and rate');
select is((select detail from audit_events
           where action = 'payroll.pay_rate_set' and target_id = 'd5300000-0000-0000-0000-000000000042'),
  'Pay rate for Dana Split at Oak House set to $19.3755/hr.',
  'A four-decimal rate is shown in full in the Activity log, never truncated');

-- 15-17. Changing a rate.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000033"}',true);
set local role authenticated;
select lives_ok(
  $$update hr_staff_site_pay_rates set hourly_rate = '18.25' where id = 'd5300000-0000-0000-0000-000000000041'$$,
  'HR changes the Maple House rate');
select throws_ok(
  $$update hr_staff_site_pay_rates set site_id = 'd5300000-0000-0000-0000-000000000022'
    where id = 'd5300000-0000-0000-0000-000000000041'$$,
  '22023', null, 'A rate cannot be moved to another site');
reset role;
select is((select detail from audit_events
           where action = 'payroll.pay_rate_changed' and target_id = 'd5300000-0000-0000-0000-000000000041'),
  'Pay rate for Dana Split at Maple House changed from $17.50/hr to $18.25/hr.',
  'Changing a rate logs the old and the new rate');

-- 18-21. Who else may read and write.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000031"}',true);
set local role authenticated;
select is((select count(*)::int from hr_staff_site_pay_rates), 2, 'The DSP reads their own two rates');
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000031',
            'd5300000-0000-0000-0000-000000000021','99.00')$$,
  '42501', null, 'A DSP cannot set a rate');
-- No update policy admits a DSP: the update matches no row (checked below).
select lives_ok(
  $$update hr_staff_site_pay_rates set hourly_rate = '99.00' where id = 'd5300000-0000-0000-0000-000000000041'$$,
  'A DSP''s attempt to change their own rate changes nothing (proven by the read-back below)');
reset role;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000032"}',true);
set local role authenticated;
select is((select count(*)::int from hr_staff_site_pay_rates), 0, 'A coworker cannot read another person''s rates');
reset role;

-- 22. A house manager (no hub.manage_pay_settings by default) cannot set rates.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000034"}',true);
set local role authenticated;
select throws_ok(
  $$insert into hr_staff_site_pay_rates (agency_id, staff_id, site_id, hourly_rate)
    values ('d5300000-0000-0000-0000-000000000001','d5300000-0000-0000-0000-000000000032',
            'd5300000-0000-0000-0000-000000000021','16.00')$$,
  '42501', null, 'A house manager cannot set a rate');
reset role;

-- 23. The rate on file is unchanged by every refused write.
select is((select hourly_rate::text from hr_staff_site_pay_rates where id = 'd5300000-0000-0000-0000-000000000041'),
  '18.2500', 'The Maple House rate is exactly what HR last saved');

-- 24-25. Removing a rate.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5300000-0000-0000-0000-000000000033"}',true);
set local role authenticated;
select lives_ok(
  $$delete from hr_staff_site_pay_rates where id = 'd5300000-0000-0000-0000-000000000042'$$,
  'HR removes the Oak House rate');
reset role;
select is((select detail from audit_events
           where action = 'payroll.pay_rate_removed' and target_id = 'd5300000-0000-0000-0000-000000000042'),
  'Pay rate for Dana Split at Oak House ($19.3755/hr) removed. The payroll export leaves the rate blank for this site.',
  'Removing a rate is in the Activity log');

-- 26. An unchanged save writes no Activity entry.
update hr_staff_site_pay_rates set hourly_rate = '18.2500' where id = 'd5300000-0000-0000-0000-000000000041';
select is((select count(*)::int from audit_events where target_id = 'd5300000-0000-0000-0000-000000000041'),
  2, 'Saving the same rate again adds nothing to the Activity log (one set + one change)');

-- 27. The entries are in the workforce slice HR reads.
select ok(private.is_workforce_audit_action('payroll.pay_rate_changed'),
  'Pay-rate entries are workforce Activity (readable through activity.read)');

select * from finish();
rollback;
