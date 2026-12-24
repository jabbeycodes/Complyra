-- ============================================================================
-- PHASE 8 — Family / guardian access: a scoped, read-only viewer (founder
-- decision, Joshua 2026-12-06: "build it").
--
-- The account model
--   A family-access viewer is the Individual themself, or a guardian / parent /
--   family member with a RECORDED relationship to them. A viewer account is
--   bound to exactly ONE Individual, forever. It is deliberately NOT a staff
--   membership: every staff policy in this database is anchored on
--   public.memberships (has_agency, has_permission, role_key_in,
--   can_read_individual ...), so an account with no membership fails closed
--   on every existing table by construction. Two triggers keep the worlds
--   apart: a viewer account can never be given a membership, and a staff
--   account can never be linked as a viewer.
--
-- The relationship record (public.individual_relationships)
--   person, relationship kind, granted by, granted at, revoked by/at. The
--   free-text guardian contacts on the chart Overview keep displaying as
--   before; the ACCESS decision reads this table only.
--
-- Reads
--   Viewers have no table access at all. They read through ONE function,
--   public.viewer_home(), which takes no arguments: the Individual is derived
--   from auth.uid() → the viewer's active relationship row. It returns only
--   the v1 section set: face sheet (a named subset), approved ISP programs
--   and their goals, upcoming appointments, and a medication summary.
--
-- Fail-closed guard (belt and braces)
--   Every RLS-enabled table in public (and storage.objects) carries a
--   RESTRICTIVE policy `viewer_account_guard` that refuses every row and every
--   write to a viewer account. profiles keeps the viewer's own-row read but
--   refuses viewer writes. pgTAP (family_viewer_access.sql) asserts the guard
--   is on every RLS table, so a future table must add it too:
--     select private.apply_viewer_guard_all();   -- or apply_viewer_guard('public.<t>')
--
-- Grant / revoke
--   Administrator or House Manager (who can read the Individual) grant,
--   change, renew and revoke from the chart. Every action writes an
--   audit_events row naming actor, Individual (target), viewer and time.
--
-- Activation
--   Reuses the employee-activation discipline (20261205000518): a 32-byte
--   random token, stored only as a SHA-256 hash, single use, expiring, claimed
--   and finished by the service role from an edge function (viewer-access);
--   the person chooses their own password — no plaintext password is ever
--   issued. The auth user is created only at activation time.
--
-- Idempotent: create ... if not exists, create or replace, drop ... if exists.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. The relationship record
-- ----------------------------------------------------------------------------
create table if not exists public.individual_relationships (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  person_name text not null,
  relationship_kind text not null,
  -- The sign-in name reserved for this viewer (provider code + username).
  username text not null,
  viewer_user_id uuid references public.profiles (id) on delete set null,
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now(),
  activated_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  revoked_at timestamptz,
  revoke_reason text not null default '',
  updated_at timestamptz not null default now(),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade,
  constraint individual_relationships_kind_check
    check (relationship_kind in ('self', 'legal_guardian', 'parent', 'family_member')),
  constraint individual_relationships_name_check
    check (length(btrim(person_name)) between 1 and 200),
  constraint individual_relationships_username_check
    check (username ~ '^[a-z0-9.]{3,40}$')
);

create index if not exists individual_relationships_individual_idx
  on public.individual_relationships (agency_id, individual_id);
create index if not exists individual_relationships_viewer_idx
  on public.individual_relationships (viewer_user_id) where viewer_user_id is not null;
-- A sign-in name is reserved once per agency while the grant is live.
create unique index if not exists individual_relationships_live_username_key
  on public.individual_relationships (agency_id, lower(username)) where revoked_at is null;
-- At most one live "self" grant per Individual.
create unique index if not exists individual_relationships_one_self_key
  on public.individual_relationships (individual_id)
  where relationship_kind = 'self' and revoked_at is null;

comment on table public.individual_relationships is
  'Guardian / family / self relationships that carry read-only family access to ONE Individual. The access decision reads this table; free-text guardian contacts on the profile are display only.';

drop trigger if exists individual_relationships_updated_at on public.individual_relationships;
create trigger individual_relationships_updated_at before update on public.individual_relationships
for each row execute function private.set_updated_at();

