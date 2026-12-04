-- Operator AI setup (revives the design of draft PR 184 on today's schema).
--
-- 1. platform_ai_settings: one row for the whole platform: the default
--    model and the result of the last connection check (project, region,
--    model, time, error). No credential is stored: the service account,
--    project id and region stay Supabase function secrets.
-- 2. agency_ai_settings: model becomes optional (null = the platform
--    default), and turning AI on records who confirmed the agreements
--    (the Google Cloud BAA and the agency's authorization) and when.
-- 3. ai_settings_changes: every operator change, readable by the operator.
--    It is its own table because document_audit_log's scope trigger only
--    accepts events from members of the agency.
-- 4. Operator RPCs to read and change all of it, for any agency.
-- 5. Chart PDFs (agency-documents) may be 15 MB, like PCSPs sent for AI
--    extraction: a PCSP added at intake is filed on the chart too.

begin;

-- 1. Platform settings ----------------------------------------------------

create table if not exists public.platform_ai_settings (
  id boolean primary key default true check (id),
  default_model text not null default 'gemini-2.5-flash'
    check (char_length(btrim(default_model)) between 1 and 120),
  last_check_at timestamptz,
  last_check_ok boolean,
  last_check_model text,
  last_check_error text,
  vertex_project_id text,
  vertex_location text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

insert into public.platform_ai_settings (id) values (true) on conflict (id) do nothing;

alter table public.platform_ai_settings enable row level security;
alter table public.platform_ai_settings force row level security;
-- No policies or grants: read and written only through the functions below
-- and by the extract-pcsp function's service role.
revoke all on table public.platform_ai_settings from public, anon, authenticated;

-- 2. Agency settings --------------------------------------------------------

alter table public.agency_ai_settings
  alter column model drop not null,
  alter column model drop default,
  add column if not exists authorization_confirmed_by uuid references public.profiles (id) on delete set null,
  add column if not exists authorization_confirmed_at timestamptz,
  add column if not exists updated_by uuid references public.profiles (id) on delete set null,
  add column if not exists updated_at timestamptz;

comment on column public.agency_ai_settings.model is
  'Model for this agency; null = platform_ai_settings.default_model.';
comment on column public.agency_ai_settings.authorization_confirmed_at is
  'When the operator confirmed the required agreements (Google Cloud BAA, agency authorization) while turning AI on. A record of that confirmation, not of an agreement.';

-- 3. Change history ----------------------------------------------------------

create table if not exists public.ai_settings_changes (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid references public.agencies (id) on delete cascade,
  actor uuid references public.profiles (id) on delete set null,
  change jsonb not null,
  at timestamptz not null default now()
);

create index if not exists ai_settings_changes_agency_idx
  on public.ai_settings_changes (agency_id, at desc);

alter table public.ai_settings_changes enable row level security;
alter table public.ai_settings_changes force row level security;
revoke all on table public.ai_settings_changes from public, anon, authenticated;
grant select on table public.ai_settings_changes to authenticated;
drop policy if exists ai_settings_changes_select on public.ai_settings_changes;
create policy ai_settings_changes_select on public.ai_settings_changes
for select to authenticated
using ((select private.is_platform_admin()));

-- 4. Operator functions ------------------------------------------------------

create or replace function private.assert_ai_operator()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from profiles p
    where p.id = auth.uid() and p.platform_admin and p.active and not p.must_change_password
  ) then
    raise exception 'Only the Complyrer operator can manage AI settings.' using errcode = '42501';
  end if;
end;
$$;

create or replace function private.ai_model_or_null(p_model text)
returns text
language plpgsql
immutable
as $$
begin
  if p_model is null or btrim(p_model) = '' then
    return null;
  end if;
  if char_length(btrim(p_model)) > 120 or btrim(p_model) !~ '^[A-Za-z0-9._@/:-]+$' then
    raise exception 'Enter a model name of at most 120 letters, numbers, dots, dashes or slashes.' using errcode = '22023';
  end if;
  return btrim(p_model);
end;
$$;

create or replace function public.operator_ai_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_platform platform_ai_settings%rowtype;
  v_agencies jsonb;
begin
  perform private.assert_ai_operator();
  select * into v_platform from platform_ai_settings where id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'agency_id', a.id,
    'name', a.name,
    'agency_code', a.agency_code,
    'enabled', coalesce(s.ai_processing_enabled, false),
    'model', s.model,
    'effective_model', coalesce(s.model, v_platform.default_model),
    'authorization_confirmed_at', s.authorization_confirmed_at,
    'authorization_confirmed_by_name', cp.full_name,
    'updated_at', s.updated_at,
    'updated_by_name', up.full_name
  ) order by a.name, a.id), '[]'::jsonb)
    into v_agencies
  from agencies a
  left join agency_ai_settings s on s.agency_id = a.id
  left join profiles cp on cp.id = s.authorization_confirmed_by
  left join profiles up on up.id = s.updated_by;

  return jsonb_build_object(
    'platform', jsonb_build_object(
      'default_model', v_platform.default_model,
      'last_check_at', v_platform.last_check_at,
      'last_check_ok', v_platform.last_check_ok,
      'last_check_model', v_platform.last_check_model,
      'last_check_error', v_platform.last_check_error,
      'vertex_project_id', v_platform.vertex_project_id,
      'vertex_location', v_platform.vertex_location,
      'updated_at', v_platform.updated_at
    ),
    'agencies', v_agencies
  );
