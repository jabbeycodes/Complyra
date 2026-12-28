begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- D55 (founder decision 2026-12-14, migration 20261214120000): training
-- HOURS are tracked, never enforced.
--
--   * A DSP with ZERO recorded hours, one initialed line and both signatures
--     is cleared: the MAR gate (private.med_admin_cleared) is open and a PRN
--     dose records through record_prn_dose — even with the agency hours
--     figure raised to 200.
--   * The onboarding binder's 'training' item (employee_onboarding_items,
--     which reads med_admin_cleared) is satisfied at zero hours.
--   * Waiver presence or absence changes nothing.
--   * The remaining legs still gate: a missing House Manager countersignature
--     or an overdue line closes the gate exactly as before.
--   * Records still compute: training_hours_of() totals a logged session.
--   * The two agency hours rules read as a reference figure.
--
-- Every date is the America/Chicago date (the CI database runs UTC).
insert into agencies (id, name, agency_code, state_code, status) values
 ('a5500000-0000-0000-0000-000000000001','D55 agency','D55HOURS-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b5500000-0000-0000-0000-000000000001','a5500000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c5500000-0000-0000-0000-000000000001','a5500000-0000-0000-0000-000000000001','b5500000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d5500000-0000-0000-0000-000000000001','d55-hm@example.invalid'),
 ('d5500000-0000-0000-0000-000000000002','d55-dsp@example.invalid'),
 ('d5500000-0000-0000-0000-000000000003','d55-dsp2@example.invalid');
update profiles set full_name='Hana HM' where id='d5500000-0000-0000-0000-000000000001';
update profiles set full_name='Zed Zero' where id='d5500000-0000-0000-0000-000000000002';
update profiles set full_name='Olu Overdue' where id='d5500000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000001','manager','house_manager','c5500000-0000-0000-0000-000000000001'),
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002','dsp','dsp','c5500000-0000-0000-0000-000000000001'),
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000003','dsp','dsp','c5500000-0000-0000-0000-000000000001');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e5500000-0000-0000-0000-000000000001','a5500000-0000-0000-0000-000000000001','c5500000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002','e5500000-0000-0000-0000-000000000001','c5500000-0000-0000-0000-000000000001');
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f5520000-0000-0000-0000-000000000001','a5500000-0000-0000-0000-000000000001','e5500000-0000-0000-0000-000000000001','Prn Med','prn',0,10,(now() at time zone 'America/Chicago')::date);

-- Zed: one line initialed at 0 hours, both signatures — zero recorded hours.
insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('f5500000-0000-0000-0000-000000000001','a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002','chk-1-01','c5500000-0000-0000-0000-000000000001','checklist','pending');
insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name,hours_total,hours_with_hm,signoff_version) values
 ('a5500000-0000-0000-0000-000000000001','f5500000-0000-0000-0000-000000000001','ZZ',(now() at time zone 'America/Chicago')::date - 2,'Hana HM',0,0,1);
insert into signature_events(document_type,document_id,field_name,kind,signer_user_id,document_hash,consent_version,agency_id) values
 ('training_checklist','staff:d5500000-0000-0000-0000-000000000002:c5500000-0000-0000-0000-000000000001',
  'line:f5500000-0000-0000-0000-000000000001:v1','initials','d5500000-0000-0000-0000-000000000002','hash-d55-1','v2','a5500000-0000-0000-0000-000000000001');
insert into training_countersignatures(agency_id,user_id,site_id,staff_signature_name,staff_signed_at,hm_signature_name,hm_signed_at) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002','c5500000-0000-0000-0000-000000000001','Zed Zero',now(),'Hana HM',now());

-- Olu: both signatures but one line still open and past due — overdue.
insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status,due_on) values
 ('f5500000-0000-0000-0000-000000000002','a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000003','chk-1-01','c5500000-0000-0000-0000-000000000001','checklist','pending',(now() at time zone 'America/Chicago')::date - 1);
insert into training_countersignatures(agency_id,user_id,site_id,staff_signature_name,staff_signed_at,hm_signature_name,hm_signed_at) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000003','c5500000-0000-0000-0000-000000000001','Olu Overdue',now(),'Hana HM',now());

-- ---------------- zero hours: open ----------------
select is((select total from private.training_hours_of('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002')), 0::numeric,
  'fixture: zero recorded hours');
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), true,
  'zero hours with a line initialed and both signatures: the MAR gate is open');

