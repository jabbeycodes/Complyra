begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(72);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Controlled medication count at every shift change: the outgoing and the
-- oncoming staff member each sign, the server works out the expected figure,
-- and a difference is explained, flagged and sent to the manager and RN.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a9300000-0000-0000-0000-000000000001','Count agency A','CNTA-MO','MO','active'),
 ('a9300000-0000-0000-0000-000000000002','Count agency B','CNTB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b9300000-0000-0000-0000-000000000001','a9300000-0000-0000-0000-000000000001','Program A'),
 ('b9300000-0000-0000-0000-000000000002','a9300000-0000-0000-0000-000000000002','Program B');
insert into sites(id,agency_id,program_id,name) values
 ('c9300000-0000-0000-0000-000000000001','a9300000-0000-0000-0000-000000000001','b9300000-0000-0000-0000-000000000001','Home A'),
 ('c9300000-0000-0000-0000-000000000003','a9300000-0000-0000-0000-000000000001','b9300000-0000-0000-0000-000000000001','Home C'),
 ('c9300000-0000-0000-0000-000000000002','a9300000-0000-0000-0000-000000000002','b9300000-0000-0000-0000-000000000002','Home B');
insert into auth.users(id,email) values
 ('d9300000-0000-0000-0000-000000000001','cnt-out@example.invalid'),
 ('d9300000-0000-0000-0000-000000000002','cnt-in@example.invalid'),
 ('d9300000-0000-0000-0000-000000000003','cnt-hm@example.invalid'),
 ('d9300000-0000-0000-0000-000000000004','cnt-rn@example.invalid'),
 ('d9300000-0000-0000-0000-000000000005','cnt-other-home@example.invalid'),
 ('d9300000-0000-0000-0000-000000000006','cnt-agency-b@example.invalid'),
 ('d9300000-0000-0000-0000-000000000007','cnt-hr@example.invalid');
