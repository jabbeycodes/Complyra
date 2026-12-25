-- Staff upload their own certificates; HR approves them into the record.
-- (Joshua, 2026-12-24.) Client rules: src/data/certificateSubmissions.ts.
--
--  1. A staff member sends a certificate file with its details. It waits in
--     staff_certificate_submissions and changes no record.
--  2. Someone else who holds certificates.manage (HR by default) approves or
--     returns it. Nobody decides their own.
--  3. Approving writes staff_certificates in the same transaction: a new row,
--     or the renewal of the row it replaces (what it replaced is kept on the
--     submission). Every readiness, binder, reminder and score surface
--     already reads that table, so they all follow.
--  4. staff_certificates.requirement_id names the readiness requirement HR
--     approved the certificate for. That is how a course certificate meets a
--     "training" requirement whatever the course is called. In-home checklist
--     lines, their signatures and private.med_admin_cleared do not read it.
--
-- Submissions are written only by the two functions below. The file goes to
-- the existing private staff-certificates bucket, under the sender's own
-- folder, and cannot be changed or removed by the sender once sent.
--
-- Additive and idempotent. Apply before the app ships.

begin;

alter table public.staff_certificates
  add column if not exists requirement_id uuid references public.hr_readiness_requirements (id) on delete set null,
  add column if not exists issuer text;

create index if not exists staff_certificates_requirement_idx
  on public.staff_certificates (requirement_id) where requirement_id is not null;

comment on column public.staff_certificates.requirement_id is
  'The readiness requirement HR approved this certificate for. Null = matched by name only.';

create table if not exists public.staff_certificate_submissions (
  id uuid primary key,
  agency_id uuid not null,
  user_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  cert_name text not null check (length(btrim(cert_name)) between 1 and 200),
  -- What the staff member picked it for: a requirement, or a binder item's name.
  requirement_id uuid references public.hr_readiness_requirements (id) on delete set null,
  type_label text check (type_label is null or length(type_label) <= 200),
  issued_on date not null,
  expires_on date check (expires_on is null or expires_on >= issued_on),
  issuer text check (issuer is null or length(issuer) <= 200),
  storage_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 255),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  -- The same file was already sent by another staff member: a flag for HR.
  same_file_as_other boolean not null default false,
  submitted_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_reason text,
  certificate_id uuid references public.staff_certificates (id) on delete set null,
  -- The certificate as it stood before this one replaced it.
  replaced_record jsonb,
  foreign key (user_id, agency_id) references public.profiles (id, home_agency_id) on delete cascade,
  constraint staff_certificate_submissions_decision check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null and decided_by <> user_id)),
  constraint staff_certificate_submissions_reason check (
    status <> 'rejected' or length(btrim(coalesce(decision_reason, ''))) between 1 and 500)
);

create index if not exists staff_certificate_submissions_agency_idx
  on public.staff_certificate_submissions (agency_id, status, submitted_at);
create index if not exists staff_certificate_submissions_user_idx
  on public.staff_certificate_submissions (user_id, submitted_at desc);
create index if not exists staff_certificate_submissions_certificate_idx
  on public.staff_certificate_submissions (certificate_id) where certificate_id is not null;
create unique index if not exists staff_certificate_submissions_one_pending_file
  on public.staff_certificate_submissions (user_id, file_sha256) where status = 'pending';

alter table public.staff_certificate_submissions enable row level security;
alter table public.staff_certificate_submissions force row level security;
revoke all on public.staff_certificate_submissions from public, anon, authenticated;
grant select on public.staff_certificate_submissions to authenticated;

drop policy if exists staff_certificate_submissions_select on public.staff_certificate_submissions;
create policy staff_certificate_submissions_select on public.staff_certificate_submissions
for select to authenticated
using (
  (user_id = (select auth.uid()) and (select private.has_agency(agency_id)))
  or (select private.has_permission(agency_id, 'certificates.manage'))
);
select private.apply_viewer_guard('public.staff_certificate_submissions'::regclass);

-- Files: agency/<agency>/submissions/<sender>/<submission>/<file>. ----------

