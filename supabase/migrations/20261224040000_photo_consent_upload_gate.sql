-- Photograph consent is enforced where the file is accepted, not only where
-- its record is written.
--
-- The first photo migration checked consent in add_individual_photo(), after
-- the upload. A refused record left the file stored on its own: unconsented,
-- unlinked, and still sensitive. The upload check itself now applies the same
-- consent rule, so a photograph the agency does not allow is never stored.
-- One consent decision is shared by both paths, and a file whose record was
-- refused for another reason (a future date, say) can be removed again by
-- someone who could have uploaded it. A file with a photo record is never
-- deleted through storage; replaced and removed photos stay on record.
-- Storage only deletes a file the caller can also see, so an editor can see
-- a file that has no record yet — theirs to clean up. Recorded files keep
-- exactly the audience they had.
begin;

-- 1. The shared consent decision ------------------------------------------

create or replace function private.photo_consent_allows(p_agency_id uuid, p_individual_id uuid)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_mode text := private.rule_value(p_agency_id, null, 'documentation.photo_consent') #>> '{}';
  v_consent text;
begin
  if v_mode = 'off' then return true; end if;
  v_consent := private.photograph_consent(p_agency_id, p_individual_id);
  if v_consent = 'declined' then return false; end if;
  return v_mode <> 'required' or v_consent = 'given';
end;
$$;

-- The record write keeps its own wording, on the same decision.
create or replace function private.assert_photo_consent(p_agency_id uuid, p_individual_id uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if private.photo_consent_allows(p_agency_id, p_individual_id) then return; end if;
  if private.photograph_consent(p_agency_id, p_individual_id) = 'declined' then
    raise exception 'Photograph consent was declined. A photo cannot be added.' using errcode = '42501';
  end if;
  raise exception 'Record photograph consent before adding a photo.' using errcode = '42501';
end;
$$;

-- 2. The upload gate --------------------------------------------------------

create or replace function private.can_upload_individual_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_agency_id uuid;
  v_individual_id uuid;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  v_agency_id := split_part(p_name, '/', 1)::uuid;
  v_individual_id := split_part(p_name, '/', 2)::uuid;
  return private.can_edit_individual_photo(v_agency_id, v_individual_id)
    and private.photo_consent_allows(v_agency_id, v_individual_id);
exception when invalid_text_representation then
  return false;
end;
$$;

-- 3. Cleaning up a file whose record was refused ----------------------------

-- Recorded files keep their audience. A file with no record yet is visible
-- only to someone who could have uploaded it: storage deletes nothing the
-- caller cannot see, and the cleanup below depends on finding the file.
create or replace function private.can_view_individual_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from individual_photos p where p.storage_path = p_name) then
    return exists (
      select 1 from individual_photos p
      where p.storage_path = p_name
        and private.can_read_individual(p.agency_id, p.individual_id)
        and (p.ended_at is null or private.role_key_in(p.agency_id, '{administrator}'))
    );
  end if;
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  return private.can_edit_individual_photo(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid);
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function private.can_delete_unlinked_individual_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  if exists (select 1 from individual_photos p where p.storage_path = p_name) then return false; end if;
  return private.can_edit_individual_photo(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid);
exception when invalid_text_representation then
  return false;
end;
$$;

drop policy if exists individual_photos_storage_delete on storage.objects;
create policy individual_photos_storage_delete on storage.objects
for delete to authenticated
using (bucket_id = 'individual-photos' and private.can_delete_unlinked_individual_photo(name));

revoke all on function private.photo_consent_allows(uuid, uuid),
  private.can_delete_unlinked_individual_photo(text)
  from public, anon, authenticated;
grant execute on function private.can_delete_unlinked_individual_photo(text) to authenticated;

commit;