update profiles set must_change_password=false, home_agency_id='a9300000-0000-0000-0000-000000000001' where id::text like 'd9300000-%';
update profiles set home_agency_id='a9300000-0000-0000-0000-000000000002' where id='d9300000-0000-0000-0000-000000000006';
update profiles set full_name='Outgoing Staff' where id='d9300000-0000-0000-0000-000000000001';
update profiles set full_name='Oncoming Staff' where id='d9300000-0000-0000-0000-000000000002';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000001','dsp','dsp','c9300000-0000-0000-0000-000000000001'),
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000002','dsp','dsp','c9300000-0000-0000-0000-000000000001'),
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000003','manager','house_manager','c9300000-0000-0000-0000-000000000001'),
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000004','dsp','nurse','c9300000-0000-0000-0000-000000000001'),
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000005','dsp','dsp','c9300000-0000-0000-0000-000000000003'),
 ('a9300000-0000-0000-0000-000000000002','d9300000-0000-0000-0000-000000000006','administrator','administrator',null),
 ('a9300000-0000-0000-0000-000000000001','d9300000-0000-0000-0000-000000000007','administrator','hr',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9300000-0000-0000-0000-000000000001','a9300000-0000-0000-0000-000000000001','c9300000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into medications(id,agency_id,individual_id,name,strength,kind,pills_per_day,remaining_pills,last_delivery_on,controlled) values
 ('f9300000-0000-0000-0000-000000000001','a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','Clonazepam','0.5 mg','scheduled',1,20,current_date-5,true),
 ('f9300000-0000-0000-0000-000000000002','a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','Lorazepam','1 mg','prn',0,10,current_date-5,true),
 ('f9300000-0000-0000-0000-000000000003','a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','Vitamin D','1000 IU','scheduled',1,30,current_date-5,false);
insert into medication_deliveries(agency_id,medication_id,counted_on,remaining_pills,pills_per_day,recorded_by,created_at) values
 ('a9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000001',current_date-5,20,1,'d9300000-0000-0000-0000-000000000003',now()-interval '5 days'),
 ('a9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000002',current_date-5,10,0,'d9300000-0000-0000-0000-000000000003',now()-interval '5 days');
insert into med_inventory(agency_id,individual_id,medication_id,dose_times) values
 ('a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000001','{08:00}');
-- Two doses charted Given since the count: 18 expected.
insert into med_dose_marks(agency_id,individual_id,medication_id,dose_date,dose_time,status,marked_by,marked_by_name) values
 ('a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000001',current_date-3,'08:00','given','d9300000-0000-0000-0000-000000000001','Outgoing Staff'),
 ('a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000001',current_date-2,'08:00','given','d9300000-0000-0000-0000-000000000001','Outgoing Staff');

create function pg_temp.act(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role','authenticated','sub',p)::text, true) $$;
create function pg_temp.status(p text default 'c9300000-0000-0000-0000-000000000001') returns jsonb language sql as $$
  select public.controlled_med_count_status(p::uuid) $$;
create function pg_temp.lines(p_clon numeric, p_lor numeric, p_note text default null) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('medicationId','f9300000-0000-0000-0000-000000000001','counted',p_clon,'explanation',p_note),
    jsonb_build_object('medicationId','f9300000-0000-0000-0000-000000000002','counted',p_lor,'explanation',null)) $$;
create function pg_temp.submit(p_lines jsonb) returns uuid language sql as $$
  select public.submit_controlled_med_count('c9300000-0000-0000-0000-000000000001',
    (pg_temp.status()->'slot'->>'countDate')::date, pg_temp.status()->'slot'->>'shiftBlock', p_lines) $$;
create function pg_temp.count_id() returns uuid language sql security definer set search_path=public as $$
  select id from controlled_med_counts where status <> 'replaced' order by created_at desc, counted_at desc limit 1 $$;
-- The expected figure, read past the page: the page itself never carries it.
create function pg_temp.expected(p_name text) returns numeric language sql security definer set search_path=public as $$
  select private.expected_med_count(id) from medications where name=p_name and id::text like 'f9300000-%' $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
-- ---------------- what is due ----------------
select pg_temp.act('d9300000-0000-0000-0000-000000000001');
select ok(pg_temp.status()->'slot'->>'shiftBlock' in ('day','evening','overnight'), 'a count is due for the current shift change');
select is(jsonb_array_length(pg_temp.status()->'medications'), 2, 'only controlled medications are on the count');
select is(pg_temp.expected('Clonazepam'), 18::numeric, 'expected is the last count minus doses charted Given');
select is(pg_temp.status()->'count', 'null'::jsonb, 'nothing is counted yet');
select ok(pg_temp.status()::text not like '%expected%', 'the expected figure is not sent before the count is signed');

-- ---------------- signing needs a fresh password ----------------
select throws_ok($$select pg_temp.submit(pg_temp.lines(18,10))$$, 'P0001', 'Enter your password to sign this count.', 'no signature without a password check');
reset role;
insert into signature_reauth(user_id, reauth_at) values ('d9300000-0000-0000-0000-000000000001', now()-interval '6 minutes');
set local role authenticated;
select throws_ok($$select pg_temp.submit(pg_temp.lines(18,10))$$, 'P0001', 'Enter your password to sign this count.', 'a password check older than five minutes does not count');
reset role;
update signature_reauth set reauth_at=now() where user_id='d9300000-0000-0000-0000-000000000001';
insert into signature_reauth(user_id, reauth_at) select id, now() from auth.users where id::text like 'd9300000-%' on conflict (user_id) do nothing;
set local role authenticated;

-- ---------------- refusals ----------------
select throws_ok($$select pg_temp.submit(pg_temp.lines(18,10) - 1)$$, 'P0001', 'Count every controlled medication on the list before signing.', 'a medication cannot be left out');
select throws_ok($$select pg_temp.submit(pg_temp.lines(-1,10))$$, 'P0001', 'Enter a valid count for Clonazepam.', 'a negative count is refused');
select throws_ok($$select pg_temp.submit(pg_temp.lines(null,10,'a reason does not stand in for a count'))$$, 'P0001', 'Enter a valid count for Clonazepam.', 'an empty count is refused');
select throws_ok($$select pg_temp.submit(jsonb_set(pg_temp.lines(18,10), '{0,counted}', '""'))$$, 'P0001', 'Enter a valid count for Clonazepam.', 'blank text is not a count');
select throws_ok($$select pg_temp.submit(pg_temp.lines(100001,10))$$, 'P0001', 'Enter a valid count for Clonazepam.', 'an impossible count is refused');
select is((select count(*) from controlled_med_counts), 0::bigint, 'a refused count signs nothing');
select throws_ok($$select pg_temp.submit(pg_temp.lines(17,10))$$, 'P0001', 'The count does not match the records: Clonazepam. Count again. If it is still off, write what you know.', 'a difference needs an explanation, and the refusal does not give the figure');
select throws_ok($$select pg_temp.submit(pg_temp.lines(17,9))$$, 'P0001', 'The count does not match the records: Clonazepam, Lorazepam. Count again. If it is still off, write what you know.', 'every medication that is off is named at once');
select throws_ok($$select public.submit_controlled_med_count('c9300000-0000-0000-0000-000000000001', current_date-3, 'day', pg_temp.lines(18,10))$$, 'P0001', 'This shift''s count has closed. Reload to see the count that is due now.', 'an earlier shift cannot be filled in later');
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select throws_ok($$select pg_temp.status()$$, '42501', null, 'staff at another home cannot open this home''s count');
select pg_temp.act('d9300000-0000-0000-0000-000000000007');
select throws_ok($$select pg_temp.status()$$, '42501', null, 'HR has no medication access');
select pg_temp.act('d9300000-0000-0000-0000-000000000006');
select throws_ok($$select pg_temp.status()$$, '42501', null, 'another agency''s administrator cannot open it');
select throws_ok($$select public.submit_controlled_med_count('c9300000-0000-0000-0000-000000000001', current_date, 'day', '[]')$$, '42501', null, 'another agency''s administrator cannot sign it');

-- ---------------- a count that matches ----------------
select pg_temp.act('d9300000-0000-0000-0000-000000000001');
select lives_ok($$select pg_temp.submit(pg_temp.lines(18,10))$$, 'the outgoing staff member signs a matching count');
select is(pg_temp.status()->'count'->>'status', 'awaiting_second', 'one signature is not a finished count');
select throws_ok($$select public.sign_controlled_med_count(pg_temp.count_id())$$, 'P0001', 'A second person has to sign. You already signed this count.', 'nobody verifies their own count');
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select throws_ok($$select public.sign_controlled_med_count(pg_temp.count_id())$$, '42501', null, 'staff at another home cannot be the second signer');
select pg_temp.act('d9300000-0000-0000-0000-000000000006');
select throws_ok($$select public.sign_controlled_med_count(pg_temp.count_id())$$, '42501', null, 'another agency cannot be the second signer');
select is((select count(*)::int from controlled_med_counts), 0, 'another agency reads no counts');
select is((select count(*)::int from controlled_med_count_lines), 0, 'another agency reads no count lines');
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select is((select count(*)::int from controlled_med_counts), 0, 'another home reads no counts');

-- ---------------- recount with a difference ----------------
select pg_temp.act('d9300000-0000-0000-0000-000000000001');
select lives_ok($$select pg_temp.submit(pg_temp.lines(17,10,'One tablet not in the bottle'))$$, 'a recount replaces the unsigned count');
reset role;
select is((select count(*)::int from controlled_med_counts where status='replaced'), 1, 'the replaced count is kept');
select is((select string_agg(distinct user_id::text, ',' order by user_id::text) from notifications where type='med.count_discrepancy'),
  'd9300000-0000-0000-0000-000000000003,d9300000-0000-0000-0000-000000000004', 'the house manager and the RN are told as soon as it is found');
select is((select body from notifications where type='med.count_discrepancy' limit 1),
  'Home A: Person One, Clonazepam 0.5 mg. 18 expected, 17 counted. Outgoing Staff wrote: One tablet not in the bottle', 'the notice says what is off and why');
set local role authenticated;
select is(jsonb_array_length(pg_temp.status()->'openDiscrepancies'), 1, 'the home is flagged');
select pg_temp.act('d9300000-0000-0000-0000-000000000002');
select lives_ok($$select public.sign_controlled_med_count(pg_temp.count_id())$$, 'the oncoming staff member signs');
select is(pg_temp.status()->'count'->>'status', 'complete', 'two different signatures finish the count');
select is(pg_temp.status()->'count'->>'oncomingName', 'Oncoming Staff', 'the second signature carries the signer''s own name');
select throws_ok($$select pg_temp.submit(pg_temp.lines(18,10))$$, 'P0001', 'This shift''s count is already signed by two people.', 'a finished count cannot be replaced');
select is(jsonb_array_length(pg_temp.status()->'openDiscrepancies'), 1, 'signing does not clear the flag');
select is(pg_temp.expected('Clonazepam'), 17::numeric, 'the next shift starts from what was in the bottle');
reset role;
select is((select expected_pills::text||'/'||remaining_pills||'/'||variance_reason from medication_deliveries where medication_id='f9300000-0000-0000-0000-000000000001' order by created_at desc limit 1), '18/17/One tablet not in the bottle', 'supply history shows the difference');
select is((select count(*)::int from medication_deliveries where medication_id='f9300000-0000-0000-0000-000000000002'), 1, 'a matching count adds nothing to supply history');
select is((select string_agg(action, ',' order by action) from (select distinct action from audit_events where action like 'controlled_count.%') a),
  'controlled_count.discrepancy,controlled_count.replaced,controlled_count.second_signed,controlled_count.signed', 'every step is in the activity log');
select is((select count(*)::int from signature_audit_log where document_type='controlled_med_count' and action='sign_applied'), 3, 'each signature is in the signature log');

-- ---------------- no other way to write ----------------
set local role authenticated;
select throws_ok($$insert into controlled_med_counts(agency_id,site_id,count_date,shift_block,change_at,outgoing_user_id,outgoing_name) values ('a9300000-0000-0000-0000-000000000001','c9300000-0000-0000-0000-000000000001',current_date,'day',now(),'d9300000-0000-0000-0000-000000000002','x')$$, '42501', null, 'counts cannot be written directly');
select throws_ok($$update controlled_med_count_lines set resolved_at=now()$$, '42501', null, 'a flag cannot be cleared directly');
select throws_ok($$delete from controlled_med_counts$$, '42501', null, 'counts cannot be deleted');

-- ---------------- resolving ----------------
create function pg_temp.line() returns uuid language sql as $$ select id from controlled_med_count_lines where is_discrepancy and resolved_at is null and superseded_at is null limit 1 $$;
select throws_ok($$select public.resolve_controlled_med_discrepancy(pg_temp.line(), 'fine')$$, '42501', null, 'a DSP cannot close a discrepancy');
select pg_temp.act('d9300000-0000-0000-0000-000000000004');
select throws_ok($$select public.resolve_controlled_med_discrepancy(pg_temp.line(), '  ')$$, 'P0001', 'Write what you found.', 'closing needs a finding');
select throws_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000001', false, 'typo')$$, 'P0001', 'Close the open count discrepancy first.', 'a flagged medication cannot be taken off the count');
select lives_ok($$select public.resolve_controlled_med_discrepancy(pg_temp.line(), 'Dose dropped and destroyed, form on file')$$, 'the RN closes it with a finding');
select is(jsonb_array_length(pg_temp.status()->'openDiscrepancies'), 0, 'the home is no longer flagged');

-- ---------------- marking a medication controlled ----------------
select pg_temp.act('d9300000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000003', true, null)$$, '42501', null, 'a DSP cannot change which medications are controlled');
update medications set controlled=false where id='f9300000-0000-0000-0000-000000000001';
select is((select controlled from medications where id='f9300000-0000-0000-0000-000000000001'), true, 'nor by writing the medication row');
select pg_temp.act('d9300000-0000-0000-0000-000000000003');
select throws_ok($$update medications set controlled=false where id='f9300000-0000-0000-0000-000000000001'$$, '42501', null, 'a house manager cannot take one off by writing the row either');
select lives_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000003', true, null)$$, 'a house manager marks one controlled');
select throws_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000003', false, 'x')$$, '42501', null, 'taking one off needs an RN, program manager or administrator');
select pg_temp.act('d9300000-0000-0000-0000-000000000004');
select throws_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000003', false, null)$$, 'P0001', 'Say why this medication no longer needs a count.', 'and a reason');
select lives_ok($$select public.set_medication_controlled('f9300000-0000-0000-0000-000000000003', false, 'Not a scheduled drug')$$, 'the RN takes it off with a reason');

