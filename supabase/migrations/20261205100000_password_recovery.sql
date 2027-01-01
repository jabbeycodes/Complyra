create table private.password_recovery_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  agency_id uuid not null references public.agencies(id) on delete cascade,
  kind text not null check (kind in ('staff', 'self')),
  token_hash bytea unique not null,
  requested_by text not null,
  recovery_email text,
  expires_at timestamptz not null,
  primary key (user_id, kind)
);

-- A verified JWT can outlive its GoTrue session. Check the session row
-- explicitly for the browser and for privileged recovery operations.
create function public.password_session_active()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions
    where id = (select (auth.jwt()->>'session_id')::uuid)
      and user_id = (select auth.uid())
      and (not_after is null or not_after > now())
  );
$$;
revoke all on function public.password_session_active() from public, anon;
grant execute on function public.password_session_active() to authenticated;

-- PostgREST otherwise accepts a signed bearer token until it expires, even
-- after GoTrue revokes the session. Apply the same session check before RPCs
-- and table requests, including policies that do not use private.has_agency.
create function public.require_live_auth_session()
returns void language plpgsql stable set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' and auth.jwt()->>'session_id' is not null then
    if not public.password_session_active() then
      raise sqlstate 'PT401' using message = 'Your session has ended. Sign in again.';
    end if;
  end if;
end;
$$;
revoke all on function public.require_live_auth_session() from public;
grant execute on function public.require_live_auth_session() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'public.require_live_auth_session';
notify pgrst, 'reload config';

