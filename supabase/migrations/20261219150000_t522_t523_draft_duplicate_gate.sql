-- ============================================================================
-- T522 + T523 (Abbey PM leg of PR #497, 2026-12-19).
--
--   1. T523: NAMES KEEP PLAIN SPACES. One test Individual's legal name was
--      stored with non-breaking spaces (U+00A0) between the words. Cards then
--      showed it with no spaces, and the duplicate gate could not see it: the
--      database's \s does not match U+00A0, so "A B" and "A<nbsp>B" looked
--      like different people. private.clean_person_name() folds every
--      Unicode space (the same set JavaScript's \s matches) into one plain
--      space and trims the ends. It is applied:
--        * to public.individuals.full_name on every insert and name change
--          (BEFORE trigger, every caller);
--        * to the legal name and preferred name of intake drafts;
--        * inside private.normalize_person_name(), so the duplicate gate
--          folds the same characters as the client;
--        * once to the names already stored (backfill below).
--
--   2. T522: THE DUPLICATE GATE ALSO GUARDS "SAVE DRAFT". Before this, only
--      activation (the individuals insert trigger) checked for a possible
--      duplicate, so a draft for someone already in the agency saved
--      without a word. save_intake_draft() now runs the same matcher
--      (private.individual_duplicate_matches: same name + date of birth, or
--      same DMH ID) whenever the draft has a legal name and date of birth,
--      or a DMH ID, and refuses with the same possible-duplicate message
--      unless the save carries a "this is a different person" reason (at
--      least 5 characters). A confirmed draft records who confirmed, when,
--      why, and which records it matched (Activity:
--      intake_draft.duplicate_confirmed). The confirmation stays with the
--      draft only while the name, date of birth and DMH ID are unchanged,
--      so later saves of the same draft are not re-asked; changing any of
--      them clears it and the check runs again. Activation still asks on
--      its own (the individuals trigger, unchanged): the person who admits
--      confirms in their own name. Activation scrubs the confirmation along
--      with the draft's other details.
--
-- Idempotent: if-not-exists DDL, create-or-replace functions, drop-if-exists
-- triggers and the old save_intake_draft signature.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. T523: plain spaces in names
-- ----------------------------------------------------------------------------

-- Every Unicode space JavaScript's \s matches, as one plain space; ends trimmed.
create or replace function private.clean_person_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select case when p_name is null then null else
    btrim(regexp_replace(p_name,
      '[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+',
      ' ', 'g'))
  end;
$$;
revoke all on function private.clean_person_name(text) from public, anon, authenticated;

-- Same contract as 20261219120000 (case and spacing never hide a match),
-- now folding non-breaking and other Unicode spaces too.
create or replace function private.normalize_person_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(private.clean_person_name(coalesce(p_name, '')));
$$;
revoke all on function private.normalize_person_name(text) from public, anon, authenticated;

create or replace function private.individuals_clean_full_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.full_name := private.clean_person_name(new.full_name);
  return new;
end;
$$;
revoke all on function private.individuals_clean_full_name() from public, anon, authenticated;

drop trigger if exists individuals_clean_full_name on public.individuals;
create trigger individuals_clean_full_name
before insert or update of full_name on public.individuals
for each row execute function private.individuals_clean_full_name();

-- Names already stored with odd spaces (only rows that actually change).
update public.individuals
set full_name = private.clean_person_name(full_name)
where full_name is distinct from private.clean_person_name(full_name);

-- ----------------------------------------------------------------------------
-- 2. T522: the duplicate gate on Save draft
-- ----------------------------------------------------------------------------

alter table public.intake_drafts
  add column if not exists duplicate_confirmed_reason text,
  add column if not exists duplicate_confirmed_by uuid references public.profiles (id) on delete set null,
  add column if not exists duplicate_confirmed_at timestamptz,
  add column if not exists duplicate_confirmed_key text;

comment on column public.intake_drafts.duplicate_confirmed_reason is
  'T522: why the person saving this draft confirmed it is a different person from a possible duplicate. Kept only while duplicate_confirmed_key (name, date of birth, DMH ID) still matches the draft; activation scrubs it.';

-- The identity a draft's duplicate confirmation belongs to.
create or replace function private.intake_duplicate_key(p_fields jsonb)
returns text
language sql
immutable
set search_path = public
as $$
  select private.normalize_person_name(p_fields ->> 'fullName')
    || '|' || btrim(coalesce(p_fields ->> 'dateOfBirth', ''))
    || '|' || lower(btrim(coalesce(p_fields ->> 'dmhId', '')));
$$;
revoke all on function private.intake_duplicate_key(jsonb) from public, anon, authenticated;

-- Body = 20261218180000 plus the duplicate confirmation.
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
    end
  );
$$;
revoke all on function private.intake_draft_json(public.intake_drafts) from public, anon, authenticated;

-- Body = 20261218180000 (D62) with: plain-space names, the row lock taken
-- before the duplicate check, and the duplicate gate.
drop function if exists public.save_intake_draft(uuid, jsonb, timestamptz);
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

  -- T522: the duplicate gate (same matcher as activation) once the draft
  -- names someone: legal name + date of birth, or a DMH ID.
  if (v_fields ->> 'fullName' <> '' and v_fields ->> 'dateOfBirth' <> '')
     or v_fields ->> 'dmhId' <> '' then
    select coalesce(jsonb_agg(jsonb_build_object('individual_id', m.individual_id, 'match', m.match)), '[]'::jsonb)
    into v_matches
    from private.individual_duplicate_matches(
      v_agency_id,
      v_fields ->> 'fullName',
      nullif(v_fields ->> 'dateOfBirth', '')::date,
      nullif(v_fields ->> 'dmhId', '')) m;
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

-- Activation scrubs the draft's details (D62); the confirmation goes too.
create or replace function private.intake_drafts_scrub_duplicate_confirmation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.duplicate_confirmed_reason := null;
  new.duplicate_confirmed_by := null;
  new.duplicate_confirmed_at := null;
  new.duplicate_confirmed_key := null;
  return new;
end;
$$;
revoke all on function private.intake_drafts_scrub_duplicate_confirmation() from public, anon, authenticated;

drop trigger if exists intake_drafts_scrub_duplicate_confirmation on public.intake_drafts;
create trigger intake_drafts_scrub_duplicate_confirmation
before update on public.intake_drafts
for each row
when (new.status = 'activated')
execute function private.intake_drafts_scrub_duplicate_confirmation();

commit;
