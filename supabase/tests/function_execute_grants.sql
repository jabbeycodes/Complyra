begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Two agencies. Carla runs pay settings in A; Dee is a DSP in A; Omar is an
-- administrator in B and must never reach A.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a7100000-0000-0000-0000-000000000001','Grants agency A','GRANTA-MO','MO','active'),
 ('a7100000-0000-0000-0000-000000000002','Grants agency B','GRANTB-MO','MO','active');
insert into auth.users(id,email) values
 ('d7100000-0000-0000-0000-000000000001','grants-hr@example.invalid'),
 ('d7100000-0000-0000-0000-000000000002','grants-dsp@example.invalid'),
 ('d7100000-0000-0000-0000-000000000003','grants-other@example.invalid');
update profiles set must_change_password=false, home_agency_id='a7100000-0000-0000-0000-000000000001' where id::text like 'd7100000-%';
update profiles set home_agency_id='a7100000-0000-0000-0000-000000000002' where id='d7100000-0000-0000-0000-000000000003';
insert into memberships(agency_id,user_id,role,role_key) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000001','administrator','administrator'),
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','dsp','dsp'),
 ('a7100000-0000-0000-0000-000000000002','d7100000-0000-0000-0000-000000000003','administrator','administrator');
insert into hr_accrual_policies(agency_id,leave_type,carryover_cap_hours,carryover_basis,effective_from,active,created_by) values
 ('a7100000-0000-0000-0000-000000000001','pto',40,'calendar_year','2025-01-01',true,'d7100000-0000-0000-0000-000000000001');
insert into hr_accrual_ledger(agency_id,staff_id,period_start,leave_type,accrued,used,adjustment,balance,note) values
 ('a7100000-0000-0000-0000-000000000001','d7100000-0000-0000-0000-000000000002','2025-06-01','pto',100,0,0,100,'earned');

-- 1. The complete list of what a signed-out caller may run. A new public
--    function lands on this test unless its migration says
--    "revoke all on function ... from public, anon".
select is_empty($$
  select p.oid::regprocedure::text
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prorettype <> 'trigger'::regtype
    and p.prorettype <> 'event_trigger'::regtype
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and has_function_privilege('anon', p.oid, 'execute')
    and p.proname not in (
      'candidate_intake_public', 'cover_sheet_public',
      'verify_kiosk_credential', 'resolve_kiosk_token', 'kiosk_punch_state',
      'submit_kiosk_punch', 'note_kiosk_late_clock_in',
      'normalize_agency_code', 'require_live_auth_session')
$$, 'only the public intake, cover sheet and kiosk functions are open to signed-out callers');

-- 2. The signed-out pages keep what they use.
select ok(has_function_privilege('anon', 'public.candidate_intake_public(text,jsonb)', 'execute'), 'candidate intake stays public');
select ok(has_function_privilege('anon', 'public.cover_sheet_public(text,text,jsonb)', 'execute'), 'cover sheet stays public');
select ok(has_function_privilege('anon', 'public.verify_kiosk_credential(text,text,text)', 'execute'), 'kiosk sign-in stays public');
select ok(has_function_privilege('anon', 'public.require_live_auth_session()', 'execute'), 'the request guard still runs for everyone');

-- 3. Signed-in callers keep the functions the app calls.
select ok(has_function_privilege('authenticated', 'public.approve_extraction(uuid)', 'execute'), 'reviewers can still approve extractions');
select ok(has_function_privilege('authenticated', 'public.login_context()', 'execute'), 'sign-in context still loads');
select ok(has_function_privilege('authenticated', 'public.submit_kiosk_punch(text,text,text,timestamptz,text,uuid,jsonb,text,uuid,boolean)', 'execute'), 'a signed-in tablet can still punch');

-- 4. Maintenance jobs belong to the service role.
select ok(not has_function_privilege('authenticated', 'public.flag_late_checklists()', 'execute'), 'members cannot flag checklists in every agency');
select ok(not has_function_privilege('authenticated', 'public.prune_notifications(uuid,integer)', 'execute'), 'members cannot delete the agency''s notices');
select ok(not has_function_privilege('authenticated', 'public.provision_agency_roles(uuid)', 'execute'), 'members cannot provision roles');
select ok(not has_function_privilege('authenticated', 'public.username_taken(uuid,text)', 'execute'), 'members cannot probe another agency''s sign-in names');
select ok(has_function_privilege('service_role', 'public.flag_late_checklists()', 'execute'), 'the checklist job still runs');
select ok(has_function_privilege('service_role', 'public.sweep_delegation_ack_overdue()', 'execute'), 'the delegation job still runs');

-- 5. Year-end carryover.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select * from apply_accrual_carryover('a7100000-0000-0000-0000-000000000001', '2026-01-02')$$, '42501', null, 'a DSP cannot run carryover');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select * from apply_accrual_carryover('a7100000-0000-0000-0000-000000000001', '2026-01-02')$$, '42501', null, 'another agency''s administrator cannot run carryover here');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select * from apply_accrual_carryover('a7100000-0000-0000-0000-000000000001', '2099-01-02')$$, 'P0001', null, 'nobody forfeits leave ahead of the year it ends');
select results_eq($$select carried, forfeited from apply_accrual_carryover('a7100000-0000-0000-0000-000000000001', '2026-01-02')$$, $$values (40::numeric, 60::numeric)$$, 'pay-settings holders can run carryover');
reset role;
select is((select count(*)::int from hr_accrual_ledger where agency_id='a7100000-0000-0000-0000-000000000001' and note like 'carryover%'), 1, 'only the allowed run wrote a row');

-- 6. The delegation sweep button reaches the caller's own agency only.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000002"}',true);
select throws_ok('select sweep_delegation_ack_overdue()', '42501', null, 'a DSP cannot send delegation reminders');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7100000-0000-0000-0000-000000000003"}',true);
select lives_ok('select sweep_delegation_ack_overdue()', 'an administrator can');
reset role;
select ok(not has_function_privilege('authenticated', 'private.sweep_delegation_ack_overdue(uuid)', 'execute'), 'the agency argument is not caller-supplied');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select lives_ok('select sweep_delegation_ack_overdue()', 'the scheduled job sweeps every agency');
reset role;
-- New agencies still receive their roles through the trigger.
select ok((select count(*) from agency_roles where agency_id='a7100000-0000-0000-0000-000000000002') > 0, 'a new agency is still provisioned');

select * from finish();
rollback;
