begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into agencies(id,name,agency_code,state_code,status) values
 ('a8100000-0000-0000-0000-000000000001','Receipt test agency','RECEIPT-MO','MO','active');
insert into programs(id,agency_id,name) values ('b8100000-0000-0000-0000-000000000001','a8100000-0000-0000-0000-000000000001','Receipt test program');
insert into sites(id,agency_id,program_id,name) values
 ('c8100000-0000-0000-0000-000000000001','a8100000-0000-0000-0000-000000000001','b8100000-0000-0000-0000-000000000001','Home One'),
 ('c8100000-0000-0000-0000-000000000002','a8100000-0000-0000-0000-000000000001','b8100000-0000-0000-0000-000000000001','Home Two');
insert into auth.users(id,email) values
 ('d8100000-0000-0000-0000-000000000001','receipt-hm@example.invalid'),
 ('d8100000-0000-0000-0000-000000000002','receipt-peer@example.invalid'),
 ('d8100000-0000-0000-0000-000000000003','receipt-auditor@example.invalid'),
 ('d8100000-0000-0000-0000-000000000004','receipt-dsp@example.invalid'),
 ('d8100000-0000-0000-0000-000000000005','receipt-hr@example.invalid'),
 ('d8100000-0000-0000-0000-000000000006','receipt-admin@example.invalid');
update profiles set must_change_password=false,home_agency_id='a8100000-0000-0000-0000-000000000001' where id::text like 'd8100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000001','manager','house_manager','c8100000-0000-0000-0000-000000000001'),
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000002','nurse','nurse','c8100000-0000-0000-0000-000000000001'),
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000003','auditor','auditor',null),
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000004','dsp','dsp','c8100000-0000-0000-0000-000000000001'),
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000005','hr','hr',null),
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000006','administrator','administrator',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e8100000-0000-0000-0000-000000000001','a8100000-0000-0000-0000-000000000001','c8100000-0000-0000-0000-000000000001','Individual One','1980-01-01'),
 ('e8100000-0000-0000-0000-000000000002','a8100000-0000-0000-0000-000000000001','c8100000-0000-0000-0000-000000000002','Individual Two','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a8100000-0000-0000-0000-000000000001','d8100000-0000-0000-0000-000000000004','e8100000-0000-0000-0000-000000000001','c8100000-0000-0000-0000-000000000001');
create temp table v(id uuid,id2 uuid,token text,choices jsonb,single jsonb,paper jsonb,evidence jsonb,receipt jsonb,receipt_unable jsonb,page jsonb);
grant all on v to authenticated,service_role;
insert into v(choices,single,evidence) values(
 '{"rights":"yes","information":"yes","participation":"yes","photograph":"no","medications":"yes","emergency":"yes","outings":"yes","law_enforcement":"yes","media":"group"}',
 jsonb_build_object('printedName','Jordan Lee','authority','Guardian','authorityOther','','signature','Jordan Lee','witness','Taylor Witness','signedOn',(now() at time zone 'America/Chicago')::date::text,'accepted',true),
 jsonb_build_object('name','Signed packet.pdf','mime','application/pdf','base64',encode(convert_to('%PDF-1.7 test','UTF8'),'base64')));
update v set paper=single||jsonb_build_object('sections',(select jsonb_build_object('booklet',jsonb_build_object('outcome','signed','printedName','Individual One','signature','Individual One','reviewedBy','Staff One','reason','','witness','','signedOn',d,'checked',true))
 ||(select jsonb_object_agg(k,jsonb_build_object('printedName','Jordan Lee','authority','Guardian','authorityOther','','signature','Jordan Lee','witness','Taylor Witness','signedOn',d,'checked',true)) from unnest(array['rights','information','services','media']) k)
 from (select (now() at time zone 'America/Chicago')::date::text d) x));
update v set receipt=(select jsonb_build_object('outcome','signed','printedName','Individual One','signature','Individual One','reviewedBy','Staff One','reason','','witness','','signedOn',d,'checked',true) from (select (now() at time zone 'America/Chicago')::date::text d) x),
 receipt_unable=(select jsonb_build_object('outcome','unable','printedName','Individual One','signature','','reviewedBy','Staff One','reason','Physical limitation','witness','Taylor Witness','signedOn',d,'checked',true) from (select (now() at time zone 'America/Chicago')::date::text d) x);
