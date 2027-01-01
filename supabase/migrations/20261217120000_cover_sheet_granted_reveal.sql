-- ============================================================================
-- T451 (major, sim retest of PR #475, 2026-12-16) + T449 (medium, same
-- surface): a GRANTED cover-sheet reveal works, and every reveal's Activity
-- entry carries full attribution.
--
-- Root cause of T451. public.cover_sheet_reveal() was already gated on the
-- permission (private.can_reveal_cover_sheet_values: role default OR an
-- active per-person grant), but nothing outside the HR seat could reach it:
--   * the hiring-manager entry point (public.cover_sheet_manager) built its
--     payload with private.cover_sheet_view(s, 'manager'), which withholds the
--     masked values from every non-HR viewer ('protected': true) regardless of
--     the permission; and
--   * the client rendered the eye control only for the HR audience.
-- So a house manager holding the grant still saw "Protected — HR only" with
-- no control. The authority was effectively the HR ROLE.
--
-- Fix (data half; the client half is in src/features/coverSheet):
--   1. private.cover_sheet_manager_view(s): the manager payload, plus — ONLY
--      when the caller holds hr.reveal_cover_sheet_values in the sheet's
--      agency right now (the same private.can_reveal_cover_sheet_values() the
--      reveal RPC uses, so the payload and the RPC can never disagree) — the
--      same MASKED values HR gets and 'protected': false. Never a full value;
--      the address stays withheld from the manager view as before.
--   2. public.cover_sheet_manager returns that view (body otherwise identical
--      to 20261213160000_applicant_cover_sheet.sql).
--   3. T449: public.cover_sheet_reveal's Activity entry now names the actor,
--      the cover sheet (candidate) and the field in its detail, and carries
--      actorName / candidateName / sheetId in its metadata. Time is the
--      entry's own timestamp. The value is never written anywhere. The
--      permission check, the single decrypt and the one-field return are
--      unchanged.
--
-- No new grant path: the per-person grant stays
-- hr_staff_permission_grants + set_pipeline_permission_grant() (logged), and
-- the check stays private.can_reveal_cover_sheet_values() — the established
-- grantable-permission pattern (private.can_read_activity_log,
-- private.can_manage_staff_assignments).
--
-- Idempotent: every function is create-or-replace.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. The hiring manager's view, masked values for a permission holder only.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_manager_view(s private.applicant_cover_sheets)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := private.cover_sheet_view(s, 'manager');
begin
  if private.can_reveal_cover_sheet_values(s.agency_id) then
    v := jsonb_set(v, '{section3}', (v->'section3') || jsonb_build_object(
      'protected', false,
      'dlState', s.dl_state,
      'ssnMasked', case when s.ssn_last4 is not null then '•••-••-' || s.ssn_last4 end,
      'dobMasked', case when s.dob_ciphertext is not null then '••/••/••••' end,
      'dlNumberMasked', case when s.dl_number_last4 is not null then '••••' || s.dl_number_last4 end));
  end if;
  return v;
end;
$$;
revoke all on function private.cover_sheet_manager_view(private.applicant_cover_sheets) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. The hiring-manager entry point returns that view.
-- ----------------------------------------------------------------------------

create or replace function public.cover_sheet_manager(
  p_action text, p_id uuid default null, p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.applicant_cover_sheets;
  previous text;
  payload jsonb := coalesce(p_payload, '{}');
begin
  if auth.uid() is null then
    raise exception 'Cover sheets are unavailable.' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id,
          'candidateName', coalesce(a.answers->>'name', l.invited_name),
          'position', coalesce(a.answers->>'position', l.invited_position),
          'state', c.state, 'updatedAt', c.updated_at,
          'yourTurn', c.state = 'hr_prefilled' and c.section2_locked_at is null)
        order by (c.state = 'hr_prefilled') desc, c.updated_at desc)
      from private.applicant_cover_sheets c
      left join private.candidate_intake_links l on l.id = c.candidate_id
      left join private.candidate_applications a on a.id = c.candidate_id
      where private.cover_sheet_is_manager(c)
    ), '[]');
  end if;

  select * into s from private.applicant_cover_sheets where id = p_id for update;
  if not found or not private.cover_sheet_is_manager(s) then
    raise exception 'Cover sheet unavailable.' using errcode = '42501';
  end if;
  previous := s.state;

  if p_action = 'detail' then
    return private.cover_sheet_manager_view(s);
  elsif p_action in ('save_section2', 'submit_section2') then
    if s.section2_locked_at is not null then
      raise exception 'Section 2 is locked. HR must reopen it with a reason before it can change.';
    end if;
    if s.state <> 'hr_prefilled' then
      raise exception 'HR must finish Section 1 before the hiring manager section opens.';
    end if;
    s := private.cover_sheet_apply_section2(s, payload, p_action = 'submit_section2');
    if p_action = 'submit_section2' then
      s.section2_locked_at := now();
      s.section2_locked_by := auth.uid();
      s.state := 'manager_completed';
    end if;
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, case when p_action = 'submit_section2' then 'section2_submitted'
      else 'section2_saved' end, 2::smallint, null, previous);
    return private.cover_sheet_manager_view(s);
  end if;
  raise exception 'Cover sheet action unavailable.';
