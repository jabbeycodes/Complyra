-- A medication count can be marked unknown; only a later real count clears it.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a0c25000-0000-0000-0000-000000000001','Unknown count agency','UNKCNT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b0c25000-0000-0000-0000-000000000001','a0c25000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c0c25000-0000-0000-0000-000000000001','a0c25000-0000-0000-0000-000000000001','b0c25000-0000-0000-0000-000000000001','Home A'),
 ('c0c25000-0000-0000-0000-000000000002','a0c25000-0000-0000-0000-000000000001','b0c25000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email) values
 ('d0c25000-0000-0000-0000-000000000001','unk-hm@example.invalid'),
 ('d0c25000-0000-0000-0000-000000000002','unk-dsp@example.invalid'),
 ('d0c25000-0000-0000-0000-000000000003','unk-hm-b@example.invalid');
update profiles set must_change_password=false where id::text like 'd0c25000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a0c25000-0000-0000-0000-000000000001','d0c25000-0000-0000-0000-000000000001','manager','house_manager','c0c25000-0000-0000-0000-000000000001'),
 ('a0c25000-0000-0000-0000-000000000001','d0c25000-0000-0000-0000-000000000002','dsp','dsp','c0c25000-0000-0000-0000-000000000001'),
 ('a0c25000-0000-0000-0000-000000000001','d0c25000-0000-0000-0000-000000000003','manager','house_manager','c0c25000-0000-0000-0000-000000000002');
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e0c25000-0000-0000-0000-000000000001','a0c25000-0000-0000-0000-000000000001','c0c25000-0000-0000-0000-000000000001','Person One','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a0c25000-0000-0000-0000-000000000001','d0c25000-0000-0000-0000-000000000002','e0c25000-0000-0000-0000-000000000001','c0c25000-0000-0000-0000-000000000001');
insert into medications(id,agency_id,individual_id,name,kind,pills_per_day,remaining_pills,last_delivery_on) values
 ('f0c25000-0000-0000-0000-000000000001','a0c25000-0000-0000-0000-000000000001','e0c25000-0000-0000-0000-000000000001','Sched Med','scheduled',2,30,current_date);

set local role authenticated;

-- Who may mark, and what it takes.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0c25000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select public.mark_medication_count_unknown('f0c25000-0000-0000-0000-000000000001','cannot find it')$$,
  'P0001','Medication not found or count access denied.','a DSP cannot mark a count unknown');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0c25000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select public.mark_medication_count_unknown('f0c25000-0000-0000-0000-000000000001','cannot find it')$$,
  'P0001','Medication not found or count access denied.','a manager of another home cannot either');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d0c25000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.mark_medication_count_unknown('f0c25000-0000-0000-0000-000000000001','   ')$$,
  'P0001','Say why the count is unknown.','a reason is required');
select lives_ok($$select public.mark_medication_count_unknown('f0c25000-0000-0000-0000-000000000001',' Bottle at the pharmacy ')$$,
  'the house manager marks it unknown');
select is((select count_unknown_reason from medications where id='f0c25000-0000-0000-0000-000000000001'),
  'Bottle at the pharmacy','the reason is kept');
select is((select count_unknown_by from medications where id='f0c25000-0000-0000-0000-000000000001'),
  'd0c25000-0000-0000-0000-000000000001'::uuid,'and who marked it');
select is((select count(*)::int from medication_deliveries where medication_id='f0c25000-0000-0000-0000-000000000001'), 0,
  'no count row is made up');
reset role;
select is((select detail from audit_events where target_id='f0c25000-0000-0000-0000-000000000001' and action='medication.count_unknown'),
  'Marked the count unknown: Bottle at the pharmacy','the mark is audited');
set local role authenticated;

-- A client cannot set or clear it directly.
select throws_ok($$update medications set count_unknown_at=null, count_unknown_by=null, count_unknown_reason=null
  where id='f0c25000-0000-0000-0000-000000000001'$$,'42501',null,'the mark cannot be cleared without a count');