-- Pending activation links (token hashes only). Never readable by clients.
create table if not exists private.viewer_activations (
  relationship_id uuid primary key references public.individual_relationships (id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  claimed_by uuid,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
revoke all on private.viewer_activations from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Helpers
-- ----------------------------------------------------------------------------

-- True when the caller is a family-access viewer account.
create or replace function private.viewer_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.individual_relationships r
    where r.viewer_user_id = (select auth.uid())
  );
$$;
revoke all on function private.viewer_account() from public;
grant execute on function private.viewer_account() to authenticated;

-- Who may grant / change / revoke family access for an Individual:
-- an Administrator or House Manager who can read that Individual's chart.
create or replace function private.viewer_access_manager(p_agency_id uuid, p_individual_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.has_agency(p_agency_id)
    and private.role_key_in(p_agency_id, '{administrator,house_manager}')
    and private.can_read_individual(p_agency_id, p_individual_id);
$$;
revoke all on function private.viewer_access_manager(uuid, uuid) from public;
grant execute on function private.viewer_access_manager(uuid, uuid) to authenticated;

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
    when 'family_member' then 'family member'
    else 'relationship'
  end;
$$;

-- Adds the fail-closed viewer guard to one table. Used below for every
-- RLS table; future tables call it in their own migration.
create or replace function private.apply_viewer_guard(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('drop policy if exists viewer_account_guard on %s', p_table);
  execute format(
    'create policy viewer_account_guard on %s as restrictive for all to authenticated '
    || 'using (not (select private.viewer_account())) '
    || 'with check (not (select private.viewer_account()))', p_table);
end;
$$;
revoke all on function private.apply_viewer_guard(regclass) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Staff and viewer accounts never mix
-- ----------------------------------------------------------------------------
create or replace function private.refuse_viewer_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.individual_relationships r where r.viewer_user_id = new.user_id) then
    raise exception 'A family access account cannot hold a staff role.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists memberships_refuse_viewer on public.memberships;
create trigger memberships_refuse_viewer before insert or update of user_id on public.memberships
for each row execute function private.refuse_viewer_membership();

create or replace function private.guard_viewer_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.viewer_user_id is not null
    and (tg_op = 'INSERT' or new.viewer_user_id is distinct from old.viewer_user_id) then
    if exists (select 1 from public.memberships m where m.user_id = new.viewer_user_id) then
      raise exception 'A staff account cannot be used for family access.' using errcode = '42501';
    end if;
    if exists (select 1 from public.individual_relationships r
      where r.viewer_user_id = new.viewer_user_id and r.id <> new.id
        and r.individual_id <> new.individual_id) then
      raise exception 'A family access account is linked to one person only.' using errcode = '42501';
    end if;
  end if;
  -- The Individual a relationship belongs to never changes.
  if tg_op = 'UPDATE' and (new.individual_id <> old.individual_id or new.agency_id <> old.agency_id) then
    raise exception 'A relationship cannot move to another person.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists individual_relationships_guard on public.individual_relationships;
create trigger individual_relationships_guard before insert or update on public.individual_relationships
for each row execute function private.guard_viewer_link();

-- ----------------------------------------------------------------------------
-- 4. RLS on the relationship table: managers read; nobody writes directly
-- ----------------------------------------------------------------------------
alter table public.individual_relationships enable row level security;
alter table public.individual_relationships force row level security;

revoke all on public.individual_relationships from anon, authenticated;
grant select on public.individual_relationships to authenticated;

drop policy if exists individual_relationships_select on public.individual_relationships;
create policy individual_relationships_select on public.individual_relationships
for select to authenticated
using (
  (select private.can_read_individual(agency_id, individual_id))
  and (select private.role_key_in(agency_id, '{administrator,house_manager}'))
);

-- ----------------------------------------------------------------------------
-- 5. Staff RPCs: list, grant, change, renew link, revoke
-- ----------------------------------------------------------------------------
create or replace function public.viewer_access_list(p_individual uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_agency uuid;
begin
  select i.agency_id into v_agency from public.individuals i where i.id = p_individual;
  if v_agency is null or not private.viewer_access_manager(v_agency, p_individual) then
    raise exception 'Family access is unavailable.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'individualId', r.individual_id,
      'personName', r.person_name,
      'relationshipKind', r.relationship_kind,
      'username', r.username,
      'grantedAt', r.granted_at,
      'grantedByName', coalesce(g.full_name, ''),
      'activatedAt', r.activated_at,
      'revokedAt', r.revoked_at,
      'revokedByName', coalesce(v.full_name, ''),
      'revokeReason', r.revoke_reason,
      'linkExpiresAt', a.expires_at
    ) order by (r.revoked_at is not null), r.granted_at desc)
    from public.individual_relationships r
    left join public.profiles g on g.id = r.granted_by
    left join public.profiles v on v.id = r.revoked_by
    left join private.viewer_activations a on a.relationship_id = r.id
    where r.individual_id = p_individual and r.agency_id = v_agency
  ), '[]'::jsonb);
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
  if v_kind is null or v_kind not in ('self', 'legal_guardian', 'parent', 'family_member') then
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
  if v_kind not in ('self', 'legal_guardian', 'parent', 'family_member') then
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