update v set page=jsonb_build_object('name','Booklet receipt.png','mime','image/png','base64',encode(decode('89504e470d0a1a0a','hex'),'base64'));
update profiles set full_name='Morgan Manager' where id='d8100000-0000-0000-0000-000000000001';
-- The secure-link route: files the packet, but the receipt stays pending.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
update v set id=create_consent_packet(jsonb_build_object('individualId','e8100000-0000-0000-0000-000000000001','signerName','Jordan Lee','effectiveOn',(now() at time zone 'America/Chicago')::date::text,'reviewOn',((now() at time zone 'America/Chicago')::date+365)::text,'outstandingAfterDays',7));
select generate_consent_packet(id) from v;
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(private.packet_rights_receipt_status(cp),'pending','Unsigned sectioned packet: receipt not yet recorded') from consent_packets cp where cp.id=(select id from v);
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page) from v$$,'42501','Packet unavailable or not yet signed.','Receipt cannot be recorded before the packet is signed');
update v set token=send_consent_packet(id,7);
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok($$select complete_consent_packet_token(token,choices,single,evidence) from v$$,'Secure link files the sectioned packet with one signature');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(private.packet_rights_receipt_status(cp),'pending','Link-filed packet: booklet receipt pending, never reads complete') from consent_packets cp where cp.id=(select id from v);
select is((select count(*)::int from individual_consents where packet_id=(select id from v)),9,'All nine decision consents recorded');
-- Only a consent manager can record the receipt.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000004"}',true);
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page) from v$$,'42501','Packet access denied.','A DSP cannot record the receipt');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000003"}',true);
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page) from v$$,'42501','Packet access denied.','An auditor cannot record the receipt');
-- The recorded receipt is held to the paper receipt section's rules.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select record_consent_packet_rights_receipt(id,jsonb_set(receipt_unable,'{reason}','""'),page) from v$$,'P0001','Rights booklet receipt: complete reason.','Unable to sign needs a reason');
select throws_ok($$select record_consent_packet_rights_receipt(id,jsonb_set(receipt,'{checked}','false'),page) from v$$,'P0001','Rights booklet receipt: check this section against the signed copy.','Unchecked receipt refused');
select throws_ok($$select record_consent_packet_rights_receipt(id,jsonb_set(receipt,'{signedOn}',to_jsonb(((now() at time zone 'America/Chicago')::date+1)::text)),page) from v$$,'P0001','Rights booklet receipt: use a valid signing date.','Future receipt date refused');
-- The signed page itself is kept, held to the paper filing's file rules.
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,null) from v$$,'P0001','Attach the signed receipt page, up to 4 MB.','A receipt without its signed page is refused');
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page||'{"name":" "}') from v$$,'P0001','Attach the signed receipt page, up to 4 MB.','An unnamed page is refused');
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page||jsonb_build_object('base64',encode(convert_to(repeat('x',4194305),'UTF8'),'base64'))) from v$$,'P0001','Attach the signed receipt page, up to 4 MB.','A page over 4 MB is refused');
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page||'{"mime":"application/pdf"}') from v$$,'P0001','Unsupported signed evidence.','A file that is not what it says is refused');
select throws_ok($$select get_consent_packet_receipt_evidence(id) from v$$,'P0001','No signed receipt page is on file.','No page before the receipt is recorded');
select lives_ok($$select record_consent_packet_rights_receipt(id,receipt_unable,page) from v$$,'Manager records the receipt after filing');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(private.packet_rights_receipt_status(cp),'recorded','Recorded receipt completes the packet') from consent_packets cp where cp.id=(select id from v);
select is((select count(*)::int from consent_packet_receipts where packet_id=(select id from v)),1,'Receipt row stored');
select is((select evidence from consent_packet_receipt_evidence where packet_id=(select id from v)),(select page from v),'The signed page is stored as filed');
select is((select recorded_by_name||' / '||evidence_name from consent_packet_receipts where packet_id=(select id from v)),'Morgan Manager / Booklet receipt.png','The receipt names who recorded it and its page');
select is((select evidence->>'name' from consent_packet_evidence where packet_id=(select id from v)),'Signed packet.pdf','The link filing''s own evidence is untouched');
select is((select actor_id from consent_packet_audit where packet_id=(select id from v) and event='rights_receipt_recorded'),'d8100000-0000-0000-0000-000000000001'::uuid,'The audit row names the manager');
select is((select count(*)::int from consent_packet_audit where packet_id=(select id from v) and event='rights_receipt_recorded'),1,'Correction is in the packet audit trail');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select record_consent_packet_rights_receipt(id,receipt,page) from v$$,'P0001','The booklet receipt is already recorded.','A second recording is refused');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select throws_ok($$update consent_packet_receipts set receipt='{}'::jsonb where packet_id=(select id from v)$$,'42501','Packet evidence and history are immutable.','Recorded receipts cannot be rewritten');
select throws_ok($$delete from consent_packet_receipts where packet_id=(select id from v)$$,'42501','Packet evidence and history are immutable.','Recorded receipts cannot be deleted');
select throws_ok($$update consent_packet_receipt_evidence set evidence='{}'::jsonb where packet_id=(select id from v)$$,'42501','Packet evidence and history are immutable.','The signed page cannot be replaced');
select throws_ok($$delete from consent_packet_receipt_evidence where packet_id=(select id from v)$$,'42501','Packet evidence and history are immutable.','The signed page cannot be deleted');
-- Receipt rows read like packet rows: oversight roles yes, DSPs no.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from consent_packet_receipts),1,'Auditor can read the recorded receipt');
select is((select get_consent_packet_receipt_evidence(id)->>'name' from v),'Booklet receipt.png','Auditor can open the signed page');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000006"}',true);
select is((select count(*)::int from consent_packets),1,'Administrator can read the packet');
select is((select count(*)::int from consent_packet_receipts),1,'Administrator can read the receipt of a packet they can read');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from consent_packet_receipts)+(select count(*)::int from consent_packet_receipt_evidence),0,'DSP cannot read packet receipts or pages');
select throws_ok($$select get_consent_packet_receipt_evidence(id) from v$$,'42501','Packet access denied.','DSP cannot open the signed page');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
-- The paper route: the receipt is inside the filing, recorded from the start.
update individuals set site_id='c8100000-0000-0000-0000-000000000001' where id='e8100000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
update v set id2=create_consent_packet(jsonb_build_object('individualId','e8100000-0000-0000-0000-000000000002','signerName','Jordan Lee','effectiveOn',(now() at time zone 'America/Chicago')::date::text,'reviewOn',((now() at time zone 'America/Chicago')::date+365)::text,'outstandingAfterDays',7));
select generate_consent_packet(id2) from v;
select lives_ok($$select file_paper_consent_packet(id2,choices,paper,evidence) from v$$,'Paper filing with every section signed');
select throws_ok($$select record_consent_packet_rights_receipt(id2,receipt,page) from v$$,'P0001','The booklet receipt is already recorded.','Paper packet takes no second receipt');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(private.packet_rights_receipt_status(cp),'recorded','Paper filing records the receipt inline') from consent_packets cp where cp.id=(select id2 from v);
-- A packet prepared before sections owes no receipt and takes none.
insert into consent_packets(id,agency_id,individual_id,created_by,snapshot,status,signed_at,filed_at,outstanding_after_days)
 select 'f8100000-0000-0000-0000-000000000001','a8100000-0000-0000-0000-000000000001','e8100000-0000-0000-0000-000000000001',created_by,snapshot-'sections','filed',now(),now(),7 from consent_packets where id=(select id from v);