select throws_ok($$update medications set count_unknown_at=now() + interval '1 day'
  where id='f0c25000-0000-0000-0000-000000000001'$$,'42501',null,'nor moved');
select lives_ok($$update medications set remaining_pills=30 where id='f0c25000-0000-0000-0000-000000000001'$$,
  'other medication updates still work');
select isnt((select count_unknown_at from medications where id='f0c25000-0000-0000-0000-000000000001'), null,
  'and changing the stored figure alone does not clear the mark');

-- A count taken before the mark does not answer it.
insert into medication_deliveries(agency_id,medication_id,counted_on,remaining_pills,pills_per_day,created_at) values
 ('a0c25000-0000-0000-0000-000000000001','f0c25000-0000-0000-0000-000000000001',current_date - 1,30,2,now() - interval '1 day');
select isnt((select count_unknown_at from medications where id='f0c25000-0000-0000-0000-000000000001'), null,
  'an earlier count entered late leaves it unknown');

-- A new count clears it, and missing pills still need a note.
select throws_ok($$select public.record_medication_delivery('f0c25000-0000-0000-0000-000000000001', 22, 2, current_date, null, null)$$,
  'P0001','The count differs from the expected 30 pills on hand. Add a note explaining the variance.',
  'marking unknown does not skip the variance note');
select lives_ok($$select public.record_medication_delivery('f0c25000-0000-0000-0000-000000000001', 22, 2, current_date, 30, 'pharmacy kept eight')$$,
  'a real count is recorded');
select is((select count_unknown_at::text||count_unknown_by||count_unknown_reason from medications where id='f0c25000-0000-0000-0000-000000000001'), null,
  'the count clears the mark');
select is((select remaining_pills::int from medications where id='f0c25000-0000-0000-0000-000000000001'), 22,
  'and the medication carries the new figure');

-- A controlled shift count that matches adds no supply row; it still counts.
select lives_ok($$select public.mark_medication_count_unknown('f0c25000-0000-0000-0000-000000000001','safe key missing')$$,
  'marked unknown again');
reset role;
insert into controlled_med_counts(id,agency_id,site_id,count_date,shift_block,change_at,counted_at,outgoing_user_id,outgoing_name) values
 ('90c25000-0000-0000-0000-000000000001','a0c25000-0000-0000-0000-000000000001','c0c25000-0000-0000-0000-000000000001',current_date - 1,'day',now(),now() - interval '1 day','d0c25000-0000-0000-0000-000000000002','Test DSP'),
 ('90c25000-0000-0000-0000-000000000002','a0c25000-0000-0000-0000-000000000001','c0c25000-0000-0000-0000-000000000001',current_date,'day',now(),now(),'d0c25000-0000-0000-0000-000000000002','Test DSP');
insert into controlled_med_count_lines(agency_id,count_id,site_id,individual_id,medication_id,individual_name,medication_name,expected,counted)
 select 'a0c25000-0000-0000-0000-000000000001', c.id, c.site_id,'e0c25000-0000-0000-0000-000000000001','f0c25000-0000-0000-0000-000000000001','Person One','Sched Med',22,22
 from controlled_med_counts c where c.id::text like '90c25000-%';
update controlled_med_counts set status='complete', oncoming_user_id='d0c25000-0000-0000-0000-000000000001', oncoming_name='Test HM', oncoming_signed_at=now()
 where id='90c25000-0000-0000-0000-000000000001';
select isnt((select count_unknown_at from medications where id='f0c25000-0000-0000-0000-000000000001'), null,
  'a shift count taken before the mark leaves it unknown');
update controlled_med_counts set status='complete', oncoming_user_id='d0c25000-0000-0000-0000-000000000001', oncoming_name='Test HM', oncoming_signed_at=now()
 where id='90c25000-0000-0000-0000-000000000002';
select is((select count_unknown_at from medications where id='f0c25000-0000-0000-0000-000000000001'), null,
  'a signed shift count clears it');

select ok(not has_function_privilege('anon','public.mark_medication_count_unknown(uuid,text)','execute'),
  'signed-out callers cannot run it');
select * from finish();
rollback;
