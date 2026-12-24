begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(30);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- D41 (20261211120000 + seed 20261211120100): a House Manager or RN
-- (training.waive_hours) records a training-hours waiver for a period with a
-- required reason; revocable by the same roles. Those RECORD rules stand.
--
-- D55 (20261214120000): hours never gate. Every med_admin_cleared assertion
-- below is TRUE — before any waiver, with one, for another DSP without one,
-- and after revocation: waiver presence or absence changes nothing.
--
-- Two DSPs at Home A, each with one initialed 6 h line (2 h with the HM)
-- and both signatures: under D41 the hours were the ONLY thing short. A House Manager
-- and an RN work at Home A; a second RN works at Home B only.
--
-- Every date below is the America/Chicago date, never bare current_date:
-- waive_training_hours and med_admin_cleared judge "today" in Central, while
-- current_date follows the session timezone (UTC on the CI database). After
-- 18:00 Central the UTC date is a day ahead, so a period anchored to
-- current_date would start "tomorrow" in Central and test 19 would fail.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a4100000-0000-0000-0000-000000000001','Hours waiver agency','D41WAIVE-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home A'),
 ('c4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d4100000-0000-0000-0000-000000000001','d41-hm@example.invalid'),
 ('d4100000-0000-0000-0000-000000000002','d41-dsp1@example.invalid'),
 ('d4100000-0000-0000-0000-000000000003','d41-dsp2@example.invalid'),
 ('d4100000-0000-0000-0000-000000000004','d41-rn-a@example.invalid'),
 ('d4100000-0000-0000-0000-000000000005','d41-rn-b@example.invalid');
update profiles set full_name='Hana HM' where id='d4100000-0000-0000-0000-000000000001';
update profiles set full_name='Dana Short' where id='d4100000-0000-0000-0000-000000000002';
update profiles set full_name='Omar Other' where id='d4100000-0000-0000-0000-000000000003';
update profiles set full_name='Rita RN' where id='d4100000-0000-0000-0000-000000000004';
update profiles set full_name='Bea RN' where id='d4100000-0000-0000-0000-000000000005';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','manager','house_manager','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000004','nurse','nurse','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000005','nurse','nurse','c4100000-0000-0000-0000-000000000002');

insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('f4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','chk-1-01','c4100000-0000-0000-0000-000000000001','checklist','pending'),
 ('f4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','chk-1-01','c4100000-0000-0000-0000-000000000001','checklist','pending');
insert into training_signoffs(agency_id,requirement_id,initials,signed_on,trainer_name,hours_total,hours_with_hm,signoff_version) values
 ('a4100000-0000-0000-0000-000000000001','f4100000-0000-0000-0000-000000000001','DS',(now() at time zone 'America/Chicago')::date - 3,'Hana HM',6,2,1),
 ('a4100000-0000-0000-0000-000000000001','f4100000-0000-0000-0000-000000000002','OO',(now() at time zone 'America/Chicago')::date - 3,'Hana HM',6,2,1);
insert into signature_events(document_type,document_id,field_name,kind,signer_user_id,document_hash,consent_version,agency_id) values
 ('training_checklist','staff:d4100000-0000-0000-0000-000000000002:c4100000-0000-0000-0000-000000000001',
  'line:f4100000-0000-0000-0000-000000000001:v1','initials','d4100000-0000-0000-0000-000000000002','hash-1','v2','a4100000-0000-0000-0000-000000000001'),
 ('training_checklist','staff:d4100000-0000-0000-0000-000000000003:c4100000-0000-0000-0000-000000000001',
  'line:f4100000-0000-0000-0000-000000000002:v1','initials','d4100000-0000-0000-0000-000000000003','hash-2','v2','a4100000-0000-0000-0000-000000000001');
insert into training_countersignatures(agency_id,user_id,site_id,staff_signature_name,staff_signed_at,hm_signature_name,hm_signed_at) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','c4100000-0000-0000-0000-000000000001','Dana Short',now(),'Hana HM',now()),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','c4100000-0000-0000-0000-000000000001','Omar Other',now(),'Hana HM',now());

-- ---------------- fixture ----------------
select is((select total from private.training_hours_of('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002')), 6::numeric,
  'fixture: 6 training hours counted');
select is(private.med_admin_cleared('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002'), true,
  'D55: 6 recorded hours with lines and signatures in place — cleared, no waiver needed');
select is((select (permissions ->> 'training.waive_hours')::boolean from agency_roles
            where agency_id='a4100000-0000-0000-0000-000000000001' and template_key='house_manager'), true,
  'seed: the House Manager role holds training.waive_hours');
select is((select (permissions ->> 'training.waive_hours')::boolean from agency_roles
            where agency_id='a4100000-0000-0000-0000-000000000001' and template_key='nurse'), true,
  'seed: the RN role holds training.waive_hours');
