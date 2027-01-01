-- SAFETY-CRITICAL: an allergy that matches a medication already on the MAR.
--
-- T94 (20261208120000) refuses to ACTIVATE an order over a recorded allergy.
-- Nothing checked the other side: an allergy could be added to a chart whose
-- active medication it names, with no warning, and nothing flagged the pair
-- afterwards. Separately, DSPs cannot read medication_orders (by design), so
-- the app could not tell them a medication's order had been discontinued: it
-- left the MAR (no dose times) but stayed on their board and on-hand list.
--
--   1. private.medication_allergy_matches(): the T94 match rule against any
--      allergy list; medication_allergy_conflicts() now calls it, so the rule
--      still exists once.
--   2. private.medication_mar_rows(): which medications are on the MAR (the
--      rule in medicationStaysOnMar, src/data/medicationOrders.ts) and the
--      allergy override recorded on the active order.
--      public.medication_mar_status() gives that to anyone who can read the
--      person, without opening the order itself.
--   3. individual_profiles trigger: a signed-in user's save that makes an
--      allergy active (added, renamed, or no longer resolved) is refused when
--      it matches a medication on the MAR, unless the save lists that
--      medication's id in profile.allergyConflictConfirmed. An allergy can
--      always be recorded; it can never be recorded unnoticed. The list is
--      read once and never stored; the Activity log keeps who confirmed what.
--   4. medications trigger: a medication on the MAR cannot be renamed into, or
--      created as, one that matches an active allergy.
--   5. Activation and allergy saves for one person take turns, so two people
--      saving at once cannot each miss the other's change.
--
-- Changes no stored data. Idempotent: every object is replaced or dropped first.

begin;

create or replace function private.medication_allergy_matches(p_medication_name text, p_allergies jsonb)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_rules jsonb := private.medication_allergy_rules();
  v_drug text[] := private.medication_allergy_tokens(p_medication_name, v_rules);
  v_allergy jsonb;
  v_allergen text;
  v_atoks text[];
  v_class jsonb;
  v_hit boolean;
  v_out text[] := '{}'::text[];
begin
  if coalesce(cardinality(v_drug), 0) = 0 or jsonb_typeof(p_allergies) is distinct from 'array' then
    return v_out;
  end if;
  for v_allergy in select a from jsonb_array_elements(p_allergies) a loop
    continue when jsonb_typeof(v_allergy) <> 'object';
    continue when jsonb_typeof(v_allergy -> 'allergen') is distinct from 'string';
    continue when (v_allergy ->> 'status') is not distinct from 'resolved';
    v_allergen := btrim(v_allergy ->> 'allergen');
    continue when v_allergen = '';
    v_atoks := private.medication_allergy_tokens(v_allergen, v_rules);
    v_hit := exists (
      select 1 from unnest(v_atoks) a
      where length(a) >= 4 and a = any (v_drug)
    );
    if not v_hit then
      for v_class in select c from jsonb_array_elements(v_rules -> 'classes') c loop
        if exists (select 1 from unnest(v_drug) d where private.medication_allergy_in_class(d, v_class))
           and exists (
             select 1 from unnest(v_atoks) a
             where ((v_class -> 'keywords') ? a) or private.medication_allergy_in_class(a, v_class)
           ) then
          v_hit := true;
          exit;
        end if;
      end loop;
    end if;
    if v_hit and not (v_allergen = any (v_out)) then
      v_out := v_out || v_allergen;
    end if;
  end loop;
  return v_out;
end;
$fn$;
revoke all on function private.medication_allergy_matches(text, jsonb) from public, anon, authenticated;

create or replace function private.medication_allergy_conflicts(
  p_agency_id uuid,
  p_individual_id uuid,
  p_medication_name text
)
returns text[]
language sql
stable
security definer
set search_path = public
as $fn$
  select private.medication_allergy_matches(p_medication_name, (
    select p.profile -> 'allergies'
    from public.individual_profiles p
    where p.individual_id = p_individual_id and p.agency_id = p_agency_id
  ))
$fn$;
revoke all on function private.medication_allergy_conflicts(uuid, uuid, text) from public, anon;

-- An allergen as compared: capitals and spacing never make it a different one.
create or replace function private.allergen_key(p_allergen text)
returns text
language sql
immutable
as $fn$ select lower(btrim(regexp_replace(coalesce(p_allergen, ''), '\s+', ' ', 'g'))) $fn$;