-- The agency hours figure raised to 200 changes nothing.
insert into rule_values(agency_id,key,value,reason,set_by_name) values
 ('a5500000-0000-0000-0000-000000000001','training.in_ratio_min_hours','200'::jsonb,'D55 test','Test'),
 ('a5500000-0000-0000-0000-000000000001','training.in_ratio_min_hm_hours','100'::jsonb,'D55 test','Test');
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), true,
  'an agency hours figure of 200 is not a threshold: still open');

-- The data-layer dose path follows: the zero-hour DSP records a PRN dose.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5500000-0000-0000-0000-000000000002"}',true);
select lives_ok($$select public.record_prn_dose('f5520000-0000-0000-0000-000000000001', 1, 'Agitation', null)$$,
  'record_prn_dose: the zero-hour DSP records a PRN dose');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ---------------- onboarding binder training item ----------------
insert into private.employee_activations (user_id, agency_id, role_key, contact_email, expires_at, created_by, activated_at)
  values ('d5500000-0000-0000-0000-000000000002','a5500000-0000-0000-0000-000000000001','dsp','d55-dsp@example.invalid',
    now() + interval '3 days','d5500000-0000-0000-0000-000000000001', now());
update profiles set home_agency_id = 'a5500000-0000-0000-0000-000000000001' where id = 'd5500000-0000-0000-0000-000000000002';
insert into hr_binders (agency_id, staff_id, sections) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002',
  '[{"key":"training","items":[{"key":"staff-training-checklist","label":"Staff training checklist","kind":"training","matchKeys":[]}]}]');
select is((select satisfied from private.employee_onboarding_items('d5500000-0000-0000-0000-000000000002')
    where key = 'binder:staff-training-checklist'), true,
  'onboarding: the binder training item is satisfied at zero hours');

-- ---------------- waiver presence / absence ----------------
insert into training_hours_waivers(agency_id,user_id,period_start,period_end,reason,waived_by,waived_by_name) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002',
  (now() at time zone 'America/Chicago')::date,(now() at time zone 'America/Chicago')::date + 10,'Historic waiver','d5500000-0000-0000-0000-000000000001','Hana HM');
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), true,
  'with an active waiver on file: the same verdict');
update training_hours_waivers set revoked_at = now(), revoked_by = 'd5500000-0000-0000-0000-000000000001',
       revoked_by_name = 'Hana HM', revoke_reason = 'Not needed'
 where user_id = 'd5500000-0000-0000-0000-000000000002';
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), true,
  'with the waiver revoked: the same verdict');
select is((select count(*)::int from training_hours_waivers where user_id='d5500000-0000-0000-0000-000000000002' and revoked_at is not null), 1,
  'the revoked waiver stays on the record');

-- ---------------- the remaining legs still gate ----------------
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000003'), false,
  'an overdue line still closes the gate');
update training_countersignatures set hm_signed_at = null, hm_signature_name = null
 where user_id = 'd5500000-0000-0000-0000-000000000002';
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), false,
  'a missing House Manager countersignature still closes the gate');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5500000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.record_prn_dose('f5520000-0000-0000-0000-000000000001', 1, 'Agitation', null)$$,
  'P0001','Medication actions unlock when your training is cleared.',
  'record_prn_dose refuses while a real leg is missing');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000004'::uuid), false,
  'no training record at all is still not cleared');

-- ---------------- records still compute ----------------
-- (The sheet is unlocked now the HM countersignature is withdrawn.)
insert into training_sessions(agency_id,user_id,site_id,session_date,hours,hours_with_hm,trainer_user_id,trainer_name,session_type,recorded_by) values
 ('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002','c5500000-0000-0000-0000-000000000001',
  (now() at time zone 'America/Chicago')::date - 1, 3, 1,'d5500000-0000-0000-0000-000000000001','Hana HM','orientation','d5500000-0000-0000-0000-000000000001');
select results_eq($$select total, with_hm from private.training_hours_of('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002')$$,
  $$values (3::numeric, 1::numeric)$$,
  'a logged session still totals: 3 hours, 1 with the House Manager');
select is(private.med_admin_cleared('a5500000-0000-0000-0000-000000000001','d5500000-0000-0000-0000-000000000002'), false,
  'recorded hours never stand in for a missing signature');

-- ---------------- the hours rules read as a reference ----------------
select is((select label from rule_definitions where key='training.in_ratio_min_hours'), 'Training hours reference figure',
  'rule relabelled as a reference figure');
select is((select label from rule_definitions where key='training.in_ratio_min_hm_hours'), 'Of those, hours with the House Manager (reference)',
  'HM rule relabelled as a reference figure');

select * from finish();
rollback;
