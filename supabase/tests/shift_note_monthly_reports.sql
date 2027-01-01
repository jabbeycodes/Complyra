-- shift_note_monthly_reports.sql — pgTAP for issue #96's monthly summaries
-- (migration 20270101090000_issue96_shift_note_monthly_reports.sql).
--
-- What the first version of this table got wrong, and must stay right:
-- another house's staff could read a summary, and a signed summary could be
-- rewritten straight at the database.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id, email) values
  ('96300000-0000-0000-0000-000000000001','snr-hm-a@example.com'),
  ('96300000-0000-0000-0000-000000000002','snr-hm-b@example.com'),
  ('96300000-0000-0000-0000-000000000003','snr-pm@example.com'),
  ('96300000-0000-0000-0000-000000000004','snr-admin-x@example.com')
on conflict (id) do nothing;
insert into public.agencies (id, name, agency_code, state_code, status) values
  ('96000000-0000-0000-0000-00000000000a','Summary Agency A','SNRA-MO','MO','active'),
  ('96000000-0000-0000-0000-00000000000b','Summary Agency B','SNRB-MO','MO','active');
insert into public.programs (id, agency_id, name) values
  ('96100000-0000-0000-0000-000000000001','96000000-0000-0000-0000-00000000000a','Program A'),
  ('96100000-0000-0000-0000-000000000002','96000000-0000-0000-0000-00000000000b','Program B');
insert into public.sites (id, agency_id, program_id, name) values
  ('96200000-0000-0000-0000-000000000001','96000000-0000-0000-0000-00000000000a','96100000-0000-0000-0000-000000000001','Home A'),
  ('96200000-0000-0000-0000-000000000002','96000000-0000-0000-0000-00000000000a','96100000-0000-0000-0000-000000000001','Home B');
update public.profiles set full_name = 'Program Manager One', job_title = 'Program Manager'
  where id = '96300000-0000-0000-0000-000000000003';
insert into public.memberships (agency_id, user_id, role, role_key, site_id) values
  ('96000000-0000-0000-0000-00000000000a','96300000-0000-0000-0000-000000000001','manager','house_manager','96200000-0000-0000-0000-000000000001'),
  ('96000000-0000-0000-0000-00000000000a','96300000-0000-0000-0000-000000000002','manager','house_manager','96200000-0000-0000-0000-000000000002'),
  ('96000000-0000-0000-0000-00000000000a','96300000-0000-0000-0000-000000000003','manager','program_manager',null),
  ('96000000-0000-0000-0000-00000000000b','96300000-0000-0000-0000-000000000004','administrator','administrator',null);
insert into public.staff_assignments (agency_id, user_id, site_id, starts_on) values
  ('96000000-0000-0000-0000-00000000000a','96300000-0000-0000-0000-000000000001','96200000-0000-0000-0000-000000000001','2020-01-01'),
  ('96000000-0000-0000-0000-00000000000a','96300000-0000-0000-0000-000000000002','96200000-0000-0000-0000-000000000002','2020-01-01');
insert into public.individuals (id, agency_id, site_id, full_name, date_of_birth) values
  ('96400000-0000-0000-0000-000000000001','96000000-0000-0000-0000-00000000000a','96200000-0000-0000-0000-000000000001','Person One','1980-01-01'),
  ('96400000-0000-0000-0000-000000000002','96000000-0000-0000-0000-00000000000a','96200000-0000-0000-0000-000000000001','Person Two','1981-01-01');
insert into public.isp_programs (id, agency_id, individual_id, plan_year, name, effective_on, expires_on, status) values
  ('96500000-0000-0000-0000-000000000001','96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000001','2026','Plan One','2026-01-01','2026-12-31','approved'),
  ('96500000-0000-0000-0000-000000000002','96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000002','2026','Plan Two','2026-01-01','2026-12-31','approved');

set local role authenticated;

-- ── Writing ──────────────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"role":"authenticated","sub":"96300000-0000-0000-0000-000000000003"}',true);
select lives_ok($$insert into shift_note_monthly_reports
  (id, agency_id, individual_id, program_id, month, narrative, signed_at, signed_by_name, created_by_name) values
  ('96600000-0000-0000-0000-000000000001','96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000001',
   '96500000-0000-0000-0000-000000000001','2026-09','First words.', now(), 'Someone Else', 'Someone Else')$$,
  'A program manager starts a summary');
