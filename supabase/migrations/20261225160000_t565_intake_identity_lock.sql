-- T565 follow-up (2026-12-25): two people entering the same person at the same
-- moment can no longer create a duplicate.
--
-- 20261221120000 made Save draft and activation refuse an unconfirmed match
-- against live Individuals and open drafts. Both gates look first and write
-- second, and neither can see a row another session has not committed yet. So
-- two overlapping requests (two coordinators, or one person in two tabs) each
-- found nothing and both went through: two drafts, two Individuals, or one of
-- each, with no warning and no recorded reason. Reproduced on the full
-- migration chain with two sessions, all three ways.
--
-- Now both gates take one transaction-level advisory lock per agency before
-- they look (same pattern as hr_shift_guard and appointment_guard). The second
-- request waits for the first to finish, then its check sees the first one's
-- row and refuses it with the usual message.
--
--   * Per agency, not per name: a match can be on name + date of birth OR on
--     DMH ID, so no single person key covers both.
--   * Other agencies never wait. The lock ends with the transaction.
--   * Service-role maintenance skips the gate, as before, and takes no lock.
--
-- Bodies: save_intake_draft and individuals_admission_duplicate_guard =
-- 20261221120000 with only the lock line added. Existing duplicates are not
-- touched, merged or deleted. Idempotent (create or replace).

create or replace function private.lock_intake_identity(p_agency_id uuid)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('intake_identity:' || p_agency_id::text, 0));
$$;
revoke all on function private.lock_intake_identity(uuid) from public, anon, authenticated;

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

  -- One identity check at a time per agency, held to the end of this save.
  -- Taken BEFORE the draft row lock below: activation takes them in the same
  -- order (this lock, then the draft row), so the two cannot deadlock.
  perform private.lock_intake_identity(v_agency_id);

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

  -- One identity check at a time per agency, held until this admission
  -- commits: an overlapping admission or draft save waits, then sees this row.
  perform private.lock_intake_identity(new.agency_id);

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