-- ---------------- missed counts and same-day PRN doses ----------------
reset role;
alter table medications disable trigger medications_controlled_guard;
update medications set controlled_since=now()-interval '3 days' where controlled;
alter table medications enable trigger medications_controlled_guard;
-- A PRN dose logged before today's count is already out of the bottle.
insert into prn_dose_logs(agency_id,medication_id,logged_on,logged_at,pills_used,remaining_after,logged_by) values
 ('a9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000002',(now() at time zone 'America/Chicago')::date,now()-interval '2 minutes',1,9,'x');
insert into medication_deliveries(agency_id,medication_id,counted_on,remaining_pills,pills_per_day,created_at) values
 ('a9300000-0000-0000-0000-000000000001','f9300000-0000-0000-0000-000000000002',(now() at time zone 'UTC')::date,9,0,now()-interval '1 minute');
set local role authenticated;
select ok(jsonb_array_length(pg_temp.status()->'missed') between 7 and 9, 'every earlier shift with no finished count is listed as missed');
select is(pg_temp.expected('Lorazepam'), 9::numeric, 'a PRN dose taken before the count is not taken off twice');

-- ---------------- a home with no controlled medications ----------------
-- Home C has one person whose only medication is not controlled.
reset role;
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9300000-0000-0000-0000-000000000002','a9300000-0000-0000-0000-000000000001','c9300000-0000-0000-0000-000000000003','Person Two','1981-01-01');
insert into medications(id,agency_id,individual_id,name,strength,kind,pills_per_day,remaining_pills,last_delivery_on,controlled) values
 ('f9300000-0000-0000-0000-000000000004','a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000002','Metformin','500 mg','scheduled',2,30,current_date-5,false);
