-- ============================================================================
-- T425 / D58 (Joshua, 2026-12-15): HR full-value reveal for the Applicant
-- Cover Sheet's protected values.
--
-- T263 (20261213160000_applicant_cover_sheet.sql) shipped masked-only: the
-- full SSN, date of birth and driver's license number are encrypted at rest
-- with a per-sheet Vault key, and no RPC ever returns them. HR sometimes needs
-- the full value (a background-check vendor dispute, a form correction), so
-- this adds ONE controlled way to read a single value back:
--
--   1. New capability hr.reveal_cover_sheet_values. The HR template holds it
--      by default (seed refresh 20261216120100); an administrator can switch
--      it on or off for any role template, and grant it to — or revoke it
--      from — any one staff member through the existing per-person grant
--      path (hr_staff_permission_grants + set_pipeline_permission_grant(),
--      logged to the Activity log with actor + time).
--   2. public.cover_sheet_reveal(agency, sheet, field) is the ONLY path that
--      decrypts. It refuses (42501) unless the caller holds the capability in
--      that agency right now — role default or an active per-person grant —
--      and returns exactly one field's value, never the sheet. Every other RPC
--      is unchanged, so every other payload still carries masked values only.
--   3. Every reveal writes, in the same transaction, a cover-sheet event
--      ('value_revealed') and an Activity log entry
--      ('cover_sheet.value_revealed'): actor, the sheet, which field, time.
--      Neither ever carries the value, and nothing in this file raises,
--      notices or logs it.
--   4. Printouts stay masked (the print path renders from the masked detail
--      payload and never calls this RPC). No step-up re-auth in v1 (decided).
--
-- private.has_permission() is deliberately NOT redefined: it is a shared,
-- hot function whose body is a hand-coordinated union (#427 / #434). The new
-- capability's per-person branch lives in private.can_reveal_cover_sheet_values()
-- — the same shape as private.can_read_activity_log() for activity.read.
--
-- Idempotent: functions are create-or-replace, the event check and policies
-- are dropped before they are created.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Who may reveal: the capability from the person's role, or granted to
--    that one person (active grant, current membership, signed-in member).
-- ----------------------------------------------------------------------------

create or replace function private.can_reveal_cover_sheet_values(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, 'hr.reveal_cover_sheet_values'))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = 'hr.reveal_cover_sheet_values'
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.can_reveal_cover_sheet_values(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. The per-person grant path carries the new key. Bodies are the
--    20261208100000_isp_configuration_p1.sql definitions with the key added
--    to each grantable-key list (and its label); nothing else changes.
-- ----------------------------------------------------------------------------

create or replace function private.pipeline_permission_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'documents.upload' then 'Upload a PCSP'
    when 'documents.review' then 'Review PCSP proposals (Add / Decline)'
    when 'isp.configure' then 'Edit and publish ISP data'
    when 'hr.reveal_cover_sheet_values' then 'Reveal full cover sheet values (SSN, date of birth, license)'
    else p_key
  end;
$$;

create or replace function public.set_pipeline_permission_grant(
  p_staff_id uuid,
  p_permission_key text,
  p_granted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
  v_row public.hr_staff_permission_grants%rowtype;
  v_actor_name text;
  v_staff_name text;
begin
  if p_permission_key is null
     or p_permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure',
       'hr.reveal_cover_sheet_values']) then
    raise exception 'That permission cannot be granted here.';
  end if;

  select m.agency_id into v_agency_id
  from public.memberships m
  where m.user_id = p_staff_id
    and exists (
      select 1 from public.memberships c
      where c.user_id = auth.uid() and c.agency_id = m.agency_id
    )
  limit 1;
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can change access.';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = p_staff_id;

  if coalesce(p_granted, false) then
    select * into v_row
    from public.hr_staff_permission_grants
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    limit 1;
    if v_row.id is null then
      insert into public.hr_staff_permission_grants
        (agency_id, staff_id, permission_key, granted_by)
      values (v_agency_id, p_staff_id, p_permission_key, auth.uid())
      returning * into v_row;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_granted', 'profile', p_staff_id,
        format('%s granted %s the permission "%s".',
          coalesce(v_actor_name, 'An administrator'), coalesce(v_staff_name, 'a staff member'),
          private.pipeline_permission_label(p_permission_key)),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  else
    update public.hr_staff_permission_grants
    set revoked_at = now(), revoked_by = auth.uid()
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    returning * into v_row;
    if v_row.id is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_revoked', 'profile', p_staff_id,
        format('%s revoked the permission "%s" from %s.',
          coalesce(v_actor_name, 'An administrator'),
          private.pipeline_permission_label(p_permission_key),
          coalesce(v_staff_name, 'a staff member')),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  end if;

  return coalesce(to_jsonb(v_row), '{}'::jsonb);
