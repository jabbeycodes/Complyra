-- T779: HR can ask any staff member for an identity document in the app, and
-- no identity link outlives the person's account.
--
-- Before this:
--   * The binder's "Request by private link" existed only for people hired
--     through Candidate intake. For everyone else the row offered nothing,
--     and nobody was ever told, in the app, that HR needed a document.
--   * Deactivating someone (20261222060000) ended their sign-in, reset links
--     and kiosk passes, but a private document link already sent to them kept
--     working for up to 7 days, and HR could send it again.
--
-- 1. hr_binder_requests: one request = one person + one identity item, open
--    for 7 days, cancellable, closed by the upload. It holds no token. The
--    notice opens the person's own binder, behind their own sign-in, so a
--    forwarded or leaked notice gives nobody anything. Written only by the
--    functions and triggers below.
-- 2. Deactivating or deleting an account closes the person's open document
--    links and requests, and no link can be made for them after that.
--
-- Additive and idempotent. Apply before the app ships.

begin;

create table if not exists public.hr_binder_requests (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  staff_id uuid not null,
  -- The two identity items a request may name (BINDER_REQUEST_FIELDS in
  -- src/features/newHireBinder/useBinderRequests.ts).
  item_key text not null check (item_key in ('drivers-license', 'i9-employment-eligibility')),
  requested_by uuid references public.profiles (id) on delete set null,
  requested_by_name text not null,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  cancelled_at timestamptz,
  answered_at timestamptz,
  foreign key (staff_id, agency_id) references public.profiles (id, home_agency_id) on delete cascade,
  constraint hr_binder_requests_window check (expires_at > requested_at),
  constraint hr_binder_requests_one_end check (cancelled_at is null or answered_at is null)
);
create index if not exists hr_binder_requests_staff_idx
  on public.hr_binder_requests (agency_id, staff_id, requested_at desc);
create unique index if not exists hr_binder_requests_one_open
  on public.hr_binder_requests (staff_id, item_key) where cancelled_at is null and answered_at is null;

alter table public.hr_binder_requests enable row level security;
alter table public.hr_binder_requests force row level security;
revoke all on public.hr_binder_requests from public, anon, authenticated;
grant select on public.hr_binder_requests to authenticated;

drop policy if exists hr_binder_requests_select on public.hr_binder_requests;
create policy hr_binder_requests_select on public.hr_binder_requests
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (staff_id = (select auth.uid())
    or (select private.has_permission(agency_id, 'certificates.manage')))
);
select private.apply_viewer_guard('public.hr_binder_requests'::regclass);

-- What an identity item is called in a sentence.
create or replace function private.binder_request_label(p_item_key text)
returns text language sql immutable set search_path = '' as $$
  select case p_item_key when 'drivers-license' then 'driver''s license'
    when 'i9-employment-eligibility' then 'Form I-9 documents' end;
$$;
revoke all on function private.binder_request_label(text) from public, anon, authenticated;

-- Ask ----------------------------------------------------------------------
create or replace function public.request_binder_document(p_agency_id uuid, p_staff_id uuid, p_item_key text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_label text := private.binder_request_label(p_item_key);
  v_actor_name text;
  v_staff_name text;
  r public.hr_binder_requests;
begin
  if v_actor is null or p_agency_id is null
     or not private.has_agency(p_agency_id)
     or not private.has_permission(p_agency_id, 'certificates.manage') then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if v_label is null then
    raise exception 'Choose the driver''s license or the Form I-9 documents.' using errcode = '22023';
  end if;
  if p_staff_id = v_actor then
    raise exception 'This is your own binder. Upload your copy here.' using errcode = '22023';
  end if;
  -- Locks the person: two asks at once, or an ask during a deactivation, wait.
  select p.full_name into v_staff_name
  from public.profiles p
  where p.id = p_staff_id and p.home_agency_id = p_agency_id
    and p.active and p.deactivated_at is null
    and exists (select 1 from public.memberships m
      where m.user_id = p.id and m.agency_id = p_agency_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date))
  for no key update;
  if not found then
    raise exception 'This person cannot sign in, so they cannot be asked in the app.' using errcode = '22023';
  end if;
  if exists (select 1 from public.hr_binder_documents d
    where d.agency_id = p_agency_id and d.staff_id = p_staff_id and d.item_key = p_item_key
      and d.status in ('on_file', 'verified')) then
    raise exception 'A copy is already on file.' using errcode = '23505';
  end if;

  select * into r from public.hr_binder_requests q
  where q.staff_id = p_staff_id and q.item_key = p_item_key
    and q.cancelled_at is null and q.answered_at is null
  for update;
  if found then
    if r.expires_at > now() then
      raise exception 'You already asked for this. They have until %.',
        to_char(r.expires_at at time zone 'America/Chicago', 'FMMonth FMDD, YYYY') using errcode = '23505';
    end if;
    update public.hr_binder_requests set cancelled_at = now() where id = r.id;
    delete from public.notifications
      where agency_id = p_agency_id and dedupe_key = 'document.requested:' || r.id;
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'HR') into v_actor_name
    from public.profiles p where p.id = v_actor;
  v_staff_name := coalesce(nullif(btrim(v_staff_name), ''), 'a staff member');
  insert into public.hr_binder_requests (agency_id, staff_id, item_key, requested_by, requested_by_name)
  values (p_agency_id, p_staff_id, p_item_key, v_actor, v_actor_name)
  returning * into r;

  insert into public.notifications
    (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (p_agency_id, p_staff_id, 'document.requested', 'HR needs your ' || v_label,
    'Upload a copy in your New Hire Binder by '
      || to_char(r.expires_at at time zone 'America/Chicago', 'FMMonth FMDD, YYYY') || '.',
    '/hub/binder', 'binder_request', r.id::text, 'document.requested:' || r.id);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency_id, v_actor, 'binder.document_requested', 'binder_request', r.id,
    v_actor_name || ' asked ' || v_staff_name || ' for their ' || v_label || '.',
    jsonb_build_object('staff_id', p_staff_id, 'item_key', p_item_key, 'expires_at', r.expires_at));
  return r.id;