end;
$$;

create or replace function public.operator_set_platform_ai(p_default_model text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_model text;
  v_old text;
begin
  perform private.assert_ai_operator();
  v_model := private.ai_model_or_null(p_default_model);
  if v_model is null then
    raise exception 'Enter the default model.' using errcode = '22023';
  end if;
  select default_model into v_old from platform_ai_settings where id;
  update platform_ai_settings
     set default_model = v_model, updated_at = now(), updated_by = auth.uid()
   where id;
  insert into ai_settings_changes (agency_id, actor, change)
  values (null, auth.uid(), jsonb_build_object('default_model', jsonb_build_object('from', v_old, 'to', v_model)));
end;
$$;

create or replace function public.operator_set_agency_ai(
  p_agency_id uuid,
  p_enabled boolean,
  p_model text,
  p_authorization_confirmed boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_model text;
  v_was_enabled boolean;
  v_old_model text;
  v_enabled boolean := coalesce(p_enabled, false);
  v_turning_on boolean;
begin
  perform private.assert_ai_operator();
  if p_agency_id is null or not exists (select 1 from agencies where id = p_agency_id) then
    raise exception 'Agency not found.' using errcode = '22023';
  end if;
  v_model := private.ai_model_or_null(p_model);

  select ai_processing_enabled, model into v_was_enabled, v_old_model
  from agency_ai_settings where agency_id = p_agency_id;
  v_turning_on := v_enabled and not coalesce(v_was_enabled, false);
  if v_turning_on and not coalesce(p_authorization_confirmed, false) then
    raise exception 'Confirm the Google Cloud BAA and the agency''s authorization before turning AI on.' using errcode = '22023';
  end if;

  insert into agency_ai_settings as s
    (agency_id, ai_processing_enabled, model, updated_by, updated_at,
     authorization_confirmed_by, authorization_confirmed_at)
  values
    (p_agency_id, v_enabled, v_model, auth.uid(), now(),
     case when v_turning_on then auth.uid() end,
     case when v_turning_on then now() end)
  on conflict (agency_id) do update
  set ai_processing_enabled = excluded.ai_processing_enabled,
      model = excluded.model,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at,
      authorization_confirmed_by = case when v_turning_on then excluded.authorization_confirmed_by else s.authorization_confirmed_by end,
      authorization_confirmed_at = case when v_turning_on then excluded.authorization_confirmed_at else s.authorization_confirmed_at end;

  insert into ai_settings_changes (agency_id, actor, change)
  values (p_agency_id, auth.uid(), jsonb_build_object(
    'enabled', jsonb_build_object('from', coalesce(v_was_enabled, false), 'to', v_enabled),
    'model', jsonb_build_object('from', v_old_model, 'to', v_model),
    'authorization_confirmed', v_turning_on
  ));
end;
$$;

-- 5. Chart PDF size ----------------------------------------------------------

update storage.buckets set file_size_limit = 15728640 where id = 'agency-documents';

revoke all on function public.operator_ai_setup() from public, anon;
revoke all on function public.operator_set_platform_ai(text) from public, anon;
revoke all on function public.operator_set_agency_ai(uuid, boolean, text, boolean) from public, anon;
grant execute on function public.operator_ai_setup() to authenticated;
grant execute on function public.operator_set_platform_ai(text) to authenticated;
grant execute on function public.operator_set_agency_ai(uuid, boolean, text, boolean) to authenticated;

commit;
