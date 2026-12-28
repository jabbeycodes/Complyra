-- T569 / T598 (DOC-LINK re-check F-336): a reachable document-request link.
--
-- request_documents already issued a private follow-up link (hashed token,
-- 7-day expiry, recorded in Activity), but HR could not see or resend it
-- afterwards: the list returned no name for a follow-up row and there was
-- no way to issue a new token once the one-time link box was hidden.
--
-- This re-states candidate_intake_manage (latest body:
-- 20261206180000_audit_log_completeness.sql) with two changes:
--   * list: a follow-up row carries the person's name (from the application
--     it serves), application_id, request_fields and issued_at.
--   * resend_request: a fresh token for an unanswered request (same row,
--     same documents, same post-hire / certificates.manage gate, one live
--     request per application, never past retention). Audited as
--     candidate.resend_request.
-- Idempotent: create or replace; grants are unchanged.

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
  new_name text;
  new_email text;
  new_position text;
  detail_text text;
  candidate_name text;
begin
  if not private.can_manage_candidates(p_agency) then
    raise exception 'Candidate management is unavailable.' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'expires_at', l.expires_at,
        'revoked_at', l.revoked_at, 'submitted_at', l.submitted_at, 'status', a.status,
        -- A record shows its invited identity before submission; after it the
        -- stored answers (which hold the same invited values) take over.
        -- T569: a document request (follow-up) link names the person it was
        -- sent to, from the application it belongs to.
        'candidate_name', coalesce(a.answers->>'name', l.invited_name, parent.answers->>'name'),
        'position', coalesce(a.answers->>'position', l.invited_position, parent.answers->>'position'),
        'email', coalesce(a.answers->>'email', l.invited_email, parent.answers->>'email'),
        'invited_name', l.invited_name, 'invited_email', l.invited_email, 'invited_position', l.invited_position,
        'link_sent_at', l.link_sent_at, 'opened_at', l.opened_at,
        -- Pre-submission stage of a candidate record. Null once submitted (the
        -- application status governs), and for legacy links and follow-ups.
        'pipeline', case when l.invited_name is null or l.application_id is not null or l.submitted_at is not null then null
          when l.link_sent_at is null then 'interview_passed'
          when l.opened_at is null then 'link_sent'
          else 'packet_in_progress' end,
        'follow_up', l.application_id is not null,
        -- T569: a document request's own facts: the application it serves,
        -- what it asks for, and when it was issued (created or re-sent).
        'application_id', l.application_id,
        'request_fields', case when l.application_id is not null then l.configuration end,
        'issued_at', case when l.application_id is not null then coalesce(l.link_sent_at, l.created_at) end,
        -- Enough for the row's missing-documents count; file contents stay out of the list.
        'documents', case when a.id is not null then (select coalesce(jsonb_agg(key order by key), '[]')
          from jsonb_object_keys(a.uploads) as keys(key)) end,
        'fields', case when a.id is not null then l.configuration end,
        'requested_documents', a.requested_documents) order by l.created_at desc)
      from private.candidate_intake_links l left join private.candidate_applications a on a.id = l.id
        left join private.candidate_applications parent on parent.id = l.application_id
      where l.agency_id = p_agency
    ), '[]');
  end if;
  if p_action in ('create', 'create_candidate') then
    -- 'create' is the legacy open link (kept so older links and callers keep
    -- working); the panel adds candidate records with 'create_candidate'.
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
    if p_action = 'create_candidate' then
      -- The packet is post-interview, pre-hire: candidate_field_keys() holds
      -- application documents and certifications only, so a candidate record
      -- can never carry the I-9 step or identity documents (those stay behind
      -- the hire gate in request_documents).
      if jsonb_typeof(p_payload->'name') is distinct from 'string'
        or jsonb_typeof(p_payload->'email') is distinct from 'string'
        or (p_payload ? 'position' and jsonb_typeof(p_payload->'position') not in ('string', 'null')) then
        raise exception 'Enter the candidate''s name and a valid email address.';
      end if;
      new_name := nullif(btrim(p_payload->>'name'), '');
      new_email := nullif(btrim(p_payload->>'email'), '');
      new_position := nullif(btrim(p_payload->>'position'), '');
      if new_name is null or length(new_name) > 200 then
        raise exception 'Enter the candidate''s name (up to 200 characters).';
      end if;
      -- Same rule the public RPC applies to an applicant's email.
      if new_email is null or length(new_email) > 254
        or new_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
        raise exception 'Enter a valid email address.';
      end if;
      if length(new_position) > 200 then
        raise exception 'Keep the position to 200 characters or fewer.';
      end if;
      -- No token yet: the link is issued separately (issue_link). expires_at
      -- holds the placeholder window until then; issuance resets it.
      insert into private.candidate_intake_links (agency_id, token_hash, configuration, consent_text, expires_at,
          retention_days, invited_name, invited_email, invited_position, link_days)
        values (p_agency, null, config,
          case when coalesce(config->>'consent', 'hidden') <> 'hidden' then consent end, now() + make_interval(days => days),
          retention, new_name, new_email, new_position, days)
        returning * into link;
    else
      token := encode(extensions.gen_random_bytes(32), 'hex');
      insert into private.candidate_intake_links (agency_id, token_hash, configuration, consent_text, expires_at, retention_days)
        values (p_agency, extensions.digest(token, 'sha256'), config,
          case when coalesce(config->>'consent', 'hidden') <> 'hidden' then consent end, now() + make_interval(days => days), retention)
        returning * into link;
    end if;
  else
    select * into link from private.candidate_intake_links where id = p_id and agency_id = p_agency for update;
    if not found then raise exception 'Candidate record unavailable.'; end if;
    if p_action = 'revoke' and link.revoked_at is null and link.submitted_at is null and link.token_hash is not null then
      update private.candidate_intake_links set revoked_at = now() where id = link.id;
    elsif p_action = 'issue_link' then
      -- Only a candidate record's own link: never a legacy open link, a
      -- follow-up request, or a record already submitted. A live link must be
      -- revoked first; reissuing after revoke or expiry replaces the hash, so
      -- the old token stops resolving. Issuing never changes what the packet
      -- asks for, so it cannot unlock the post-hire I-9 step.
      if link.invited_name is null or link.application_id is not null or link.submitted_at is not null then
        raise exception 'A link is unavailable for this record.';
      end if;
      if link.token_hash is not null and link.revoked_at is null and link.expires_at > clock_timestamp() then
        raise exception 'This candidate already has a live link. Revoke it before sending a new one.';
      end if;
      token := encode(extensions.gen_random_bytes(32), 'hex');
      update private.candidate_intake_links set token_hash = extensions.digest(token, 'sha256'),
          link_sent_at = now(), opened_at = null, revoked_at = null,
          expires_at = now() + make_interval(days => coalesce(link_days, 7))
        where id = link.id
        returning * into link;
    elsif p_action = 'resend_request' then
      -- T569: send a document request again. Tokens are stored only as a
      -- hash, so a lost link cannot be shown again; this issues a fresh
      -- token on the same request (the old one stops resolving), with the
      -- same documents and the same gates request_documents applies.
      if link.application_id is null or link.submitted_at is not null then
        raise exception 'Only an unanswered document request can be sent again.';
      end if;
      select * into application from private.candidate_applications where id = link.application_id for update;
      if not found or application.status not in ('submitted', 'review', 'additional_info', 'hired') then
        raise exception 'This application no longer accepts documents.';
      end if;
      if exists (select 1 from jsonb_each_text(link.configuration)
          where key in ('i9_documents','drivers_license','other_document'))
        and not (application.status = 'hired' and private.has_permission(p_agency, 'certificates.manage')) then
        raise exception 'Identity document requests are sent by certificate managers after hire.' using errcode = '42501';
      end if;
      -- One live request per application: any other open request closes.
      update private.candidate_intake_links set revoked_at = now()
        where application_id = application.id and id <> link.id and revoked_at is null and submitted_at is null;
      token := encode(extensions.gen_random_bytes(32), 'hex');
      update private.candidate_intake_links set token_hash = extensions.digest(token, 'sha256'),
          link_sent_at = now(), opened_at = null, revoked_at = null,
          expires_at = least(now() + interval '7 days',
            (select p.submitted_at from private.candidate_intake_links p where p.id = application.id)
              + make_interval(days => link.retention_days))
        where id = link.id
        returning * into link;
      if link.expires_at <= now() then
        raise exception 'This application has passed its retention period; a request link cannot be sent.';
      end if;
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
  candidate_name := coalesce(nullif(btrim(application.answers->>'name'), ''), link.invited_name, new_name);
  detail_text := case p_action
    when 'create' then format('Intake link created (expires in %s days; submitted records kept %s days).', days, retention)
    when 'create_candidate' then format('Candidate record created for %s (packet valid for %s days).', coalesce(candidate_name, 'a candidate'), days)
    when 'issue_link' then format('Intake link sent to %s.', coalesce(candidate_name, 'a candidate'))
    when 'revoke' then format('Intake link revoked for %s.', coalesce(candidate_name, 'a candidate'))
    when 'review' then format('Application for %s moved to Under review.', coalesce(candidate_name, 'a candidate'))
    when 'reject' then format('Application for %s rejected.', coalesce(candidate_name, 'a candidate'))
    when 'withdraw' then format('Application for %s withdrawn.', coalesce(candidate_name, 'a candidate'))
    when 'request_documents' then format('More documents requested from %s (%s).', coalesce(candidate_name, 'a candidate'),
      (select string_agg(key, ', ' order by key) from jsonb_each_text(config)))
    when 'resend_request' then format('Document request link sent again to %s (%s).', coalesce(candidate_name, 'a candidate'),
      (select string_agg(key, ', ' order by key) from jsonb_each_text(link.configuration)))
    when 'note' then format('HR note added to the application for %s.', coalesce(candidate_name, 'a candidate'))
    when 'download' then format('%s downloaded for %s.', replace(document_key, '_', ' '), coalesce(candidate_name, 'a candidate'))
    when 'preview' then format('%s previewed for %s.', replace(document_key, '_', ' '), coalesce(candidate_name, 'a candidate'))
    when 'detail' then format('Application for %s opened.', coalesce(candidate_name, 'a candidate'))
    else format('Candidate action %s recorded for %s.', p_action, coalesce(candidate_name, 'a candidate'))
  end;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (p_agency, auth.uid(), 'candidate.' || p_action, 'candidate_intake', coalesce(link.application_id, link.id), detail_text);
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
