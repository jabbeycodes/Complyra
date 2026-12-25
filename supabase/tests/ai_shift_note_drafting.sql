-- AI Phase 2 slice 1: shift-note drafting — switch, cap, audit log, note link.
-- Parity with src/data/aiShiftNoteDraft.test.ts / aiShiftNoteApi.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a9210000-0000-0000-0000-000000000001', 'Draft agency', 'DRAFT-MO', 'MO', 'active'),
 ('a9210000-0000-0000-0000-000000000002', 'Other agency', 'OTHER-MO', 'MO', 'active');
insert into programs (id, agency_id, name) values
 ('b9210000-0000-0000-0000-000000000001', 'a9210000-0000-0000-0000-000000000001', 'Program');
insert into sites (id, agency_id, program_id, name) values
 ('c9210000-0000-0000-0000-000000000001', 'a9210000-0000-0000-0000-000000000001', 'b9210000-0000-0000-0000-000000000001', 'Home A');
insert into auth.users (id, email) values
 ('d9210000-0000-0000-0000-000000000001', 'draft-admin@example.invalid'),
 ('d9210000-0000-0000-0000-000000000002', 'draft-dsp@example.invalid'),
 ('d9210000-0000-0000-0000-000000000003', 'draft-dsp2@example.invalid'),
 ('d9210000-0000-0000-0000-000000000004', 'draft-operator@example.invalid'),
 ('d9210000-0000-0000-0000-000000000005', 'draft-viewer@example.invalid');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update profiles set must_change_password = false, home_agency_id = 'a9210000-0000-0000-0000-000000000001'
 where id::text like 'd9210000-%';
update profiles set platform_admin = true where id = 'd9210000-0000-0000-0000-000000000004';
select set_config('request.jwt.claims', '', true);
insert into memberships (agency_id, user_id, role, role_key, site_id) values
 ('a9210000-0000-0000-0000-000000000001', 'd9210000-0000-0000-0000-000000000001', 'administrator', 'administrator', null),
 ('a9210000-0000-0000-0000-000000000001', 'd9210000-0000-0000-0000-000000000002', 'dsp', 'dsp', 'c9210000-0000-0000-0000-000000000001'),
 ('a9210000-0000-0000-0000-000000000001', 'd9210000-0000-0000-0000-000000000003', 'dsp', 'dsp', 'c9210000-0000-0000-0000-000000000001');
select public.provision_agency_roles('a9210000-0000-0000-0000-000000000001');
insert into individuals (id, agency_id, site_id, full_name, date_of_birth) values
 ('e9210000-0000-0000-0000-000000000001', 'a9210000-0000-0000-0000-000000000001', 'c9210000-0000-0000-0000-000000000001', 'Draft resident', '1980-01-01'),
 ('e9210000-0000-0000-0000-000000000002', 'a9210000-0000-0000-0000-000000000001', 'c9210000-0000-0000-0000-000000000001', 'Draft housemate', '1980-01-01');
-- A person already discharged (fixture insert as the database owner; the app can only discharge through discharge_individual).
insert into individuals (id, agency_id, site_id, full_name, date_of_birth, status) values
 ('e9210000-0000-0000-0000-000000000003', 'a9210000-0000-0000-0000-000000000001', 'c9210000-0000-0000-0000-000000000001', 'Draft discharged', '1980-01-01', 'discharged');
-- A family viewer linked to the drafted person.
insert into individual_relationships (agency_id, individual_id, person_name, relationship_kind, username, viewer_user_id, activated_at) values
 ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'Draft family', 'parent', 'draft.viewer',
  'd9210000-0000-0000-0000-000000000005', now());
insert into isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
 ('f9210000-0000-0000-0000-000000000010', 'a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
  '2026', 'Draft program', current_date - 30, current_date + 300, 'approved');

-- Drafts as the edge function (service role) writes them.
insert into ai_note_drafts (id, agency_id, individual_id, program_id, staff_user_id, status, input_mode, prompt_version, model, cost_microusd, result) values
 ('99210000-0000-0000-0000-000000000001', 'a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
  'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000002', 'drafted', 'voice', 'shift-note-v1',
  'gemini-3.5-flash-lite', 900, '{"summary":"She brushed her teeth."}'),
 ('99210000-0000-0000-0000-000000000002', 'a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
  'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000002', 'refused_cap', 'typed', 'shift-note-v1',
  null, 0, null),
 ('99210000-0000-0000-0000-000000000003', 'a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
  'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000003', 'drafted', 'typed', 'shift-note-v1',
  'gemini-3.5-flash-lite', 800, '{"summary":"She walked."}');

create or replace function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', p_user)::text, true);
$$;

select is(public.ai_agency_month_spend('a9210000-0000-0000-0000-000000000001'), 1700::bigint,
  'Month spend sums every metered request for the agency');

set local role authenticated;

-- ---------------- Status for the note form ----------------
select pg_temp.as_user('d9210000-0000-0000-0000-000000000002');
select is(public.ai_note_drafting_status('a9210000-0000-0000-0000-000000000001')->>'enabled', 'false',
  'Drafting is off until the operator turns it on');
