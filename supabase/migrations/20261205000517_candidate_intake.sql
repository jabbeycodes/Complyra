create extension if not exists supabase_vault with schema vault;

-- Applicant data is private and is only reachable through the scoped RPCs below.
create table private.candidate_intake_links (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies on delete cascade,
  token_hash bytea not null unique,
  configuration jsonb not null,
  consent_text text,
  expires_at timestamptz not null,
  retention_days integer not null check (retention_days between 30 and 365),
  revoked_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);

create table private.candidate_applications (
  id uuid primary key references private.candidate_intake_links on delete cascade,
  status text not null default 'submitted' check (status in ('submitted', 'review', 'additional_info', 'rejected', 'withdrawn')),
  answers jsonb not null,
  upload_key_id uuid,
  uploads jsonb not null default '{}',
  notes jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

alter table private.candidate_intake_links
  add column application_id uuid references private.candidate_applications on delete cascade;

create index candidate_intake_followup_idx
  on private.candidate_intake_links (application_id) where application_id is not null;

revoke all on private.candidate_intake_links, private.candidate_applications from public, anon, authenticated;

create function private.candidate_field_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['name','email','phone','address','position','availability','education','employment_history',
    'emergency_name','emergency_relationship','emergency_phone','emergency_contacts','references','consent','declaration','signature','resume','education_certificate','cpr_certificate'];
$$;

create function private.can_manage_candidates(p_agency uuid) returns boolean
language sql stable set search_path = '' as $$
  select private.has_permission(p_agency, 'members.invite') and exists (
    select 1 from public.memberships m join public.profiles p on p.id = m.user_id and p.active where m.agency_id = p_agency and m.user_id = auth.uid()
    and coalesce(m.role_key, m.role::text) in ('hr', 'administrator')
  );
$$;

create function public.candidate_intake_manage(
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
        'candidate_name', a.answers->>'name', 'position', a.answers->>'position', 'follow_up', l.application_id is not null) order by l.created_at desc)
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
    elsif p_action in ('detail', 'review', 'reject', 'withdraw', 'note', 'download', 'request_documents') then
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
              or (key not in ('resume','education_certificate','cpr_certificate') and not (
                application.status = 'hired' and private.has_permission(p_agency, 'certificates.manage')
                and key in ('identity_document','social_security_document','drivers_license','other_document')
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
          status = case when status = 'hired' then status else 'additional_info' end, updated_at = now()
          where id = link.id;
      elsif p_action = 'download' then
        document_key := p_payload->>'key';
        if document_key in ('identity_document','social_security_document','drivers_license','other_document')
          and not private.has_permission(p_agency, 'certificates.manage') then
          raise exception 'Candidate document unavailable.' using errcode = '42501';
        end if;
        select decrypted_secret into secret from vault.decrypted_secrets where id = application.upload_key_id;
        if secret is null or document_key is null or not (application.uploads ? document_key) then
          raise exception 'Candidate document unavailable.';
        end if;
        encoded := encode(extensions.pgp_sym_decrypt_bytea(decode(application.uploads->>document_key, 'base64'), secret), 'base64');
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
  if p_action = 'download' then
    return jsonb_build_object('base64', encoded);
  end if;
  if p_action = 'detail' then
    return jsonb_build_object('answers', application.answers, 'consent_text', link.consent_text, 'notes', application.notes, 'status', application.status,
      'documents', (select coalesce(jsonb_agg(key order by key), '[]') from jsonb_object_keys(application.uploads) as keys(key)));
  end if;
  return jsonb_build_object('id', link.id, 'token', token);
end;
$$;

create function public.candidate_intake_public(p_token text, p_answers jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  link private.candidate_intake_links;
  field record;
  answer text;
  application private.candidate_applications;
  file_bytes bytea;
  upload_key uuid;
  secret text;
  incoming_uploads jsonb := '{}';
  upload_bytes integer := 0;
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
  if jsonb_typeof(p_answers) <> 'object' or octet_length(p_answers::text) > 3300000 then
    raise exception 'Application is too large or invalid.';
  end if;

  if application.upload_key_id is not null then
    upload_key := application.upload_key_id;
    select decrypted_secret into strict secret from vault.decrypted_secrets where id = upload_key;
  end if;

  for field in select * from jsonb_each_text(link.configuration) where value <> 'hidden' loop
    if p_answers ? field.key and jsonb_typeof(p_answers->field.key) <> 'string' then
      raise exception 'Enter valid field values.';
    end if;
    answer := nullif(btrim(p_answers->>field.key), '');
    if field.key in ('resume', 'education_certificate', 'cpr_certificate', 'identity_document',
       'social_security_document', 'drivers_license', 'other_document') and answer is not null then
      if length(answer) > 2796204 or answer !~ '^[A-Za-z0-9+/]+={0,2}$' then
        raise exception 'Upload a PDF within the application size limit.';
      end if;
      file_bytes := decode(answer, 'base64');
      upload_bytes := upload_bytes + octet_length(file_bytes);
      if upload_bytes > 2097152 or substring(file_bytes from 1 for 5) <> convert_to('%PDF-', 'UTF8') then
        raise exception 'Upload PDFs totaling 2 MB or less.';
      end if;
      if upload_key is null then
        secret := encode(extensions.gen_random_bytes(32), 'hex');
        upload_key := vault.create_secret(secret);
      end if;
      incoming_uploads := incoming_uploads || jsonb_build_object(field.key,
        encode(extensions.pgp_sym_encrypt_bytea(file_bytes, secret, 'cipher-algo=aes256'), 'base64'));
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

  update private.candidate_intake_links set submitted_at = now() where id = link.id;
  if link.application_id is null then
    insert into private.candidate_applications (id, answers, upload_key_id, uploads)
      values (link.id, clean_answers, upload_key, incoming_uploads);
  else
    update private.candidate_applications
      set uploads = application.uploads || incoming_uploads, upload_key_id = upload_key,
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

revoke all on function public.candidate_intake_manage(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.candidate_intake_manage(uuid, text, uuid, jsonb) to authenticated;
revoke all on function public.candidate_intake_public(text, jsonb) from public;
grant execute on function public.candidate_intake_public(text, jsonb) to anon, authenticated;

-- Purge the application's data and encryption key together. Audit entries hold
-- only the record ID and remain available under the existing audit policy.
create function private.delete_candidate_upload_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.upload_key_id is not null then
    delete from vault.secrets where id = old.upload_key_id;
  end if;
  return old;
end;
$$;

create trigger delete_candidate_upload_key after delete on private.candidate_applications
for each row execute function private.delete_candidate_upload_key();

create function private.sweep_candidate_intake() returns void
language sql security definer set search_path = '' as $$
  with purged as (
    delete from private.candidate_intake_links
    where application_id is null and coalesce(submitted_at, revoked_at, expires_at) + make_interval(days => retention_days) <= now()
    returning id, agency_id
  )
  insert into public.audit_events (agency_id, action, target_type, target_id, metadata)
    select agency_id, 'candidate.purged', 'candidate_intake', id, '{"actor":"retention_job"}' from purged;
$$;

revoke all on function private.sweep_candidate_intake() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('candidate-intake-retention', '31 8 * * *', 'select private.sweep_candidate_intake()');
  end if;
end;
$$;

-- Branding is resolved from the verified link. The storage path stays on the server.
create function public.candidate_intake_logo(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select b.logo_path from private.candidate_intake_links l
  join public.agency_branding b on b.agency_id = l.agency_id
  where p_token ~ '^[0-9a-f]{64}$' and l.token_hash = extensions.digest(p_token, 'sha256')
    and l.revoked_at is null and l.submitted_at is null and l.expires_at > now()
    and (l.application_id is null or exists (
      select 1 from private.candidate_applications a where a.id = l.application_id and a.status in ('additional_info','hired')
    ));
$$;
revoke all on function public.candidate_intake_logo(text) from public, anon, authenticated;
grant execute on function public.candidate_intake_logo(text) to service_role;