-- The matches in p_matches that no recorded override names.
create or replace function private.unreviewed_allergens(p_matches text[], p_reviewed text[])
returns text[]
language sql
immutable
as $fn$
  select coalesce(array_agg(m), '{}'::text[])
  from unnest(p_matches) m
  where private.allergen_key(m) not in (select private.allergen_key(r) from unnest(p_reviewed) r)
$fn$;
revoke all on function private.allergen_key(text) from public, anon, authenticated;
revoke all on function private.unreviewed_allergens(text[], text[]) from public, anon, authenticated;

-- The source order decides when there is one; otherwise any order that claims
-- the medication; a medication no order claims is on the MAR.
create or replace function private.medication_mar_rows(p_agency_id uuid, p_individual_id uuid default null)
returns table (
  medication_id uuid,
  individual_id uuid,
  medication_name text,
  on_mar boolean,
  allergy_override_reason text,
  allergy_override_by_name text,
  allergy_override_at timestamptz,
  allergy_override_allergens text[]
)
language sql
stable
security definer
set search_path = public
as $fn$
  select m.id, m.individual_id, m.name,
    coalesce(o.status = 'active', true),
    case when o.status = 'active' then o.allergy_override_reason else '' end,
    case when o.status = 'active' then o.allergy_override_by_name else '' end,
    case when o.status = 'active' then o.allergy_override_at end,
    case when o.status = 'active' and length(btrim(o.allergy_override_reason)) > 0
         then o.allergy_override_allergens else '{}'::text[] end
  from public.medications m
  left join lateral (
    select x.* from public.medication_orders x
    where x.agency_id = m.agency_id
      and (x.id = m.source_order_id or x.medication_id = m.id)
    order by (x.id is not distinct from m.source_order_id) desc, (x.status = 'active') desc
    limit 1
  ) o on true
  where m.agency_id = p_agency_id
    and (p_individual_id is null or m.individual_id = p_individual_id)
$fn$;
revoke all on function private.medication_mar_rows(uuid, uuid) from public, anon, authenticated;

create or replace function public.medication_mar_status(p_agency_id uuid, p_individual_id uuid default null)
returns table (
  medication_id uuid,
  on_mar boolean,
  allergy_override_reason text,
  allergy_override_by_name text,
  allergy_override_at timestamptz,
  allergy_override_allergens text[]
)
language sql
stable
security definer
set search_path = public
as $fn$
  select r.medication_id, r.on_mar, r.allergy_override_reason, r.allergy_override_by_name,
    r.allergy_override_at, r.allergy_override_allergens
  from private.medication_mar_rows(p_agency_id, p_individual_id) r
  where private.can_read_individual(p_agency_id, r.individual_id)
$fn$;
revoke all on function public.medication_mar_status(uuid, uuid) from public, anon;
grant execute on function public.medication_mar_status(uuid, uuid) to authenticated;

create or replace function private.lock_allergy_medication_check(p_individual_id uuid)
returns void
language sql
as $fn$ select pg_advisory_xact_lock(hashtextextended('allergy-medication:' || p_individual_id, 0)) $fn$;
revoke all on function private.lock_allergy_medication_check(uuid) from public, anon, authenticated;

create or replace function private.guard_allergy_medication_conflict()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_confirmed jsonb;
  v_before jsonb := '[]'::jsonb;
  v_after jsonb;
  v_added jsonb;
  v_med record;
  v_hits text[];
  v_text text := '';
  v_refuse boolean := false;
  v_actor text;
