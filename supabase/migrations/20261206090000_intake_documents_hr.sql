-- Candidate intake documents + HR review.
--
-- * New application-stage uploads (L1MA, CPI, PBS certificates and an
--   additional-documents bucket) and the post-hire I-9 List A document.
-- * Upload rules move from "PDFs totaling 2 MB" to PDF/JPG/PNG/HEIC detected
--   by magic bytes, 10 MB per file and 30 MB per submission.
-- * Form I-9 is an employee-choice step (8 U.S.C. 1324b): HR requests
--   "i9_documents" and the employee chooses one List A document, or one
--   List B plus one List C document. HR can no longer request the identity or
--   Social Security document by name. A driver's license stays requestable as
--   a separate requirement for roles that drive.
-- * Previews are their own audit-logged action (candidate.preview).
-- * Per-upload metadata (detected content type + sanitized file name) and the
--   map of documents HR has requested are kept beside the encrypted uploads.
--
-- The encryption scheme is unchanged: every payload is pgp_sym_encrypt_bytea
-- with the application's Vault key, stored base64 in candidate_applications.uploads.

alter table private.candidate_applications
  add column if not exists upload_meta jsonb not null default '{}',
  add column if not exists requested_documents jsonb not null default '{}';

create or replace function private.candidate_field_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['name','email','phone','address','position','availability','education','employment_history',
    'emergency_name','emergency_relationship','emergency_phone','emergency_contacts','references','consent','declaration','signature','resume','education_certificate','cpr_certificate',
    'l1ma_certificate','cpi_certificate','pbs_certificate','additional_documents'];
$$;