end;
$$;

-- Cancel -------------------------------------------------------------------
create or replace function public.cancel_binder_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.hr_binder_requests;
  v_actor_name text;
  v_staff_name text;
begin
  select * into r from public.hr_binder_requests where id = p_request_id for update;
  if not found or auth.uid() is null
     or not private.has_agency(r.agency_id)
     or not private.has_permission(r.agency_id, 'certificates.manage') then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if r.cancelled_at is not null or r.answered_at is not null then
    raise exception 'This request is already closed.' using errcode = 'P0001';
  end if;
  update public.hr_binder_requests set cancelled_at = now() where id = r.id;
  delete from public.notifications
    where agency_id = r.agency_id and dedupe_key = 'document.requested:' || r.id;
  select coalesce(nullif(btrim(p.full_name), ''), 'HR') into v_actor_name from public.profiles p where p.id = auth.uid();
  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_staff_name from public.profiles p where p.id = r.staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (r.agency_id, auth.uid(), 'binder.document_request_cancelled', 'binder_request', r.id,
    v_actor_name || ' cancelled the request to ' || v_staff_name || ' for their ' || private.binder_request_label(r.item_key) || '.',
    jsonb_build_object('staff_id', r.staff_id, 'item_key', r.item_key));
end;
$$;

revoke all on function public.request_binder_document(uuid, uuid, text),
  public.cancel_binder_request(uuid) from public, anon;
grant execute on function public.request_binder_document(uuid, uuid, text),
  public.cancel_binder_request(uuid) to authenticated;

-- These entries are written only by the functions above.
drop policy if exists binder_request_audit_server_only on public.audit_events;
create policy binder_request_audit_server_only on public.audit_events as restrictive
for insert to authenticated
with check (action not in ('binder.document_requested', 'binder.document_request_cancelled'));

-- The file arriving answers the request, whoever uploaded it.
create or replace function private.answer_binder_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with answered as (
    update public.hr_binder_requests set answered_at = now()
    where staff_id = new.staff_id and agency_id = new.agency_id and item_key = new.item_key
      and cancelled_at is null and answered_at is null
    returning id
  )
  update public.notifications n set read_at = coalesce(n.read_at, now())
  from answered a
  where n.agency_id = new.agency_id and n.dedupe_key = 'document.requested:' || a.id;
  return null;
end;
$$;
revoke all on function private.answer_binder_request() from public, anon, authenticated;
drop trigger if exists hr_binder_documents_answer_request on public.hr_binder_documents;
create trigger hr_binder_documents_answer_request
after insert or update of file_name, storage_path, file_size, uploaded_at on public.hr_binder_documents
for each row when (new.status = 'on_file') execute function private.answer_binder_request();

-- No identity link outlives the account -------------------------------------
create or replace function private.close_document_links_on_deactivation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.candidate_intake_links l set revoked_at = now()
  from private.candidate_applications a
  where a.employee_id = new.id and l.application_id = a.id
    and l.revoked_at is null and l.submitted_at is null;
  with closed as (
    update public.hr_binder_requests set cancelled_at = now()
    where staff_id = new.id and cancelled_at is null and answered_at is null
    returning id, agency_id
  )
  delete from public.notifications n using closed c
  where n.agency_id = c.agency_id and n.dedupe_key = 'document.requested:' || c.id;
  return null;
end;
$$;
revoke all on function private.close_document_links_on_deactivation() from public, anon, authenticated;
drop trigger if exists profiles_close_document_links on public.profiles;
create trigger profiles_close_document_links
after update of active, deactivated_at on public.profiles
for each row when ((old.active and not new.active) or (old.deactivated_at is null and new.deactivated_at is not null))
execute function private.close_document_links_on_deactivation();

-- Guards the table, so every way of making or renewing a link is covered.
create or replace function private.refuse_deactivated_document_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deactivated timestamptz;
  v_deleted timestamptz;
begin
  -- The lock makes a link and a deactivation of the same person take turns, so
  -- neither can miss the other. A hire who has not started is inactive but
  -- neither deactivated nor deleted, and still gets a link.
  select p.deactivated_at, p.deleted_at into v_deactivated, v_deleted
  from private.candidate_applications a
  join public.profiles p on p.id = a.employee_id
  where a.id = new.application_id
  for share of p;
  if v_deleted is not null then
    raise exception 'This person deleted their account. Document links are closed.' using errcode = 'P0001';
  end if;
  if v_deactivated is not null then
    raise exception 'This person''s account is deactivated. Document links are closed.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_deactivated_document_link() from public, anon, authenticated;
drop trigger if exists candidate_intake_links_active_person on private.candidate_intake_links;
create trigger candidate_intake_links_active_person
before insert or update of token_hash on private.candidate_intake_links
for each row when (new.application_id is not null and new.revoked_at is null)
execute function private.refuse_deactivated_document_link();

-- Links already open for people deactivated or deleted before this migration.
update private.candidate_intake_links l set revoked_at = now()
from private.candidate_applications a join public.profiles p on p.id = a.employee_id
where l.application_id = a.id and (p.deactivated_at is not null or p.deleted_at is not null)
  and l.revoked_at is null and l.submitted_at is null;

notify pgrst, 'reload schema';

commit;
