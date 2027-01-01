begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- F-541-2 (20261223020000): Staff readiness and the PCSP signature sheet take
-- their staff from one rule. Parity with src/data/planStaff.test.ts.
insert into agencies (id, name, agency_code, state_code, status) values
 ('a5410000-0000-0000-0000-000000000001','F541 agency','F541A-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b5410000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c5410000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','b5410000-0000-0000-0000-000000000001','Home A'),
 ('c5410000-0000-0000-0000-000000000002','a5410000-0000-0000-0000-000000000001','b5410000-0000-0000-0000-000000000001','Home B');
insert into auth.users(id,email)
select ('d5410000-0000-0000-0000-0000000000' || n)::uuid, 'f541-' || n || '@example.invalid'
from unnest(array['01','02','03','04','05','06','07','08']) n;
update profiles p set must_change_password=false, home_agency_id='a5410000-0000-0000-0000-000000000001', full_name=v.name
from (values ('01','Program manager'),('02','Home only'),('03','House only'),('04','Person only nurse'),
             ('05','Home and house manager'),('06','Other house'),('07','Expired'),('08','Account off')) v(n,name)
where p.id = ('d5410000-0000-0000-0000-0000000000' || v.n)::uuid;
insert into memberships(agency_id,user_id,role,role_key,site_id,expires_on)
select 'a5410000-0000-0000-0000-000000000001', ('d5410000-0000-0000-0000-0000000000' || n)::uuid, r::app_role, k,
       case s when 'A' then 'c5410000-0000-0000-0000-000000000001'::uuid when 'B' then 'c5410000-0000-0000-0000-000000000002'::uuid end,
       e::date
from (values ('01','manager','program_manager',null,null),
             ('02','dsp','dsp','A',null),
             ('03','dsp','dsp','B',null),
             ('04','nurse','nurse','B',null),
             ('05','manager','house_manager','A',null),
             ('06','dsp','dsp','B',null),
             ('07','dsp','dsp','A','2020-01-01'),
             ('08','dsp','dsp','A',null)) v(n,r,k,s,e);
update profiles set active=false where id='d5410000-0000-0000-0000-000000000008';
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e5410000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','c5410000-0000-0000-0000-000000000001','Person A','1980-01-01');
-- Some triggers give a new member their house; the cases below are set by hand.
delete from staff_assignments where agency_id='a5410000-0000-0000-0000-000000000001';
insert into staff_assignments(agency_id,user_id,individual_id,site_id,starts_on,ends_on) values
 ('a5410000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000003',null,'c5410000-0000-0000-0000-000000000001','2026-01-01',null),
 ('a5410000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000004','e5410000-0000-0000-0000-000000000001',null,'2026-01-01',null),
 ('a5410000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000005',null,'c5410000-0000-0000-0000-000000000001','2026-01-01',null);
-- An ended and a future assignment count nowhere. A new row cannot carry
-- those dates (D68), so they are set on it afterwards, as old data has them.
insert into staff_assignments(agency_id,user_id,individual_id,site_id,starts_on) values
 ('a5410000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000006',null,'c5410000-0000-0000-0000-000000000001','2026-01-01'),
 ('a5410000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000006','e5410000-0000-0000-0000-000000000001',null,'2026-01-01');
update staff_assignments set ends_on='2026-02-01'
 where user_id='d5410000-0000-0000-0000-000000000006' and individual_id is null;
update staff_assignments set starts_on='2999-01-01'
 where user_id='d5410000-0000-0000-0000-000000000006' and individual_id is not null;

insert into documents(id,agency_id,individual_id,title,kind) values
 ('f5410000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','e5410000-0000-0000-0000-000000000001','Plan','pcsp');
insert into document_versions(id,agency_id,document_id,version_label,status,page_count,effective_on) values
 ('f5413000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','f5410000-0000-0000-0000-000000000001','v1','active',2,'2026-12-01');
insert into acknowledgment_packets(id,agency_id,individual_id,document_version_id,what_acknowledging,starts_on,status) values
 ('f5411000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','e5410000-0000-0000-0000-000000000001','f5413000-0000-0000-0000-000000000001','PCSP','2026-12-01','open');
insert into isp_programs(id,agency_id,individual_id,name,plan_year,effective_on,expires_on,status,approved_at) values
 ('f5412000-0000-0000-0000-000000000001','a5410000-0000-0000-0000-000000000001','e5410000-0000-0000-0000-000000000001','ISP data','2026','2026-01-01','2026-12-31','approved',now());

create function pg_temp.sheet() returns text[] language sql security definer as
 $$ select coalesce(array_agg(staff_name order by staff_name),'{}') from public.acknowledgment_rows where packet_id='f5411000-0000-0000-0000-000000000001' $$;
create function pg_temp.readiness() returns text[] language sql as
 $$ select coalesce(array_agg(s->>'name' order by s->>'name'),'{}') from jsonb_array_elements(public.isp_configuration_readiness('f5412000-0000-0000-0000-000000000001')->'staff') s $$;

-- The hosted mismatch: the sheet stored before the staff were on it.
delete from acknowledgment_rows where packet_id='f5411000-0000-0000-0000-000000000001';
insert into acknowledgment_rows(agency_id,packet_id,user_id,staff_name) values
 ('a5410000-0000-0000-0000-000000000001','f5411000-0000-0000-0000-000000000001','d5410000-0000-0000-0000-000000000003','House only');

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5410000-0000-0000-0000-000000000001"}',true);
select is(pg_temp.readiness(), array['Home and house manager','Home only','House only','Person only nurse'],
  'Readiness counts home, house and person staff, and nobody expired, off or elsewhere');
select is(pg_temp.sheet(), array['House only'], 'An open sheet is not changed by reading readiness');
select lives_ok($$select sync_packet_roster('f5411000-0000-0000-0000-000000000001')$$, 'The manager updates the staff list');
select ok(pg_temp.sheet() @> pg_temp.readiness(), 'Everyone readiness counts is on the sheet');
select ok(pg_temp.sheet() @> array['Home only'], 'including staff who only have this as their home house');
select is(pg_temp.sheet(), array['Home and house manager','Home only','House only','Person only nurse','Program manager'],
  'The sheet adds only the manager who signs it');
select is(cardinality(pg_temp.readiness()), 4, 'Readiness still counts the same staff');
select lives_ok($$select sync_packet_roster('f5411000-0000-0000-0000-000000000001')$$, 'Updating twice is safe');
select is(cardinality(pg_temp.sheet()), 5, 'and adds nobody twice');

-- The rule itself is internal.
select throws_ok($$select * from private.plan_confirming_staff('a5410000-0000-0000-0000-000000000001','e5410000-0000-0000-0000-000000000001')$$,
  '42501', null, 'Signed-in people cannot call the rule directly');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d5410000-0000-0000-0000-000000000006"}',true);
select throws_ok($$select isp_configuration_readiness('f5412000-0000-0000-0000-000000000001')$$, 'P0001', null, 'Staff of another house cannot read readiness');
reset role;
select ok(not has_function_privilege('anon','public.isp_configuration_readiness(uuid)','execute'), 'Nobody signed out can read readiness');
select ok(not has_function_privilege('anon','private.plan_confirming_staff(uuid,uuid)','execute'), 'or the rule');
select ok(not has_function_privilege('authenticated','private.fill_packet_roster(uuid)','execute'), 'The sheet filler stays internal');
select * from finish();
rollback;