-- Content type from the file's own first bytes; null when it is not a PDF,
-- JPEG, PNG or HEIC. HEIC is an ISO BMFF file: "ftyp" at bytes 4-8 and a HEIF
-- brand at bytes 8-12.
create or replace function private.candidate_upload_type(p_bytes bytea) returns text
language sql immutable set search_path = '' as $$
  select case
    when substring(p_bytes from 1 for 5) = '\x255044462d'::bytea then 'application/pdf'
    when substring(p_bytes from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg'
    when substring(p_bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png'
    when substring(p_bytes from 5 for 4) = '\x66747970'::bytea
      and substring(p_bytes from 9 for 4) in ('\x68656963'::bytea, '\x68656978'::bytea,
        '\x68657663'::bytea, '\x6d696631'::bytea, '\x6d736631'::bytea) then 'image/heic'
  end;
$$;

-- Display name only: path separators and control characters removed, 200 characters max.
create or replace function private.candidate_upload_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select left(nullif(btrim(regexp_replace(p_name, '[/\\[:cntrl:]]+', '', 'g')), ''), 200);
$$;

revoke all on function private.candidate_upload_type(bytea), private.candidate_upload_name(text)
  from public, anon, authenticated;

create or replace function public.candidate_intake_manage(
  p_agency uuid, p_action text, p_id uuid default null, p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  link private.candidate_intake_links;
  application private.candidate_applications;
  token text;
  config jsonb := p_payload->'fields';
  consent text := nullif(btrim(p_payload->>'consent_text'), '');
  days integer;
  retention integer;
  document_key text;
  secret text;
  encoded text;
  manifest jsonb;
  note text;
  next_status text;
begin
  if not private.can_manage_candidates(p_agency) then
    raise exception 'Candidate management is unavailable.' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'expires_at', l.expires_at,
        'revoked_at', l.revoked_at, 'submitted_at', l.submitted_at, 'status', a.status,
        'candidate_name', a.answers->>'name', 'position', a.answers->>'position', 'email', a.answers->>'email',
        'follow_up', l.application_id is not null,
        -- Enough for the row's missing-documents count; file contents stay out of the list.
        'documents', case when a.id is not null then (select coalesce(jsonb_agg(key order by key), '[]')
          from jsonb_object_keys(a.uploads) as keys(key)) end,
        'fields', case when a.id is not null then l.configuration end,
        'requested_documents', a.requested_documents) order by l.created_at desc)
      from private.candidate_intake_links l left join private.candidate_applications a on a.id = l.id
      where l.agency_id = p_agency
    ), '[]');
  end if;
  if p_action = 'create' then
    days := (p_payload->>'days')::integer;
    retention := (p_payload->>'retention_days')::integer;
    if retention is null or retention not between 30 and 365 or days is null or days not between 1 and 30 or jsonb_typeof(config) is distinct from 'object'
      or exists (select 1 from jsonb_each_text(config) f where not f.key = any(private.candidate_field_keys())
        or f.value is null or f.value not in ('required', 'optional', 'hidden'))
      or not exists (select 1 from jsonb_each_text(config) f where f.value in ('required', 'optional'))
      or ((config->>'signature' is distinct from 'hidden' and config ? 'signature')
        and coalesce(config->>'declaration', 'hidden') = 'hidden')
      or (config->>'signature' = 'required' and config->>'declaration' <> 'required') then
      raise exception 'Check field configuration, signature settings, and expiration.';
    end if;
    if coalesce(config->>'consent', 'hidden') <> 'hidden' and (consent is null or length(consent) > 4000) then
      raise exception 'Enter the consent text when consent is shown.';
    end if;
    token := encode(extensions.gen_random_bytes(32), 'hex');
    insert into private.candidate_intake_links (agency_id, token_hash, configuration, consent_text, expires_at, retention_days)
      values (p_agency, extensions.digest(token, 'sha256'), config,
        case when coalesce(config->>'consent', 'hidden') <> 'hidden' then consent end, now() + make_interval(days => days), retention)
      returning * into link;
  else
    select * into link from private.candidate_intake_links where id = p_id and agency_id = p_agency for update;
    if not found then raise exception 'Candidate record unavailable.'; end if;
    if p_action = 'revoke' and link.revoked_at is null and link.submitted_at is null then
      update private.candidate_intake_links set revoked_at = now() where id = link.id;
    elsif p_action in ('detail', 'review', 'reject', 'withdraw', 'note', 'download', 'preview', 'request_documents') then
      select * into application from private.candidate_applications where id = link.id for update;
      if not found then raise exception 'Candidate record unavailable.'; end if;
      next_status := case p_action when 'review' then 'review' when 'reject' then 'rejected'
        when 'withdraw' then 'withdrawn' end;
      if next_status is not null then
        if application.status not in ('submitted','review','additional_info') or application.status = next_status then
          raise exception 'This status change is unavailable.';
        end if;
        update private.candidate_applications set status = next_status, updated_at = now() where id = link.id;
        update private.candidate_intake_links set revoked_at = now()
          where application_id = application.id and revoked_at is null and submitted_at is null;
      elsif p_action = 'request_documents' then
        if application.status not in ('submitted', 'review', 'additional_info', 'hired')
          or jsonb_typeof(config) is distinct from 'object'
          or config = '{}'
          or exists (select 1 from jsonb_each_text(config)
            where value is null or value not in ('required', 'optional')
              or (key not in ('resume','education_certificate','cpr_certificate',
                    'l1ma_certificate','cpi_certificate','pbs_certificate','additional_documents') and not (
                -- Post-hire only. Form I-9 documents are requested as one
                -- employee-choice step, never by document; the driver's
                -- license is a separate requirement for roles that drive.
                application.status = 'hired' and private.has_permission(p_agency, 'certificates.manage')
                and key in ('i9_documents','drivers_license','other_document')
              ))) then
          raise exception 'Select documents to request for an open application.';
        end if;
        update private.candidate_intake_links set revoked_at = now()
          where application_id = application.id and revoked_at is null and submitted_at is null;
        token := encode(extensions.gen_random_bytes(32), 'hex');
        insert into private.candidate_intake_links (agency_id, token_hash, configuration, expires_at, retention_days, application_id)
          values (p_agency, extensions.digest(token, 'sha256'), config,
            least(now() + interval '7 days', link.submitted_at + make_interval(days => link.retention_days)),
            link.retention_days, application.id);
        update private.candidate_applications set
          status = case when status = 'hired' then status else 'additional_info' end,
          requested_documents = requested_documents || config,
          updated_at = now()
          where id = link.id;
      elsif p_action in ('download', 'preview') then
        -- A preview is a download shown in the panel: same gates, its own audit action.
        document_key := p_payload->>'key';
        if document_key in ('identity_document','social_security_document','drivers_license','other_document','i9_list_a')
          and not private.has_permission(p_agency, 'certificates.manage') then
          raise exception 'Candidate document unavailable.' using errcode = '42501';
        end if;
        select decrypted_secret into secret from vault.decrypted_secrets where id = application.upload_key_id;
        if secret is null or document_key is null or not (application.uploads ? document_key) then
          raise exception 'Candidate document unavailable.';
        end if;
        if document_key = 'additional_documents' then
          manifest := convert_from(extensions.pgp_sym_decrypt_bytea(
            decode(application.uploads->>document_key, 'base64'), secret), 'UTF8')::jsonb;
        else
          encoded := translate(encode(extensions.pgp_sym_decrypt_bytea(
            decode(application.uploads->>document_key, 'base64'), secret), 'base64'), E'\n', '');
        end if;
      elsif p_action = 'note' then
        note := nullif(btrim(p_payload->>'note'), '');
        if note is null or length(note) > 4000 then raise exception 'Enter a note of up to 4,000 characters.'; end if;
        update private.candidate_applications set notes = notes || jsonb_build_array(
          jsonb_build_object('note', note, 'actor', auth.uid(), 'at', now())), updated_at = now() where id = link.id;
      end if;
    else
      raise exception 'Candidate action unavailable.';
    end if;
  end if;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id)
    values (p_agency, auth.uid(), 'candidate.' || p_action, 'candidate_intake', coalesce(link.application_id, link.id));
  if p_action in ('download', 'preview') then
    if manifest is not null then
      return jsonb_build_object('files', coalesce((
        select jsonb_agg(jsonb_build_object('name', f->>'name', 'contentType', f->>'type', 'base64', f->>'data') order by ordinality)
        from jsonb_array_elements(manifest) with ordinality as files(f, ordinality)
      ), '[]'));
    end if;
    return jsonb_build_object('base64', encoded,
      'contentType', coalesce(application.upload_meta->document_key->>'contentType', 'application/pdf'),
      'fileName', application.upload_meta->document_key->>'fileName');
  end if;
  if p_action = 'detail' then
    return jsonb_build_object('answers', application.answers, 'consent_text', link.consent_text, 'notes', application.notes, 'status', application.status,
      'documents', (select coalesce(jsonb_agg(key order by key), '[]') from jsonb_object_keys(application.uploads) as keys(key)),
      'fields', link.configuration, 'requested_documents', application.requested_documents,
      'upload_meta', application.upload_meta);
  end if;
  return jsonb_build_object('id', link.id, 'token', token);
