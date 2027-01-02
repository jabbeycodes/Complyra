-- ============================================================================
-- AUDIT-1 (2026-12-06): the Activity log is server-fed, but as an audit trail
-- it was incomplete and under-attributed (simulation Phase 19, angle A):
--
--   1. Raw clock-ins / clock-outs wrote no audit event at all — the only
--      trace was an unattributed accountability entry.
--   2. Missed-punch reports and their approval/denial wrote no audit event.
--   3. Password-reset events named the requester and the reason but never
--      the recipient, so the log could not prove whose password was reset.
--   4. A family of writers (candidate intake, employee activation and
--      onboarding) inserted audit rows with no detail at all, so those
--      entries rendered as a heading and a timestamp.
--
-- This migration closes those gaps at the write layer:
--   1. A trigger on hr_punches audits self-recorded punches (hub + kiosk).
--      Manager-added punches keep their own audited RPC path
--      (timeclock.punch_added / punch_edited) and correction punches are
--      covered by the missed-punch decision entry, so neither is doubled.
--   2. Triggers on hr_missed_punch_reports audit the report and its decision,
--      naming the staff member and the deciding manager.
--   3. private.write_password_reset now names the recipient in the detail
--      (and records target_name in metadata).
--   4. Every detail-less writer in the candidate / activation / onboarding
--      functions is replaced with a version that writes a meaningful detail
--      line — who, what, and for whom — from the values it already holds.
--      The candidate functions below are re-created from their current
--      definitions (20261206100000, candidate records) with only the audit
--      detail added; their behavior is unchanged.
--
-- Idempotent: functions are "create or replace"; triggers are dropped before
-- they are created.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Self-recorded punches (hub + kiosk) write an audit event.
-- ----------------------------------------------------------------------------

create or replace function private.audit_hr_punch_clock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  staff_name text;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.staff_id,
    case new.kind
      when 'in' then 'timeclock.clock_in'
      when 'out' then 'timeclock.clock_out'
      when 'break_in' then 'timeclock.break_in'
      else 'timeclock.break_out'
    end,
    'hr_punch', new.id,
    format('%s %s at %s.', coalesce(staff_name, 'A staff member'),
      case new.kind
        when 'in' then 'clocked in'
        when 'out' then 'clocked out'
        when 'break_in' then 'started a break'
        else 'ended a break'
      end,
      to_char(new.punched_at at time zone 'America/Chicago', 'Mon DD, YYYY, HH12:MI AM')),
    jsonb_build_object('staff_id', new.staff_id, 'kind', new.kind,
      'punched_at', new.punched_at, 'source', new.source));
  return null;
end;
$$;

revoke all on function private.audit_hr_punch_clock() from public;

drop trigger if exists hr_punches_audit_clock on public.hr_punches;
create trigger hr_punches_audit_clock after insert on public.hr_punches
for each row when (new.source in ('hub', 'kiosk'))
execute function private.audit_hr_punch_clock();

-- ----------------------------------------------------------------------------
-- 2. Missed-punch reports: filing and decision are audited.
-- ----------------------------------------------------------------------------

create or replace function private.audit_missed_punch_reported()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  staff_name text;
  claimed text;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  claimed := concat_ws(', ',
    case when new.claimed_in_at is not null
      then 'in ' || to_char(new.claimed_in_at at time zone 'America/Chicago', 'HH12:MI AM') end,
    case when new.claimed_out_at is not null
      then 'out ' || to_char(new.claimed_out_at at time zone 'America/Chicago', 'HH12:MI AM') end);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.staff_id, 'timeclock.missed_punch_reported',
    'hr_missed_punch_report', new.id,
    format('%s reported a missed punch for %s (%s). Reason: %s',
      coalesce(staff_name, 'A staff member'), new.work_date, claimed, new.reason),
    jsonb_build_object('staff_id', new.staff_id, 'work_date', new.work_date,
      'claimed_in_at', new.claimed_in_at, 'claimed_out_at', new.claimed_out_at));
  return null;
end;
$$;

revoke all on function private.audit_missed_punch_reported() from public;

drop trigger if exists hr_missed_punch_reports_audit_reported on public.hr_missed_punch_reports;
create trigger hr_missed_punch_reports_audit_reported after insert on public.hr_missed_punch_reports
for each row execute function private.audit_missed_punch_reported();

create or replace function private.audit_missed_punch_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  staff_name text;
  manager_name text;
