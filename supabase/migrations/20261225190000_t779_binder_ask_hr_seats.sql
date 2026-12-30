-- T779 follow-up: the people who verify binder documents can also ask for them.
--
-- 20261225140000 let only certificates.manage holders ask for a driver's
-- license or Form I-9 documents. Administrators do not hold that permission by
-- default, and most agencies have nobody in the HR seat, so in those agencies
-- nobody could ask. The binder already lets certificates.manage holders,
-- administrators and HR verify and return these same copies
-- (private.hr_binder_documents_guard); asking and cancelling now follow that
-- same rule. Nobody's certificate access changes, and the private document
-- links (candidate_intake_manage) still need certificates.manage.
--
-- request_binder_document and cancel_binder_request are otherwise unchanged.
-- Additive and idempotent. Apply before the app ships.

begin;

create or replace function private.acts_as_binder_hr(p_agency_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission(p_agency_id, 'certificates.manage')
    or private.role_key_in(p_agency_id, array['administrator', 'hr']);
$$;
revoke all on function private.acts_as_binder_hr(uuid) from public, anon;
grant execute on function private.acts_as_binder_hr(uuid) to authenticated;

drop policy if exists hr_binder_requests_select on public.hr_binder_requests;
create policy hr_binder_requests_select on public.hr_binder_requests
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (staff_id = (select auth.uid()) or (select private.acts_as_binder_hr(agency_id)))
);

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
     or not private.acts_as_binder_hr(p_agency_id) then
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
     or not private.acts_as_binder_hr(r.agency_id) then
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

notify pgrst, 'reload schema';

commit;
