-- Certificate expiry reminders (20261215210000): queue_certificate_reminders
-- stores the holder's notice and the HR and Administrator seat notices once
-- per certificate, expiry date and lead time; never across agencies; never to
-- anyone but the holder or those seats; service role only.
-- Dates are fixed: the function checks the expiry date named in the key, not
-- today's date, so this suite does not depend on the clock.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7720000-0000-0000-0000-000000000001','Cert reminder agency','CERTREM-MO','MO','active'),
 ('a7720000-0000-0000-0000-000000000002','Other agency','CERTREM2-MO','MO','active');
insert into auth.users(id,email) values
 ('d7720000-0000-0000-0000-000000000001','cr-holder@example.invalid'),
 ('d7720000-0000-0000-0000-000000000002','cr-colleague@example.invalid'),
 ('d7720000-0000-0000-0000-000000000003','cr-hr@example.invalid'),
 ('d7720000-0000-0000-0000-000000000004','cr-admin@example.invalid'),
 ('d7720000-0000-0000-0000-000000000005','cr-departed@example.invalid'),
 ('d7720000-0000-0000-0000-000000000006','cr-other-hr@example.invalid');
update profiles set home_agency_id='a7720000-0000-0000-0000-000000000001', active=true, must_change_password=false
 where id::text like 'd7720000-%' and id <> 'd7720000-0000-0000-0000-000000000006';
update profiles set home_agency_id='a7720000-0000-0000-0000-000000000002', active=true, must_change_password=false
 where id = 'd7720000-0000-0000-0000-000000000006';
insert into memberships(agency_id,user_id,role,role_key,expires_on) values
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001','dsp','dsp',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000002','dsp','dsp',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000003','hr','hr',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000005','dsp','dsp','2020-01-01'),
 ('a7720000-0000-0000-0000-000000000002','d7720000-0000-0000-0000-000000000006','hr','hr',null);

insert into staff_certificates(id,agency_id,user_id,cert_name,issued_on,expires_on,entered_by) values
 ('e7720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001',
  'CPR','2024-12-31','2026-12-31','d7720000-0000-0000-0000-000000000003'),
 ('e7720000-0000-0000-0000-000000000005','a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000005',
  'CPR','2024-12-31','2026-12-31','d7720000-0000-0000-0000-000000000003');

-- The batch the sweep sends for one certificate at the 30-day lead time.
create temp table batch on commit drop as select $j$[
 {"agency_id":"a7720000-0000-0000-0000-000000000001","user_id":"d7720000-0000-0000-0000-000000000001","role_key":null,
  "type":"certificate.expiring","title":"Certificate expiring","body":"Your CPR expires on December 31, 2026.",
  "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_type":"certificate",
  "entity_id":"e7720000-0000-0000-0000-000000000001",
  "dedupe_key":"certificate.expiring:e7720000-0000-0000-0000-000000000001:2026-12-31:30"},
 {"agency_id":"a7720000-0000-0000-0000-000000000001","user_id":null,"role_key":"hr",
  "type":"certificate.expiring","title":"Certificate expiring","body":"Pat Example's CPR expires on December 31, 2026.",
  "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_type":"certificate",
  "entity_id":"e7720000-0000-0000-0000-000000000001",
  "dedupe_key":"certificate.expiring:hr:e7720000-0000-0000-0000-000000000001:2026-12-31:30"},
 {"agency_id":"a7720000-0000-0000-0000-000000000001","user_id":null,"role_key":"administrator",
  "type":"certificate.expiring","title":"Certificate expiring","body":"Pat Example's CPR expires on December 31, 2026.",
  "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_type":"certificate",
  "entity_id":"e7720000-0000-0000-0000-000000000001",
  "dedupe_key":"certificate.expiring:administrator:e7720000-0000-0000-0000-000000000001:2026-12-31:30"}
]$j$::jsonb as notices;
grant select on batch to authenticated;

-- 1-4: delivery and dedupe
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',(select notices from batch)),3,
  'The holder, HR and Administrator each get one notice');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',(select notices from batch)),0,
  'A second sweep stores nothing new');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',(select notices || notices from batch)),0,
  'Repeats inside one batch store nothing new either');
select is((select count(*)::int from notifications where entity_id='e7720000-0000-0000-0000-000000000001'),3,
  'Exactly one row per recipient for this certificate and lead time');

-- 5-6: the rows are written from the certificate, not the payload
select is((select count(*)::int from notifications where entity_id='e7720000-0000-0000-0000-000000000001'
  and agency_id='a7720000-0000-0000-0000-000000000001' and entity_type='certificate'),3,
  'Agency and entity come from the certificate row');
select is((select user_id from notifications where dedupe_key='certificate.expiring:e7720000-0000-0000-0000-000000000001:2026-12-31:30'),
  'd7720000-0000-0000-0000-000000000001'::uuid, 'The holder notice is addressed to the holder');

