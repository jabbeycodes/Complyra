-- Staff send their own certificates; HR approves them into the record
-- (20261224150000): who may send, see and decide; what each step writes;
-- what stays untouched. All people and files are made up.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
-- Newer storage builds refuse direct SQL deletes from storage.objects unless
-- this is set. Here it lets the delete reach the policies under test.
select set_config('storage.allow_delete_query', 'true', true);
select plan(55);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into agencies (id, name, agency_code, state_code, status) values
 ('a7720000-0000-0000-0000-000000000001','Cert send agency','CERTSEND-MO','MO','active'),
 ('a7720000-0000-0000-0000-000000000002','Other agency','CERTSENDB-MO','MO','active');
insert into programs (id,agency_id,name) values
 ('b7720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','Program');
insert into sites(id,agency_id,program_id,name) values
 ('c7720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','b7720000-0000-0000-0000-000000000001','Home A');
insert into auth.users(id,email) values
 ('d7720000-0000-0000-0000-000000000001','cu-staff-a@example.invalid'),
 ('d7720000-0000-0000-0000-000000000002','cu-staff-b@example.invalid'),
 ('d7720000-0000-0000-0000-000000000003','cu-hr@example.invalid'),
 ('d7720000-0000-0000-0000-000000000004','cu-admin@example.invalid'),
 ('d7720000-0000-0000-0000-000000000005','cu-other-hr@example.invalid'),
 ('d7720000-0000-0000-0000-000000000006','cu-other-staff@example.invalid'),
 ('d7720000-0000-0000-0000-000000000007','cu-hr-two@example.invalid');
update profiles set home_agency_id='a7720000-0000-0000-0000-000000000001', active=true, must_change_password=false
 where id::text like 'd7720000-%';
update profiles set full_name='Staff Alpha' where id='d7720000-0000-0000-0000-000000000001';
update profiles set home_agency_id='a7720000-0000-0000-0000-000000000002'
 where id in ('d7720000-0000-0000-0000-000000000005','d7720000-0000-0000-0000-000000000006');
insert into memberships(agency_id,user_id,role,role_key,site_id) values
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001','dsp','dsp','c7720000-0000-0000-0000-000000000001'),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000002','dsp','dsp','c7720000-0000-0000-0000-000000000001'),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000003','hr','hr',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000004','administrator','administrator',null),
 ('a7720000-0000-0000-0000-000000000002','d7720000-0000-0000-0000-000000000005','hr','hr',null),
 ('a7720000-0000-0000-0000-000000000002','d7720000-0000-0000-0000-000000000006','dsp','dsp',null),
 ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000007','hr','hr',null);
select provision_agency_roles('a7720000-0000-0000-0000-000000000001');
select provision_agency_roles('a7720000-0000-0000-0000-000000000002');

insert into hr_readiness_requirements(id,agency_id,key,label,kind,due_every_days,dmh_requirement_id,dmh_record_keys) values
 ('e7720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','chk-5-13','Abuse and neglect','training',365,'abuse-neglect-training-annual','{}'),
 ('e7720000-0000-0000-0000-000000000002','a7720000-0000-0000-0000-000000000001','cpr','CPR','certificate',730,null,'{}'),
 ('e7720000-0000-0000-0000-000000000003','a7720000-0000-0000-0000-000000000002','cpr','CPR','certificate',730,null,'{}');
-- An in-home checklist line that is still open: an upload must not touch it.
insert into training_requirements(id,agency_id,user_id,topic_id,site_id,source,status) values
 ('f7720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001','chk-5-13','c7720000-0000-0000-0000-000000000001','checklist','pending');
insert into staff_certificates(id,agency_id,user_id,cert_name,issued_on,expires_on,entered_by) values
 ('17720000-0000-0000-0000-000000000001','a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001','CPR',
  (now() at time zone 'America/Chicago')::date - 700,(now() at time zone 'America/Chicago')::date + 30,'d7720000-0000-0000-0000-000000000003');

create temporary table day on commit drop as select (now() at time zone 'America/Chicago')::date as today;
create temporary table cleared on commit drop as
 select private.med_admin_cleared('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001') as before;
grant all on day, cleared to authenticated;