begin
  select full_name into staff_name from public.profiles where id = new.staff_id;
  select full_name into manager_name from public.profiles where id = new.reviewed_by;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, new.reviewed_by,
    case new.status
      when 'approved' then 'timeclock.missed_punch_approved'
      else 'timeclock.missed_punch_denied'
    end,
    'hr_missed_punch_report', new.id,
    format('%s %s %s''s missed-punch report for %s.%s',
      coalesce(manager_name, 'A manager'),
      case new.status when 'approved' then 'approved' else 'denied' end,
      coalesce(staff_name, 'a staff member'),
      new.work_date,
      case when nullif(btrim(coalesce(new.review_note, '')), '') is not null
        then ' Note: ' || new.review_note else '' end),
    jsonb_build_object('staff_id', new.staff_id, 'work_date', new.work_date,
      'status', new.status, 'review_note', new.review_note));
  return null;
end;
$$;

revoke all on function private.audit_missed_punch_decided() from public;

drop trigger if exists hr_missed_punch_reports_audit_decided on public.hr_missed_punch_reports;
create trigger hr_missed_punch_reports_audit_decided after update of status on public.hr_missed_punch_reports
for each row when (old.status = 'pending' and new.status in ('approved', 'denied'))
execute function private.audit_missed_punch_decided();

-- ----------------------------------------------------------------------------
-- 3. Password resets name the recipient.
-- ----------------------------------------------------------------------------

create or replace function private.write_password_reset(
  p_agency uuid, p_target uuid, p_actor uuid, p_name text, p_reason text
) returns void language plpgsql set search_path = '' as $$
declare
  target_name text;
begin
  select full_name into target_name from public.profiles where id = p_target;
  insert into public.audit_events(agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency, p_actor, 'member.password_reset', 'profile', p_target,
    p_name || ' requested a password reset for ' || coalesce(target_name, 'a staff member')
      || '. Reason: ' || p_reason,
    jsonb_build_object('actor_name', p_name, 'target_name', target_name, 'reason', p_reason));
  insert into public.notifications(agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
  values (p_agency, p_target, 'password_reset', 'Password reset',
    p_name || ' requested a password reset for your account.', '/', 'profile', p_target::text);
end;
$$;


-- ----------------------------------------------------------------------------
-- 4. The detail-less writers now write a detail line.
-- ----------------------------------------------------------------------------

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
        'candidate_name', coalesce(a.answers->>'name', l.invited_name),
        'position', coalesce(a.answers->>'position', l.invited_position),
        'email', coalesce(a.answers->>'email', l.invited_email),
        'invited_name', l.invited_name, 'invited_email', l.invited_email, 'invited_position', l.invited_position,
        'link_sent_at', l.link_sent_at, 'opened_at', l.opened_at,
        -- Pre-submission stage of a candidate record. Null once submitted (the
        -- application status governs), and for legacy links and follow-ups.
        'pipeline', case when l.invited_name is null or l.application_id is not null or l.submitted_at is not null then null
          when l.link_sent_at is null then 'interview_passed'
          when l.opened_at is null then 'link_sent'
          else 'packet_in_progress' end,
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
        'invitedPosition', link.invited_position)) else '{}'::jsonb end;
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

create or replace function private.sweep_candidate_intake() returns void
language sql security definer set search_path = '' as $$
  with purged as (
    delete from private.candidate_intake_links
    where application_id is null and coalesce(submitted_at, revoked_at, expires_at) + make_interval(days => retention_days) <= now()
    returning id, agency_id
  )
  insert into public.audit_events (agency_id, action, target_type, target_id, metadata, detail)
    select agency_id, 'candidate.purged', 'candidate_intake', id, '{"actor":"retention_job"}',
      'Unused intake link purged by the retention sweep.' from purged;
$$;

