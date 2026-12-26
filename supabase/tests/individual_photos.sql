-- individual_photos.sql — profile photos: who may add, see and remove them.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(35);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
-- Newer storage builds refuse direct SQL deletes from storage.objects unless
-- this setting is on; the RLS policy under test still decides every row.
select set_config('storage.allow_delete_query', 'true', true);
insert into agencies(id,name,agency_code,state_code,status) values
 ('a9100000-0000-0000-0000-000000000001','Photo agency','PHOTO-MO','MO','active'),
 ('a9100000-0000-0000-0000-000000000002','Other agency','PHOTOB-MO','MO','active');
insert into programs(id,agency_id,name) values ('b9100000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c9100000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','b9100000-0000-0000-0000-000000000001','Home One'),
 ('c9100000-0000-0000-0000-000000000002','a9100000-0000-0000-0000-000000000001','b9100000-0000-0000-0000-000000000001','Home Two');
insert into auth.users(id,email) values
 ('d9100000-0000-0000-0000-000000000001','photo-hm@example.invalid'),
 ('d9100000-0000-0000-0000-000000000002','photo-dsp@example.invalid'),
 ('d9100000-0000-0000-0000-000000000003','photo-admin@example.invalid'),
 ('d9100000-0000-0000-0000-000000000004','photo-other@example.invalid'),
 ('d9100000-0000-0000-0000-000000000005','photo-hr@example.invalid');
update profiles set must_change_password=false, full_name='Photo tester' where id::text like 'd9100000-%';
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000001','manager','house_manager','c9100000-0000-0000-0000-000000000001'),
 ('a9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000002','dsp','dsp','c9100000-0000-0000-0000-000000000001'),
 ('a9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000003','administrator','administrator',null),
 ('a9100000-0000-0000-0000-000000000002','d9100000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000005','hr','hr',null);
insert into individuals(id,agency_id,site_id,full_name,date_of_birth) values
 ('e9100000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','c9100000-0000-0000-0000-000000000001','Individual One','1980-01-01'),
 ('e9100000-0000-0000-0000-000000000002','a9100000-0000-0000-0000-000000000001','c9100000-0000-0000-0000-000000000002','Individual Two','1981-01-01');
insert into staff_assignments(agency_id,user_id,site_id) values
 ('a9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000002','c9100000-0000-0000-0000-000000000001');

-- House manager: own home only.
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000001"}',true);
select lives_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000001.jpg')$$,'A house manager uploads a photo at their home');
select throws_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000002/f9100000-0000-0000-0000-000000000009.jpg')$$,'42501',null,'Not at another home');
select throws_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','not-an-id/photo.jpg')$$,'42501',null,'A path that is not an Individual is refused');
select throws_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000008','e9100000-0000-0000-0000-000000000001','2026-01-01')$$,null,'The photo did not finish uploading. Try again.','A record needs its uploaded file');
select throws_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000001','e9100000-0000-0000-0000-000000000001',current_date + 3)$$,null,'The photo date cannot be in the future.','A future photo date is refused');
select lives_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000001','e9100000-0000-0000-0000-000000000001','2026-01-01')$$,'The photo becomes current (reminder mode, no consent yet)');
select throws_ok($$insert into individual_photos(id,agency_id,individual_id,storage_path,taken_on) values(gen_random_uuid(),'a9100000-0000-0000-0000-000000000001','e9100000-0000-0000-0000-000000000001','x','2026-01-01')$$,'42501',null,'Rows are written only by the functions');
insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000002.jpg');
select lives_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000002','e9100000-0000-0000-0000-000000000001','2026-02-01')$$,'A newer photo replaces it');
select is((select count(*)::int from individual_photos where ended_at is null),1,'Only one photo is current');
select is((select end_reason from individual_photos where id='f9100000-0000-0000-0000-000000000001'),'Replaced by a newer photo','The earlier photo keeps its record');
select is((select count(*)::int from storage.objects where bucket_id='individual-photos'),1,'A replaced file is no longer readable by the manager');
select throws_ok($$select remove_individual_photo('f9100000-0000-0000-0000-000000000002',' ')$$,null,'Say why the photo is being removed.','Removal needs a reason');

-- DSP sees, cannot change (default setting).
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos'),1,'A DSP at the home sees the current photo');
select throws_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000002','e9100000-0000-0000-0000-000000000001','2026-01-01')$$,'42501',null,'A DSP cannot change it by default');
select throws_ok($$select remove_individual_photo('f9100000-0000-0000-0000-000000000002','x')$$,'42501',null,'Nor remove it');