select throws_ok($$select public.ai_note_drafting_status('a9210000-0000-0000-0000-000000000002')$$, '42501', null,
  'A member of one agency cannot read another agency''s drafting status');
select throws_ok($$select public.ai_agency_month_spend('a9210000-0000-0000-0000-000000000001')$$, '42501', null,
  'The spend function is for the edge function only');
select throws_ok($$select public.operator_set_agency_note_drafting('a9210000-0000-0000-0000-000000000001', true, 2500)$$, '42501', null,
  'A DSP cannot turn drafting on');

-- ---------------- Audit log reads ----------------
select is((select count(*)::int from ai_note_drafts), 2, 'A DSP reads their own drafts (incl. refusals) only');
select throws_ok($$insert into ai_note_drafts (agency_id, individual_id, staff_user_id, status, input_mode, prompt_version)
  values ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'd9210000-0000-0000-0000-000000000002', 'drafted', 'typed', 'x')$$,
  '42501', null, 'Nobody writes the audit log through the API');
select throws_ok($$update ai_note_drafts set cost_microusd = 0$$, '42501', null,
  'Nobody edits the audit log through the API');
select pg_temp.as_user('d9210000-0000-0000-0000-000000000001');
select is((select count(*)::int from ai_note_drafts), 3, 'The agency''s activity-log reader sees every draft');

-- ---------------- Operator ----------------
select pg_temp.as_user('d9210000-0000-0000-0000-000000000004');
select throws_ok($$select public.operator_set_agency_note_drafting('a9210000-0000-0000-0000-000000000001', true, 2500)$$, '22023', null,
  'Drafting cannot be turned on before the agency''s AI (BAA) switch');
select lives_ok($$select operator_set_agency_ai('a9210000-0000-0000-0000-000000000001', true, null, true)$$,
  'The operator turns AI on after confirming the agreements');
select lives_ok($$select public.operator_set_agency_note_drafting('a9210000-0000-0000-0000-000000000001', true, 2500)$$,
  'The operator turns drafting on with a $25 cap');
select throws_ok($$select public.operator_set_agency_note_drafting('a9210000-0000-0000-0000-000000000001', true, -5)$$, '22023', null,
  'A negative cap is refused');
select lives_ok($$select public.operator_set_drafting_model('gemini-3.5-flash-lite')$$, 'The operator sets the drafting model');
select ok((select (a->>'note_drafting_enabled')::boolean and (a->>'monthly_ai_cap_cents')::int = 2500
    and (a->>'month_spend_microusd')::bigint = 1700 and (a->>'month_drafts')::int = 2
  from jsonb_array_elements(operator_ai_setup()->'agencies') a where a->>'agency_id' = 'a9210000-0000-0000-0000-000000000001'),
  'The operator sees the switch, the cap and the month''s metered spend');
select is(operator_ai_setup()->'platform'->>'drafting_model', 'gemini-3.5-flash-lite', 'The operator sees the drafting model');
select is((select count(*)::int from ai_settings_changes where change ? 'note_drafting_enabled' or change ? 'drafting_model'), 2,
  'Drafting changes are in the AI settings history');

select pg_temp.as_user('d9210000-0000-0000-0000-000000000002');
select is(public.ai_note_drafting_status('a9210000-0000-0000-0000-000000000001')->>'cap_reached', 'false',
  'Under the cap, drafting is available');
select pg_temp.as_user('d9210000-0000-0000-0000-000000000004');
select lives_ok($$select public.operator_set_agency_note_drafting('a9210000-0000-0000-0000-000000000001', true, 0)$$, 'A $0 cap');
select pg_temp.as_user('d9210000-0000-0000-0000-000000000002');
select is(public.ai_note_drafting_status('a9210000-0000-0000-0000-000000000001')->>'cap_reached', 'true',
  'A $0 cap stops drafting');

-- ---------------- Linking a signed note to its draft ----------------
select throws_ok($$insert into shift_notes (agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name, ai_draft_id)
  values ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'f9210000-0000-0000-0000-000000000010',
    current_date, 'evening', 'x', 'd9210000-0000-0000-0000-000000000002', 'DSP', '99210000-0000-0000-0000-000000000003')$$,
  '42501', null, 'A DSP cannot sign a note from someone else''s draft');
select throws_ok($$insert into shift_notes (agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name, ai_draft_id)
  values ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'f9210000-0000-0000-0000-000000000010',
    current_date, 'evening', 'x', 'd9210000-0000-0000-0000-000000000002', 'DSP', '99210000-0000-0000-0000-000000000002')$$,
  '42501', null, 'A refused request is not a draft');
select lives_ok($$insert into shift_notes (id, agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name, ai_draft_id)
  values ('f9210000-0000-0000-0000-000000000020', 'a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
    'f9210000-0000-0000-0000-000000000010', current_date, 'evening', 'She brushed her teeth at 8.', 'd9210000-0000-0000-0000-000000000002', 'DSP',
    '99210000-0000-0000-0000-000000000001')$$,
  'The DSP signs a note from their own draft through the normal insert');