create or replace function private.own_certificate_upload(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_name like 'agency/%/submissions/' || (select auth.uid())::text || '/%/%'
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.home_agency_id::text = (string_to_array(p_name, '/'))[2]
        and private.has_agency(p.home_agency_id)
    );
$$;
revoke all on function private.own_certificate_upload(text) from public, anon;
grant execute on function private.own_certificate_upload(text) to authenticated;

create or replace function private.certificate_upload_sent(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff_certificate_submissions s where s.storage_path = p_name);
$$;
revoke all on function private.certificate_upload_sent(text) from public, anon;
grant execute on function private.certificate_upload_sent(text) to authenticated;

drop policy if exists staff_certificates_storage_insert_own on storage.objects;
create policy staff_certificates_storage_insert_own on storage.objects
for insert to authenticated
with check (bucket_id = 'staff-certificates' and private.own_certificate_upload(name));

drop policy if exists staff_certificates_storage_select_own on storage.objects;
create policy staff_certificates_storage_select_own on storage.objects
for select to authenticated
using (bucket_id = 'staff-certificates' and private.own_certificate_upload(name));

-- Only a file that never became a submission may be cleaned up by its sender.
drop policy if exists staff_certificates_storage_delete_own on storage.objects;
create policy staff_certificates_storage_delete_own on storage.objects
for delete to authenticated
using (
  bucket_id = 'staff-certificates'
  and private.own_certificate_upload(name)
  and not private.certificate_upload_sent(name)
);

-- A sent file is evidence: nobody signed in may swap or remove it, and
-- nobody may place a file in another person's upload folder.
drop policy if exists staff_certificates_sent_file_keep on storage.objects;
create policy staff_certificates_sent_file_keep on storage.objects as restrictive
for delete to authenticated
using (bucket_id <> 'staff-certificates' or not private.certificate_upload_sent(name));
drop policy if exists staff_certificates_sent_file_fixed on storage.objects;
create policy staff_certificates_sent_file_fixed on storage.objects as restrictive
for update to authenticated
using (bucket_id <> 'staff-certificates' or name not like 'agency/%/submissions/%')
with check (bucket_id <> 'staff-certificates' or name not like 'agency/%/submissions/%');
drop policy if exists staff_certificates_upload_folder_own on storage.objects;
create policy staff_certificates_upload_folder_own on storage.objects as restrictive
for insert to authenticated
with check (
  bucket_id <> 'staff-certificates'
  or name not like 'agency/%/submissions/%'
  or private.own_certificate_upload(name)
);

