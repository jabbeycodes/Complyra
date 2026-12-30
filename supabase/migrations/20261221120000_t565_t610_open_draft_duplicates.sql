-- T565 + T610 (2026-12-21): duplicate protection also covers open intake drafts.
--
-- Before this, the duplicate gate (20261219120000 admission upgrade, and
-- 20261219150000 T522 for Save draft) compared a new intake only with live
-- Individuals. Two gaps followed:
--
--   1. T565: the same person could sit in an open intake draft AND on the
--      roster at once. A second intake for someone already in a draft was
--      never warned about, and once one of them was admitted the other draft
--      stayed "Ready to activate" with nothing saying the person was already
--      admitted.
--   2. T610 (sim, 2026-12-21): no warning before activation for a repeated
--      intake. On hosted the live-Individual half of the gate fired (checked
--      2026-12-21: check_individual_duplicates finds the match); what it never
--      looked at was the other open draft.
--
-- What this migration does (enforcement at the data layer; the UI only shows it):
--
--   * private.intake_open_draft_matches(): every OPEN intake draft (status
--     'draft') in the agency with the same name + date of birth, or the same
--     DMH ID, as the one being entered. Same normalisation as the live
--     matcher (private.normalize_person_name).
--   * public.check_intake_duplicates(): what the Intake form shows before any
--     save. Live Individuals (kind 'individual', exactly as
--     check_individual_duplicates) plus open drafts (kind 'draft'). Details
--     only for records the caller can already read; everything else is
--     "someone you cannot see". check_individual_duplicates is left unchanged
--     so an older client keeps working.
--   * save_intake_draft and the activation guard
--     (private.individuals_admission_duplicate_guard) refuse an unconfirmed
--     match against an open draft just as they refuse one against a live
--     Individual. The draft being saved or activated is never its own match.
--     The override stays the same deliberate path: "I checked, this is a
--     different person" + a reason of at least 5 characters, recorded with
--     the actor's name on the Activity log.
--   * private.intake_draft_json() (what list_intake_drafts / save_intake_draft
--     return) now carries possible_duplicates, so the Intake drafts list can
--     say "Already on the roster" on a leftover draft (T565) instead of
--     "Ready to activate".
--
-- Nothing is merged or deleted automatically: a leftover draft stays until
-- someone discards it, and discarding still asks first.
--
-- Bodies: save_intake_draft = 20261219150000 with the draft half of the
-- matcher added; individuals_admission_duplicate_guard = 20261219120000 with
-- the draft half added; intake_draft_json = 20261219150000 plus
-- possible_duplicates. Idempotent (create or replace).

-- ---------------------------------------------------------------------------
-- 1. Open drafts that name the same person
-- ---------------------------------------------------------------------------
create or replace function private.intake_open_draft_matches(
  p_agency_id uuid,
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text,
  p_exclude_draft_id uuid default null
)
returns table (draft_id uuid, site_id uuid, match text)
language sql
stable
security definer
set search_path = public
as $$
  select d.id,
         d.site_id,
         case
           when nullif(lower(btrim(coalesce(p_dmh_id, ''))), '') is not null
                and lower(btrim(coalesce(d.fields ->> 'dmhId', ''))) = lower(btrim(p_dmh_id))
             then 'dmh_id'
           else 'name_dob'
         end
  from public.intake_drafts d
  where d.agency_id = p_agency_id
    and d.status = 'draft'
    and d.id is distinct from p_exclude_draft_id
    and (
      (p_date_of_birth is not null
        and private.normalize_person_name(p_full_name) <> ''
        and private.normalize_person_name(d.fields ->> 'fullName') = private.normalize_person_name(p_full_name)
        and coalesce(d.fields ->> 'dateOfBirth', '') = to_char(p_date_of_birth, 'YYYY-MM-DD'))
      or (nullif(lower(btrim(coalesce(p_dmh_id, ''))), '') is not null
        and lower(btrim(coalesce(d.fields ->> 'dmhId', ''))) = lower(btrim(p_dmh_id)))
    );
$$;
revoke all on function private.intake_open_draft_matches(uuid, text, date, text, uuid) from public, anon, authenticated;

