-- True reset for rule settings: "Use the default" must return a setting to
-- inherited platform-default behavior, not pin today's default as an agency
-- value (PR #342 review). A reset is a history row with clears_value = true:
-- the resolver treats set and clear rows as events per scope, and the latest
-- event in force decides. A clear at site scope falls back to the agency
-- chain; a clear at agency scope falls back to the platform default, so a
-- later platform-default change becomes effective for the agency again.
-- The lock is a separate dimension: a clear row with lock = null leaves the
-- current lock untouched.
--
-- set_rule_value keeps the text and date settings 20261204235000 added.
-- Apply this before the app that sends p_clear_value is deployed.

begin;

alter table public.rule_values
  add column if not exists clears_value boolean not null default false;

alter table public.rule_values
  drop constraint if exists rule_values_value_or_lock;
alter table public.rule_values
  drop constraint if exists rule_values_value_or_lock_or_clear;
alter table public.rule_values
  add constraint rule_values_value_or_lock_or_clear
  check (value is not null or lock is not null or clears_value);

-- Deterministic event order. now() is constant inside a transaction, so
-- effective_from and created_at can tie between rows written together; seq
-- breaks that tie. It never outranks created_at: rows that existed before this
-- migration are numbered in storage order, which need not be save order.
alter table public.rule_values
  add column if not exists seq bigint generated always as identity;

create index if not exists rule_values_event_idx
  on public.rule_values (agency_id, key, site_id, effective_from desc, created_at desc, seq desc);

-- ---------------------------------------------------------------------------
-- Resolver: the latest set/clear event at one scope. Null means "no value in
-- force at this scope" (never set, or cleared); the caller falls through.
-- ---------------------------------------------------------------------------

create or replace function private.rule_scope_value(
  p_agency_id uuid, p_site_id uuid, p_key text, p_at timestamptz default now()
) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when v.clears_value then null else v.value end
  from rule_values v
  where v.agency_id = p_agency_id and v.key = p_key
    and (v.value is not null or v.clears_value)
    and v.site_id is not distinct from p_site_id
    and v.effective_from <= p_at
  order by v.effective_from desc, v.created_at desc, v.seq desc
  limit 1;
$$;

-- The lock has the same tie problem; seq breaks its ties too.
create or replace function private.rule_lock(p_agency_id uuid, p_key text)
returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select v.lock from rule_values v
      where v.agency_id = p_agency_id and v.key = p_key and v.lock is not null
      order by v.created_at desc, v.seq desc limit 1),
    (select d.default_lock from rule_definitions d where d.key = p_key)
  );
$$;

create or replace function private.rule_value(
  p_agency_id uuid, p_site_id uuid, p_key text, p_at timestamptz default now()
) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    case when p_site_id is not null
      then private.rule_scope_value(p_agency_id, p_site_id, p_key, p_at) end,
    private.rule_scope_value(p_agency_id, null, p_key, p_at),
    (select d.platform_default from rule_definitions d where d.key = p_key)
  );
$$;

revoke all on function private.rule_scope_value(uuid, uuid, text, timestamptz) from public;