create function pg_temp.act(p_user int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('role','authenticated','sub','d7720000-0000-0000-0000-00000000000' || p_user)::text, true) $$;
create function pg_temp.path(p_user int, p_id int) returns text language sql as $$
  select 'agency/a7720000-0000-0000-0000-00000000000' || case when p_user in (5,6) then 2 else 1 end
    || '/submissions/d7720000-0000-0000-0000-00000000000' || p_user
    || '/97720000-0000-0000-0000-00000000000' || p_id || '/cert.pdf' $$;
create function pg_temp.put(p_user int, p_id int) returns void language sql as $$
  insert into storage.objects(bucket_id,name) values ('staff-certificates', pg_temp.path(p_user, p_id)) $$;
create function pg_temp.send(p_user int, p_id int, p_name text, p_days_ago int, p_hash text,
  p_requirement uuid default null, p_expires int default null, p_agency int default 1) returns uuid language sql as $$
  select public.submit_staff_certificate(
    ('97720000-0000-0000-0000-00000000000' || p_id)::uuid, ('a7720000-0000-0000-0000-00000000000' || p_agency)::uuid,
    p_name, (select today - p_days_ago from day), (select today + p_expires from day), 'Course provider',
    p_requirement, 'Type', pg_temp.path(p_user, p_id), 'cert.pdf', repeat(p_hash, 64)) $$;
create function pg_temp.id(p int) returns uuid language sql as $$ select ('97720000-0000-0000-0000-00000000000' || p)::uuid $$;

set local role authenticated;

-- ---------------- sending ----------------
select pg_temp.act(1);
select lives_ok($$select pg_temp.put(1,1)$$, 'Staff place a file in their own upload folder');
select throws_ok($$select pg_temp.put(2,1)$$, '42501', null, 'Staff cannot place a file in a colleague''s folder');
select throws_ok($$select pg_temp.send(1,9,'Course',1,'9')$$, '22023', 'The certificate file did not arrive. Choose it again.',
  'A send without its file is refused');
select lives_ok($$select pg_temp.send(1,1,'State abuse and neglect course',1,'1','e7720000-0000-0000-0000-000000000001')$$,
  'Staff send their own certificate');
select is((select status from staff_certificate_submissions), 'pending', 'It waits for HR');
select is((select count(*)::int from staff_certificates), 1, 'Sending changes no record');
select throws_ok($$insert into staff_certificate_submissions(id,agency_id,user_id,cert_name,issued_on,storage_path,file_name,file_sha256)
  values (gen_random_uuid(),'a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001','x','2026-01-01','p','f',repeat('a',64))$$,
  '42501', null, 'Nobody writes the submissions table directly');
select throws_ok($$update staff_certificate_submissions set status='approved'$$, '42501', null, 'Staff cannot mark their own as approved');
select pg_temp.put(1,2);
select throws_ok($$select pg_temp.send(1,2,'Same file again',9,'1')$$, '23505', 'You already sent this certificate.', 'The same file twice is refused');
select throws_ok($$select pg_temp.send(1,2,'Another title',1,'2','e7720000-0000-0000-0000-000000000001')$$, '23505',
  'You already sent this certificate.', 'The same type and date twice is refused');
select throws_ok($$select pg_temp.send(1,2,' cpr ',700,'2')$$, '23505', 'This certificate is already on your record.',
  'One already on record is refused');
select throws_ok($$select pg_temp.send(1,2,'Future',-1,'2')$$, '22023', null, 'A future completion date is refused');
select throws_ok($$select pg_temp.send(1,2,'Old',400,'2',null,-1)$$, '22023', null, 'An expired certificate is refused');
select throws_ok($$select pg_temp.send(1,2,'Wrong list',1,'2','e7720000-0000-0000-0000-000000000003')$$, '22023', null,
  'Another agency''s requirement is refused');
select throws_ok($$select pg_temp.send(1,2,'Wrong agency',1,'2',null,null,2)$$, '42501', null, 'Staff cannot send into another agency');
with gone as (delete from storage.objects where name = pg_temp.path(1,2) returning 1)
select is((select count(*)::int from gone), 1, 'A file that was never sent can be cleaned up');
with gone as (delete from storage.objects where name = pg_temp.path(1,1) returning 1)
select is((select count(*)::int from gone), 0, 'A sent file cannot be removed by its sender');
with changed as (update storage.objects set metadata='{}' where name = pg_temp.path(1,1) returning 1)
select is((select count(*)::int from changed), 0, 'A sent file cannot be swapped');
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(1), true, null, 'x', (select today from day), (select today+9 from day))$$,
  '42501', null, 'Staff cannot approve');