-- Live Individuals first, then open drafts, as the JSON the Activity log
-- keeps for a confirmation ({individual_id|intake_draft_id, match}).
create or replace function private.intake_all_duplicate_matches(
  p_agency_id uuid,
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text,
  p_exclude_individual_id uuid default null,
  p_exclude_draft_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select jsonb_agg(jsonb_build_object('individual_id', m.individual_id, 'match', m.match))
       from private.individual_duplicate_matches(p_agency_id, p_full_name, p_date_of_birth, p_dmh_id, p_exclude_individual_id) m),
    '[]'::jsonb)
  || coalesce(
    (select jsonb_agg(jsonb_build_object('intake_draft_id', m.draft_id, 'match', m.match))
       from private.intake_open_draft_matches(p_agency_id, p_full_name, p_date_of_birth, p_dmh_id, p_exclude_draft_id) m),
    '[]'::jsonb);
$$;
revoke all on function private.intake_all_duplicate_matches(uuid, text, date, text, uuid, uuid) from public, anon, authenticated;

-- What a caller may see of each match (shared by the pre-save check and the
-- drafts list).
create or replace function private.intake_duplicate_view(
  p_agency_id uuid,
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text,
  p_exclude_draft_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select jsonb_agg(
      case when private.can_read_individual(p_agency_id, m.individual_id) then
        jsonb_build_object(
          'kind', 'individual',
          'visible', true,
          'individual_id', m.individual_id,
          'full_name', i.full_name,
          'date_of_birth', i.date_of_birth,
          'site_name', coalesce(s.name, ''),
          'match', m.match)
      else
        jsonb_build_object('kind', 'individual', 'visible', false, 'match', m.match)
      end
      order by i.full_name)
    from private.individual_duplicate_matches(p_agency_id, p_full_name, p_date_of_birth, p_dmh_id) m
    join public.individuals i on i.id = m.individual_id
    left join public.sites s on s.id = m.site_id
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(
      -- Same scope as list_intake_drafts: a draft with no site yet, or one
      -- at a site the caller reads.
      case when d.site_id is null or private.can_read_site(p_agency_id, d.site_id) then
        jsonb_build_object(
          'kind', 'draft',
          'visible', true,
          'intake_draft_id', d.id,
          'full_name', coalesce(d.fields ->> 'fullName', ''),
          'date_of_birth', coalesce(d.fields ->> 'dateOfBirth', ''),
          'site_name', coalesce(s.name, ''),
          'started_by_name', coalesce(p.full_name, ''),
          'started_at', d.started_at,
          'match', m.match)
      else
        jsonb_build_object('kind', 'draft', 'visible', false, 'match', m.match)
      end
      order by d.started_at)
    from private.intake_open_draft_matches(p_agency_id, p_full_name, p_date_of_birth, p_dmh_id, p_exclude_draft_id) m
    join public.intake_drafts d on d.id = m.draft_id
    left join public.sites s on s.id = d.site_id
    left join public.profiles p on p.id = d.started_by
  ), '[]'::jsonb);