begin
  -- An upsert fires BEFORE INSERT first; an existing row is judged on its UPDATE.
  if tg_op = 'INSERT' and exists (
    select 1 from public.individual_profiles where individual_id = new.individual_id
  ) then
    return new;
  end if;

  v_confirmed := new.profile -> 'allergyConflictConfirmed';
  new.profile := new.profile - 'allergyConflictConfirmed';
  v_after := new.profile -> 'allergies';
  if tg_op = 'UPDATE' and jsonb_typeof(old.profile -> 'allergies') = 'array' then
    v_before := old.profile -> 'allergies';
  end if;
  -- Server-side maintenance (seeds, migrations) carries no user; the app still flags the result.
  if auth.uid() is null or v_after is not distinct from v_before
     or jsonb_typeof(v_after) is distinct from 'array' then
    return new;
  end if;

  select jsonb_agg(a) into v_added
  from jsonb_array_elements(v_after) a
  where (a ->> 'status') is distinct from 'resolved'
    and not exists (
      select 1 from jsonb_array_elements(v_before) b
      where (b ->> 'status') is distinct from 'resolved'
        and private.allergen_key(b ->> 'allergen') = private.allergen_key(a ->> 'allergen')
    );
  if v_added is null then
    return new;
  end if;

  perform private.lock_allergy_medication_check(new.individual_id);
  for v_med in
    select * from private.medication_mar_rows(new.agency_id, new.individual_id) r
    where r.on_mar order by r.medication_name
  loop
    v_hits := private.unreviewed_allergens(
      private.medication_allergy_matches(v_med.medication_name, v_added), v_med.allergy_override_allergens);
    continue when cardinality(v_hits) = 0;
    v_text := v_text || format(' %s is an active medication for this Individual, and it matches the allergy to %s.',
      v_med.medication_name, array_to_string(v_hits, ', '));
    v_refuse := v_refuse or not coalesce(v_confirmed ? v_med.medication_id::text, false);
  end loop;

  if v_refuse then
    raise exception 'Allergy not saved yet.% Do not give the medication. Call the nurse or prescriber, then save the allergy on the chart''s Health section, where you can confirm it.', v_text
      using errcode = 'check_violation';
  end if;
  if v_text <> '' then
    select coalesce(nullif(btrim(full_name), ''), 'A staff member') into v_actor
    from public.profiles where id = auth.uid();
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, auth.uid(), 'allergies.saved_over_medication', 'individual', new.individual_id,
      format('%s confirmed and saved an allergy that matches an active medication.%s The medication is marked do not give until a nurse reviews it.',
        coalesce(v_actor, 'A staff member'), v_text),
      jsonb_build_object('individual_id', new.individual_id));
  end if;
  return new;
end;
$$;
revoke all on function private.guard_allergy_medication_conflict() from public, anon, authenticated;

drop trigger if exists individual_profiles_allergy_medication_conflict on public.individual_profiles;
create trigger individual_profiles_allergy_medication_conflict
before insert or update on public.individual_profiles
for each row execute function private.guard_allergy_medication_conflict();

-- The app writes the medication while its order is still a draft, so ordinary
-- activation never reaches this check: T94 judges it on the status change.
create or replace function private.guard_medication_name_allergy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reviewed text[] := '{}'::text[];
  v_order record;
  v_hits text[];
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.name, new.source_order_id) is not distinct from (old.name, old.source_order_id) then
    return new;
  end if;
  perform private.lock_allergy_medication_check(new.individual_id);
  select o.status, o.allergy_override_reason, o.allergy_override_allergens into v_order
  from public.medication_orders o
  where o.agency_id = new.agency_id and (o.id = new.source_order_id or o.medication_id = new.id)
  order by (o.id is not distinct from new.source_order_id) desc, (o.status = 'active') desc
  limit 1;
  if found then
    if v_order.status <> 'active' then
      return new;
    end if;
    if length(btrim(v_order.allergy_override_reason)) > 0 then
      v_reviewed := v_order.allergy_override_allergens;
    end if;
  end if;
  v_hits := private.unreviewed_allergens(
    private.medication_allergy_conflicts(new.agency_id, new.individual_id, new.name), v_reviewed);
  if cardinality(v_hits) > 0 then
    raise exception 'Allergy warning: % matches the active allergy to % on this chart. Enter it as a new order so the allergy can be reviewed.',
      new.name, array_to_string(v_hits, ', ')
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_medication_name_allergy() from public, anon, authenticated;

drop trigger if exists medications_allergy_name_guard on public.medications;
create trigger medications_allergy_name_guard
before insert or update of name, source_order_id on public.medications
for each row execute function private.guard_medication_name_allergy();

-- Runs before medication_orders_workflow_guard (triggers fire by name), so the
-- allergy list that guard reads cannot change underneath it.
create or replace function private.medication_orders_allergy_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.lock_allergy_medication_check(new.individual_id);
  return new;
end;
$$;
revoke all on function private.medication_orders_allergy_lock() from public, anon, authenticated;

drop trigger if exists medication_orders_allergy_lock on public.medication_orders;
create trigger medication_orders_allergy_lock
before update on public.medication_orders
for each row when (old.status = 'draft' and new.status = 'active')
execute function private.medication_orders_allergy_lock();

commit;