-- ---------------- who sees it ----------------
select pg_temp.act(2);
select is((select count(*)::int from staff_certificate_submissions), 0, 'A colleague does not see it');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates'), 0, 'A colleague cannot read the file');
select pg_temp.act(5);
select is((select count(*)::int from staff_certificate_submissions), 0, 'Another agency''s HR does not see it');
select is((select count(*)::int from storage.objects where bucket_id='staff-certificates'), 0, 'Another agency''s HR cannot read the file');
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(1), false, 'no')$$, '42501', 'You do not have permission to do that.',
  'Another agency''s HR cannot decide it');
select pg_temp.act(4);
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(1), false, 'no')$$, '42501', null,
  'An administrator without the certificates permission cannot decide it');
select pg_temp.act(3);
select is((select count(*)::int from staff_certificate_submissions), 1, 'HR sees it');
select is((select count(*)::int from storage.objects where name = pg_temp.path(1,1)), 1, 'HR can open the file');
select throws_ok($$insert into audit_events(agency_id,actor_id,action,target_type,detail)
  values ('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000003','certificate.approved','certificate','made up')$$,
  '42501', null, 'Nobody can write a made-up approval entry');

-- ---------------- rejecting ----------------
select pg_temp.act(2);
select pg_temp.put(2,3);
select pg_temp.send(2,3,'Blurry card',5,'1');
select is((select same_file_as_other from staff_certificate_submissions), true, 'The same file from two people is flagged for HR');
select pg_temp.act(3);
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(3), false, '  ')$$, '22023', null, 'A rejection needs a reason');
select public.decide_staff_certificate(pg_temp.id(3), false, 'The date cannot be read');
select is((select status || ':' || decision_reason from staff_certificate_submissions where id=pg_temp.id(3)),
  'rejected:The date cannot be read', 'The rejection and its reason are kept');
select is((select count(*)::int from staff_certificates where user_id='d7720000-0000-0000-0000-000000000002'), 0, 'Rejecting adds nothing to the record');
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(3), true, null, 'x', (select today from day), (select today+9 from day))$$,
  'P0001', 'This certificate was already reviewed.', 'A decision is final');

-- ---------------- approving a new certificate ----------------
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(1), true, null, 'Course', (select today-1 from day), null)$$,
  '22023', null, 'Approving needs an expiry date');
select lives_ok($$select public.decide_staff_certificate(pg_temp.id(1), true, null, 'State abuse and neglect course',
  (select today-1 from day), (select today+364 from day), 'Course provider', 'e7720000-0000-0000-0000-000000000001')$$, 'HR approves');
select results_eq($$select c.cert_name, c.expires_on - d.today, c.requirement_id, c.storage_path, c.entered_by
  from staff_certificates c, day d where c.requirement_id is not null$$,
  $$select 'State abuse and neglect course'::text, 364, 'e7720000-0000-0000-0000-000000000001'::uuid, pg_temp.path(1,1),
    'd7720000-0000-0000-0000-000000000003'::uuid$$, 'The record carries the approved values, requirement and file');
select is((select count(*)::int from staff_certificates where user_id='d7720000-0000-0000-0000-000000000001'), 2, 'Exactly one record was added');

-- ---------------- a renewal ----------------
select pg_temp.act(1);
select pg_temp.put(1,4);
select pg_temp.send(1,4,'CPR',2,'4','e7720000-0000-0000-0000-000000000002',728);
select pg_temp.act(3);
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(4), true, null, 'CPR', (select today-2 from day), (select today+5 from day),
  null, null, '17720000-0000-0000-0000-000000000001')$$, 'P0001', null, 'A shorter certificate cannot replace a longer one');
select public.decide_staff_certificate(pg_temp.id(4), true, null, 'CPR', (select today-2 from day), (select today+728 from day),
  null, 'e7720000-0000-0000-0000-000000000002', '17720000-0000-0000-0000-000000000001');