$$;
revoke all on function private.intake_duplicate_view(uuid, text, date, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The pre-save check the Intake form calls
-- ---------------------------------------------------------------------------
create or replace function public.check_intake_duplicates(
  p_full_name text,
  p_date_of_birth date,
  p_dmh_id text default null,
  p_exclude_draft_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
begin
  if v_agency_id is null
     or not (private.can_activate_intake(v_agency_id) or private.can_save_intake_draft(v_agency_id)) then
    raise exception 'You do not have permission to check for duplicate Individuals.';
  end if;
  return private.intake_duplicate_view(v_agency_id, p_full_name, p_date_of_birth, p_dmh_id, p_exclude_draft_id);
end;
$$;
revoke all on function public.check_intake_duplicates(text, date, text, uuid) from public, anon;
grant execute on function public.check_intake_duplicates(text, date, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Drafts list / save response: carry the draft's possible duplicates
-- ---------------------------------------------------------------------------
create or replace function private.intake_draft_json(p_draft public.intake_drafts)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_draft.id,
    'agency_id', p_draft.agency_id,
    'site_id', p_draft.site_id,
    'site_name', coalesce((select s.name from public.sites s where s.id = p_draft.site_id), ''),
    'fields', p_draft.fields,
    'status', p_draft.status,
    'started_by', p_draft.started_by,
    'started_by_name', coalesce((select p.full_name from public.profiles p where p.id = p_draft.started_by), ''),
    'started_at', p_draft.started_at,
    'updated_by', p_draft.updated_by,
    'updated_by_name', coalesce((select p.full_name from public.profiles p where p.id = p_draft.updated_by), ''),
    'updated_at', p_draft.updated_at,
    'duplicate_confirmation', case when p_draft.duplicate_confirmed_reason is null then null else
      jsonb_build_object(
        'reason', p_draft.duplicate_confirmed_reason,
        'confirmed_by_name', coalesce((select p.full_name from public.profiles p where p.id = p_draft.duplicate_confirmed_by), ''),
        'confirmed_at', p_draft.duplicate_confirmed_at)
    end,
    -- T565: who this open draft may duplicate (a live Individual or another
    -- open draft), once it names someone.
    'possible_duplicates', case
      when p_draft.status = 'draft'
       and ((coalesce(p_draft.fields ->> 'fullName', '') <> ''
             and coalesce(p_draft.fields ->> 'dateOfBirth', '') ~ '^\d{4}-\d{2}-\d{2}$')
            or coalesce(p_draft.fields ->> 'dmhId', '') <> '')
      then private.intake_duplicate_view(
        p_draft.agency_id,
        p_draft.fields ->> 'fullName',
        case when coalesce(p_draft.fields ->> 'dateOfBirth', '') ~ '^\d{4}-\d{2}-\d{2}$'
             then (p_draft.fields ->> 'dateOfBirth')::date end,
        nullif(p_draft.fields ->> 'dmhId', ''),
        p_draft.id)
      else '[]'::jsonb
    end
  );
$$;
revoke all on function private.intake_draft_json(public.intake_drafts) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Save draft: an open draft for the same person is a possible duplicate too
-- ---------------------------------------------------------------------------
create or replace function public.save_intake_draft(
  p_draft_id uuid,
  p_fields jsonb,
  p_expected_updated_at timestamptz default null,
  p_duplicate_confirmation text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
  v_fields jsonb;
  v_site_id uuid;
  v_row public.intake_drafts%rowtype;
  v_actor_name text;
  v_date date;
  v_key text;
  v_matches jsonb := '[]'::jsonb;
  v_dup_key text;
  v_dup_reason text := nullif(btrim(coalesce(p_duplicate_confirmation, '')), '');
  v_confirm_reason text;
  v_confirm_by uuid;
  v_confirm_at timestamptz;
  v_confirm_key text;
  v_newly_confirmed boolean := false;
begin
  if v_agency_id is null or not private.can_save_intake_draft(v_agency_id) then
    raise exception 'You do not have permission to save intake drafts.';
  end if;
  v_fields := private.intake_draft_fields(p_fields);
  -- T523: names keep plain spaces.
  v_fields := v_fields || jsonb_build_object(
    'fullName', coalesce(private.clean_person_name(v_fields ->> 'fullName'), ''),
    'goesBy', coalesce(private.clean_person_name(v_fields ->> 'goesBy'), ''));
  if not exists (select 1 from jsonb_each_text(v_fields) e where e.value <> '') then
    raise exception 'Enter at least one detail before saving a draft.';
  end if;
  -- Partial is fine; wrong is not: a date that is there must be a real date.
  foreach v_key in array array['dateOfBirth', 'enrolledOn'] loop
    if v_fields ->> v_key <> '' then
      begin
        if v_fields ->> v_key !~ '^\d{4}-\d{2}-\d{2}$' then
          raise exception 'bad date';
        end if;
        v_date := (v_fields ->> v_key)::date;
      exception when others then
        raise exception 'Enter a valid date, or leave it blank for now.';
      end;
    end if;
  end loop;
  if v_fields ->> 'dateOfBirth' <> ''
     and (v_fields ->> 'dateOfBirth')::date > (now() at time zone 'America/Chicago')::date then
    raise exception 'Date of birth cannot be in the future.';
  end if;
  if v_fields ->> 'siteId' <> '' then
    begin
      v_site_id := (v_fields ->> 'siteId')::uuid;
    exception when others then
      raise exception 'Choose a program site you can add Individuals to.';
    end;
    if not exists (select 1 from public.sites s where s.id = v_site_id and s.agency_id = v_agency_id)
       or not private.can_read_site(v_agency_id, v_site_id) then
      raise exception 'Choose a program site you can add Individuals to.';
    end if;
  end if;

  if p_draft_id is not null then
    select * into v_row
    from public.intake_drafts d
    where d.id = p_draft_id and d.agency_id = v_agency_id and d.status = 'draft'
      and (d.site_id is null or private.can_read_site(v_agency_id, d.site_id))
    for update;
    if v_row.id is null then
      raise exception 'That intake draft was not found. It may have been activated or discarded.';
    end if;
    -- Optimistic concurrency: only save over the version the caller loaded.
    if p_expected_updated_at is null or v_row.updated_at <> p_expected_updated_at then
      raise exception 'Someone else saved this intake draft after you opened it. Reopen it from Intake drafts to see the latest, then make your changes.';
    end if;
  end if;

  -- T522 + T565: the duplicate gate once the draft names someone (legal
  -- name + date of birth, or a DMH ID): live Individuals and every OTHER
  -- open draft for the same person.
  if (v_fields ->> 'fullName' <> '' and v_fields ->> 'dateOfBirth' <> '')
     or v_fields ->> 'dmhId' <> '' then
    v_matches := private.intake_all_duplicate_matches(
      v_agency_id,
      v_fields ->> 'fullName',
      nullif(v_fields ->> 'dateOfBirth', '')::date,
      nullif(v_fields ->> 'dmhId', ''),
      null,
      p_draft_id);
  end if;
  if jsonb_array_length(v_matches) > 0 then
    v_dup_key := private.intake_duplicate_key(v_fields);
    if v_dup_reason is not null then
      if char_length(v_dup_reason) < 5 then
        raise exception 'Say how you know this is a different person (at least 5 characters).'
          using errcode = 'P0001', hint = 'possible_duplicate';
      end if;
      v_confirm_reason := v_dup_reason;
      v_confirm_by := auth.uid();
      v_confirm_at := now();
      v_confirm_key := v_dup_key;
      v_newly_confirmed := true;
    elsif v_row.id is not null
          and v_row.duplicate_confirmed_reason is not null
          and v_row.duplicate_confirmed_key = v_dup_key then
      -- Already confirmed for this same name, date of birth and DMH ID.
      v_confirm_reason := v_row.duplicate_confirmed_reason;
      v_confirm_by := v_row.duplicate_confirmed_by;
      v_confirm_at := v_row.duplicate_confirmed_at;
      v_confirm_key := v_row.duplicate_confirmed_key;
    else
      raise exception 'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.'
        using errcode = 'P0001', hint = 'possible_duplicate';
    end if;
  end if;
  -- No match: nothing to confirm, and any older confirmation is cleared.

  select full_name into v_actor_name from public.profiles where id = auth.uid();

  if p_draft_id is null then
    insert into public.intake_drafts (agency_id, site_id, fields, started_by, updated_by,
      duplicate_confirmed_reason, duplicate_confirmed_by, duplicate_confirmed_at, duplicate_confirmed_key)
    values (v_agency_id, v_site_id, v_fields, auth.uid(), auth.uid(),
      v_confirm_reason, v_confirm_by, v_confirm_at, v_confirm_key)
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency_id, auth.uid(), 'intake_draft.created', 'intake_draft', v_row.id,
      format('%s started an intake draft.', coalesce(v_actor_name, 'A staff member')),
      jsonb_build_object('intake_draft_id', v_row.id, 'site_id', v_site_id));
  else
    update public.intake_drafts
    -- clock_timestamp(), not now(): two saves in one transaction must still
    -- get different versions.
    set fields = v_fields, site_id = v_site_id, updated_by = auth.uid(), updated_at = clock_timestamp(),
        duplicate_confirmed_reason = v_confirm_reason,
        duplicate_confirmed_by = v_confirm_by,
        duplicate_confirmed_at = v_confirm_at,
        duplicate_confirmed_key = v_confirm_key
    where id = v_row.id
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency_id, auth.uid(), 'intake_draft.updated', 'intake_draft', v_row.id,
      format('%s saved changes to an intake draft.', coalesce(v_actor_name, 'A staff member')),
      jsonb_build_object('intake_draft_id', v_row.id, 'site_id', v_site_id,
        'started_by', v_row.started_by));
  end if;

  if v_newly_confirmed then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency_id, auth.uid(), 'intake_draft.duplicate_confirmed', 'intake_draft', v_row.id,
      format('%s saved an intake draft confirmed as a different person from %s possible duplicate%s. Reason: %s',
        coalesce(v_actor_name, 'A staff member'),
        jsonb_array_length(v_matches),
        case when jsonb_array_length(v_matches) = 1 then '' else 's' end,
        v_confirm_reason),
      jsonb_build_object('intake_draft_id', v_row.id, 'matches', v_matches, 'reason', v_confirm_reason));
  end if;
  return private.intake_draft_json(v_row);
