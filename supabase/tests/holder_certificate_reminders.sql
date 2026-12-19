begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0000000-0000-0000-0000-0000000000e1', 'Certificate reminders agency', 'CERT-TEST', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b0000000-0000-0000-0000-0000000000e1', 'a0000000-0000-0000-0000-0000000000e1', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c0000000-0000-0000-0000-0000000000e1', 'a0000000-0000-0000-0000-0000000000e1',
  'b0000000-0000-0000-0000-0000000000e1', 'Home');
insert into auth.users (id, email) values
 ('d0000000-0000-0000-0000-0000000000e1', 'holder@example.invalid'),
 ('d0000000-0000-0000-0000-0000000000e2', 'other-holder@example.invalid');
update profiles set must_change_password = false, home_agency_id = 'a0000000-0000-0000-0000-0000000000e1'
where id in ('d0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e2');
insert into memberships (agency_id, user_id, role, role_key, site_id)
select home_agency_id, id, 'dsp', 'dsp', 'c0000000-0000-0000-0000-0000000000e1'
from profiles where home_agency_id = 'a0000000-0000-0000-0000-0000000000e1';

-- Custom band proves the sweep resolves the saved agency setting.
insert into rule_values (agency_id, key, value, reason) values
 ('a0000000-0000-0000-0000-0000000000e1', 'expirations.certification_reminder_days', '[60, 28, 7]', 'Certificate reminder test');
with clock as (select (now() at time zone 'America/Chicago')::date as today)
insert into staff_certificates (id, agency_id, user_id, cert_name, issued_on, expires_on, entered_by)
select cert.id::uuid, 'a0000000-0000-0000-0000-0000000000e1', cert.holder::uuid, cert.name, today - 365,
  today + cert.days_left, cert.holder::uuid
from clock cross join (values
 ('e0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1', 'CPR', 26),
 ('e0000000-0000-0000-0000-0000000000e2', 'd0000000-0000-0000-0000-0000000000e1', 'First Aid', -1),
 ('e0000000-0000-0000-0000-0000000000e3', 'd0000000-0000-0000-0000-0000000000e1', ' CPR ', -10),
 ('e0000000-0000-0000-0000-0000000000e4', 'd0000000-0000-0000-0000-0000000000e1', 'Outside band', 61),
 ('e0000000-0000-0000-0000-0000000000e5', 'd0000000-0000-0000-0000-0000000000e2', 'Other holder CPR', 26)
) cert(id, holder, name, days_left);

insert into notifications (agency_id, user_id, type, title, body, deep_link, dedupe_key, read_at) values
 ('a0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1',
  'certificate.expiring', 'Legacy notice', 'Previously notified', '/certificates',
  'certificate.expiring:e0000000-0000-0000-0000-0000000000e1', now()),
 ('a0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1',
  'certificate.expired', 'Legacy notice', 'Previously notified', '/certificates',
  'certificate.expired:e0000000-0000-0000-0000-0000000000e2', now());

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"d0000000-0000-0000-0000-0000000000e1"}', true);
select is((select count(*) from staff_certificates), 0::bigint, 'The holder has no direct certificate-table reads');
select sweep_my_certificate_reminders('a0000000-0000-0000-0000-0000000000e1');
select is((select count(*) from notifications where read_at is null and type = 'certificate.expiring'
  and dedupe_key like 'certificate.expiring:e0000000-0000-0000-0000-0000000000e1:%:28'),
  1::bigint, 'First feed load delivers the 28-day band despite a legacy key');
select is((select count(*) from notifications where read_at is null and type = 'certificate.expired'
  and dedupe_key like 'certificate.expired:e0000000-0000-0000-0000-0000000000e2:%'),
  1::bigint, 'First feed load delivers an expired certificate despite a legacy key');
select sweep_my_certificate_reminders('a0000000-0000-0000-0000-0000000000e1');
select is((select count(*) from notifications where read_at is null and type like 'certificate.%'),
  2::bigint, 'Reload adds no duplicate, superseded certificate, or out-of-band notice');

reset role;
select is((select count(*) from notifications where user_id = 'd0000000-0000-0000-0000-0000000000e2'),
  0::bigint, 'The sweep creates no notices for other holders');
select * from finish();
rollback;
