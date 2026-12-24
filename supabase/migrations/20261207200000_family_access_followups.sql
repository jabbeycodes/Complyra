-- ============================================================================
-- Phase 8 follow-ups (partner QA run 2, 2026-12-07) — family / guardian access.
--
--   1. "Sibling" is a relationship kind (constraint, labels, grant + change).
--   2. viewer_activation_check(token): says whether a one-time link can still
--      be used WITHOUT claiming or using it, so the family activation page
--      dead-ends a used / expired / turned-off link when it is OPENED instead
--      of showing a password form that can only fail on submit (F8-3).
--      Service role only — called by the viewer-access edge function.
--   3. viewer_home(): medicines carry their dose times next to the frequency
--      (F8-2). Read from the same active order the schedule already comes
--      from; no new table is read.
--
-- Token issuance is unchanged and was verified on hosted: grant and renew
-- both return encode(gen_random_bytes(32), 'hex') — 64 hex characters.
-- Idempotent: constraint drop-if-exists + re-add, create or replace only.
-- ============================================================================

-- 1. Sibling --------------------------------------------------------------
alter table public.individual_relationships
  drop constraint if exists individual_relationships_kind_check;
alter table public.individual_relationships
  add constraint individual_relationships_kind_check
  check (relationship_kind in ('self', 'legal_guardian', 'parent', 'sibling', 'family_member'));