end;
$$;
revoke all on function public.save_intake_draft(uuid, jsonb, timestamptz, text) from public, anon;
grant execute on function public.save_intake_draft(uuid, jsonb, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Activation: an open draft for the same person is a possible duplicate too
-- ---------------------------------------------------------------------------
create or replace function private.individuals_admission_duplicate_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_matches jsonb;
  v_reason text;
  v_actor_name text;
begin
  if tg_op = 'UPDATE' then
    -- The confirmation is a record of what happened at admission: it is
    -- never written or rewritten afterwards (clearing via the profile FK's
    -- on delete set null is allowed).
    if new.duplicate_confirmed_reason is distinct from old.duplicate_confirmed_reason
       or new.duplicate_confirmed_at is distinct from old.duplicate_confirmed_at
       or new.admission_dmh_id is distinct from old.admission_dmh_id
       or (new.duplicate_confirmed_by is distinct from old.duplicate_confirmed_by
           and new.duplicate_confirmed_by is not null) then
      raise exception 'An Individual''s admission duplicate check cannot be changed.';
    end if;
    return new;
  end if;

  new.admission_dmh_id := nullif(btrim(coalesce(new.admission_dmh_id, '')), '');
  v_reason := nullif(btrim(coalesce(new.duplicate_confirmed_reason, '')), '');

  -- Server-side maintenance (service role / migrations) is not an admission.
  if auth.uid() is null then
    if v_reason is null then
      new.duplicate_confirmed_reason := null;
      new.duplicate_confirmed_by := null;
      new.duplicate_confirmed_at := null;
    end if;
    return new;
  end if;

  -- T565: live Individuals, and every open draft other than the one this
  -- admission activates (that draft is consumed by the activation trigger).
  v_matches := private.intake_all_duplicate_matches(
    new.agency_id, new.full_name, new.date_of_birth, new.admission_dmh_id, new.id, new.intake_draft_id);

  if jsonb_array_length(v_matches) = 0 then
    -- Nothing to confirm: a confirmation cannot be stamped onto a clean admission.
    new.duplicate_confirmed_reason := null;
    new.duplicate_confirmed_by := null;
    new.duplicate_confirmed_at := null;
    return new;
  end if;

  if v_reason is null then
    raise exception 'Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.'
      using errcode = 'P0001', hint = 'possible_duplicate';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Say how you know this is a different person (at least 5 characters).'
      using errcode = 'P0001', hint = 'possible_duplicate';
  end if;

  new.duplicate_confirmed_reason := v_reason;
  new.duplicate_confirmed_by := auth.uid();
  new.duplicate_confirmed_at := now();

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, auth.uid(), 'individual.duplicate_confirmed', 'individual', new.id,
    format('%s confirmed a new admission is a different person from %s possible duplicate%s. Reason: %s',
      coalesce(v_actor_name, 'A staff member'),
      jsonb_array_length(v_matches),
      case when jsonb_array_length(v_matches) = 1 then '' else 's' end,
      v_reason),
    jsonb_build_object('matches', v_matches, 'reason', v_reason));
  return new;
end;
$$;
revoke all on function private.individuals_admission_duplicate_guard() from public, anon, authenticated;
