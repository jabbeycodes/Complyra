-- Editing a personal-funds entry (20261229110000): the correction and the void
-- of the original are one transaction, so an entry is never counted twice, and
-- every rule of the ledger still applies to the person making the change.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a4100000-0000-0000-0000-000000000001','Tracker agency','XEIGHT-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d4100000-0000-0000-0000-000000000001','x8-dsp@example.invalid'),
 ('d4100000-0000-0000-0000-000000000002','x8-dsp2@example.invalid'),
 ('d4100000-0000-0000-0000-000000000003','x8-hm@example.invalid'),
 ('d4100000-0000-0000-0000-000000000004','x8-auditor@example.invalid');
update profiles set must_change_password=false where id::text like 'd4100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','dsp','dsp','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000003','manager','house_manager','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000004','auditor','auditor',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','Person A','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001'),
 ('a4100000-0000-0000-0000-000000000001','d4100000-0000-0000-0000-000000000002','e4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001');
insert into personal_spending_entries(id,agency_id,site_id,individual_id,entry_date,kind,location,purpose,amount_cents,recorded_by,recorded_by_name,recorded_by_role) values
 ('f4100000-0000-0000-0000-000000000001','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',current_date,'deposit','Monthly personal funds','',10000,'d4100000-0000-0000-0000-000000000003','Staff','house_manager'),
 ('f4100000-0000-0000-0000-000000000002','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',current_date,'spend','Target','Shoes',4000,'d4100000-0000-0000-0000-000000000001','Staff','dsp'),
 ('f4100000-0000-0000-0000-000000000003','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',current_date,'spend','Store','Snacks',1000,'d4100000-0000-0000-0000-000000000003','Staff','house_manager'),
 ('f4100000-0000-0000-0000-000000000004','a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',(date_trunc('month',current_date) - interval '40 days')::date,'deposit','Family','',500,'d4100000-0000-0000-0000-000000000001','Staff','dsp');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);

select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000002','   ',current_date,'spend','Target','New shoes',4500,'',null)$$,
  'P0001', null, 'A change without a reason is refused');
select is((select count(*)::int from personal_spending_entries where replaces_entry_id='f4100000-0000-0000-0000-000000000002'),0,
  'The refused change left no second entry behind');
select is((select sum(case when kind='deposit' then amount_cents else -amount_cents end)::int from personal_spending_entries where individual_id='e4100000-0000-0000-0000-000000000001' and voided_at is null),5500,'The refused change did not move the balance');

select lives_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000002','Wrong amount',current_date,'spend','Target','New shoes',4500,'',null)$$,
  'Staff correct their own entry');
select is((select sum(case when kind='deposit' then amount_cents else -amount_cents end)::int from personal_spending_entries where individual_id='e4100000-0000-0000-0000-000000000001' and voided_at is null),5000,'Only the corrected amount counts');
select is((select void_reason from personal_spending_entries where id='f4100000-0000-0000-0000-000000000002'),'Wrong amount',
  'The original stays, voided with the reason');
select is((select voided_by::text from personal_spending_entries where id='f4100000-0000-0000-0000-000000000002'),'d4100000-0000-0000-0000-000000000001',
  'The void is stamped with the signed-in person');
select is((select amount_cents from personal_spending_entries where id='f4100000-0000-0000-0000-000000000002'),4000,
  'The original amount is kept');
select is((select o.replaced_by_entry_id from personal_spending_entries o where o.id='f4100000-0000-0000-0000-000000000002'),
  (select n.id from personal_spending_entries n where n.replaces_entry_id='f4100000-0000-0000-0000-000000000002'),
  'The two entries link to each other');
select is((select recorded_by::text from personal_spending_entries where replaces_entry_id='f4100000-0000-0000-0000-000000000002'),'d4100000-0000-0000-0000-000000000001',
  'The corrected entry is recorded by the signed-in person');

select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000002','Again',current_date,'spend','Target','New shoes',4600,'',null)$$,
  'P0001', null, 'An entry already replaced cannot be replaced again');
select throws_ok($$select public.replace_personal_spending_entry((select id from personal_spending_entries where replaces_entry_id='f4100000-0000-0000-0000-000000000002'),'Too much',current_date,'spend','Target','Shoes',999999,'',null)$$,
  'P0001', null, 'A correction may not take the balance below $0');
select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000003','Not mine',current_date,'spend','Target','New shoes',900,'',null)$$,
  'P0001', null, 'Staff cannot correct an entry someone else recorded');
select is((select count(*)::int from personal_spending_entries where replaces_entry_id='f4100000-0000-0000-0000-000000000003'),0,
  'That refusal left no second entry either');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000003','Auditor',current_date,'spend','Target','New shoes',900,'',null)$$,
  'P0002', null, 'An auditor cannot correct an entry');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000003"}',true);
select lives_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000003','Receipt checked',current_date,'spend','Target','New shoes',900,'',null)$$,
  'A house manager corrects an entry');
select is((select sum(case when kind='deposit' then amount_cents else -amount_cents end)::int from personal_spending_entries where individual_id='e4100000-0000-0000-0000-000000000001' and voided_at is null),5100,'The balance follows the correction');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into personal_spending_month_closes(agency_id,site_id,individual_id,month,closing_balance_cents,signature_text,printed_name,signed_by,individual_signoff)
 values ('a4100000-0000-0000-0000-000000000001','c4100000-0000-0000-0000-000000000001','e4100000-0000-0000-0000-000000000001',to_char(date_trunc('month',current_date) - interval '40 days','YYYY-MM'),500,'Staff','Staff','d4100000-0000-0000-0000-000000000003','individual_signed');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d4100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000004','My typo',(date_trunc('month',current_date) - interval '40 days')::date,'deposit','Family','',600,'',null)$$,
  'P0001', null, 'Staff cannot correct an entry in a signed month');

set local role anon;
select throws_ok($$select public.replace_personal_spending_entry('f4100000-0000-0000-0000-000000000003','x',current_date,'spend','Target','New shoes',1,'',null)$$,
  '42501', null, 'Signed-out callers cannot run it');

reset role;
select * from finish();
rollback;