select is((select (permissions ->> 'training.waive_hours')::boolean from agency_roles
            where agency_id='a4100000-0000-0000-0000-000000000001' and template_key='dsp'), false,
  'seed: the DSP role does not');

-- ---------------- refusals ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date + 30, 'Helping a colleague')$$,
  'P0001','Only a House Manager or RN can waive a training-hours shortfall.',
  'a DSP cannot waive');
select throws_ok($$insert into training_hours_waivers(agency_id,user_id,period_start,period_end,reason,waived_by)
                   values ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003',(now() at time zone 'America/Chicago')::date,(now() at time zone 'America/Chicago')::date,'Self','d4100000-0000-0000-0000-000000000003')$$,
  '42501', null, 'no direct insert into training_hours_waivers');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date + 30, '   ')$$,
  'P0001','Give a reason for waiving the training-hours shortfall.',
  'a waiver without a reason is refused');
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000001', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date + 30, 'Me')$$,
  'P0001','You can''t waive your own training hours.',
  'nobody waives their own hours');
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date - 1, 'Backwards')$$,
  'P0001','The waiver cannot end before it starts.',
  'a period that ends before it starts is refused');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date + 30, 'Other house')$$,
  'P0001','This staff member is not in your scope.',
  'an RN at another house is out of scope');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::int from training_hours_waivers), 0, 'no refused attempt wrote a waiver');
select is(private.med_admin_cleared('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002'), true,
  'D55: still cleared with no waiver on file');

-- ---------------- the HM waives ----------------
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date + 30, '  Transferred with years of in-home experience  ')$$,
  'the House Manager waives with a reason');
select throws_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date + 10, (now() at time zone 'America/Chicago')::date + 40, 'Overlap')$$,
  'P0001','An active waiver already covers part of that period — revoke it first.',
  'an overlapping active waiver is refused');
-- Frozen: no direct update path (written only by the RPCs).
select throws_ok($$update training_hours_waivers set reason = 'Rewritten' where user_id = 'd4100000-0000-0000-0000-000000000002'$$,
  '42501', null, 'no direct update of a waiver');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select is((select reason from training_hours_waivers where user_id='d4100000-0000-0000-0000-000000000002'),
  'Transferred with years of in-home experience', 'the reason is stored trimmed and cannot be rewritten');
select is((select hours_total_at_waiver from training_hours_waivers where user_id='d4100000-0000-0000-0000-000000000002'), 6::numeric,
  'the shortfall is snapshotted on the waiver');
select is(private.med_admin_cleared('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002'), true,
  'D55: with a waiver — the same verdict as without');
select is(private.med_admin_cleared('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003'), true,
  'D55: another DSP with the same hours and no waiver is cleared too');
select is((select count(*)::int from audit_events where action='training.hours_waived'
            and actor_id='d4100000-0000-0000-0000-000000000001'
            and detail like '%Dana Short%Transferred with years of in-home experience%'), 1,
  'the waiver is written to the Activity log with the reason');

-- Read scope: the staff member sees their own waiver; another DSP does not.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from training_hours_waivers), 1, 'the staff member reads their own waiver');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from training_hours_waivers), 0, 'another DSP cannot read it');
select throws_ok($$select public.revoke_training_hours_waiver((select id from training_hours_waivers limit 1), 'No')$$,
  'P0001','Training-hours waiver not found.',
  'a DSP cannot revoke (cannot even see the waiver)');

-- ---------------- the RN revokes ----------------
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select public.revoke_training_hours_waiver((select id from training_hours_waivers limit 1), ' ')$$,
  'P0001','Give a reason for revoking this waiver.',
  'a revocation needs a reason');
select lives_ok($$select public.revoke_training_hours_waiver((select id from training_hours_waivers limit 1), 'Waived in error')$$,
  'the RN at the same house revokes with a reason');
select throws_ok($$select public.revoke_training_hours_waiver((select id from training_hours_waivers limit 1), 'Again')$$,
  'P0001','This waiver is already revoked.',
  'a revocation is one-way');
-- Another period (record rules still apply to new waivers).
select lives_ok($$select public.waive_training_hours('d4100000-0000-0000-0000-000000000002', (now() at time zone 'America/Chicago')::date + 5, (now() at time zone 'America/Chicago')::date + 10, 'Planned cover')$$,
  'the RN records a waiver for a later period');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select is(private.med_admin_cleared('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002'), true,
  'D55: revoking the waiver blocks nobody');
select is((select count(*)::int from audit_events where action='training.hours_waiver_revoked'
            and actor_id='d4100000-0000-0000-0000-000000000004' and detail like '%Waived in error%'), 1,
  'the revocation is written to the Activity log with the reason');

select * from finish();
rollback;