end;
$$;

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
    return jsonb_build_object('agency', (select name from public.agencies where id = link.agency_id),
      'fields', link.configuration, 'consentText', link.consent_text, 'followUp', link.application_id is not null);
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
  insert into public.audit_events (agency_id, action, target_type, target_id, metadata)
    values (link.agency_id, case when link.application_id is null then 'candidate.submitted' else 'candidate.documents_submitted' end,
      'candidate_intake', coalesce(link.application_id, link.id), '{"actor":"intake_link"}');
  insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id)
    values (link.agency_id, 'hr', 'candidate.submitted',
      case when link.application_id is null then 'Candidate application submitted' else 'Candidate documents submitted' end,
      'An application is ready for review in Employee Hub.', '/hub/candidates', 'candidate_intake',
      coalesce(link.application_id, link.id)::text);
  return '{"submitted":true}';
end;
$$;

-- Employee onboarding (20261205000519) lists each required hiring document a
-- follow-up link asks for. Unchanged except the hire_document rows: the I-9
-- step is satisfied by the employee's choice of documents, and the newer
-- certificate keys get their own labels.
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
            and private.onboarding_evidence_matches(r.key, c.cert_name)
        )
        when 'training' then exists (
          select 1 from public.training_requirements t
          join public.training_signoffs s on s.requirement_id = t.id and not s.na
          where t.agency_id = p.agency_id and t.user_id = p.user_id and t.status <> 'waived_na'
            and private.training_line_initialed(t.id)
            and coalesce(s.next_due_on, s.signed_on + r.due_every_days, 'infinity'::date) > p.today
            and private.onboarding_evidence_matches(r.key, t.topic_id)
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

revoke all on function private.employee_onboarding_items(uuid) from public, anon, authenticated;

revoke all on function public.candidate_intake_manage(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.candidate_intake_manage(uuid, text, uuid, jsonb) to authenticated;
revoke all on function public.candidate_intake_public(text, jsonb) from public;
grant execute on function public.candidate_intake_public(text, jsonb) to anon, authenticated;