end;
$$;

create or replace function public.list_pipeline_permission_grants()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
begin
  select agency_id into v_agency_id from public.memberships where user_id = auth.uid() limit 1;
  if v_agency_id is null or not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can view access grants.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id,
      'agency_id', g.agency_id,
      'staff_id', g.staff_id,
      'permission_key', g.permission_key,
      'granted_by', g.granted_by,
      'granted_by_name', coalesce(gp.full_name, ''),
      'granted_at', g.granted_at,
      'revoked_at', g.revoked_at,
      'revoked_by', g.revoked_by
    ) order by g.granted_at desc)
    from public.hr_staff_permission_grants g
    left join public.profiles gp on gp.id = g.granted_by
    where g.agency_id = v_agency_id
      and g.permission_key = any (array['documents.upload', 'documents.review', 'isp.configure',
        'hr.reveal_cover_sheet_values'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: a reveal grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works and whatever permissive
-- write policies the table gains later cannot open it.
drop policy if exists hr_staff_permission_grants_reveal_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_reveal_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> 'hr.reveal_cover_sheet_values');

drop policy if exists hr_staff_permission_grants_reveal_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_reveal_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> 'hr.reveal_cover_sheet_values')
with check (permission_key <> 'hr.reveal_cover_sheet_values');

drop policy if exists hr_staff_permission_grants_reveal_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_reveal_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> 'hr.reveal_cover_sheet_values');

-- ----------------------------------------------------------------------------
-- 3. The cover-sheet history records reveals.
-- ----------------------------------------------------------------------------

alter table private.applicant_cover_sheet_events
  drop constraint if exists applicant_cover_sheet_events_event_check;
alter table private.applicant_cover_sheet_events
  add constraint applicant_cover_sheet_events_event_check check (event in ('created', 'section1_saved',
    'section1_submitted', 'section2_saved', 'section2_submitted', 'candidate_signed', 'completed', 'reopened',
    'start_date_changed', 'manager_assigned', 'link_issued', 'link_revoked', 'link_opened', 'value_revealed'));

-- ----------------------------------------------------------------------------
-- 4. The reveal: one field of one sheet, permission-checked, logged.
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

  -- The record of the reveal: actor, sheet, field, time. NEVER the value.
  insert into private.applicant_cover_sheet_events (sheet_id, agency_id, event, section, actor_id, actor_kind,
      from_state, to_state, metadata)
    values (s.id, s.agency_id, 'value_revealed', 3, auth.uid(), 'user', s.state, s.state,
      jsonb_build_object('field', p_field));
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
    values (s.agency_id, auth.uid(), 'cover_sheet.value_revealed', 'applicant_cover_sheet', s.id,
      jsonb_strip_nulls(jsonb_build_object('candidateId', s.candidate_id, 'employeeId', s.employee_id,
        'section', 3, 'field', p_field)),
      'Cover sheet ' || label || ' revealed in full.');

  return jsonb_build_object('field', p_field, 'value', plain);
end;
$$;

revoke all on function public.cover_sheet_reveal(uuid, uuid, text) from public, anon;
grant execute on function public.cover_sheet_reveal(uuid, uuid, text) to authenticated;

comment on function public.cover_sheet_reveal(uuid, uuid, text) is
  'T425/D58: returns ONE protected cover-sheet value (ssn | dob | dl_number) in full to a holder of hr.reveal_cover_sheet_values (role default or per-person grant). Every reveal writes a value_revealed cover-sheet event and a cover_sheet.value_revealed Activity entry; neither carries the value.';

commit;