-- Another agency and HR see nothing.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000004"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos') + (select count(*)::int from individual_photos),0,'Another agency sees no photos');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000005"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos') + (select count(*)::int from individual_photos),0,'HR sees no photos');

-- Administrator keeps the earlier file; agency settings change the rules.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos'),2,'An administrator can read the replaced file');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into rule_values(agency_id,key,value,effective_from,reason) values
 ('a9100000-0000-0000-0000-000000000001','documentation.photo_editors','"all_care_staff"',now()-interval '1 minute','test'),
 ('a9100000-0000-0000-0000-000000000001','documentation.photo_consent','"required"',now()-interval '1 minute','test');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000003.jpg')$$,'42501',null,'Required consent refuses the upload itself, not just the record');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000001"}',true);
select throws_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000005.jpg')$$,'42501',null,'The consent gate applies to a manager too');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000003"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos'),2,'The refused uploads stored nothing');

reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
alter table individual_consents disable trigger consent_guard;
insert into individual_consents(id,agency_id,individual_id,type_id,details,created_by,activated_by,activated_at) values
 ('f9200000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','e9100000-0000-0000-0000-000000000001','photograph',
  jsonb_build_object('outcome','yes','effectiveOn',current_date-10,'reviewOn',current_date+100),'d9100000-0000-0000-0000-000000000001','d9100000-0000-0000-0000-000000000001',now());
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select lives_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000003.jpg')$$,'With consent on file the upload is accepted');
select lives_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000003','e9100000-0000-0000-0000-000000000001','2026-03-01')$$,'With consent on file it is accepted');
select lives_ok($$insert into storage.objects(bucket_id,name) values('individual-photos','a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000006.jpg')$$,'A second upload starts while consent stands');

-- Consent withdrawn after the upload: the record write still refuses, and
-- the file it leaves behind can be cleaned up. A recorded file cannot.
reset role;
update individual_consents set details = details || '{"outcome":"no"}' where id='f9200000-0000-0000-0000-000000000001';
insert into rule_values(agency_id,key,value,effective_from,reason) values
 ('a9100000-0000-0000-0000-000000000001','documentation.photo_consent','"reminder"',now()-interval '30 seconds','test');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000006','e9100000-0000-0000-0000-000000000001','2026-03-01')$$,'42501','Photograph consent was declined. A photo cannot be added.','Consent withdrawn after upload still blocks the record');
reset role;
select is((select count(*)::int from storage.objects where bucket_id='individual-photos' and name like '%f9100000-0000-0000-0000-000000000006.jpg'),1,'The refused record leaves its file behind until cleanup');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select is((select count(*)::int from storage.objects where bucket_id='individual-photos' and name like '%f9100000-0000-0000-0000-000000000006.jpg'),1,'Its editor can see the unlinked file to clean it up');
select lives_ok($$delete from storage.objects where bucket_id='individual-photos' and name='a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000006.jpg'$$,'Its editor can remove the unlinked file');
reset role;
select is((select count(*)::int from storage.objects where bucket_id='individual-photos' and name like '%f9100000-0000-0000-0000-000000000006.jpg'),0,'Cleanup removed the unlinked file');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select lives_ok($$delete from storage.objects where bucket_id='individual-photos' and name='a9100000-0000-0000-0000-000000000001/e9100000-0000-0000-0000-000000000001/f9100000-0000-0000-0000-000000000003.jpg'$$,'Deleting a recorded file is attempted');
reset role;
select is((select count(*)::int from storage.objects where bucket_id='individual-photos' and name like '%f9100000-0000-0000-0000-000000000003.jpg'),1,'A recorded photo file cannot be deleted through storage');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"d9100000-0000-0000-0000-000000000002"}',true);
select throws_ok($$select add_individual_photo('f9100000-0000-0000-0000-000000000003','e9100000-0000-0000-0000-000000000001','2026-03-01')$$,'42501','Photograph consent was declined. A photo cannot be added.','A recorded No blocks a photo in reminder mode');
select lives_ok($$select remove_individual_photo('f9100000-0000-0000-0000-000000000003','Consent declined')$$,'The photo can still be removed');
select is((select count(*)::int from storage.objects where bucket_id='individual-photos'),0,'A removed photo is no longer shown');
reset role;
select is((select count(*)::int from audit_events where agency_id='a9100000-0000-0000-0000-000000000001' and action like 'individual.photo_%'),4,'Every change is in the activity log');
select * from finish();
rollback;