create or replace function public.viewer_access_renew(p_relationship uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.individual_relationships;
  v_secret text;
  v_actor text;
  v_subject text;
  v_code text;
begin
  select * into v_row from public.individual_relationships where id = p_relationship for update;
  if not found or not private.viewer_access_manager(v_row.agency_id, v_row.individual_id) then
    raise exception 'Family access is unavailable.' using errcode = '42501';
  end if;
  if v_row.revoked_at is not null then raise exception 'This access has ended.'; end if;
  if v_row.activated_at is not null then raise exception 'This account is already active.'; end if;
  if exists (select 1 from private.viewer_activations a
      where a.relationship_id = v_row.id and a.claimed_at > now() - interval '10 minutes') then
    raise exception 'Activation is currently in progress.';
  end if;
  v_secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.viewer_activations (relationship_id, token_hash, expires_at)
  values (v_row.id, extensions.digest(v_secret, 'sha256'), now() + interval '7 days')
  on conflict (relationship_id) do update
    set token_hash = excluded.token_hash, expires_at = excluded.expires_at,
        claimed_by = null, claimed_at = null, created_at = now();
  select a.agency_code into v_code from public.agencies a where a.id = v_row.agency_id;
  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_subject from public.individuals where id = v_row.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'viewer.activation_renewed', 'individual', v_row.individual_id,
    format('%s sent %s (%s) a new family access activation link for %s''s record. Earlier links no longer work.',
      coalesce(v_actor, 'A staff member'), v_row.person_name,
      private.viewer_kind_label(v_row.relationship_kind), v_subject),
    jsonb_build_object('relationshipId', v_row.id, 'viewerName', v_row.person_name));
  return jsonb_build_object('relationshipId', v_row.id, 'token', v_secret,
    'username', v_row.username, 'agencyCode', v_code);
end;
$$;

create or replace function public.viewer_access_revoke(p_relationship uuid, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.individual_relationships;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_actor text;
  v_subject text;
begin
  select * into v_row from public.individual_relationships where id = p_relationship for update;
  if not found or not private.viewer_access_manager(v_row.agency_id, v_row.individual_id) then
    raise exception 'Only an administrator or house manager for this person can end family access.'
      using errcode = '42501';
  end if;
  if v_row.revoked_at is not null then raise exception 'This access has already ended.'; end if;

  update public.individual_relationships
    set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = v_reason
    where id = v_row.id;
  delete from private.viewer_activations where relationship_id = v_row.id;
  if v_row.viewer_user_id is not null then
    -- The account stops signing in, and every open session ends now.
    perform set_config('complyra.allow_identity_update', 'on', true);
    update public.profiles set active = false where id = v_row.viewer_user_id;
    perform set_config('complyra.allow_identity_update', 'off', true);
    delete from auth.refresh_tokens where user_id = v_row.viewer_user_id::text;
    delete from auth.sessions where user_id = v_row.viewer_user_id;
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_subject from public.individuals where id = v_row.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'viewer.access_revoked', 'individual', v_row.individual_id,
    format('%s ended %s''s (%s) family access to %s''s record.%s',
      coalesce(v_actor, 'A staff member'), v_row.person_name,
      private.viewer_kind_label(v_row.relationship_kind), v_subject,
      case when v_reason <> '' then ' Reason: ' || v_reason else '' end),
    jsonb_build_object('relationshipId', v_row.id, 'viewerName', v_row.person_name,
      'viewerUserId', v_row.viewer_user_id, 'reason', v_reason));
end;
$$;

revoke all on function public.viewer_access_list(uuid), public.viewer_access_grant(uuid, jsonb),
  public.viewer_access_update(uuid, jsonb), public.viewer_access_renew(uuid),
  public.viewer_access_revoke(uuid, text)
  from public, anon;