create or replace function private.viewer_kind_label(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'self' then 'the person themself'
    when 'legal_guardian' then 'legal guardian'
    when 'parent' then 'parent'
    when 'sibling' then 'sibling'
    when 'family_member' then 'family member'
    else 'relationship'
  end;
$$;

create or replace function public.viewer_access_grant(p_individual uuid, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person public.individuals;
  v_name text := nullif(btrim(p_input->>'personName'), '');
  v_kind text := p_input->>'relationshipKind';
  v_username text := lower(btrim(coalesce(p_input->>'username', '')));
  v_code text;
  v_actor text;
  v_id uuid;
  v_secret text;
begin
  select * into v_person from public.individuals where id = p_individual;
  if not found or not private.viewer_access_manager(v_person.agency_id, v_person.id) then
    raise exception 'Only an administrator or house manager for this person can give family access.'
      using errcode = '42501';
  end if;
  if v_name is null or length(v_name) > 200 then
    raise exception 'Enter the person''s name.';
  end if;
  if v_kind is null or v_kind not in ('self', 'legal_guardian', 'parent', 'sibling', 'family_member') then
    raise exception 'Choose how this person is related.';
  end if;
  if v_username !~ '^[a-z0-9.]{3,40}$' then
    raise exception 'Choose a username with 3–40 letters, numbers, or dots.';
  end if;
  select a.agency_code into v_code from public.agencies a
    where a.id = v_person.agency_id and a.active and a.status = 'active';
  if v_code is null then raise exception 'Agency unavailable.'; end if;
  if exists (select 1 from public.profiles p
      where (p.home_agency_id = v_person.agency_id and lower(p.username) = v_username)
         or p.email = v_username || '@' || lower(v_code) || '.complyrer.user')
    or exists (select 1 from public.individual_relationships r
      where r.agency_id = v_person.agency_id and lower(r.username) = v_username and r.revoked_at is null) then
    raise exception 'That username is already used in this agency.';
  end if;
  if v_kind = 'self' and exists (select 1 from public.individual_relationships r
      where r.individual_id = v_person.id and r.relationship_kind = 'self' and r.revoked_at is null) then
    raise exception 'This person already has their own access.';
  end if;

  insert into public.individual_relationships
    (agency_id, individual_id, person_name, relationship_kind, username, granted_by)
  values (v_person.agency_id, v_person.id, v_name, v_kind, v_username, auth.uid())
  returning id into v_id;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.viewer_activations (relationship_id, token_hash, expires_at)
  values (v_id, extensions.digest(v_secret, 'sha256'), now() + interval '7 days');

  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_person.agency_id, auth.uid(), 'viewer.access_granted', 'individual', v_person.id,
    format('%s gave %s (%s) read-only family access to %s''s record. Sign-in name: %s.',
      coalesce(v_actor, 'A staff member'), v_name, private.viewer_kind_label(v_kind),
      v_person.full_name, v_username),
    jsonb_build_object('relationshipId', v_id, 'viewerName', v_name,
      'relationshipKind', v_kind, 'username', v_username));

  return jsonb_build_object('relationshipId', v_id, 'token', v_secret,
    'username', v_username, 'agencyCode', v_code);
end;
$$;

create or replace function public.viewer_access_update(p_relationship uuid, p_input jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.individual_relationships;
  v_name text := nullif(btrim(p_input->>'personName'), '');
  v_kind text := p_input->>'relationshipKind';
  v_actor text;
  v_subject text;
begin
  select * into v_row from public.individual_relationships where id = p_relationship for update;
  if not found or not private.viewer_access_manager(v_row.agency_id, v_row.individual_id) then
    raise exception 'Family access is unavailable.' using errcode = '42501';
  end if;
  if v_row.revoked_at is not null then raise exception 'This access has ended.'; end if;
  v_name := coalesce(v_name, v_row.person_name);
  v_kind := coalesce(v_kind, v_row.relationship_kind);
  if length(v_name) > 200 then raise exception 'Enter the person''s name.'; end if;
  if v_kind not in ('self', 'legal_guardian', 'parent', 'sibling', 'family_member') then
    raise exception 'Choose how this person is related.';
  end if;
  if v_kind = 'self' and v_row.relationship_kind <> 'self' and exists (
      select 1 from public.individual_relationships r
      where r.individual_id = v_row.individual_id and r.relationship_kind = 'self'
        and r.revoked_at is null and r.id <> v_row.id) then
    raise exception 'This person already has their own access.';
  end if;
  if v_name = v_row.person_name and v_kind = v_row.relationship_kind then return; end if;

  update public.individual_relationships
    set person_name = v_name, relationship_kind = v_kind
    where id = v_row.id;
  if v_row.viewer_user_id is not null and v_name <> v_row.person_name then
    perform set_config('complyra.allow_identity_update', 'on', true);
    update public.profiles set full_name = v_name where id = v_row.viewer_user_id;
    perform set_config('complyra.allow_identity_update', 'off', true);
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_subject from public.individuals where id = v_row.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'viewer.relationship_changed', 'individual', v_row.individual_id,
    format('%s changed a family access relationship on %s''s record: %s (%s) is now %s (%s).',
      coalesce(v_actor, 'A staff member'), v_subject,
      v_row.person_name, private.viewer_kind_label(v_row.relationship_kind),
      v_name, private.viewer_kind_label(v_kind)),
    jsonb_build_object('relationshipId', v_row.id, 'viewerName', v_name,
      'previousName', v_row.person_name, 'relationshipKind', v_kind,
      'previousKind', v_row.relationship_kind));
end;
$$;

-- 2. Open-time link check (F8-3) --------------------------------------------
-- True only when the link would be accepted right now: the hash matches a
-- live activation that has not expired, for a relationship that is neither
-- ended nor already activated, in an active agency. Reads only; never claims.
create or replace function public.viewer_activation_check(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_token ~ '^[0-9a-f]{64}$', false) and exists (
    select 1
    from private.viewer_activations a
    join public.individual_relationships r on r.id = a.relationship_id
    join public.agencies g on g.id = r.agency_id and g.active and g.status = 'active'
    where a.token_hash = extensions.digest(p_token, 'sha256')
      and a.expires_at > clock_timestamp()
      and r.revoked_at is null and r.activated_at is null
  );
$$;

revoke all on function public.viewer_activation_check(text) from public, anon, authenticated;
grant execute on function public.viewer_activation_check(text) to service_role;

-- 3. Medicine times in the family view (F8-2) ---------------------------------
create or replace function public.viewer_home()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.individual_relationships;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_profile jsonb;
  v_result jsonb;
begin
  select r.* into v_row
  from public.individual_relationships r
  join public.profiles p on p.id = r.viewer_user_id and p.active
  join public.agencies g on g.id = r.agency_id and g.active and g.status = 'active'
  where r.viewer_user_id = auth.uid()
    and r.revoked_at is null and r.activated_at is not null
    and not exists (select 1 from public.memberships m where m.user_id = auth.uid())
  limit 1;
  if not found then return null; end if;

  select coalesce(ip.profile, '{}'::jsonb) into v_profile
    from public.individual_profiles ip where ip.individual_id = v_row.individual_id;
  v_profile := coalesce(v_profile, '{}'::jsonb);

  select jsonb_build_object(
    'viewer', jsonb_build_object(
      'name', v_row.person_name, 'relationshipKind', v_row.relationship_kind),
    'agencyName', g.name,
    'profile', jsonb_build_object(
      'fullName', i.full_name,
      'preferredName', coalesce(v_profile->>'goesBy', ''),
      'dateOfBirth', i.date_of_birth,
      'home', s.name,
      'language', coalesce(v_profile->>'language', ''),
      'serviceCoordinator', coalesce(v_profile->>'serviceCoordinator', ''),
      'planStart', coalesce(v_profile->>'implementationStart', ''),
      'planEnd', coalesce(v_profile->>'implementationEnd', ''),
      'specializedDiet', coalesce(v_profile->>'specializedDiet', ''),
      'allergies', coalesce((
        select jsonb_agg(jsonb_build_object(
          'allergen', coalesce(al->>'allergen', ''), 'reaction', coalesce(al->>'reaction', '')))
        from jsonb_array_elements(
          case when jsonb_typeof(v_profile->'allergies') = 'array' then v_profile->'allergies'
               else '[]'::jsonb end) al
        where coalesce(al->>'status', 'active') = 'active'
          and length(btrim(coalesce(al->>'allergen', ''))) > 0
      ), '[]'::jsonb)
    ),
    'programs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', pr.name, 'planYear', pr.plan_year,
        'effectiveOn', pr.effective_on, 'expiresOn', pr.expires_on,
        'goals', coalesce((
          select jsonb_agg(t.title order by t.sort_order, t.title)
          from public.isp_program_tasks t where t.program_id = pr.id
        ), '[]'::jsonb)
      ) order by pr.effective_on desc, pr.name)
      from public.isp_programs pr
      where pr.individual_id = v_row.individual_id and pr.agency_id = v_row.agency_id
        and pr.status = 'approved' and pr.expires_on >= v_today
    ), '[]'::jsonb),
    'appointments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', ap.starts_on,
        'startTime', to_char(ap.start_time, 'HH24:MI'),
        'endTime', to_char(ap.end_time, 'HH24:MI'),
        'provider', ap.consultant, 'specialty', ap.specialty,
        'reason', ap.reason, 'place', ap.visit_address
      ) order by ap.starts_on, ap.start_time)
      from (
        select * from public.appointments a
        where a.individual_id = v_row.individual_id and a.agency_id = v_row.agency_id
          and a.deleted_at is null and a.starts_on >= v_today
        order by a.starts_on, a.start_time
        limit 25
      ) ap
    ), '[]'::jsonb),
    'medications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', m.name, 'strength', m.strength,
        'asNeeded', m.kind = 'prn',
        'dose', coalesce(o.dose, ''), 'schedule', coalesce(o.schedule, ''),
        -- F8-2: the dose times beside the frequency ("Once daily" · 08:00).
        -- As-needed medicines have no set times.
        'times', case when m.kind = 'prn' then '[]'::jsonb
                      else coalesce(to_jsonb(o.schedule_times), '[]'::jsonb) end,
        'purpose', coalesce(o.reason, '')
      ) order by lower(m.name))
      from public.medications m
      left join public.medication_orders o on o.id = m.source_order_id
      where m.individual_id = v_row.individual_id and m.agency_id = v_row.agency_id
        and (o.id is null or o.status = 'active')
    ), '[]'::jsonb)
  ) into v_result
  from public.individuals i
  join public.sites s on s.id = i.site_id
  join public.agencies g on g.id = i.agency_id
  where i.id = v_row.individual_id;

  -- Access accounting: one "opened" entry per viewer per Central day.
  if not exists (select 1 from public.audit_events e
      where e.agency_id = v_row.agency_id and e.actor_id = auth.uid()
        and e.action = 'viewer.record_opened'
        and (e.created_at at time zone 'America/Chicago')::date = v_today) then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_row.agency_id, auth.uid(), 'viewer.record_opened', 'individual', v_row.individual_id,
      format('%s (%s) opened the family view of %s''s record.',
        v_row.person_name, private.viewer_kind_label(v_row.relationship_kind),
        v_result->'profile'->>'fullName'),
      jsonb_build_object('relationshipId', v_row.id, 'viewerName', v_row.person_name));
  end if;
  return v_result;
end;
$$;
revoke all on function public.viewer_home() from public, anon;
grant execute on function public.viewer_home() to authenticated;