select is((select signed_at from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'), null,
  'A summary cannot arrive already signed');
select is((select created_by_name from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'Program Manager One', 'The writer is the signed-in person, whatever was sent');
select throws_ok($$insert into shift_note_monthly_reports (agency_id, individual_id, month) values
  ('96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000001','2026-09')$$,
  '23505', null, 'One summary per Individual and month');
select throws_ok($$insert into shift_note_monthly_reports (agency_id, individual_id, program_id, month) values
  ('96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000001','96500000-0000-0000-0000-000000000002','2026-08')$$,
  '23514', null, 'Another person''s plan is refused');

-- ── Reading ──────────────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"role":"authenticated","sub":"96300000-0000-0000-0000-000000000001"}',true);
select is((select count(*)::int from shift_note_monthly_reports), 1, 'The person''s own house reads it');
select throws_ok($$insert into shift_note_monthly_reports (agency_id, individual_id, month) values
  ('96000000-0000-0000-0000-00000000000a','96400000-0000-0000-0000-000000000001','2026-07')$$,
  '42501', null, 'A house manager cannot write one');
update shift_note_monthly_reports set narrative = 'House manager words.';
select set_config('request.jwt.claims','{"role":"authenticated","sub":"96300000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from shift_note_monthly_reports), 0, 'Another house in the same agency reads nothing');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"96300000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from shift_note_monthly_reports), 0, 'Another agency reads nothing');

-- ── Signing ──────────────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"role":"authenticated","sub":"96300000-0000-0000-0000-000000000003"}',true);
select is((select narrative from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'First words.', 'The house manager''s edit changed nothing');
select throws_ok($$update shift_note_monthly_reports set narrative='Slipped in.', signed_at=now()
  where id='96600000-0000-0000-0000-000000000001'$$, '23514', null, 'Words cannot change in the act of signing');
select lives_ok($$update shift_note_monthly_reports set signed_at='2020-01-01', signed_by_name='Someone Else'
  where id='96600000-0000-0000-0000-000000000001'$$, 'A saved summary is signed');
select is((select signed_by_name || ' / ' || signed_by_title || ' / ' || (signed_at > now() - interval '1 hour')::text
  from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'Program Manager One / Program Manager / true', 'Who, title and when come from the database');
select throws_ok($$update shift_note_monthly_reports set narrative='Changed after signing.'
  where id='96600000-0000-0000-0000-000000000001'$$, '42501', null, 'A signed summary cannot be rewritten');
select throws_ok($$update shift_note_monthly_reports set narrative='Changed while re-opening.', signed_at=null
  where id='96600000-0000-0000-0000-000000000001'$$, '42501', null, 'Nor rewritten in the act of re-opening');
select throws_ok($$delete from shift_note_monthly_reports$$, '42501', null, 'Nobody signed in may delete one');
select throws_ok($$update shift_note_monthly_reports set month='2026-10'
  where id='96600000-0000-0000-0000-000000000001'$$, '42501', null, 'Its month cannot be changed');

-- ── Re-opening ───────────────────────────────────────────────────────────
select lives_ok($$update shift_note_monthly_reports set signed_at=null
  where id='96600000-0000-0000-0000-000000000001'$$, 'A signed summary can be re-opened');
select is((select signed_by_name from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'), '',
  'Re-opening clears the signature');
select is((select signed_versions->0->>'narrative' || ' / ' || (signed_versions->0->>'signedByName')
  from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'First words. / Program Manager One', 'The signed version is kept');
update shift_note_monthly_reports set narrative='Second words.', signed_versions='[]'
  where id='96600000-0000-0000-0000-000000000001';
select is((select narrative || ' / ' || jsonb_array_length(signed_versions)
  from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'Second words. / 1', 'It can be edited again, and the kept version cannot be wiped');

reset role;
select is((select string_agg(action, ', ' order by action) from audit_events
  where target_id='96600000-0000-0000-0000-000000000001'),
  'shift_note_report.reopened, shift_note_report.signed', 'Signing and re-opening are in the Activity log');
select is((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.shift_note_monthly_reports'::regclass),
  true, 'Row security is on and forced');
-- The signed-in user's claims are still set here, as when a manager discards a draft plan.
update shift_note_monthly_reports set signed_at=now() where id='96600000-0000-0000-0000-000000000001';
delete from public.isp_programs where id='96500000-0000-0000-0000-000000000001';
select is((select (program_id is null)::text || ' / ' || narrative || ' / ' || signed_by_name
  from shift_note_monthly_reports where id='96600000-0000-0000-0000-000000000001'),
  'true / Second words. / Program Manager One', 'Deleting the plan keeps the signed summary as it was');
select * from finish();
rollback;