create function pg_temp.home_c() returns jsonb language sql as $$ select pg_temp.status('c9300000-0000-0000-0000-000000000003') $$;
grant execute on all functions in schema pg_temp to authenticated;
set local role authenticated;
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select is(pg_temp.home_c()->'medications', '[]'::jsonb, 'a home with no controlled medications has nothing to count');
select is(pg_temp.home_c()->'missed', '[]'::jsonb, 'and has missed no counts');
select throws_ok($$select public.submit_controlled_med_count('c9300000-0000-0000-0000-000000000003',
  (pg_temp.home_c()->'slot'->>'countDate')::date, pg_temp.home_c()->'slot'->>'shiftBlock', '[]')$$,
  'P0001', 'This home has no controlled medications to count.', 'and is not asked for a signature');

-- Counts are owed by the home the person lives in, from the day they arrive.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update individuals set site_id='c9300000-0000-0000-0000-000000000003' where id='e9300000-0000-0000-0000-000000000001';
insert into individual_transfers(id,agency_id,individual_id,from_site_id,to_site_id,reason,created_at) values
 ('ab930000-0000-0000-0000-000000000001','a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','c9300000-0000-0000-0000-000000000001','c9300000-0000-0000-0000-000000000003','Moved closer to family',now());
set local role authenticated;
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select is(jsonb_array_length(pg_temp.home_c()->'medications'), 2, 'a person who moves in brings their controlled medications to the count');
select is(pg_temp.home_c()->'missed', '[]'::jsonb, 'the new home did not miss counts from before the move');
select pg_temp.act('d9300000-0000-0000-0000-000000000001');
select is(pg_temp.status()->'missed', '[]'::jsonb, 'the home they left, with none remaining, owes nothing');
reset role;
update individual_transfers set created_at=now()-interval '2 days' where id='ab930000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.act('d9300000-0000-0000-0000-000000000005');
select ok(jsonb_array_length(pg_temp.home_c()->'missed') between 4 and 6, 'counts skipped since the move are missed');
reset role;
insert into individual_discharges(agency_id,individual_id,kind,site_id,created_at) values
 ('a9300000-0000-0000-0000-000000000001','e9300000-0000-0000-0000-000000000001','readmitted','c9300000-0000-0000-0000-000000000003',now());