end;
$$;

revoke all on function public.cover_sheet_manager(text, uuid, jsonb) from public, anon;
grant execute on function public.cover_sheet_manager(text, uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. The reveal, with a fully attributed Activity entry (T449).
-- ----------------------------------------------------------------------------

create or replace function public.cover_sheet_reveal(p_agency uuid, p_id uuid, p_field text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s private.applicant_cover_sheets;
  secret text;
  cipher bytea;
  label text;
  plain text;
  actor_name text;
  candidate_name text;
begin
  -- Permission first, before anything about the sheet is looked up: a caller
  -- without the capability learns nothing (not even whether the sheet exists).
  if p_agency is null or not private.can_reveal_cover_sheet_values(p_agency) then
    raise exception 'You do not have permission to reveal protected values.' using errcode = '42501';
  end if;

  label := case p_field
    when 'ssn' then 'Social Security number'
    when 'dob' then 'date of birth'
    when 'dl_number' then 'driver''s license number'
  end;
  if label is null then
    raise exception 'That value cannot be revealed.';
  end if;

  select * into s from private.applicant_cover_sheets where id = p_id and agency_id = p_agency;
  if not found then
    raise exception 'Cover sheet unavailable.';
  end if;

  cipher := case p_field
    when 'ssn' then s.ssn_ciphertext
    when 'dob' then s.dob_ciphertext
    else s.dl_number_ciphertext
  end;
  if cipher is null or s.secret_key_id is null then
    -- Nothing on file to reveal; not a reveal, so nothing is logged.
    return jsonb_build_object('field', p_field, 'value', null);
  end if;

  select decrypted_secret into secret from vault.decrypted_secrets where id = s.secret_key_id;
  if secret is null then
    raise exception 'This value cannot be revealed right now.';
  end if;
  plain := extensions.pgp_sym_decrypt(cipher, secret);

  -- Who revealed it, and whose cover sheet (the same name the sheet shows).
  select full_name into actor_name from public.profiles where id = auth.uid();
  select coalesce(a.answers->>'name', l.invited_name) into candidate_name
    from private.candidate_intake_links l left join private.candidate_applications a on a.id = l.id
    where l.id = s.candidate_id;
  if candidate_name is null and s.employee_id is not null then
    select full_name into candidate_name from public.profiles where id = s.employee_id;
  end if;

  -- The record of the reveal: actor, sheet, field, time. NEVER the value.
  insert into private.applicant_cover_sheet_events (sheet_id, agency_id, event, section, actor_id, actor_kind,
      from_state, to_state, metadata)
    values (s.id, s.agency_id, 'value_revealed', 3, auth.uid(), 'user', s.state, s.state,
      jsonb_build_object('field', p_field));
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
    values (s.agency_id, auth.uid(), 'cover_sheet.value_revealed', 'applicant_cover_sheet', s.id,
      jsonb_strip_nulls(jsonb_build_object('sheetId', s.id, 'candidateId', s.candidate_id,
        'employeeId', s.employee_id, 'candidateName', candidate_name, 'actorName', actor_name,
        'section', 3, 'field', p_field)),
      format('%s revealed the full %s on the applicant cover sheet for %s (Section 3).',
        coalesce(nullif(btrim(actor_name), ''), 'A staff member'), label,
        coalesce(nullif(btrim(candidate_name), ''), 'a candidate')));

  return jsonb_build_object('field', p_field, 'value', plain);
end;
$$;

revoke all on function public.cover_sheet_reveal(uuid, uuid, text) from public, anon;
grant execute on function public.cover_sheet_reveal(uuid, uuid, text) to authenticated;

comment on function public.cover_sheet_reveal(uuid, uuid, text) is
  'T425/D58, T449/T451: returns ONE protected cover-sheet value (ssn | dob | dl_number) in full to a holder of hr.reveal_cover_sheet_values (role default or per-person grant — never the role alone). Every reveal writes a value_revealed cover-sheet event and a cover_sheet.value_revealed Activity entry naming actor, sheet (candidate) and field; neither carries the value.';

commit;