grant execute on function public.viewer_access_list(uuid), public.viewer_access_grant(uuid, jsonb),
  public.viewer_access_update(uuid, jsonb), public.viewer_access_renew(uuid),
  public.viewer_access_revoke(uuid, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Activation (service role only; called by the viewer-access edge function)
-- ----------------------------------------------------------------------------
create or replace function public.viewer_activation_claim(p_token text, p_claim uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rel uuid;
  v_row public.individual_relationships;
  v_code text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_claim is null then return null; end if;
  update private.viewer_activations a set claimed_by = p_claim, claimed_at = now()
    where a.token_hash = extensions.digest(p_token, 'sha256')
      and (a.claimed_by is null or a.claimed_at < now() - interval '10 minutes')
      and a.expires_at > clock_timestamp()
      and exists (select 1 from public.individual_relationships r
        join public.agencies g on g.id = r.agency_id and g.active and g.status = 'active'
        where r.id = a.relationship_id and r.revoked_at is null and r.activated_at is null)
    returning a.relationship_id into v_rel;
  if v_rel is null then return null; end if;
  select * into v_row from public.individual_relationships where id = v_rel;
  select agency_code into v_code from public.agencies where id = v_row.agency_id;
  return jsonb_build_object('relationshipId', v_rel,
    'email', v_row.username || '@' || lower(v_code) || '.complyrer.user',
    'fullName', v_row.person_name, 'username', v_row.username, 'agencyCode', v_code);
end;
$$;

create or replace function public.viewer_activation_finish(
  p_relationship uuid, p_claim uuid, p_user uuid, p_success boolean
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.individual_relationships;
  v_subject text;
  v_updated integer;
begin
  perform 1 from private.viewer_activations
    where relationship_id = p_relationship and claimed_by = p_claim for update;
  if not found then return false; end if;
  if p_success is distinct from true or p_user is null then
    update private.viewer_activations set claimed_by = null, claimed_at = null
      where relationship_id = p_relationship;
    return false;
  end if;
  select * into v_row from public.individual_relationships where id = p_relationship for update;
  if v_row.revoked_at is not null or v_row.activated_at is not null then
    raise exception 'This family access invitation is no longer available.';
  end if;

  perform set_config('complyra.allow_identity_update', 'on', true);
  update public.profiles
    set home_agency_id = v_row.agency_id, username = v_row.username, full_name = v_row.person_name,
        job_title = 'Family access', active = true, must_change_password = false
    where id = p_user and home_agency_id is null;
  get diagnostics v_updated = row_count;
  perform set_config('complyra.allow_identity_update', 'off', true);
  if v_updated <> 1 then raise exception 'Family access account unavailable.'; end if;

  update public.individual_relationships set viewer_user_id = p_user, activated_at = now()
    where id = v_row.id;
  delete from private.viewer_activations where relationship_id = v_row.id;

  select full_name into v_subject from public.individuals where id = v_row.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, p_user, 'viewer.activated', 'individual', v_row.individual_id,
    format('%s (%s) activated read-only family access to %s''s record.',
      v_row.person_name, private.viewer_kind_label(v_row.relationship_kind), v_subject),
    jsonb_build_object('relationshipId', v_row.id, 'viewerName', v_row.person_name,
      'viewerUserId', p_user));
  return true;
end;
$$;

revoke all on function public.viewer_activation_claim(text, uuid),
  public.viewer_activation_finish(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.viewer_activation_claim(text, uuid),
  public.viewer_activation_finish(uuid, uuid, uuid, boolean)
  to service_role;

-- ----------------------------------------------------------------------------
-- 7. The viewer's ONE read path. No arguments: the Individual comes from the
--    caller's own live relationship row. Returns null for anyone else.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 8. Fail-closed guard on every RLS table (and storage objects)
-- ----------------------------------------------------------------------------
-- Re-runnable: guards every RLS table that does not carry the guard yet and
-- returns how many it added. Call it again after applying any migration that
-- adds a table (hosted: `select private.apply_viewer_guard_all();`).
create or replace function private.apply_viewer_guard_all()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  t record;
  added integer := 0;
begin
  for t in
    select c.oid::regclass as rel
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
      and c.relname <> 'profiles'
      and not exists (select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
          and p.policyname = 'viewer_account_guard')
  loop
    perform private.apply_viewer_guard(t.rel);
    added := added + 1;
  end loop;
  return added;
end;
$$;
revoke all on function private.apply_viewer_guard_all() from public, anon, authenticated;

select private.apply_viewer_guard_all();

-- profiles: a viewer still reads its own row (sign-in), but never writes.
drop policy if exists viewer_account_guard_insert on public.profiles;
create policy viewer_account_guard_insert on public.profiles as restrictive
for insert to authenticated with check (not (select private.viewer_account()));
drop policy if exists viewer_account_guard_update on public.profiles;
create policy viewer_account_guard_update on public.profiles as restrictive
for update to authenticated
using (not (select private.viewer_account()))
with check (not (select private.viewer_account()));
drop policy if exists viewer_account_guard_delete on public.profiles;
create policy viewer_account_guard_delete on public.profiles as restrictive
for delete to authenticated using (not (select private.viewer_account()));

drop policy if exists viewer_account_guard on storage.objects;
create policy viewer_account_guard on storage.objects as restrictive
for all to authenticated
using (not (select private.viewer_account()))
with check (not (select private.viewer_account()));