-- Effective settings for an agency (and optionally a site), for the app.
-- Same access rule as the system-notices revision (service role included);
-- the source now follows the set/clear event chain.
create or replace function public.effective_rules(p_agency_id uuid, p_site_id uuid default null)
returns table (key text, value jsonb, lock text, source text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (
    private.has_agency(p_agency_id)
    or private.is_platform_admin()
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'You can only read settings for your own agency.' using errcode = '42501';
  end if;
  return query
  select d.key,
         private.rule_value(p_agency_id, p_site_id, d.key),
         private.rule_lock(p_agency_id, d.key),
         case
           when p_site_id is not null
             and private.rule_scope_value(p_agency_id, p_site_id, d.key) is not null
             then 'site'
           when private.rule_scope_value(p_agency_id, null, d.key) is not null
             then 'agency'
           else 'default'
         end
  from rule_definitions d
  order by d.category, d.sort_order, d.key;
end;
$$;

grant execute on function public.effective_rules(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Writes: set_rule_value learns the reset. p_clear_value = true writes a
-- clear row; it cannot be combined with a value. The trailing default keeps
-- existing callers (which never pass it) working unchanged.
-- ---------------------------------------------------------------------------

drop function if exists public.set_rule_value(uuid, text, jsonb, text, uuid, timestamptz, text);

create or replace function public.set_rule_value(
  p_agency_id uuid,
  p_key text,
  p_value jsonb,
  p_reason text,
  p_site_id uuid default null,
  p_effective_from timestamptz default now(),
  p_lock text default null,
  p_clear_value boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_def rule_definitions;
  v_operator boolean := private.is_platform_admin();
  v_num numeric;
  v_item jsonb;
  v_id uuid;
  v_name text;
begin
  select * into v_def from rule_definitions where key = p_key;
  if v_def.key is null then
    raise exception 'Unknown setting.' using errcode = 'P0002';
  end if;

  if not v_operator then
    if not (private.has_agency(p_agency_id) and private.role_key_in(p_agency_id, '{administrator}')) then
      raise exception 'Only the Complyrer operator or an agency administrator can change settings.' using errcode = '42501';
    end if;
    if private.rule_lock(p_agency_id, p_key) <> 'agency' then
      raise exception 'This setting is locked by Complyrer.' using errcode = '42501';
    end if;
    if p_lock is not null then
      raise exception 'Only the Complyrer operator can lock or unlock settings.' using errcode = '42501';
    end if;
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Add a reason for the change.' using errcode = 'P0001';
  end if;
  if p_effective_from < now() - interval '5 minutes' then
    raise exception 'Changes can''t be backdated; they apply from now or a future time.' using errcode = 'P0001';
  end if;
  if p_site_id is not null and not v_def.site_adjustable then
    raise exception 'This setting applies to the whole agency, not one site.' using errcode = 'P0001';
  end if;
  if coalesce(p_clear_value, false) and p_value is not null then
    raise exception 'A reset to the platform default can''t also set a value.' using errcode = 'P0001';
  end if;
  if p_value is null and p_lock is null and not coalesce(p_clear_value, false) then
    raise exception 'Nothing to change.' using errcode = 'P0001';
  end if;

  if p_value is not null then
    case v_def.value_type
      when 'number' then
        if jsonb_typeof(p_value) <> 'number' then
          raise exception '% must be a number.', v_def.label using errcode = 'P0001';
        end if;
        v_num := (p_value #>> '{}')::numeric;
        if (v_def.min_value is not null and v_num < v_def.min_value)
           or (v_def.max_value is not null and v_num > v_def.max_value) then
          raise exception '% must be between % and %.', v_def.label,
            coalesce(v_def.min_value::text, '…'), coalesce(v_def.max_value::text, '…') using errcode = 'P0001';
        end if;
      when 'boolean' then
        if jsonb_typeof(p_value) <> 'boolean' then
          raise exception '% must be on or off.', v_def.label using errcode = 'P0001';
        end if;
      when 'enum' then
        if jsonb_typeof(p_value) <> 'string' or not ((p_value #>> '{}') = any (v_def.allowed_values)) then
          raise exception '% must be one of: %.', v_def.label, array_to_string(v_def.allowed_values, ', ') using errcode = 'P0001';
        end if;
      when 'number_list' then
        if jsonb_typeof(p_value) <> 'array' then
          raise exception '% must be a list of numbers.', v_def.label using errcode = 'P0001';
        end if;
        for v_item in select * from jsonb_array_elements(p_value) loop
          if jsonb_typeof(v_item) <> 'number'
             or (v_def.min_value is not null and (v_item #>> '{}')::numeric < v_def.min_value)
             or (v_def.max_value is not null and (v_item #>> '{}')::numeric > v_def.max_value) then
            raise exception '% must be numbers between % and %.', v_def.label,
              coalesce(v_def.min_value::text, '…'), coalesce(v_def.max_value::text, '…') using errcode = 'P0001';
          end if;
        end loop;
      when 'text' then
        if jsonb_typeof(p_value) <> 'string'
           or length(p_value #>> '{}') > coalesce(v_def.max_value, 200) then
          raise exception '% must be % characters or fewer.', v_def.label,
            coalesce(v_def.max_value, 200) using errcode = 'P0001';
        end if;
      when 'date' then
        if jsonb_typeof(p_value) <> 'string'
           or not ((p_value #>> '{}') = '' or (p_value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$') then
          raise exception '% must be a calendar date.', v_def.label using errcode = 'P0001';
        end if;
        if (p_value #>> '{}') <> '' then
          begin
            perform (p_value #>> '{}')::date;
          exception when others then
            raise exception '% must be a calendar date.', v_def.label using errcode = 'P0001';
          end;
        end if;
    end case;
  end if;

  select full_name into v_name from profiles where id = auth.uid();
  insert into rule_values (agency_id, site_id, key, value, lock, clears_value, effective_from, reason,
                           set_by, set_by_name, set_as_operator)
  values (p_agency_id, p_site_id, p_key, p_value, p_lock, coalesce(p_clear_value, false),
          greatest(p_effective_from, now()),
          trim(p_reason), auth.uid(), coalesce(v_name, ''), v_operator)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.set_rule_value(uuid, text, jsonb, text, uuid, timestamptz, text, boolean) from public, anon;
grant execute on function public.set_rule_value(uuid, text, jsonb, text, uuid, timestamptz, text, boolean) to authenticated;

commit;