-- 7-8: a renewal starts a new cycle; the next lead time is a new notice
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  (select jsonb_agg(jsonb_set(n,'{dedupe_key}',to_jsonb(replace(n->>'dedupe_key',':30',':7')))) from batch, jsonb_array_elements(notices) n)),3,
  'The 7-day lead time is its own notice for each recipient');
update staff_certificates set expires_on='2028-12-31' where id='e7720000-0000-0000-0000-000000000001';
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  (select jsonb_agg(jsonb_set(n,'{dedupe_key}',to_jsonb(replace(n->>'dedupe_key','2026-12-31','2028-12-31')))) from batch, jsonb_array_elements(notices) n)),3,
  'A renewed expiry date starts a new cycle');
update staff_certificates set expires_on='2026-12-31' where id='e7720000-0000-0000-0000-000000000001';

-- 9-10: cross-agency isolation
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000002',
  (select jsonb_agg(jsonb_set(jsonb_set(n,'{dedupe_key}',to_jsonb((n->>'dedupe_key')||':x')),'{agency_id}','"a7720000-0000-0000-0000-000000000002"'))
     from batch, jsonb_array_elements(notices) n)),0,
  'A certificate in one agency cannot be sent under another agency');
select is((select count(*)::int from notifications where agency_id='a7720000-0000-0000-0000-000000000002'),0,
  'The other agency has no certificate notices');

-- 11-16: anything that is not a reminder for this certificate is skipped
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":"d7720000-0000-0000-0000-000000000002","role_key":null,"type":"certificate.expiring","title":"T","body":"B",
   "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_id":"e7720000-0000-0000-0000-000000000001",
   "dedupe_key":"certificate.expiring:e7720000-0000-0000-0000-000000000001:2026-12-31:60"}]$j$::jsonb),0,
  'A colleague is never told about someone else''s certificate');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":null,"role_key":"dsp","type":"certificate.expiring","title":"T","body":"B",
   "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_id":"e7720000-0000-0000-0000-000000000001",
   "dedupe_key":"certificate.expiring:dsp:e7720000-0000-0000-0000-000000000001:2026-12-31:60"}]$j$::jsonb),0,
  'Only the HR and Administrator seats get the agency copy');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":"d7720000-0000-0000-0000-000000000001","role_key":null,"type":"certificate.expiring","title":"T","body":"B",
   "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_id":"e7720000-0000-0000-0000-000000000001",
   "dedupe_key":"certificate.expiring:e7720000-0000-0000-0000-000000000001:2027-06-30:60"}]$j$::jsonb),0,
  'A key that names another expiry date is skipped');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":"d7720000-0000-0000-0000-000000000001","role_key":null,"type":"med.unrecorded","title":"T","body":"B",
   "deep_link":"/certificates/e7720000-0000-0000-0000-000000000001","entity_id":"e7720000-0000-0000-0000-000000000001",
   "dedupe_key":"med.unrecorded:e7720000-0000-0000-0000-000000000001:2026-12-31"}]$j$::jsonb),0,
  'Only certificate reminder types are stored');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":"d7720000-0000-0000-0000-000000000001","role_key":null,"type":"certificate.expiring","title":"T","body":"B",
   "deep_link":"/hub","entity_id":"e7720000-0000-0000-0000-000000000001",
   "dedupe_key":"certificate.expiring:e7720000-0000-0000-0000-000000000001:2026-12-31:60"}]$j$::jsonb),0,
  'The notice must open the certificate it is about');
select is(queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',
  $j$[{"user_id":null,"role_key":"hr","type":"certificate.expired","title":"T","body":"B",
   "deep_link":"/certificates/e7720000-0000-0000-0000-000000000005","entity_id":"e7720000-0000-0000-0000-000000000005",
   "dedupe_key":"certificate.expired:hr:e7720000-0000-0000-0000-000000000005:2026-12-31"}]$j$::jsonb),0,
  'Nobody is told about a certificate of someone who has left the agency');

-- 17-19: who can read what (the bell)
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7720000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from notifications where role_key='hr' and entity_id='e7720000-0000-0000-0000-000000000001'),3,
  'HR sees the HR copies in their bell');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7720000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from notifications where entity_id='e7720000-0000-0000-0000-000000000001'),0,
  'A colleague sees none of them');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7720000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from notifications where entity_id='e7720000-0000-0000-0000-000000000001'),0,
  'HR in another agency sees none of them');

-- 20-22: service role only
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7720000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select queue_certificate_reminders('a7720000-0000-0000-0000-000000000001',(select notices from batch))$$,
  '42501', null, 'A signed-in member cannot call the delivery function');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(not has_function_privilege('authenticated','public.queue_certificate_reminders(uuid,jsonb)','execute'),
  'Signed-in members hold no execute grant');
select ok(not has_function_privilege('anon','public.queue_certificate_reminders(uuid,jsonb)','execute'),
  'Anonymous callers hold no execute grant');

select * from finish();
rollback;