select is((select expires_on - (select today from day) from staff_certificates where id='17720000-0000-0000-0000-000000000001'), 728,
  'A renewal moves the expiry of the certificate on record');
select is((select (replaced_record->>'expires_on')::date - (select today from day) from staff_certificate_submissions where id=pg_temp.id(4)), 30,
  'What it replaced is kept');
select is((select count(*)::int from staff_certificates where user_id='d7720000-0000-0000-0000-000000000001'), 2, 'A renewal adds no second record');

-- ---------------- nobody reviews their own ----------------
select pg_temp.put(3,5);
select pg_temp.send(3,5,'HR own card',1,'5');
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(5), true, null, 'HR own card', (select today-1 from day), (select today+9 from day))$$,
  '42501', 'Someone else has to review your own certificate.', 'HR cannot approve their own');
select throws_ok($$select public.decide_staff_certificate(pg_temp.id(5), false, 'no')$$, '42501', null, 'HR cannot reject their own');
select pg_temp.act(7);
select lives_ok($$select public.decide_staff_certificate(pg_temp.id(5), true, null, 'HR own card', (select today-1 from day), (select today+9 from day))$$,
  'Another HR member can');

-- ---------------- notices, audit, and what did not move ----------------
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_eq($$select user_id from notifications where type='certificate.submitted' and entity_id=pg_temp.id(1)::text$$,
  $$values ('d7720000-0000-0000-0000-000000000003'::uuid),('d7720000-0000-0000-0000-000000000007'::uuid)$$, 'Each HR member is told, nobody else');
select set_eq($$select user_id from notifications where type='certificate.submitted' and entity_id=pg_temp.id(5)::text$$,
  $$values ('d7720000-0000-0000-0000-000000000007'::uuid)$$, 'The sender is not asked to review their own');
select results_eq($$select user_id, body, deep_link from notifications where type='certificate.rejected'$$,
  $$values ('d7720000-0000-0000-0000-000000000002'::uuid,'Blurry card: The date cannot be read'::text,'/hub/compliance'::text)$$,
  'The staff member is told why');
select is((select count(*)::int from notifications where type='certificate.approved' and user_id='d7720000-0000-0000-0000-000000000001'), 2,
  'The staff member is told of each approval');
select results_eq($$select action, count(*)::int from audit_events where agency_id='a7720000-0000-0000-0000-000000000001'
  and action in ('certificate.submitted','certificate.approved','certificate.rejected') group by 1 order by 1$$,
  $$values ('certificate.approved'::text,3),('certificate.rejected',1),('certificate.submitted',4)$$, 'Every step is in the audit log');
select is((select status from training_requirements where id='f7720000-0000-0000-0000-000000000001'), 'pending', 'The in-home checklist line is still open');
select is((select count(*)::int from training_signoffs where requirement_id='f7720000-0000-0000-0000-000000000001'), 0, 'No checklist signature was made');
select is(private.med_admin_cleared('a7720000-0000-0000-0000-000000000001','d7720000-0000-0000-0000-000000000001'), (select before from cleared),
  'Medication clearance did not change');
select throws_ok($$update staff_certificate_submissions set status='approved', decided_by=user_id, decided_at=now() where id=pg_temp.id(1)$$,
  '23514', null, 'The table itself refuses a self-decision');

-- ---------------- audit-readiness evidence follows ----------------
update agency_roles set permissions = permissions || '{"audit.read":true,"hr.view_staff":true}'::jsonb
 where agency_id='a7720000-0000-0000-0000-000000000001' and template_key='hr';
set local role authenticated;
select pg_temp.act(3);
select ok(public.readiness_evidence('a7720000-0000-0000-0000-000000000001')::text like '%d7720000-0000-0000-0000-000000000001%',
  'Audit readiness counts the approved course for that requirement');
reset role;
select ok(has_function_privilege('anon','public.submit_staff_certificate(uuid,uuid,text,date,date,text,uuid,text,text,text,text)','execute') = false
  and has_function_privilege('anon','public.decide_staff_certificate(uuid,boolean,text,text,date,date,text,uuid,uuid)','execute') = false,
  'Signed-out callers cannot run either function');

select * from finish();
rollback;
