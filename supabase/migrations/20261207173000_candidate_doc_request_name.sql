-- T13 (partner QA 2026-12-06): the "Request hiring documents" link page
-- showed no candidate name. The packet link names its candidate (invitedName);
-- a document-request link carries no invited identity of its own, so the
-- public payload had nothing to show. This returns a display-only
-- candidateName for follow-up links. The function body is otherwise
-- byte-identical to 20261206180000_audit_log_completeness.sql (hosted md5
-- 8585fbbf1f6b5e2b029188a8f187be6d verified 2026-12-07 before this change).
-- Idempotent: create or replace + re-stated grants.

create or replace function public.candidate_intake_public(p_token text, p_answers jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  link private.candidate_intake_links;
  field record;
  answer text;
  application private.candidate_applications;
  file_bytes bytea;
  file_type text;
  file_name text;
  manifest jsonb;
  entry jsonb;
  entry_bytes bytea;
  clean_manifest jsonb;
  manifest_meta jsonb;
  upload_key uuid;
  secret text;
  incoming_uploads jsonb := '{}';
  incoming_meta jsonb := '{}';
  i9_choice text;
  i9_keys text[] := '{}';
  stored jsonb;
  upload_bytes bigint := 0;
  clean_answers jsonb := '{}';
  invited text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into link from private.candidate_intake_links
    where token_hash = extensions.digest(p_token, 'sha256');
  if link.application_id is not null then
    perform 1 from private.candidate_intake_links where id = link.application_id for update;
  end if;
  select * into link from private.candidate_intake_links
    where token_hash = extensions.digest(p_token, 'sha256')
    and revoked_at is null and submitted_at is null and expires_at > clock_timestamp()
    for update;
  if not found then return null; end if;
  if link.application_id is not null then
    select * into application from private.candidate_applications where id = link.application_id for update;
    if not found or application.status not in ('additional_info','hired') then return null; end if;
  end if;
  if p_answers is null then
    -- The first open of a valid link starts the packet (pipeline: packet_in_progress).
    if link.opened_at is null then
      update private.candidate_intake_links set opened_at = now() where id = link.id;
    end if;
    -- An invited candidate sees the identity HR recorded; the form shows it locked.
    return jsonb_build_object('agency', (select name from public.agencies where id = link.agency_id),
      'fields', link.configuration, 'consentText', link.consent_text, 'followUp', link.application_id is not null)
      || case when link.invited_name is not null then jsonb_strip_nulls(jsonb_build_object(
        'invitedName', link.invited_name, 'invitedEmail', link.invited_email,
        'invitedPosition', link.invited_position)) else '{}'::jsonb end
      -- T13: a document-request (follow-up) link names its candidate the way
      -- the packet link does: the name on the submitted application, else the
      -- name HR recorded on the candidate record. Display only: nothing in
      -- the submit path reads it, and no identity field is locked by it.
      || case when link.application_id is not null then jsonb_strip_nulls(jsonb_build_object(
        'candidateName', coalesce(nullif(btrim(application.answers->>'name'), ''),
          (select nullif(btrim(r.invited_name), '') from private.candidate_intake_links r where r.id = link.application_id))))
        else '{}'::jsonb end;
  end if;
  if jsonb_typeof(p_answers) <> 'object' or octet_length(p_answers::text) > 44000000 then
    raise exception 'Application is too large or invalid.';
  end if;

  if application.upload_key_id is not null then
    upload_key := application.upload_key_id;
    select decrypted_secret into strict secret from vault.decrypted_secrets where id = upload_key;
  end if;

  -- Form I-9: the employee's choice decides which upload slots are read.
  if coalesce(link.configuration->>'i9_documents', 'hidden') <> 'hidden' then
    if p_answers ? 'i9_documents' and jsonb_typeof(p_answers->'i9_documents') <> 'string' then
      raise exception 'Enter valid field values.';
    end if;
    i9_choice := nullif(btrim(p_answers->>'i9_documents'), '');
    if i9_choice is not null and i9_choice not in ('list_a', 'list_b_c') then
      raise exception 'Enter valid field values.';
    end if;
    i9_keys := case i9_choice when 'list_a' then array['i9_list_a']
      when 'list_b_c' then array['identity_document', 'social_security_document'] else '{}' end;
  end if;

  for field in
    select c.key, c.value from jsonb_each_text(link.configuration) c where c.value <> 'hidden'
    union all
    select k, 'optional' from unnest(i9_keys) as k where not (link.configuration ? k)
  loop
    -- An invited candidate's name, email and position are the record's: any
    -- submitted value is ignored, so nobody can submit as someone else.
    invited := case field.key when 'name' then link.invited_name when 'email' then link.invited_email
      when 'position' then link.invited_position end;
    if invited is not null then
      clean_answers := clean_answers || jsonb_build_object(field.key, invited);
      continue;
    end if;
    if p_answers ? field.key and jsonb_typeof(p_answers->field.key) <> 'string' then
      raise exception 'Enter valid field values.';
    end if;
    answer := nullif(btrim(p_answers->>field.key), '');
    if field.key = 'i9_documents' then
      if i9_choice is not null then
        clean_answers := clean_answers || jsonb_build_object('i9_documents', i9_choice);
      end if;
      continue;
    end if;
    if field.key = 'additional_documents' and answer is not null then
      if answer !~ '^[A-Za-z0-9+/]+={0,2}$' then
        raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
      end if;
      begin
        manifest := convert_from(decode(answer, 'base64'), 'UTF8')::jsonb;
      exception when others then
        raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
      end;
      -- Two steps: SQL does not promise to short-circuit OR, and
      -- jsonb_array_length raises on a non-array.
      if jsonb_typeof(manifest) is distinct from 'array' then
        raise exception 'Attach between 1 and 10 additional documents.';
      end if;
      if jsonb_array_length(manifest) not between 1 and 10 then
        raise exception 'Attach between 1 and 10 additional documents.';
      end if;
      clean_manifest := '[]';
      manifest_meta := '[]';
      for entry in select value from jsonb_array_elements(manifest) loop
        if jsonb_typeof(entry) is distinct from 'object'
          or jsonb_typeof(entry->'name') is distinct from 'string'
          or jsonb_typeof(entry->'type') is distinct from 'string'
          or jsonb_typeof(entry->'data') is distinct from 'string'
          or entry->>'type' not in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic')
          or entry->>'data' !~ '^[A-Za-z0-9+/]+={0,2}$' then
          raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
        end if;
        if length(entry->>'name') > 200 then
          raise exception 'Keep each file name to 200 characters or fewer.';
        end if;
        if length(entry->>'data') > 13981016 then
          raise exception 'Keep each file at 10 MB or less.';
        end if;
        entry_bytes := decode(entry->>'data', 'base64');
        if octet_length(entry_bytes) > 10485760 then
          raise exception 'Keep each file at 10 MB or less.';
        end if;
        if private.candidate_upload_type(entry_bytes) is distinct from entry->>'type' then
          raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
        end if;
        upload_bytes := upload_bytes + octet_length(entry_bytes);
        if upload_bytes > 31457280 then
          raise exception 'Uploads total 30 MB or less.';
        end if;
        file_name := coalesce(private.candidate_upload_name(entry->>'name'), 'Document');
        clean_manifest := clean_manifest || jsonb_build_array(jsonb_build_object(
          'name', file_name, 'type', entry->>'type', 'data', entry->>'data'));
        manifest_meta := manifest_meta || jsonb_build_array(jsonb_build_object(
          'name', file_name, 'contentType', entry->>'type', 'size', octet_length(entry_bytes)));
      end loop;
      if upload_key is null then
        secret := encode(extensions.gen_random_bytes(32), 'hex');
        upload_key := vault.create_secret(secret);
      end if;
      incoming_uploads := incoming_uploads || jsonb_build_object(field.key,
        encode(extensions.pgp_sym_encrypt_bytea(convert_to(clean_manifest::text, 'UTF8'), secret, 'cipher-algo=aes256'), 'base64'));
      incoming_meta := incoming_meta || jsonb_build_object(field.key, jsonb_build_object('files', manifest_meta));
      continue;
    end if;
    if field.key in ('resume', 'education_certificate', 'cpr_certificate', 'l1ma_certificate', 'cpi_certificate',
       'pbs_certificate', 'identity_document', 'social_security_document', 'drivers_license', 'other_document',
       'i9_list_a') and answer is not null then
      if length(answer) > 13981016 then
        raise exception 'Keep each file at 10 MB or less.';
      end if;
      if answer !~ '^[A-Za-z0-9+/]+={0,2}$' then
        raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
      end if;
      file_bytes := decode(answer, 'base64');
      if octet_length(file_bytes) > 10485760 then
        raise exception 'Keep each file at 10 MB or less.';
      end if;
      file_type := private.candidate_upload_type(file_bytes);
      if file_type is null then
        raise exception 'Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.';
      end if;
      upload_bytes := upload_bytes + octet_length(file_bytes);
      if upload_bytes > 31457280 then
        raise exception 'Uploads total 30 MB or less.';
      end if;
      if upload_key is null then
        secret := encode(extensions.gen_random_bytes(32), 'hex');
        upload_key := vault.create_secret(secret);
      end if;
      file_name := case when jsonb_typeof(p_answers->(field.key || '__name')) = 'string'
        then private.candidate_upload_name(p_answers->>(field.key || '__name')) end;
      incoming_uploads := incoming_uploads || jsonb_build_object(field.key,
        encode(extensions.pgp_sym_encrypt_bytea(file_bytes, secret, 'cipher-algo=aes256'), 'base64'));
      incoming_meta := incoming_meta || jsonb_build_object(field.key,
        jsonb_build_object('contentType', file_type, 'fileName', file_name));
      continue;
    end if;
    if field.key = 'signature' and answer is not null then
      if length(answer) > 400000 or answer !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' then
        raise exception 'Draw a valid declaration signature.';
      end if;
      if substring(decode(substring(answer from 23), 'base64') from 1 for 16)
        <> decode('89504e470d0a1a0a0000000d49484452', 'hex') then
        raise exception 'Draw a valid declaration signature.';
      end if;
      clean_answers := clean_answers || jsonb_build_object(field.key, answer);
      continue;
    end if;
    if (field.value = 'required' and answer is null) or length(answer) > 4000 then
      raise exception 'Complete every required field and keep entries under 4,000 characters.';
    end if;
    if field.key = 'email' and answer is not null and (length(answer) > 254 or answer !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
      raise exception 'Enter a valid email address.';
    end if;
    if field.key in ('declaration', 'consent') and answer is not null and answer <> 'accepted' then
      raise exception 'Check the consent and declaration selections.';
    end if;
    if answer is not null then
      clean_answers := clean_answers || jsonb_build_object(field.key, answer);
    end if;
  end loop;
  -- The record is the source of truth even when the packet hides these fields.
  if link.invited_name is not null then
    clean_answers := clean_answers || jsonb_strip_nulls(jsonb_build_object('name', link.invited_name,
      'email', link.invited_email, 'position', link.invited_position));
  end if;
  if (clean_answers ? 'signature') and not (clean_answers ? 'declaration') then
    raise exception 'Accept the declaration before signing.';
  end if;
  -- A required I-9 step is met, counting documents sent earlier, by one List A
  -- document or by one List B (identity document or driver's license) plus one
  -- List C document. Which documents is always the employee's choice.
  if link.configuration->>'i9_documents' = 'required' then
    stored := coalesce(application.uploads, '{}') || incoming_uploads;
    if not (stored ? 'i9_list_a'
      or ((stored ? 'identity_document' or stored ? 'drivers_license') and stored ? 'social_security_document')) then
      raise exception 'Provide either one List A document, or one List B and one List C document.';
    end if;
  end if;

  update private.candidate_intake_links set submitted_at = now() where id = link.id;
  if link.application_id is null then
    insert into private.candidate_applications (id, answers, upload_key_id, uploads, upload_meta)
      values (link.id, clean_answers, upload_key, incoming_uploads, incoming_meta);
  else
    update private.candidate_applications
      set uploads = application.uploads || incoming_uploads, upload_meta = application.upload_meta || incoming_meta,
        -- Follow-ups only keep uploads, plus the employee's recorded I-9 choice.
        answers = case when clean_answers ? 'i9_documents'
          then application.answers || jsonb_build_object('i9_documents', clean_answers->'i9_documents')
          else application.answers end,
        upload_key_id = upload_key,
        status = case when application.status = 'hired' then 'hired' else 'review' end, updated_at = now()
      where id = application.id;
  end if;
  insert into public.audit_events (agency_id, action, target_type, target_id, metadata, detail)
    values (link.agency_id, case when link.application_id is null then 'candidate.submitted' else 'candidate.documents_submitted' end,
      'candidate_intake', coalesce(link.application_id, link.id), '{"actor":"intake_link"}',
      case when link.application_id is null
        then format('Application submitted by %s.', coalesce(nullif(btrim(clean_answers->>'name'), ''), 'a candidate'))
        else format('Documents submitted by %s.', coalesce(nullif(btrim(application.answers->>'name'), ''), 'a candidate'))
      end);
  insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id)
    values (link.agency_id, 'hr', 'candidate.submitted',
      case when link.application_id is null then 'Candidate application submitted' else 'Candidate documents submitted' end,
      'An application is ready for review in Employee Hub.', '/hub/candidates', 'candidate_intake',
      coalesce(link.application_id, link.id)::text);
  return '{"submitted":true}';
end;
$$;

revoke all on function public.candidate_intake_public(text, jsonb) from public;
grant execute on function public.candidate_intake_public(text, jsonb) to anon, authenticated;