set local role authenticated;
select is(pg_temp.home_c()->'missed', '[]'::jsonb, 'nor from while the person was discharged');

-- ---------------- the notice opens the home it is about ----------------
reset role;
select is((select distinct deep_link from notifications where type='med.count_discrepancy'),
  '/controlled-counts/c9300000-0000-0000-0000-000000000001', 'the notice names the home');

-- ---------------- activating an order leaves the flag alone ----------------
-- The same columns HostedApi.activateMedicationOrder writes, by an RN.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update individuals set site_id='c9300000-0000-0000-0000-000000000001' where id='e9300000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.act('d9300000-0000-0000-0000-000000000004');
select lives_ok($$update medications set name='Clonazepam', strength='1 mg', kind='scheduled', pills_per_day=2, source_order_id=null where id='f9300000-0000-0000-0000-000000000001'$$, 'an RN re-activates an order on a controlled medication');
select is((select strength||'/'||controlled from medications where id='f9300000-0000-0000-0000-000000000001'), '1 mg/true', 'it takes the new strength and stays controlled');

-- ---------------- this migration keeps the rows already on the list ----------------
reset role;
select is((select string_agg(table_name||':'||mode, ',' order by table_name) from private.discharge_write_guard_exemptions() where table_name in ('ownership_assignments','controlled_med_count_lines')),
  'controlled_med_count_lines:insert_only,ownership_assignments:exempt', 'the discharge guard list carries both rows');
select * from finish();
rollback;