select is(private.packet_rights_receipt_status(cp),'not_required','Pre-section packet owes no receipt') from consent_packets cp where cp.id='f8100000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d8100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$select record_consent_packet_rights_receipt('f8100000-0000-0000-0000-000000000001',receipt,page) from v$$,'P0001','This packet has no booklet receipt to record.','Legacy packet takes no receipt');
reset role;
select is((select count(*)::int from pg_class where oid in ('public.consent_packet_receipts'::regclass,'public.consent_packet_receipt_evidence'::regclass) and relrowsecurity and relforcerowsecurity),2,'Receipt and page RLS enabled and forced');
select ok(not has_table_privilege('authenticated','public.consent_packet_receipts','INSERT') and not has_table_privilege('authenticated','public.consent_packet_receipt_evidence','INSERT'),'No direct receipt or page writes');
select ok(has_table_privilege('authenticated','public.consent_packet_receipts','SELECT'),'Receipt reads granted to signed-in roles');
-- The table carries main's catalog-wide guards whichever order the files ran in.
select is((select count(*)::int from pg_policies where schemaname='public' and tablename in ('consent_packet_receipts','consent_packet_receipt_evidence') and policyname='viewer_account_guard' and permissive='RESTRICTIVE'),2,'Family viewer guard is on both receipt tables');
select is((select count(*)::int from pg_trigger where tgrelid in ('public.consent_packet_receipts'::regclass,'public.consent_packet_receipt_evidence'::regclass) and tgname='zz_discharged_read_only' and tgfoid='private.guard_discharged_care_write()'::regprocedure),2,'Discharged-person guard is on both receipt tables');
select is((select count(*)::int from pg_policies where schemaname='public' and tablename in ('consent_packet_receipts','consent_packet_receipt_evidence') and permissive='PERMISSIVE' and cmd='SELECT'),2,'One read policy each and no write policy');
select * from finish();
rollback;