select ok((select note_id = 'f9210000-0000-0000-0000-000000000020' and used_at is not null
    and final_summary = 'She brushed her teeth at 8.' and summary_edited
  from ai_note_drafts where id = '99210000-0000-0000-0000-000000000001'),
  'The draft records which note was signed, when, the signed text, and that it was edited');
select throws_ok($$insert into shift_notes (agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name, ai_draft_id)
  values ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'f9210000-0000-0000-0000-000000000010',
    current_date, 'evening', 'again', 'd9210000-0000-0000-0000-000000000002', 'DSP', '99210000-0000-0000-0000-000000000001')$$,
  '42501', null, 'A draft signs one note only');
select throws_ok($$update shift_notes set ai_draft_id = null where id = 'f9210000-0000-0000-0000-000000000020'$$,
  '42501', null, 'The draft link on a signed note cannot be removed');

-- ---------------- Hard cap: reserve before the model call ----------------
reset role;
select set_config('request.jwt.claims', '', true);
select ok(not has_function_privilege('authenticated', 'public.ai_reserve_note_draft(uuid, uuid, uuid, uuid, text, text, text, bigint)', 'EXECUTE'),
  'Only the edge function (service role) can reserve drafting spend');
select is(public.ai_reserve_note_draft('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
    'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000002', 'typed', 'shift-note-v2', 'gemini-3.5-flash-lite', 8000)->>'status',
  'refused_cap', 'At a $0 cap nothing is reserved and no model call may run');
update agency_ai_settings set monthly_ai_cap_cents = 1 where agency_id = 'a9210000-0000-0000-0000-000000000001';
select set_config('testing.pending', public.ai_reserve_note_draft('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
    'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000002', 'typed', 'shift-note-v2', 'gemini-3.5-flash-lite', 8000)::text, true);
select is(current_setting('testing.pending')::jsonb->>'status', 'pending',
  'Under the cap ($0.01 here, $0.0017 spent) the call''s worst-case cost is reserved before it runs');
select is(public.ai_agency_month_spend('a9210000-0000-0000-0000-000000000001'), 9700::bigint,
  'The open reservation counts toward the month''s spend');
select is(public.ai_reserve_note_draft('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
    'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000003', 'typed', 'shift-note-v2', 'gemini-3.5-flash-lite', 1000)->>'status',
  'refused_cap', 'A second request that would pass the cap while the first is still in flight is refused (no overshoot)');
select is(public.ai_reserve_note_draft('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000003',
    null, 'd9210000-0000-0000-0000-000000000002', 'typed', 'shift-note-v2', 'gemini-3.5-flash-lite', 10)->>'status',
  'refused_discharged', 'A discharged person''s chart is refused before any model call');
update agency_ai_settings set note_drafting_enabled = false where agency_id = 'a9210000-0000-0000-0000-000000000001';
select is(public.ai_reserve_note_draft('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001',
    'f9210000-0000-0000-0000-000000000010', 'd9210000-0000-0000-0000-000000000002', 'typed', 'shift-note-v2', 'gemini-3.5-flash-lite', 10)->>'status',
  'refused_off', 'With drafting off nothing is reserved');
update agency_ai_settings set note_drafting_enabled = true where agency_id = 'a9210000-0000-0000-0000-000000000001';
select is((select count(*)::int from ai_note_drafts where individual_id = 'e9210000-0000-0000-0000-000000000003' and status = 'refused_discharged' and cost_microusd = 0),
  1, 'The discharged refusal is in the audit log, at no cost');

set local role authenticated;
select pg_temp.as_user('d9210000-0000-0000-0000-000000000002');
select throws_ok(format($f$insert into shift_notes (agency_id, individual_id, program_id, note_date, shift, summary, staff_user_id, staff_name, ai_draft_id)
  values ('a9210000-0000-0000-0000-000000000001', 'e9210000-0000-0000-0000-000000000001', 'f9210000-0000-0000-0000-000000000010',
    current_date, 'evening', 'x', 'd9210000-0000-0000-0000-000000000002', 'DSP', %L)$f$, current_setting('testing.pending')::jsonb->>'id'),
  '42501', null, 'A request still in flight is not a draft and cannot be signed from');

-- ---------------- Family viewer + discharge guards (proven, not asserted) ----------------
select pg_temp.as_user('d9210000-0000-0000-0000-000000000005');
select is((select count(*)::int from ai_note_drafts), 0, 'A family viewer of the drafted person reads none of the drafts');
reset role;
select ok(exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_note_drafts'
    and policyname = 'viewer_account_guard' and permissive = 'RESTRICTIVE'),
  'The restrictive family-viewer guard is on the audit log');
select ok(exists(select 1 from pg_trigger where tgrelid = 'public.ai_note_drafts'::regclass and tgname = 'zz_discharged_read_only' and not tgisinternal),
  'The discharged-person write guard is on the audit log');

select * from finish();
rollback;
