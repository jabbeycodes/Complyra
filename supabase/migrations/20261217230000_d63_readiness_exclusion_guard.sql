-- 2026-12-17: D63 — Not-applicable (N/A) readiness exclusions are enforced at
-- the data layer (PR #481 review, item 1).
--
-- Individual readiness (src/data/individualReadiness.ts) excludes a required
-- item only when it carries a recorded N/A reason, stored in
-- individual_profiles.profile -> 'readinessExclusions'. The row-level policy
-- individual_profiles_write (20260916193100) lets house managers and nurses
-- write the profile row for their own Overview fields, so without this guard
-- they could write an exclusion straight through PostgREST — shrinking the
-- denominator with a self-chosen reason and a forged "recorded by".
--
-- This trigger holds the field whatever the client sends:
--   * Only an administrator or program manager may add, change or clear an
--     exclusion (the same seats as canEditCover in src/data/planStack.ts).
--     Everyone else's profile saves still succeed while the exclusions are
--     unchanged.
--   * A new or changed exclusion needs a reason of at least 5 characters
--     (EXCLUSION_REASON_MIN) and a known item key (private.readiness_item_keys,
--     kept in step with READINESS_CORE_ITEMS / READINESS_HEALTH_ITEMS and the
--     agency's REQUIRED consent types); duplicates are refused.
--   * recordedBy / recordedByName / recordedAt are stamped by the server. An
--     unchanged exclusion keeps its stored stamp, so a stamp cannot be forged.
--   * Every add, change and clear is written to the Activity log
--     (readiness.exclusion_marked / readiness.exclusion_cleared) with the
--     actor and the reason; clients cannot write those entries themselves.
--   * A save that omits the key keeps the stored exclusions (absence is not a
--     clear; clearing is an explicit empty list or a removed entry).
begin;

-- The item keys an exclusion may name for one agency. Keep in step with
-- READINESS_CORE_ITEMS, READINESS_HEALTH_ITEMS and consentItemKey().
create or replace function private.readiness_item_keys(p_agency_id uuid)
returns table (item_key text, label text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select v.item_key, v.label
  from (values
    ('care-plan', 'Care plan (PCSP)'),
    ('rights-packet', 'Rights packet signed'),
    ('health:annual_physical', 'Annual physical'),
    ('health:dental', 'Annual dental exam'),
    ('health:vision', 'Annual vision exam'),
    ('health:flu_shot', 'Flu immunization'),
    ('health:physician_orders', 'Medication & equipment orders (annual)')
  ) as v(item_key, label)
  union all
  select 'consent:' || (t ->> 'id'), coalesce(nullif(t ->> 'label', ''), t ->> 'id')
  from jsonb_array_elements(private.consent_types(p_agency_id)) t
  where coalesce((t ->> 'required')::boolean, false)
    and coalesce(t ->> 'id', '') <> '';
$$;

revoke all on function private.readiness_item_keys(uuid) from public;

create or replace function private.guard_readiness_exclusions()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_old_raw jsonb := '[]'::jsonb;
  v_new_raw jsonb;
  v_old jsonb := '{}'::jsonb;      -- itemKey -> stored entry (valid entries only)
  v_out jsonb := '[]'::jsonb;
  v_changes jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_entry jsonb;
  v_prev jsonb;
  v_key text;
  v_reason text;
  v_actor_name text;
  v_person text;
  v_label text;
  v_change jsonb;
  v_authorized boolean;
begin
  -- An upsert first fires BEFORE INSERT on the proposed row; when the row
  -- already exists the conflict turns it into an UPDATE, which fires this
  -- trigger again with the stored row as OLD. Judge it there.
  if tg_op = 'INSERT' and exists (
    select 1 from public.individual_profiles where individual_id = new.individual_id
  ) then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if not (coalesce(new.profile, '{}'::jsonb) ? 'readinessExclusions') then
      -- Absence is not a clear: keep what is stored.
      if old.profile ? 'readinessExclusions' then
        new.profile := jsonb_set(coalesce(new.profile, '{}'::jsonb), '{readinessExclusions}',
          old.profile -> 'readinessExclusions');
      end if;
      return new;
    end if;
    if jsonb_typeof(old.profile -> 'readinessExclusions') = 'array' then
      v_old_raw := old.profile -> 'readinessExclusions';
    end if;
  elsif not (coalesce(new.profile, '{}'::jsonb) ? 'readinessExclusions') then
    return new;
  end if;

  v_new_raw := new.profile -> 'readinessExclusions';
  if jsonb_typeof(v_new_raw) is distinct from 'array' then
    raise exception 'Not-applicable items must be a list.' using errcode = '22023';
  end if;

  -- Stored entries that were never valid (no key or no reason) are ignored on
  -- read already; dropping them is not a change.
  for v_entry in select e from jsonb_array_elements(v_old_raw) e loop
    if jsonb_typeof(v_entry) = 'object'
       and jsonb_typeof(v_entry -> 'itemKey') = 'string'
       and jsonb_typeof(v_entry -> 'reason') = 'string'
       and btrim(v_entry ->> 'itemKey') <> ''
       and char_length(btrim(v_entry ->> 'reason')) >= 5
       and not (v_old ? btrim(v_entry ->> 'itemKey')) then
      v_old := v_old || jsonb_build_object(btrim(v_entry ->> 'itemKey'), v_entry);
    end if;
  end loop;

  v_authorized := v_uid is null  -- server-side maintenance (service role)
    or private.role_key_in(new.agency_id, '{administrator,program_manager}');

  for v_entry in select e from jsonb_array_elements(v_new_raw) e loop
    if jsonb_typeof(v_entry) is distinct from 'object' then
      raise exception 'Each not-applicable item needs an item and a reason.' using errcode = '22023';
    end if;
    v_key := case when jsonb_typeof(v_entry -> 'itemKey') = 'string' then btrim(v_entry ->> 'itemKey') else '' end;
    v_reason := case when jsonb_typeof(v_entry -> 'reason') = 'string' then btrim(v_entry ->> 'reason') else '' end;
    if v_key = '' then
      raise exception 'Choose the required item to mark not applicable.' using errcode = '22023';
    end if;
    if v_key = any (v_seen) then
      raise exception 'This item is already marked not applicable.' using errcode = '23505';
    end if;
    v_seen := v_seen || v_key;

    v_prev := v_old -> v_key;
    if v_prev is not null and btrim(v_prev ->> 'reason') = v_reason then
      -- Unchanged: keep the stored entry and its server stamp.
      v_out := v_out || jsonb_build_array(v_prev);
      continue;
    end if;

    if not v_authorized then
      raise exception 'Only a PM or administrator can mark a required item not applicable.' using errcode = '42501';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'Give a reason for marking this not applicable (at least 5 characters).' using errcode = '23514';
    end if;
    select k.label into v_label from private.readiness_item_keys(new.agency_id) k where k.item_key = v_key;
    if v_label is null then
      raise exception 'That is not a required readiness item.' using errcode = '22023';
    end if;

    if v_actor_name is null then
      select full_name into v_actor_name from public.profiles where id = v_uid;
      v_actor_name := coalesce(nullif(v_actor_name, ''), case when v_uid is null then 'System' else 'A staff member' end);
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'itemKey', v_key,
      'reason', v_reason,
      'recordedBy', coalesce(v_uid::text, ''),
      'recordedByName', v_actor_name,
      'recordedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    v_changes := v_changes || jsonb_build_array(jsonb_build_object(
      'kind', 'marked', 'itemKey', v_key, 'label', v_label, 'reason', v_reason,
      'previousReason', v_prev ->> 'reason'));
  end loop;

  -- Cleared exclusions: the item counts again.
  for v_key in select k from jsonb_object_keys(v_old) k loop
    if not (v_key = any (v_seen)) then
      if not v_authorized then
        raise exception 'Only a PM or administrator can mark a required item not applicable.' using errcode = '42501';
      end if;
      select k.label into v_label from private.readiness_item_keys(new.agency_id) k where k.item_key = v_key;
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'kind', 'cleared', 'itemKey', v_key, 'label', coalesce(v_label, v_key),
        'reason', null, 'previousReason', v_old -> v_key ->> 'reason'));
    end if;
  end loop;

  new.profile := jsonb_set(new.profile, '{readinessExclusions}', v_out);

  if jsonb_array_length(v_changes) = 0 then
    return new;
  end if;

  if v_actor_name is null then
    select full_name into v_actor_name from public.profiles where id = v_uid;
    v_actor_name := coalesce(nullif(v_actor_name, ''), case when v_uid is null then 'System' else 'A staff member' end);
  end if;
  select full_name into v_person from public.individuals where id = new.individual_id;

  for v_change in select c from jsonb_array_elements(v_changes) c loop
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, v_uid,
      case when v_change ->> 'kind' = 'marked' then 'readiness.exclusion_marked' else 'readiness.exclusion_cleared' end,
      'individual', new.individual_id,
      case when v_change ->> 'kind' = 'marked' then
        format('%s marked %s not applicable for %s''s chart readiness. Reason: %s%s',
          v_actor_name, v_change ->> 'label', coalesce(v_person, 'an Individual'), v_change ->> 'reason',
          case when v_change ->> 'previousReason' is not null
               then format(' (was: %s)', v_change ->> 'previousReason') else '' end)
      else
        format('%s counted %s again in %s''s chart readiness (the not-applicable reason was: %s).',
          v_actor_name, v_change ->> 'label', coalesce(v_person, 'an Individual'), v_change ->> 'previousReason')
      end,
      jsonb_build_object(
        'individual_id', new.individual_id,
        'item_key', v_change ->> 'itemKey',
        'reason', v_change ->> 'reason',
        'previous_reason', v_change ->> 'previousReason'));
  end loop;

  return new;
end;
$$;

revoke all on function private.guard_readiness_exclusions() from public;

drop trigger if exists individual_profiles_readiness_exclusions on public.individual_profiles;
create trigger individual_profiles_readiness_exclusions
before insert or update on public.individual_profiles
for each row execute function private.guard_readiness_exclusions();

-- N/A entries in the Activity log come from the server only (the same shape
-- as timecard_audit_server_only).
drop policy if exists readiness_audit_server_only on public.audit_events;
create policy readiness_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action not like 'readiness.%');

commit;