create or replace function public.employee_provision(
  p_actor uuid, p_agency uuid, p_employee uuid, p_candidate uuid, p_input jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_role text;
  target_role text := p_input->>'roleKey';
  capability public.app_role;
  candidate private.candidate_applications;
  applicant_name text;
  email text;
  name text;
  starts date := coalesce((p_input->>'startDate')::date, (now() at time zone 'America/Chicago')::date);
  site uuid := nullif(p_input->>'siteId', '')::uuid;
  supervisor uuid := nullif(p_input->>'supervisorId', '')::uuid;
  expiry date := (p_input->>'expiresOn')::date;
  employment_type text := p_input->>'employmentType';
  shift text := nullif(btrim(p_input->>'shift'), '');
  starts_min integer := (p_input->>'startMinute')::integer;
  ends_min integer := (p_input->>'endMinute')::integer;
  days smallint[];
  secret text;
  agency_code text;
begin
  select m.role_key into actor_role
    from public.memberships m
    join public.profiles pr on pr.id = m.user_id and pr.active
    join public.agency_roles r on r.agency_id = m.agency_id and r.template_key = m.role_key
    where m.agency_id = p_agency and m.user_id = p_actor
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and r.permissions->'members.invite' = 'true'::jsonb;
  if actor_role is null or (target_role = 'administrator' and actor_role <> 'administrator')
    or (p_candidate is not null and actor_role not in ('administrator','hr')) then
    raise exception 'You cannot provision this employee.' using errcode = '42501';
  end if;

  select a.agency_code into agency_code from public.agencies a
    where a.id = p_agency and a.active and a.status = 'active';
  if agency_code is null then raise exception 'Agency unavailable.'; end if;
  capability := case target_role when 'dsp' then 'dsp' when 'administrator' then 'administrator'
    when 'house_manager' then 'manager' when 'program_manager' then 'manager' when 'nurse' then 'nurse'
    when 'hr' then 'hr' when 'auditor' then 'auditor' end;
  if capability is null or not exists (select 1 from public.agency_roles r
    where r.agency_id = p_agency and r.template_key = target_role) then
    raise exception 'Choose an available role.';
  end if;

  if site is not null and not exists (select 1 from public.sites s where s.id = site and s.agency_id = p_agency) then
    raise exception 'Choose a site in this agency.';
  end if;
  if supervisor is not null and not exists (select 1 from public.memberships m
    join public.profiles pr on pr.id = m.user_id and pr.active
    where m.user_id = supervisor and m.agency_id = p_agency
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)) then
    raise exception 'Choose an active supervisor in this agency.';
  end if;
  if target_role = 'auditor' and expiry is null then raise exception 'Auditors require an access end date.'; end if;
  if expiry is not null and expiry < greatest(starts, (now() at time zone 'America/Chicago')::date) then
    raise exception 'Membership expiration must be on or after the start date.';
  end if;

  if p_candidate is not null then
    perform 1 from private.candidate_intake_links where id = p_candidate and agency_id = p_agency for update;
    if not found then raise exception 'Application unavailable.'; end if;
    select * into candidate from private.candidate_applications where id = p_candidate for update;
    if not found or candidate.status not in ('submitted','review','additional_info') then
      raise exception 'The application is no longer available to hire.';
    end if;
    applicant_name := nullif(btrim(candidate.answers->>'name'), '');
    if site is null or supervisor is null or employment_type is null or p_input->>'startDate' is null then
      raise exception 'Choose a site, supervisor, employment type, and start date.';
    end if;
    if employment_type <> 'prn' and shift is null then
      raise exception 'Choose a standing shift.';
    end if;
  end if;

  if employment_type = 'prn' then shift := null; end if;

  name := coalesce(applicant_name, nullif(btrim(p_input->>'fullName'), ''));
  email := coalesce(nullif(btrim(p_input->>'email'), ''), candidate.answers->>'email');
  if name is null or length(name) > 200 or email is null or length(email) > 254
    or email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid employee name and contact email.';
  end if;
  if shift is not null then
    if site is null or length(shift) > 80 or jsonb_typeof(p_input->'days') is distinct from 'array'
      or starts_min is null or ends_min is null or starts_min not between 0 and 1439
      or ends_min not between 0 and 1439 or ends_min = starts_min then
      raise exception 'Choose valid shift hours and days.';
    end if;
    select array_agg(distinct value::smallint order by value::smallint) into days
      from jsonb_array_elements_text(p_input->'days');
    if days is null or exists (select 1 from unnest(days) d where d is null or d not between 0 and 6) then
      raise exception 'Choose valid shift days.';
    end if;
  end if;

  update public.profiles pr
    set home_agency_id = p_agency, username = p_input->>'username', full_name = name,
      job_title = coalesce(nullif(btrim(p_input->>'jobTitle'), ''), candidate.answers->>'position', target_role),
      active = false, must_change_password = false, hired_on = starts, supervisor_id = supervisor,
      employment_type = p_input->>'employmentType'
    where pr.id = p_employee and pr.home_agency_id is null
      and pr.email = lower(p_input->>'username') || '@' || lower(agency_code) || '.complyrer.user';
  if not found then raise exception 'Employee account unavailable.'; end if;

  insert into public.staff_assignments (agency_id, user_id, site_id, starts_on)
    select p_agency, p_employee, s.id, starts from public.sites s where s.agency_id = p_agency
      and (s.id = site or (site is null and target_role in ('house_manager','nurse')));
  if shift is not null then
    insert into public.hr_staffing_patterns (agency_id, site_id, staff_id, shift_label, days, windows,
      weekly_hours, effective_from, created_by)
    values (p_agency, site, p_employee, shift, days,
      jsonb_build_array(jsonb_build_object(
        'start', to_char(make_time(starts_min / 60, starts_min % 60, 0), 'HH24:MI'),
        'end', to_char(make_time(ends_min / 60, ends_min % 60, 0), 'HH24:MI'))),
      cardinality(days) * ((ends_min - starts_min + 1440) % 1440) / 60.0, starts, p_actor);
  end if;

  secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.employee_activations(user_id, agency_id, role_key, site_id, site_required, membership_expires_on,
    contact_email, token_hash, expires_at, created_by)
  values(p_employee, p_agency, target_role, site, site is not null, expiry, email,
    extensions.digest(secret, 'sha256'), now() + interval '3 days', p_actor);
  if p_candidate is not null then
    if candidate.answers ? 'emergency_name' and candidate.answers ? 'emergency_phone' then
      insert into public.hr_emergency_contacts (agency_id, staff_id, contact_name, relationship, phone, updated_by)
        values (p_agency, p_employee, candidate.answers->>'emergency_name',
          coalesce(candidate.answers->>'emergency_relationship', ''), candidate.answers->>'emergency_phone', p_actor);
    end if;
    update private.candidate_applications set status = 'hired', employee_id = p_employee, updated_at = now()
      where id = p_candidate;
    update private.candidate_intake_links set revoked_at = now()
      where application_id = p_candidate and revoked_at is null and submitted_at is null;
  end if;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
    values (p_agency, p_actor, 'employee.provisioned', 'profile', p_employee,
      jsonb_build_object('role', target_role, 'applicationId', p_candidate),
      format('Employee account created for %s as %s; activation link issued.', name, target_role));
  return jsonb_build_object('token', secret, 'employeeId', p_employee, 'email', email);
