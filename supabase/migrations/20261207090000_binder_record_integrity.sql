-- ============================================================================
-- BINDER-INTEGRITY (2026-12-07): binder record integrity — partner QA
-- binder completion test findings, items 1–3.
--
--   1. Wallet "obtained on" dates (MVR and any item flagged
--      withObtainedDate) can now be saved on a file already on file, not
--      only as part of an upload. A verified file's date is part of the
--      verified record: when someone who cannot verify changes it, the
--      guard sends the file back to awaiting verification (the same rule
--      a re-upload follows). Verifiers (certificates.manage, administrator,
--      HR) may correct it in place.
--   2. The staff emergency contact gains an optional address.
--   3. Binder document uploads, re-uploads, verifications, returns for
--      correction, and obtained-date changes write attributed audit events
--      (AUDIT-1 follow-up; PR #407 left binder documents out of scope).
--      Each entry names the actor, the staff member whose binder it is,
--      the document, and the action, following 20261206180000's trigger
--      pattern.
--
-- Idempotent: "add column if not exists", constraints dropped before they
-- are added, functions "create or replace", triggers dropped before they
-- are created.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 2. Emergency contact address (optional).
-- ----------------------------------------------------------------------------

alter table public.hr_emergency_contacts
  add column if not exists address text;

alter table public.hr_emergency_contacts
  drop constraint if exists hr_emergency_contacts_address_length;
alter table public.hr_emergency_contacts
  add constraint hr_emergency_contacts_address_length
  check (address is null or length(address) <= 500);

-- ----------------------------------------------------------------------------
-- 1. Binder document guard: re-created from 20261031130000 unchanged, plus
--    the verified-date rule (marked BINDER-INTEGRITY below).
-- ----------------------------------------------------------------------------

create or replace function private.hr_binder_documents_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
    if v_uid is not null then
      new.uploaded_by := v_uid;
      -- A new row is always a fresh upload awaiting verification.
      new.status := 'on_file';
      new.verified_by := null;
      new.verified_by_name := null;
      new.verified_at := null;
      new.return_note := null;
    end if;
    return new;
  end if;

  if new.agency_id is distinct from old.agency_id
     or new.binder_id is distinct from old.binder_id
     or new.staff_id is distinct from old.staff_id
     or new.item_key is distinct from old.item_key
     or new.created_at is distinct from old.created_at then
    raise exception 'A binder document''s identity cannot change.'
      using errcode = 'P0001';
  end if;
  new.updated_at := now();

  -- Verification transitions: only certificates.manage holders, and the
  -- stamp names the caller.
  if new.status in ('verified', 'returned') and old.status is distinct from new.status then
    if not (
      (select private.has_permission(new.agency_id, 'certificates.manage'))
      or (select private.role_key_in(new.agency_id, array['administrator', 'hr']))
    ) then
      raise exception 'Only HR can verify or return a binder document.'
        using errcode = 'P0001';
    end if;
    if new.status = 'verified' then
      new.verified_by := v_uid;
      new.verified_at := now();
      new.return_note := null;
    else
      if length(btrim(coalesce(new.return_note, ''))) = 0 then
        raise exception 'A reason is required to send a document back.'
          using errcode = 'P0001';
      end if;
      new.verified_by := null;
      new.verified_by_name := null;
      new.verified_at := null;
    end if;
  end if;

  -- BINDER-INTEGRITY: the obtained date of a verified file is part of the
  -- verified record. A change by someone who cannot verify sends the file
  -- back to awaiting verification; verifiers may correct it in place.
  if v_uid is not null
     and old.status = 'verified'
     and new.status = 'verified'
     and new.obtained_on is distinct from old.obtained_on
     and not (
       (select private.has_permission(new.agency_id, 'certificates.manage'))
       or (select private.role_key_in(new.agency_id, array['administrator', 'hr']))
     ) then
    new.status := 'on_file';
    new.verified_by := null;
    new.verified_by_name := null;
    new.verified_at := null;
  end if;

  -- A re-upload (file fields change) resets the row to awaiting
  -- verification, whoever sent it back before.
  if new.file_name is distinct from old.file_name
     or new.storage_path is distinct from old.storage_path
     or new.file_size is distinct from old.file_size then
    new.status := 'on_file';
    new.verified_by := null;
    new.verified_by_name := null;
    new.verified_at := null;
    new.return_note := null;
    new.uploaded_by := coalesce(v_uid, old.uploaded_by);
    new.uploaded_at := now();
  end if;
  return new;
end;
$$;

revoke all on function private.hr_binder_documents_guard() from public;

-- ----------------------------------------------------------------------------
-- 3. Binder document events are audited.
-- ----------------------------------------------------------------------------

-- The binder item's label for a document ("Motor vehicle record (MVR)"),
-- read from the binder the file belongs to; the item key when the label
-- cannot be found. The lookup is wrapped so that a change to how binders
-- store their item set can never block an upload — the audit entry falls
-- back to the key instead.
create or replace function private.binder_document_label(p_binder_id uuid, p_item_key text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_label text;
begin
  begin
    select item->>'label' into v_label
    from public.hr_binders b,
      jsonb_array_elements(case when jsonb_typeof(b.sections) = 'array' then b.sections else '[]'::jsonb end) section,
      jsonb_array_elements(case when jsonb_typeof(section->'items') = 'array' then section->'items' else '[]'::jsonb end) item
    where b.id = p_binder_id and item->>'key' = p_item_key
    limit 1;
  exception when others then
    v_label := null;
  end;
  return coalesce(nullif(btrim(v_label), ''), p_item_key);
end;
$$;

revoke all on function private.binder_document_label(uuid, text) from public;

create or replace function private.audit_binder_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor uuid;
  actor_name text;
  staff_name text;
  doc_label text;
  reupload boolean := false;
  obtained text;
  meta jsonb;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  doc_label := private.binder_document_label(new.binder_id, new.item_key);
  obtained := case when new.obtained_on is not null
    then to_char(new.obtained_on, 'Mon DD, YYYY') end;
  meta := jsonb_build_object('staff_id', new.staff_id, 'binder_id', new.binder_id,
    'item_key', new.item_key, 'document', doc_label, 'file_name', new.file_name,
    'status', new.status, 'obtained_on', new.obtained_on);

  -- A replacement changes the file fields, or (same file name and size,
  -- same storage path) is stamped with a new upload time by the client.
  if tg_op = 'UPDATE' then
    reupload := new.file_name is distinct from old.file_name
      or new.storage_path is distinct from old.storage_path
      or new.file_size is distinct from old.file_size
      or new.uploaded_at is distinct from old.uploaded_at;
  end if;

  -- Upload (a new row) or a replacement file.
  if tg_op = 'INSERT' or reupload then
    v_actor := coalesce(v_uid, new.uploaded_by);
    select full_name into actor_name from public.profiles where id = v_actor;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, v_actor,
      case when tg_op = 'INSERT' then 'binder.document_uploaded' else 'binder.document_replaced' end,
      'hr_binder_document', new.id,
      format('%s %s %s (%s) %s %s''s binder.%s',
        coalesce(actor_name, nullif(new.uploaded_by_name, ''), 'A staff member'),
        case when tg_op = 'INSERT' then 'uploaded' else 'replaced the file for' end,
        doc_label, new.file_name,
        case when tg_op = 'INSERT' then 'to' else 'in' end,
        coalesce(staff_name, 'a staff member'),
        case when obtained is not null then ' Obtained ' || obtained || '.' else '' end),
      meta);
    return null;
  end if;

  -- Verification.
  if new.status = 'verified' and old.status is distinct from 'verified' then
    v_actor := coalesce(new.verified_by, v_uid);
    select full_name into actor_name from public.profiles where id = v_actor;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, v_actor, 'binder.document_verified', 'hr_binder_document', new.id,
      format('%s verified %s (%s) in %s''s binder.%s',
        coalesce(actor_name, nullif(new.verified_by_name, ''), 'HR'),
        doc_label, new.file_name, coalesce(staff_name, 'a staff member'),
        case when obtained is not null then ' Obtained ' || obtained || '.' else '' end),
      meta);
  -- Return for correction.
  elsif new.status = 'returned' and old.status is distinct from 'returned' then
    v_actor := v_uid;
    select full_name into actor_name from public.profiles where id = v_actor;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, v_actor, 'binder.document_returned', 'hr_binder_document', new.id,
      format('%s returned %s (%s) to %s for correction. Note: %s',
        coalesce(actor_name, 'HR'), doc_label, new.file_name,
        coalesce(staff_name, 'a staff member'), coalesce(new.return_note, '')),
      meta || jsonb_build_object('return_note', new.return_note));
  end if;

  -- Obtained-date change on a file already on file.
  if new.obtained_on is distinct from old.obtained_on then
    v_actor := v_uid;
    select full_name into actor_name from public.profiles where id = v_actor;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, v_actor, 'binder.document_date_changed', 'hr_binder_document', new.id,
      format('%s %s the obtained date on %s''s %s (was %s).%s',
        coalesce(actor_name, 'A staff member'),
        case when new.obtained_on is null then 'cleared' else 'set' end,
        coalesce(staff_name, 'a staff member'), doc_label,
        coalesce(to_char(old.obtained_on, 'Mon DD, YYYY'), 'not set'),
        case
          when new.obtained_on is not null then ' New date: ' || obtained || '.'
          else ''
        end
        || case
          when old.status = 'verified' and new.status = 'on_file'
            then ' The file is awaiting verification again.'
          else ''
        end),
      meta || jsonb_build_object('previous_obtained_on', old.obtained_on));
  end if;

  return null;
end;
$$;

revoke all on function private.audit_binder_document() from public;

drop trigger if exists hr_binder_documents_audit on public.hr_binder_documents;
create trigger hr_binder_documents_audit after insert or update on public.hr_binder_documents
for each row execute function private.audit_binder_document();