-- Who reviews: active members, other than the sender, whose role holds
-- certificates.manage. With nobody to review, administrators are told, since
-- they can give someone the access.
create or replace function private.certificate_reviewers(p_agency_id uuid, p_sender uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with members as (
    select m.user_id, coalesce(m.role_key, m.role::text) as role_key,
      coalesce((ar.permissions ->> 'certificates.manage')::boolean, false) as reviews
    from public.memberships m
    join public.profiles p on p.id = m.user_id and p.active
    left join public.agency_roles ar
      on ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
    where m.agency_id = p_agency_id
      and m.user_id <> p_sender
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  )
  select user_id from members
  where reviews
     or (role_key = 'administrator' and not exists (select 1 from members r where r.reviews));
$$;
revoke all on function private.certificate_reviewers(uuid, uuid) from public, anon, authenticated;

-- 1. Send ------------------------------------------------------------------

create or replace function public.submit_staff_certificate(
  p_id uuid,
  p_agency_id uuid,
  p_cert_name text,
  p_issued_on date,
  p_expires_on date,
  p_issuer text,
  p_requirement_id uuid,
  p_type_label text,
  p_storage_path text,
  p_file_name text,
  p_file_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_name text := btrim(coalesce(p_cert_name, ''));
  v_who text;
  v_shared boolean;
begin
  if v_user is null or p_agency_id is null
     or not private.has_agency(p_agency_id)
     or not private.has_permission(p_agency_id, 'hub.access') then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(p.full_name), ''), 'A staff member') into v_who
    from public.profiles p where p.id = v_user and p.home_agency_id = p_agency_id;
  if not found then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if v_name = '' or length(v_name) > 200 then
    raise exception 'Enter the name on the certificate.' using errcode = '22023';
  end if;
  if p_issued_on is null then
    raise exception 'Enter the date you completed it.' using errcode = '22023';
  end if;
  if p_issued_on > v_today then
    raise exception 'The completion date cannot be in the future.' using errcode = '22023';
  end if;
  if p_expires_on < p_issued_on then
    raise exception 'The expiry date cannot be before the completion date.' using errcode = '22023';
  end if;
  if p_expires_on < v_today then
    raise exception 'This certificate has already expired. Send the renewed one.' using errcode = '22023';
  end if;
  if p_requirement_id is not null and not exists (
    select 1 from public.hr_readiness_requirements r
    where r.id = p_requirement_id and r.agency_id = p_agency_id and r.active
      and r.kind in ('certificate', 'training')
  ) then
    raise exception 'Choose what this certificate is for from the list.' using errcode = '22023';
  end if;
  if p_id is null or p_storage_path is null
     or p_storage_path not like 'agency/' || p_agency_id || '/submissions/' || v_user || '/' || p_id || '/%'
     or not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'staff-certificates' and o.name = p_storage_path) then
    raise exception 'The certificate file did not arrive. Choose it again.' using errcode = '22023';
  end if;

  -- One send at a time per person, so a double tap cannot pass both checks.
  perform pg_advisory_xact_lock(hashtextextended('staff_certificate:' || v_user::text, 0));
  if exists (
    select 1 from public.staff_certificate_submissions s
    where s.user_id = v_user and s.agency_id = p_agency_id
      and (s.status = 'pending' or (s.status = 'approved' and s.certificate_id is not null))
      and (s.file_sha256 = p_file_sha256
        or (s.issued_on = p_issued_on and s.status = 'pending'
          and (lower(btrim(s.cert_name)) = lower(v_name) or s.requirement_id = p_requirement_id)))
  ) then
    raise exception 'You already sent this certificate.' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.staff_certificates c
    where c.user_id = v_user and c.agency_id = p_agency_id and c.issued_on = p_issued_on
      and (lower(btrim(c.cert_name)) = lower(v_name) or c.requirement_id = p_requirement_id)
  ) then
    raise exception 'This certificate is already on your record.' using errcode = '23505';
  end if;
  v_shared := exists (
    select 1 from public.staff_certificate_submissions s
    where s.agency_id = p_agency_id and s.user_id <> v_user and s.file_sha256 = p_file_sha256);

  insert into public.staff_certificate_submissions
    (id, agency_id, user_id, cert_name, requirement_id, type_label, issued_on, expires_on, issuer,
     storage_path, file_name, file_sha256, same_file_as_other)
  values (p_id, p_agency_id, v_user, v_name, p_requirement_id, nullif(btrim(coalesce(p_type_label, '')), ''),
    p_issued_on, p_expires_on, nullif(btrim(coalesce(p_issuer, '')), ''),
    p_storage_path, p_file_name, p_file_sha256, v_shared);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency_id, v_user, 'certificate.submitted', 'certificate_submission', p_id,
    v_who || ' sent ' || v_name || ' for review.',
    jsonb_build_object('user_id', v_user, 'cert_name', v_name, 'issued_on', p_issued_on,
      'expires_on', p_expires_on, 'requirement_id', p_requirement_id, 'file_sha256', p_file_sha256));

  insert into public.notifications
    (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select p_agency_id, r, 'certificate.submitted', 'Certificate to review',
    v_who || ' sent ' || v_name || '.', '/certificates', 'certificate_submission', p_id::text,
    'certificate.submitted:' || p_id || ':' || r
  from private.certificate_reviewers(p_agency_id, v_user) r
  on conflict (agency_id, dedupe_key) do nothing;
  return p_id;
end;
$$;
revoke all on function public.submit_staff_certificate(uuid, uuid, text, date, date, text, uuid, text, text, text, text) from public, anon;
grant execute on function public.submit_staff_certificate(uuid, uuid, text, date, date, text, uuid, text, text, text, text) to authenticated;

-- 2. Decide ----------------------------------------------------------------

create or replace function public.decide_staff_certificate(
  p_id uuid,
  p_approve boolean,
  p_reason text default null,
  p_cert_name text default null,
  p_issued_on date default null,
  p_expires_on date default null,
  p_issuer text default null,
  p_requirement_id uuid default null,
  p_replace_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_today date := (now() at time zone 'America/Chicago')::date;
  s public.staff_certificate_submissions%rowtype;
  v_old public.staff_certificates%rowtype;
  v_name text := btrim(coalesce(p_cert_name, ''));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_actor_name text;
  v_who text;
  v_cert uuid;
begin
  select * into s from public.staff_certificate_submissions where id = p_id for update;
  -- One answer for "not yours to see" and "does not exist".
  if not found or not private.has_permission(s.agency_id, 'certificates.manage') then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if s.user_id = v_actor then
    raise exception 'Someone else has to review your own certificate.' using errcode = '42501';
  end if;
  if s.status <> 'pending' then
    raise exception 'This certificate was already reviewed.' using errcode = 'P0001';
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'HR') into v_actor_name from public.profiles where id = v_actor;
  select coalesce(nullif(btrim(full_name), ''), 'a staff member') into v_who from public.profiles where id = s.user_id;

  if p_approve is distinct from true then
    if v_reason is null or length(v_reason) > 500 then
      raise exception 'Say why, so the staff member knows what to fix.' using errcode = '22023';
    end if;
    update public.staff_certificate_submissions
      set status = 'rejected', decided_by = v_actor, decided_at = clock_timestamp(), decision_reason = v_reason
      where id = s.id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (s.agency_id, v_actor, 'certificate.rejected', 'certificate_submission', s.id,
      v_actor_name || ' did not approve ' || s.cert_name || ' for ' || v_who || ': ' || v_reason,
      jsonb_build_object('user_id', s.user_id, 'cert_name', s.cert_name, 'reason', v_reason));
    insert into public.notifications
      (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (s.agency_id, s.user_id, 'certificate.rejected', 'Certificate not approved',
      s.cert_name || ': ' || v_reason, '/hub/compliance', 'certificate_submission', s.id::text,
      'certificate.rejected:' || s.id)
    on conflict (agency_id, dedupe_key) do nothing;
    return null;
  end if;

  if v_name = '' or length(v_name) > 200 then
    raise exception 'Enter the certificate name.' using errcode = '22023';
  end if;
  if p_issued_on is null or p_issued_on > v_today then
    raise exception 'Enter the completion date. It cannot be in the future.' using errcode = '22023';
  end if;
  if p_expires_on is null then
    raise exception 'Enter the date it expires or is due again.' using errcode = '22023';
  end if;
  if p_expires_on < p_issued_on then
    raise exception 'The expiry date cannot be before the completion date.' using errcode = '22023';
  end if;
  if p_expires_on < v_today then
    raise exception 'This certificate has already expired. Do not approve it.' using errcode = '22023';
  end if;
  if p_requirement_id is not null and not exists (
    select 1 from public.hr_readiness_requirements r
    where r.id = p_requirement_id and r.agency_id = s.agency_id and r.active
      and r.kind in ('certificate', 'training')
  ) then
    raise exception 'Choose a requirement from the list.' using errcode = '22023';
  end if;

  if p_replace_id is not null then
    select * into v_old from public.staff_certificates c
      where c.id = p_replace_id and c.user_id = s.user_id and c.agency_id = s.agency_id for update;
    if not found then
      raise exception 'The certificate to replace is no longer on the record.' using errcode = 'P0001';
    end if;
    if v_old.expires_on > p_expires_on then
      raise exception 'The certificate on record runs longer than this one, so it was not replaced.' using errcode = 'P0001';
    end if;
  end if;
  if exists (
    select 1 from public.staff_certificates c
    where c.user_id = s.user_id and c.agency_id = s.agency_id and c.issued_on = p_issued_on
      and lower(btrim(c.cert_name)) = lower(v_name) and c.id is distinct from p_replace_id
  ) then
    raise exception 'This certificate is already on the record.' using errcode = '23505';
  end if;

  if p_replace_id is not null then
    update public.staff_certificates
      set cert_name = v_name, issued_on = p_issued_on, expires_on = p_expires_on,
        issuer = nullif(btrim(coalesce(p_issuer, '')), ''), requirement_id = p_requirement_id,
        storage_path = s.storage_path, file_name = s.file_name, entered_by = v_actor, updated_at = now()
      where id = p_replace_id;
    v_cert := p_replace_id;
  else
    insert into public.staff_certificates
      (agency_id, user_id, cert_name, issued_on, expires_on, issuer, requirement_id,
       storage_path, file_name, entered_by)
    values (s.agency_id, s.user_id, v_name, p_issued_on, p_expires_on,
      nullif(btrim(coalesce(p_issuer, '')), ''), p_requirement_id, s.storage_path, s.file_name, v_actor)
    returning id into v_cert;
  end if;
  update public.staff_certificate_submissions
    set status = 'approved', decided_by = v_actor, decided_at = clock_timestamp(), certificate_id = v_cert,
      replaced_record = case when p_replace_id is null then null else to_jsonb(v_old) end
    where id = s.id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (s.agency_id, v_actor, 'certificate.approved', 'certificate', v_cert,
    v_actor_name || ' approved ' || v_name || ' for ' || v_who || ' (expires ' || p_expires_on || ').',
    jsonb_build_object('user_id', s.user_id, 'submission_id', s.id, 'cert_name', v_name,
      'issued_on', p_issued_on, 'expires_on', p_expires_on, 'requirement_id', p_requirement_id,
      'sent', jsonb_build_object('cert_name', s.cert_name, 'issued_on', s.issued_on, 'expires_on', s.expires_on),
      'replaced', case when p_replace_id is null then null else jsonb_build_object(
        'cert_name', v_old.cert_name, 'issued_on', v_old.issued_on, 'expires_on', v_old.expires_on) end));
  insert into public.notifications
    (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (s.agency_id, s.user_id, 'certificate.approved', 'Certificate approved',
    v_name || ' is on your record. It is good until ' || to_char(p_expires_on, 'FMMonth FMDD, YYYY') || '.',
    '/hub/compliance', 'certificate_submission', s.id::text, 'certificate.approved:' || s.id)
  on conflict (agency_id, dedupe_key) do nothing;
  return v_cert;
end;
$$;
revoke all on function public.decide_staff_certificate(uuid, boolean, text, text, date, date, text, uuid, uuid) from public, anon;
grant execute on function public.decide_staff_certificate(uuid, boolean, text, text, date, date, text, uuid, uuid) to authenticated;

-- These three entries are written only by the functions above.
drop policy if exists certificate_review_audit_server_only on public.audit_events;
create policy certificate_review_audit_server_only on public.audit_events as restrictive
for insert to authenticated
with check (action not in ('certificate.submitted', 'certificate.approved', 'certificate.rejected'));

-- 3. Readers that match a record to a requirement --------------------------

-- Onboarding (as in 20261213160000): a certificate approved for a
-- requirement meets it, for certificate and training requirements alike.
create or replace function private.employee_onboarding_items(p_employee uuid)
returns table (key text, label text, satisfied boolean)
language sql stable security definer set search_path = '' as $$
  with person as (
    select a.user_id, a.agency_id, m.role_key, (now() at time zone 'America/Chicago')::date as today
    from private.employee_activations a
    join public.memberships m on m.user_id = a.user_id and m.agency_id = a.agency_id
    where a.user_id = p_employee and a.activated_at is not null
  ), binder_items as (
    select item, b.id as binder_id, p.*
    from person p join public.hr_binders b on b.staff_id = p.user_id and b.agency_id = p.agency_id
    cross join lateral jsonb_array_elements(b.sections) sections(section)
    cross join lateral jsonb_array_elements(section->'items') items(item)
    where item->>'kind' <> 'records' and coalesce((item->>'required')::boolean, true)
  ), evidence as (
    select 'binder:setup' as key, 'Open the new hire binder' as label, false as satisfied
      from person p where not exists (select 1 from public.hr_binders b where b.staff_id = p.user_id and b.agency_id = p.agency_id)
    union all
    select 'binder:' || (i.item->>'key'), i.item->>'label',
      case i.item->>'kind'
        when 'certificate' then exists (
          select 1 from public.staff_certificates c where c.agency_id = i.agency_id and c.user_id = i.user_id
            and c.issued_on <= i.today and c.expires_on >= i.today
            and exists (select 1 from jsonb_array_elements_text(i.item->'matchKeys') k
              where private.onboarding_evidence_matches(k, c.cert_name))
        )
        when 'training' then private.med_admin_cleared(i.agency_id, i.user_id)
        when 'acknowledgment' then exists (
          select 1 from public.hr_document_acks a join public.hr_documents d on d.id = a.doc_id
            where d.agency_id = i.agency_id and a.staff_id = i.user_id and d.active
            and exists (select 1 from jsonb_array_elements_text(i.item->'matchKeys') k
              where private.onboarding_evidence_matches(k, d.title))
        )
        when 'document' then exists (
          select 1 from public.hr_binder_documents d where d.binder_id = i.binder_id
            and d.item_key = i.item->>'key' and d.status = 'verified'
        ) or (
          -- T263: the completed cover sheet is the background authorization of record.
          i.item->>'key' = 'background-authorization' and exists (
            select 1 from private.applicant_cover_sheets s
            where s.agency_id = i.agency_id and s.employee_id = i.user_id and s.state = 'complete')
        )
        when 'profile' then exists (
          select 1 from public.hr_emergency_contacts e where e.agency_id = i.agency_id and e.staff_id = i.user_id
        )
        else false
      end
    from binder_items i
    union all
    select 'readiness:' || r.id::text, r.label,
      case r.kind
        when 'certificate' then exists (
          select 1 from public.staff_certificates c where c.agency_id = p.agency_id and c.user_id = p.user_id
            and c.issued_on <= p.today and c.expires_on > p.today
            and (c.requirement_id = r.id or private.onboarding_evidence_matches(r.key, c.cert_name))
        )
        when 'training' then exists (
          select 1 from public.training_requirements t
          join public.training_signoffs s on s.requirement_id = t.id and not s.na
          where t.agency_id = p.agency_id and t.user_id = p.user_id and t.status <> 'waived_na'
            and private.training_line_initialed(t.id)
            and coalesce(s.next_due_on, s.signed_on + r.due_every_days, 'infinity'::date) > p.today
            and private.onboarding_evidence_matches(r.key, t.topic_id)
        ) or exists (
          -- A course certificate HR approved for this very requirement.
          select 1 from public.staff_certificates c where c.agency_id = p.agency_id and c.user_id = p.user_id
            and c.requirement_id = r.id and c.issued_on <= p.today and c.expires_on > p.today
        )
        else exists (
          select 1 from public.hr_document_acks a join public.hr_documents d on d.id = a.doc_id
          where d.agency_id = p.agency_id and d.active and a.staff_id = p.user_id
            and coalesce((a.acked_at at time zone 'America/Chicago')::date + r.due_every_days, 'infinity'::date) > p.today
            and private.onboarding_evidence_matches(r.key, d.title)
        )
      end
    from person p join public.hr_readiness_requirements r on r.agency_id = p.agency_id and r.active
      and (cardinality(r.required_role_keys) = 0 or p.role_key = any(r.required_role_keys))
    union all
    select 'document:' || d.id::text, d.title, exists (
      select 1 from public.hr_document_acks a where a.doc_id = d.id and a.staff_id = p.user_id
    ) from person p join public.hr_documents d on d.agency_id = p.agency_id and d.active and (d.requires_ack or exists (
      select 1 from private.employee_onboarding_documents x where x.user_id = p.user_id and x.document_id = d.id
    ))
    union all
    select 'hire_document:' || f.key,
      case f.key when 'i9_documents' then 'Form I-9 documents'
        when 'identity_document' then 'Government identification'
        when 'social_security_document' then 'Social Security documentation'
        when 'drivers_license' then 'Driver’s license (only for roles that drive)'
        when 'resume' then 'Résumé'
        when 'education_certificate' then 'Education certificate'
        when 'cpr_certificate' then 'CPR or First Aid certificate'
        when 'l1ma_certificate' then 'L1MA certificate'
        when 'cpi_certificate' then 'CPI certificate'
        when 'pbs_certificate' then 'PBS certificate'
        else 'Agency-required hiring document' end,
      -- The I-9 step is met by the employee's choice: List A, or List B + List C.
      case when f.key = 'i9_documents' then c.uploads ? 'i9_list_a'
          or ((c.uploads ? 'identity_document' or c.uploads ? 'drivers_license') and c.uploads ? 'social_security_document')
        else c.uploads ? f.key end
    from person p join private.candidate_applications c on c.employee_id = p.user_id
    cross join lateral (
      select l.configuration from private.candidate_intake_links l
      where l.application_id = c.id and l.revoked_at is null
      order by l.created_at desc, l.id limit 1
    ) link
    cross join lateral jsonb_each_text(link.configuration) f
    where f.value = 'required'
    union all
    select 'training:' || t.id::text, t.topic_id,
      private.training_line_initialed(t.id) and coalesce((
        select s.next_due_on > p.today from public.training_signoffs s where s.requirement_id = t.id and not s.na
      ), true)
    from person p join public.training_requirements t on t.agency_id = p.agency_id and t.user_id = p.user_id
      and t.status <> 'waived_na'
  )
  select e.key, e.label, e.satisfied from evidence e;
$$;

-- Audit Me evidence (as in 20261203170000), plus the approved links.
create or replace function public.readiness_evidence(p_agency_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_agency_wide boolean;
  v_certs boolean;
  v_trainings boolean;
  v_events boolean;
  v_staff jsonb := '[]'::jsonb;
  v_staff_ids uuid[] := '{}';
  v_requirements jsonb;
  v_cert_rows jsonb := '[]'::jsonb;
  v_training_rows jsonb := '[]'::jsonb;
  v_event_count integer := 0;
begin
  if p_agency_id is null
     or not private.has_agency(p_agency_id)
     or not private.has_permission(p_agency_id, 'audit.read') then
    raise exception 'You do not have permission to read audit readiness.' using errcode = '42501';
  end if;

  v_agency_wide := private.role_key_in(p_agency_id, '{administrator,program_manager,auditor,hr}');
  -- Same readers as the app: CertificateManager, the training roster, GER.
  v_certs := private.has_permission(p_agency_id, 'hr.view_staff')
    or private.has_permission(p_agency_id, 'certificates.manage')
    or private.role_key_in(p_agency_id, '{auditor}');
  v_trainings := private.has_permission(p_agency_id, 'hr.view_staff')
    or private.role_key_in(p_agency_id, '{program_manager,auditor}');
  v_events := private.has_permission(p_agency_id, 'individuals.view')
    and not private.role_key_in(p_agency_id, '{hr}');

  if v_certs or v_trainings then
    -- Auditors are outside reviewers, not staff whose records are due.
    select coalesce(array_agg(s.user_id), '{}'),
           coalesce(jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'name', s.full_name, 'role_key', s.role_key
           ) order by s.full_name, s.user_id), '[]'::jsonb)
      into v_staff_ids, v_staff
    from (
      select distinct on (m.user_id)
        m.user_id, p.full_name, coalesce(m.role_key, m.role::text) as role_key
      from memberships m
      join profiles p on p.id = m.user_id
      where m.agency_id = p_agency_id
        and p.active
        and (m.expires_on is null or m.expires_on >= v_today)
        and coalesce(m.role_key, m.role::text) <> 'auditor'
        and (
          v_agency_wide
          or m.user_id = auth.uid()
          or (m.site_id is not null and private.can_read_site(p_agency_id, m.site_id))
          or exists (
            select 1
            from staff_assignments a
            left join individuals i on i.id = a.individual_id and i.agency_id = a.agency_id
            where a.agency_id = p_agency_id
              and a.user_id = m.user_id
              and a.starts_on <= v_today
              and (a.ends_on is null or a.ends_on >= v_today)
              and coalesce(a.site_id, i.site_id) is not null
              and private.can_read_site(p_agency_id, coalesce(a.site_id, i.site_id))
          )
        )
      order by m.user_id, m.site_id nulls first
    ) s;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'label', r.label, 'kind', r.kind, 'key', r.key,
    'record_keys', r.dmh_record_keys, 'dmh_requirement_id', r.dmh_requirement_id,
    'due_every_days', r.due_every_days, 'required_role_keys', r.required_role_keys
  ) order by r.label, r.id), '[]'::jsonb)
    into v_requirements
  from hr_readiness_requirements r
  where r.agency_id = p_agency_id and r.active and r.dmh_requirement_id is not null;

  -- Only records an active mapping asks for leave the database.
  if v_certs then
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', c.user_id, 'record_key', c.cert_name,
      'recorded_on', c.issued_on, 'expires_on', c.expires_on
    )), '[]'::jsonb)
      into v_cert_rows
    from staff_certificates c
    where c.agency_id = p_agency_id
      and c.user_id = any(v_staff_ids)
      and exists (
        select 1 from hr_readiness_requirements r
        where r.agency_id = p_agency_id and r.active
          and r.dmh_requirement_id is not null and r.kind = 'certificate'
          and lower(btrim(c.cert_name)) in (
            select lower(btrim(k)) from unnest(
              case when cardinality(r.dmh_record_keys) > 0 then r.dmh_record_keys else array[r.key] end
            ) k)
      );

    -- Certificates HR approved for a mapped certificate requirement, reported
    -- under the record name that mapping accepts.
    select v_cert_rows || coalesce(jsonb_agg(jsonb_build_object(
      'user_id', c.user_id, 'record_key', coalesce(r.dmh_record_keys[1], r.key),
      'recorded_on', c.issued_on, 'expires_on', c.expires_on
    )), '[]'::jsonb)
      into v_cert_rows
    from staff_certificates c
    join hr_readiness_requirements r on r.id = c.requirement_id and r.agency_id = c.agency_id
    where c.agency_id = p_agency_id
      and c.user_id = any(v_staff_ids)
      and r.active and r.dmh_requirement_id is not null and r.kind = 'certificate';
  end if;

  if v_trainings then
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', t.user_id, 'record_key', t.topic_id,
      'recorded_on', s.signed_on, 'expires_on', s.next_due_on
    )), '[]'::jsonb)
      into v_training_rows
    from training_requirements t
    join training_signoffs s on s.requirement_id = t.id and not s.na
    where t.agency_id = p_agency_id
      and t.user_id = any(v_staff_ids)
      and t.status <> 'waived_na'
      and private.training_line_initialed(t.id)
      and exists (
        select 1 from hr_readiness_requirements r
        where r.agency_id = p_agency_id and r.active
          and r.dmh_requirement_id is not null and r.kind = 'training'
          and lower(btrim(t.topic_id)) in (
            select lower(btrim(k)) from unnest(
              case when cardinality(r.dmh_record_keys) > 0 then r.dmh_record_keys else array[r.key] end
            ) k)
      );

    -- Certificates HR approved for a mapped training requirement, reported
    -- under the record name that mapping accepts.
    select v_training_rows || coalesce(jsonb_agg(jsonb_build_object(
      'user_id', c.user_id, 'record_key', coalesce(r.dmh_record_keys[1], r.key),
      'recorded_on', c.issued_on, 'expires_on', c.expires_on
    )), '[]'::jsonb)
      into v_training_rows
    from staff_certificates c
    join hr_readiness_requirements r on r.id = c.requirement_id and r.agency_id = c.agency_id
    where c.agency_id = p_agency_id
      and c.user_id = any(v_staff_ids)
      and r.active and r.dmh_requirement_id is not null and r.kind = 'training';
  end if;

  if v_events then
    select count(*)::integer into v_event_count
    from ger_reports g
    where g.agency_id = p_agency_id
      and g.status in ('submitted', 'approved')
      and (v_agency_wide or private.can_read_site(p_agency_id, g.site_id));
  end if;

  return jsonb_build_object(
    'staff', v_staff,
    'requirements', v_requirements,
    'certificates', jsonb_build_object(
      'state', case when v_certs then 'ok' else 'not_permitted' end, 'records', v_cert_rows),
    'trainings', jsonb_build_object(
      'state', case when v_trainings then 'ok' else 'not_permitted' end, 'records', v_training_rows),
    'event_reports', jsonb_build_object(
      'state', case when v_events then 'ok' else 'not_permitted' end, 'count', v_event_count)
  );
end;
$$;

notify pgrst, 'reload schema';

commit;