end;
$$;

create or replace function public.employee_activation_finish(p_employee uuid, p_claim uuid, p_success boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare invitation private.employee_activations;
declare capability public.app_role;
begin
  select * into invitation from private.employee_activations
    where user_id = p_employee and claimed_by = p_claim and activated_at is null for update;
  if not found then return false; end if;
  if p_success is distinct from true then
    update private.employee_activations set claimed_by = null, claimed_at = null where user_id = p_employee;
    return false;
  end if;
  if not exists (select 1 from public.agencies a where a.id = invitation.agency_id and a.active and a.status = 'active')
    or not exists (select 1 from public.agency_roles r
      where r.agency_id = invitation.agency_id and r.template_key = invitation.role_key) then
    raise exception 'Employee access requires HR review.';
  end if;
  if invitation.site_required and invitation.site_id is null then
    raise exception 'The assigned site is no longer available.';
  end if;
  capability := case invitation.role_key when 'dsp' then 'dsp' when 'administrator' then 'administrator'
    when 'house_manager' then 'manager' when 'program_manager' then 'manager' when 'nurse' then 'nurse'
    when 'hr' then 'hr' when 'auditor' then 'auditor' end;
  insert into public.memberships (agency_id, user_id, role, role_key, site_id, expires_on)
    values (invitation.agency_id, p_employee, capability, invitation.role_key, invitation.site_id,
      invitation.membership_expires_on);
  update public.profiles set active = true where id = p_employee and home_agency_id = invitation.agency_id;
  update private.employee_activations set activated_at = now(), token_hash = null,
    claimed_by = null, claimed_at = null where user_id = p_employee;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (invitation.agency_id, p_employee, 'employee.activated', 'profile', p_employee,
      format('%s activated their employee account.',
        coalesce((select full_name from public.profiles where id = p_employee), 'A new employee')));
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
    values (invitation.agency_id, p_employee, 'employee.activated', 'Your employee account is active',
      'Open Employee Hub to see your onboarding requirements.', '/hub/binder', 'profile', p_employee::text);
  return true;
end;
$$;

create or replace function public.employee_activation_manage(p_agency uuid, p_employee uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare token text;
declare invite private.employee_activations;
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee activation unavailable.' using errcode = '42501'; end if;
  select * into invite from private.employee_activations where agency_id = p_agency and user_id = p_employee for update;
  if not found or invite.activated_at is not null then raise exception 'No pending employee activation.'; end if;
  if invite.role_key = 'administrator' and not private.role_key_in(p_agency, '{administrator}') then
    raise exception 'Only an administrator can manage this invitation.' using errcode = '42501';
  end if;
  if invite.claimed_at > now() - interval '10 minutes' then raise exception 'Activation is currently in progress.'; end if;
  if p_action = 'renew' then token := encode(extensions.gen_random_bytes(32), 'hex');
  elsif p_action is distinct from 'revoke' then raise exception 'Invalid activation action.'; end if;
  update private.employee_activations set
    token_hash = extensions.digest(token, 'sha256'), expires_at = now() + interval '3 days',
    claimed_at = null, claimed_by = null where user_id = p_employee;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (p_agency, auth.uid(), 'employee.activation_' || p_action, 'profile', p_employee,
      case p_action when 'renew' then
        format('Activation link reissued for %s (expires in 3 days).',
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'))
      else
        format('Activation link revoked for %s.',
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'))
      end);
  return jsonb_build_object('token', token);
end;
$$;

create or replace function public.employee_onboarding(p_agency uuid, p_employee uuid, p_action text default 'view',
  p_key text default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actual_reason text := nullif(btrim(p_reason), '');
begin
  if not private.can_manage_candidates(p_agency) or not exists (
    select 1 from private.employee_activations where agency_id = p_agency and user_id = p_employee
  ) then raise exception 'Employee onboarding unavailable.' using errcode = '42501'; end if;
  if p_action = 'exception' then
    if actual_reason is null or length(actual_reason) > 2000 or p_key = 'binder:setup' or not exists (
      select 1 from private.employee_onboarding_items(p_employee) where key = p_key and not satisfied
    ) then raise exception 'Choose an outstanding requirement and give an exception reason.'; end if;
    insert into private.employee_onboarding_exceptions (user_id, requirement_key, reason, recorded_by)
      values (p_employee, p_key, actual_reason, auth.uid()) on conflict (user_id, requirement_key)
      do update set reason = excluded.reason, recorded_by = excluded.recorded_by, recorded_at = now();
  elsif p_action = 'revoke_exception' then
    delete from private.employee_onboarding_exceptions where user_id = p_employee and requirement_key = p_key;
    if not found then raise exception 'No exception on file.'; end if;
  elsif p_action = 'view' then
    return private.employee_onboarding_view(p_employee);
  else
    raise exception 'Unknown onboarding action.';
  end if;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
    values (p_agency, auth.uid(), 'employee.onboarding_' || p_action, 'profile', p_employee,
      jsonb_build_object('requirement', p_key, 'reason', actual_reason),
      case p_action
        when 'exception' then format('Exception recorded for %s: %s — %s.',
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'), p_key, actual_reason)
        when 'revoke_exception' then format('Exception removed for %s: %s.',
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'), p_key)
        else format('Onboarding action %s recorded for %s.', p_action,
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'))
      end);
  return private.employee_onboarding_view(p_employee);
end;
$$;

create or replace function public.employee_onboarding_assign(p_agency uuid, p_employee uuid,
  p_kind text, p_key text, p_due date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare employee private.employee_activations;
declare document_id uuid;
declare current_site uuid;
declare inserted integer;
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee onboarding unavailable.' using errcode = '42501'; end if;
  select * into employee from private.employee_activations
    where agency_id = p_agency and user_id = p_employee and activated_at is not null for update;
  if not found then raise exception 'This employee has not activated their account.'; end if;
  select m.site_id into current_site from public.memberships m where m.agency_id = p_agency and m.user_id = p_employee;
  if not found then raise exception 'This employee no longer belongs to the agency.'; end if;
  if p_kind = 'training' then
    if p_key is null or p_key !~ '^chk-[1-5]-[0-9]{2}$' or current_site is null then
      raise exception 'Choose a site checklist topic.';
    end if;
    insert into public.training_requirements (agency_id, user_id, topic_id, site_id, source, due_on)
    select p_agency, p_employee, p_key, current_site, 'checklist', p_due
    where not exists (select 1 from public.training_requirements t
      where t.agency_id = p_agency and t.user_id = p_employee and t.site_id = current_site
        and t.topic_id = p_key and t.individual_id is null)
    on conflict do nothing;
  elsif p_kind = 'document' then
    select d.id into document_id from public.hr_documents d where d.agency_id = p_agency and d.active
      and d.id = p_key::uuid and (nullif(btrim(d.body), '') is not null or nullif(btrim(d.file_url), '') is not null);
    if not found then raise exception 'Choose an active, readable HR document.'; end if;
    insert into private.employee_onboarding_documents (user_id, document_id, assigned_by)
      values (p_employee, document_id, auth.uid()) on conflict do nothing;
  else
    raise exception 'Unknown assignment type.';
  end if;
  get diagnostics inserted = row_count;
  if inserted > 0 then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
      values (p_agency, auth.uid(), 'employee.onboarding_assigned', 'profile', p_employee,
        jsonb_build_object('kind', p_kind, 'key', p_key, 'dueOn', p_due),
        format('%s requirement %s assigned to %s%s.', initcap(p_kind), p_key,
          coalesce((select full_name from public.profiles where id = p_employee), 'an employee'),
          case when p_due is not null then format(' (due %s)', p_due) else '' end));
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
      values (p_agency, p_employee, 'employee.onboarding_assigned', 'New onboarding requirement',
        case when p_kind = 'document' then 'Open Documents to acknowledge the assigned item.' else 'Open Training to see your new topic.' end,
        case when p_kind = 'document' then '/hub/documents' else '/training' end,
        'profile', p_employee::text);
  end if;
  return private.employee_onboarding_view(p_employee);
end;
$$;

create or replace function private.sweep_employee_onboarding() returns void
language plpgsql security definer set search_path = '' as $$
declare employee record;
declare status text;
declare day_key text := (now() at time zone 'America/Chicago')::date::text;
begin
  insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select l.agency_id, 'hr', 'candidate.review_reminder', 'Candidate application needs attention',
      case when a.status = 'additional_info' then 'Requested candidate documents are still outstanding.'
        else 'An application is waiting for review in Employee Hub.' end,
      '/hub/candidates', 'candidate_intake', a.id::text, 'candidate:review:' || a.id || ':' || day_key
    from private.candidate_applications a join private.candidate_intake_links l on l.id = a.id
    join public.agencies g on g.id = l.agency_id and g.active and g.status = 'active'
    where a.status in ('submitted','review','additional_info') and day_key::date - (a.updated_at at time zone 'America/Chicago')::date >= 2
      and (day_key::date - (a.updated_at at time zone 'America/Chicago')::date) % 7 = 2
    on conflict do nothing;

  for employee in select a.*, p.hired_on, p.full_name as employee_name from private.employee_activations a
    join public.profiles p on p.id = a.user_id and p.active
    join public.agencies g on g.id = a.agency_id and g.active and g.status = 'active'
    join public.memberships m on m.agency_id = a.agency_id and m.user_id = a.user_id
    where a.activated_at is not null and (m.expires_on is null or m.expires_on >= day_key::date) order by a.user_id for update of a loop
    status := private.employee_onboarding_view(employee.user_id)->>'status';
    if status <> employee.last_onboarding_status then
      update private.employee_activations set last_onboarding_status = status where user_id = employee.user_id;
      insert into public.audit_events (agency_id, action, target_type, target_id, metadata, detail)
        values (employee.agency_id, 'employee.onboarding_status', 'profile', employee.user_id,
          jsonb_build_object('status', status, 'actor', 'onboarding_job'),
          format('Onboarding status changed to %s for %s (automatic check).', status,
            coalesce(employee.employee_name, 'an employee')));
      insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
        values (employee.agency_id, employee.user_id, 'employee.onboarding_status', 'Onboarding status updated',
          case status when 'complete' then 'You are fully onboarded.' else 'You have outstanding onboarding requirements.' end,
          '/hub/binder', 'profile', employee.user_id::text);
    end if;
    if status = 'partial' and employee.hired_on < day_key::date
      and (day_key::date - employee.hired_on) % 7 = 0 then
      insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
        values (employee.agency_id, employee.user_id, null, 'employee.onboarding_reminder',
            'Onboarding requirements due', 'Check your binder and outstanding HR documents.', '/hub/binder',
            'profile', employee.user_id::text, 'onboarding:staff:' || employee.user_id || ':' || day_key),
          (employee.agency_id, null, 'hr', 'employee.onboarding_reminder',
            'Employee onboarding needs review', 'Review the outstanding requirements in Employee Hub.', '/hub/candidates',
            'profile', employee.user_id::text, 'onboarding:hr:' || employee.user_id || ':' || day_key)
        on conflict do nothing;
    end if;
  end loop;
end;
$$;