create function private.write_password_reset(
  p_agency uuid, p_target uuid, p_actor uuid, p_name text, p_reason text
) returns void language plpgsql set search_path = '' as $$
begin
  insert into public.audit_events(agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency, p_actor, 'member.password_reset', 'profile', p_target,
    p_name || ' requested a password reset. Reason: ' || p_reason,
    jsonb_build_object('actor_name', p_name, 'reason', p_reason));
  insert into public.notifications(agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
  values (p_agency, p_target, 'password_reset', 'Password reset',
    p_name || ' requested a password reset for your account.', '/', 'profile', p_target::text);
end;
$$;

create function private.end_password_sessions(p_target uuid)
returns void language plpgsql set search_path = '' as $$
begin
  delete from auth.refresh_tokens where user_id = p_target::text;
  delete from auth.sessions where user_id = p_target;
end;
$$;

revoke all on table private.password_recovery_links from public, anon, authenticated;
revoke all on function private.write_password_reset(uuid, uuid, uuid, text, text),
  private.end_password_sessions(uuid) from public, anon, authenticated;

create function public.issue_staff_password_reset(
  p_target uuid, p_reason text, p_confirmed boolean
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  agency uuid;
  actor_role text;
  actor_name text;
  actor_platform_admin boolean;
  reason text := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  token text;
begin
  select m.agency_id, coalesce(m.role_key, m.role::text), p.full_name, p.platform_admin
    into agency, actor_role, actor_name, actor_platform_admin
    from public.memberships m
    join public.profiles p on p.id = m.user_id and p.home_agency_id = m.agency_id
    join public.agencies a on a.id = m.agency_id
    where p.id = actor and p.active and not p.must_change_password
      and a.active and a.status = 'active'
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date);
  if actor_role is null or actor_role not in ('administrator', 'hr')
     or not public.password_session_active() then
    raise insufficient_privilege using message = 'You do not have permission to reset passwords.';
  end if;
  if p_confirmed is distinct from true or reason is null
     or length(reason) not between 1 and 1000 or p_target is null or p_target = actor then
    raise sqlstate '22023' using message = 'Confirm the reset and enter a reason.';
  end if;

  -- Serialize issuing and redeeming before inspecting or replacing a link.
  perform 1 from auth.users where id = p_target and deleted_at is null for update;
  if not found or not exists (
    select 1 from public.memberships m join public.profiles p on p.id = m.user_id
    where m.user_id = p_target and m.agency_id = agency and p.home_agency_id = agency and p.active
  ) then
    raise sqlstate '22023' using message = 'Staff member not found.';
  end if;
  if (actor_role <> 'administrator' and exists (
    select 1 from public.memberships where user_id = p_target
      and (role_key = 'administrator' or role = 'administrator')
  )) or ((actor_role <> 'administrator' or not actor_platform_admin) and exists (
    select 1 from public.profiles where id = p_target and platform_admin
  )) then
    raise insufficient_privilege using message = 'You cannot reset that staff member’s password.';
  end if;

  token := encode(extensions.gen_random_bytes(32), 'hex');
  delete from private.password_recovery_links where user_id = p_target;
  insert into private.password_recovery_links values
    (p_target, agency, 'staff', extensions.digest(token, 'sha256'), actor_name, null, now() + interval '1 hour');
  -- NULL removes the password credential. Clear any older native recovery
  -- token as well. Redemption sets a GoTrue-compatible bcrypt hash.
  update auth.users set encrypted_password = null, recovery_token = '', updated_at = now()
    where id = p_target;
  perform set_config('complyra.allow_identity_update', 'on', true);
  update public.profiles set must_change_password = true where id = p_target;
  perform private.end_password_sessions(p_target);
  perform private.write_password_reset(agency, p_target, actor, actor_name, reason);
  return token;
end;
$$;

-- New staff sign in under synthetic Auth addresses. Use the contact carried
-- by a completed employee activation as their on-file delivery address.
create function private.password_recovery_contact(p_target uuid)
returns text language sql stable set search_path = '' as $$
  select candidate.email
  from (
    select u.email::text, 1 as priority from auth.users u
    where u.id = p_target and u.email_confirmed_at is not null
    union all
    select a.contact_email, 2 from private.employee_activations a
    where a.user_id = p_target and a.activated_at is not null
  ) candidate
  where candidate.email not ilike '%@%.complyrer.user'
    and candidate.email not ilike '%.example' and candidate.email not ilike '%.invalid'
  order by candidate.priority limit 1;
$$;
revoke all on function private.password_recovery_contact(uuid) from public, anon, authenticated;

create function public.issue_self_password_recovery(p_code text, p_username text, p_ip text)
returns table (email text, token text)
language plpgsql security definer set search_path = ''
as $$
declare
  keys text[] := array[
    'recovery:ip:' || left(coalesce(p_ip, 'unknown'), 100),
    'recovery:account:' || upper(trim(p_code)) || ':' || lower(trim(p_username))
  ];
  target uuid;
  agency uuid;
  destination text;
  secret text;
begin
  -- Serialize admission on both buckets, including unknown accounts.
  perform pg_advisory_xact_lock(hashtextextended(keys[1], 0));
  perform pg_advisory_xact_lock(hashtextextended(keys[2], 0));
  if not public.sign_in_allowed(keys, array[20, 3], 15) then return; end if;
  perform public.sign_in_record_failure(keys);

  select r.user_id into target from public.sign_in_resolve(p_code, p_username) r;
  if target is null then return; end if;
  select p.home_agency_id into agency
    from auth.users u join public.profiles p on p.id = u.id
    where u.id = target and p.active and u.deleted_at is null
    for update of u;
  if agency is null then return; end if;
  destination := private.password_recovery_contact(target);
  if destination is null then return; end if;
  -- Preserve a link already sent during this cooldown, including through
  -- an alias for the same account.
  if exists (select 1 from private.password_recovery_links
    where user_id = target and kind = 'self' and expires_at > now() + interval '45 minutes') then
    return;
  end if;
  secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.password_recovery_links values
    (target, agency, 'self', extensions.digest(secret, 'sha256'), 'You', destination, now() + interval '1 hour')
  on conflict (user_id, kind) do update
    set token_hash = excluded.token_hash, expires_at = excluded.expires_at, agency_id = excluded.agency_id,
        recovery_email = excluded.recovery_email;
  return query select destination, secret;
end;
$$;

create function public.redeem_password_recovery(p_token text, p_password text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  hashed bytea := extensions.digest(p_token, 'sha256');
  target uuid;
  link private.password_recovery_links%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_password is null
     or length(p_password) < 8 or octet_length(p_password) > 72 then return null; end if;
  select user_id into target from private.password_recovery_links where token_hash = hashed;
  if target is null then return null; end if;
  perform 1 from auth.users u join public.profiles p on p.id = u.id
    where u.id = target and u.deleted_at is null and p.active for update of u;
  if not found then return null; end if;
  select * into link from private.password_recovery_links
    where user_id = target and token_hash = hashed and expires_at > clock_timestamp()
      and (kind = 'staff' or recovery_email = private.password_recovery_contact(target));
  if not found then return null; end if;
  delete from private.password_recovery_links where user_id = target;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
    recovery_token = '', updated_at = now(),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change_password":false}'::jsonb
    where id = target;
  update public.profiles set must_change_password = false where id = target;
  perform private.end_password_sessions(target);
  if link.kind = 'self' then
    perform private.write_password_reset(link.agency_id, target, target, link.requested_by, 'Self-service recovery');
  end if;
  return link.requested_by;
end;
$$;

revoke all on function public.issue_staff_password_reset(uuid, text, boolean) from public, anon;
grant execute on function public.issue_staff_password_reset(uuid, text, boolean) to authenticated;
revoke all on function public.issue_self_password_recovery(text, text, text),
  public.redeem_password_recovery(text, text) from public, anon, authenticated;
grant execute on function public.issue_self_password_recovery(text, text, text),
  public.redeem_password_recovery(text, text) to service_role;

-- Reset history is narrowly shared with Admin/HR, even where general audit
-- access is disabled. Browser-written activity cannot impersonate a reset.
create policy password_reset_history on public.audit_events for select to authenticated
using (action = 'member.password_reset'
  and (select private.has_agency(agency_id))
  and (select private.role_key_in(agency_id, array['administrator', 'hr'])));
create policy password_reset_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action <> 'member.password_reset');

create policy password_reset_history_scope on public.audit_events as restrictive
for select to authenticated using (action <> 'member.password_reset' or (
  (select private.has_agency(agency_id)) and
  (select private.role_key_in(agency_id, array['administrator', 'hr']))
));

-- Keep revoked bearer tokens out of agency-scoped data even after the
-- password has been set again. Internal SQL calls may have no GoTrue session.
create or replace function private.has_agency(p_agency_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select ((select auth.jwt()->>'session_id') is null or (select public.password_session_active()))
    and exists (
      select 1 from memberships m
      join profiles p on p.id = m.user_id
      join agencies a on a.id = m.agency_id
      where m.user_id = auth.uid() and m.agency_id = p_agency_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
        and p.active and not p.must_change_password and a.active and a.status = 'active'
  );
$$;

update public.role_permission_matrix
set permissions = jsonb_set(permissions, '{members.reset_password}',
  to_jsonb(role_key in ('administrator', 'hr'))),
  updated_at = now();
update public.agency_roles
set permissions = jsonb_set(permissions, '{members.reset_password}',
  to_jsonb(template_key in ('administrator', 'hr')))
where permissions->'members.reset_password' is distinct from to_jsonb(template_key in ('administrator', 'hr'));
update public.role_templates
set permissions = jsonb_set(permissions, '{members.reset_password}',
  to_jsonb(key in ('administrator', 'hr')));

update public.role_templates
set description = replace(description, ', reviews delegation training, and resets staff passwords.',
  ', and reviews delegation training.')
where key = 'program_manager';
