begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into agencies(id,name,agency_code,state_code,status) values
 ('a7000000-0000-0000-0000-000000000001','Consent test agency','CONSENT-MO','MO','active');
insert into programs(id,agency_id,name) values ('b7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','Consent test program');
insert into sites(id,agency_id,program_id,name) values
 ('c7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','b7000000-0000-0000-0000-000000000001','Home One'),
 ('c7000000-0000-0000-0000-000000000002','a7000000-0000-0000-0000-000000000001','b7000000-0000-0000-0000-000000000001','Home Two');
insert into auth.users(id,email) values
 ('d7000000-0000-0000-0000-000000000001','consent-hm@example.invalid'),
 ('d7000000-0000-0000-0000-000000000002','consent-peer@example.invalid'),
 ('d7000000-0000-0000-0000-000000000003','consent-auditor@example.invalid'),
 ('d7000000-0000-0000-0000-000000000004','consent-dsp@example.invalid'),
 ('d7000000-0000-0000-0000-000000000005','consent-hr@example.invalid');
update profiles set must_change_password=false,home_agency_id='a7000000-0000-0000-0000-000000000001' where id::text like 'd7000000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','manager','house_manager','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000002','nurse','nurse','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000003','auditor','auditor',null),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000004','dsp','dsp','c7000000-0000-0000-0000-000000000001'),
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000005','hr','hr',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e7000000-0000-0000-0000-000000000001','a7000000-0000-0000-0000-000000000001','c7000000-0000-0000-0000-000000000001','Individual One','1980-01-01'),
 ('e7000000-0000-0000-0000-000000000002','a7000000-0000-0000-0000-000000000001','c7000000-0000-0000-0000-000000000002','Individual Two','1980-01-01');
insert into staff_assignments(agency_id,user_id,individual_id,site_id) values
 ('a7000000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000004','e7000000-0000-0000-0000-000000000001','c7000000-0000-0000-0000-000000000001');
create temp table v(id uuid,token text,choices jsonb,single jsonb,paper jsonb,evidence jsonb);
grant all on v to authenticated,service_role;
insert into v(choices,single,evidence) values(
 '{"rights":"yes","information":"yes","participation":"yes","photograph":"no","medications":"yes","emergency":"yes","outings":"yes","law_enforcement":"yes","media":"group"}',
 jsonb_build_object('printedName','Jordan Lee','authority','Guardian','authorityOther','','signature','Jordan Lee','witness','Taylor Witness','signedOn',(now() at time zone 'America/Chicago')::date::text,'accepted',true),
 jsonb_build_object('name','Signed packet.pdf','mime','application/pdf','base64',encode(convert_to('%PDF-1.7 test','UTF8'),'base64')));
update v set paper=single||jsonb_build_object('sections',(select jsonb_build_object('booklet',jsonb_build_object('outcome','signed','printedName','Individual One','signature','Individual One','reviewedBy','Staff One','reason','','witness','','signedOn',d,'checked',true))
 ||(select jsonb_object_agg(k,jsonb_build_object('printedName','Jordan Lee','authority','Guardian','authorityOther','','signature','Jordan Lee','witness','Taylor Witness','signedOn',d,'checked',true)) from unnest(array['rights','information','services','media']) k)
 from (select (now() at time zone 'America/Chicago')::date::text d) x));
-- The media section has its own signer: the Individual.
update v set paper=jsonb_set(paper,'{sections,media}',paper#>'{sections,media}'||'{"printedName":"Individual One","authority":"Self"}');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
update v set id=create_consent_packet(jsonb_build_object('individualId','e7000000-0000-0000-0000-000000000001','signerName','Jordan Lee','effectiveOn',(now() at time zone 'America/Chicago')::date::text,'reviewOn',((now() at time zone 'America/Chicago')::date+365)::text,'outstandingAfterDays',7));
select generate_consent_packet(id) from v;
select is((select jsonb_array_length(snapshot->'sections') from consent_packets where id=(select id from v)),5,'New packet freezes five sections');
select throws_ok($$select file_paper_consent_packet(id,choices,single,evidence) from v$$,'P0001','Record who signed each section.','One signature cannot file a sectioned paper packet');
select throws_ok($$select file_paper_consent_packet(id,choices,paper#-'{sections,media}',evidence) from v$$,'P0001','Public media and social media: record this section''s signature.','Missing section is named');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,rights,witness}','""'),evidence) from v$$,'P0001','Rights information and grievance process: complete witness.','Missing witness is named');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,services,checked}','false'),evidence) from v$$,'P0001',null,'Unchecked section refused');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,services,signedOn}',to_jsonb(((now() at time zone 'America/Chicago')::date+1)::text)),evidence) from v$$,'P0001',null,'Future section date refused');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,services,authority}','"Neighbor"'),evidence) from v$$,'P0001',null,'Unknown authority refused');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,extra}','{}'),evidence) from v$$,'P0001','Unexpected packet section.','Unknown section refused');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,booklet,reviewedBy}','""'),evidence) from v$$,'P0001',null,'Receipt needs the reviewer');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,booklet,outcome}','"unable"'),evidence) from v$$,'P0001',null,'Unable to sign needs a reason');
select throws_ok($$select file_paper_consent_packet(id,choices,jsonb_set(paper,'{sections,booklet}',paper#>'{sections,media}'),evidence) from v$$,'P0001',null,'A decision signature cannot stand in for the receipt');
select throws_ok($$select file_paper_consent_packet(id,choices,paper||'{"printedName":"Someone Else"}',evidence) from v$$,'P0001',null,'Packet signer must be a section signer');
select throws_ok($$select file_paper_consent_packet(id,choices-'media',paper,evidence) from v$$,'P0001','Complete every packet choice.','Every answer is required');
select lives_ok($$select file_paper_consent_packet(id,choices,paper,evidence) from v$$,'Complete sectioned packet files');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is((select count(*)::int from individual_consents where packet_id=(select id from v)),9,'All nine consents recorded');
select is((select details->>'giverName' from individual_consents where packet_id=(select id from v) and type_id='media'),'Individual One','Media consent names its own section signer');
select is((select details->>'giver' from individual_consents where packet_id=(select id from v) and type_id='media'),'individual','Media consent records the Individual as giver');
select is((select details->>'giverName' from individual_consents where packet_id=(select id from v) and type_id='service'),'Jordan Lee','Service consent names the guardian');
-- A packet prepared before sections: same filing as before.
insert into consent_packets(id,agency_id,individual_id,created_by,snapshot,status,generated_at,outstanding_after_days)
 select ('f7000000-0000-0000-0000-00000000000'||n)::uuid,agency_id,'e7000000-0000-0000-0000-000000000002',created_by,case when n=1 then snapshot-'sections' else snapshot end,'generated',now(),7 from consent_packets,generate_series(1,2) n where id=(select id from v);
update individuals set site_id='c7000000-0000-0000-0000-000000000001' where id='e7000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d7000000-0000-0000-0000-000000000001"}',true);
select lives_ok($$select file_paper_consent_packet('f7000000-0000-0000-0000-000000000001',choices,single,evidence) from v$$,'Pre-section packet keeps one signature');
update v set token=send_consent_packet('f7000000-0000-0000-0000-000000000002',7);
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select throws_ok($$select complete_consent_packet_token(token,choices,paper,evidence) from v$$,'P0001','This packet takes one signature here.','Secure link cannot submit sections');
select lives_ok($$select complete_consent_packet_token(token,choices,single,evidence) from v$$,'Secure link still files with one signature');
select * from finish();
rollback;
