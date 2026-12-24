-- ============================================================================
-- T495 (2026-12-18): staff sign-in lockout + administrator unlock, and an
-- open-time check for password-reset links.
--
-- 1. Lockout standard. Staff sign-in now matches the house kiosk's lockout
--    (20261213200000 / T262): 5 failed tries in 15 minutes lock the account
--    for the rest of the window, and even the right password is refused
--    while it is locked. It used to allow 10 (20261201100000). The limits
--    live in the sign-in edge function (supabase/functions/sign-in/handler.ts,
--    ACCOUNT_FAILURE_LIMIT / THROTTLE_WINDOW_MINUTES) and in
--    src/data/signInLockout.ts; the SQL below repeats 5 / 15 only to REPORT a
--    lock to administrators — keep the three in step.
--
--    Buckets (private.sign_in_failures.throttle_key):
--      acct:<CODE>:<typed name>   the provider code + username as typed
--      ip:<address>               the caller's network (30 / 15 min)
--      user:<uuid>                NEW: the resolved account itself, so
--                                 signing in by username and by email prefix
--                                 share one lock.
--
-- 2. public.sign_in_failure_count(key, window): the edge function reads the
--    typed bucket after a failure to warn "2 more tries…" and to say "locked"
--    on the 5th failure instead of the 6th. Service role only.
--
-- 3. Administrator unlock — grantable permission members.unlock_sign_in
--    (Administrator + HR by default; any agency can turn it on for another
--    role in Roles & Access; the seed refresh 20261218200100 adds the key).
--      public.staff_sign_in_lock_status(target)  is this person locked, and
--                                                until when
--      public.unlock_staff_sign_in(target)       clear every bucket of that
--                                                person's account; writes an
--                                                Activity entry naming the
--                                                actor (member.sign_in_unlocked)
--    Both require a live session, the permission, and a target in the
--    caller's agency. The network bucket is not cleared (it is shared by
--    everyone on that network and is not a person's lock).
--    Activity entries of this action are server-written only (restrictive
--    insert policy, same as member.password_reset).
--
-- 4. public.password_recovery_link_usable(token): the set-password page asks,
--    on open, whether a link can still be used — WITHOUT using it up — so an
--    expired, used or replaced link shows a plain explanation instead of a
--    form that fails only after a password is typed. Mirrors every check in
--    public.redeem_password_recovery. Service role only (the
--    password-recovery edge function's "check" action).
--
-- Idempotent: create-or-replace functions, drop-if-exists policies.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 2. Failure count for the edge function's warning.
-- ----------------------------------------------------------------------------
create or replace function public.sign_in_failure_count(p_key text, p_window_minutes int default 15)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from private.sign_in_failures f
  where f.throttle_key = p_key
    and f.failed_at > now() - make_interval(mins => p_window_minutes);
$$;
revoke all on function public.sign_in_failure_count(text, int) from public, anon, authenticated;
grant execute on function public.sign_in_failure_count(text, int) to service_role;

-- ----------------------------------------------------------------------------
-- 3. Lock status + unlock.
-- ----------------------------------------------------------------------------

-- Every bucket that belongs to one person's account (not the network).
create or replace function private.sign_in_lock_keys(p_target uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_remove(array[
    'user:' || p.id::text,
    case when p.username is not null and btrim(p.username) <> ''
      then 'acct:' || upper(btrim(a.agency_code)) || ':' || lower(btrim(p.username)) end,
    case when p.email is not null and position('@' in p.email) > 1
      then 'acct:' || upper(btrim(a.agency_code)) || ':' || lower(split_part(p.email, '@', 1)) end
  ], null)
  from public.profiles p
  join public.agencies a on a.id = p.home_agency_id
  where p.id = p_target;
$$;
revoke all on function private.sign_in_lock_keys(uuid) from public, anon, authenticated;

-- The caller's agency for a staff target, or NULL when the caller may not
-- see or unlock that person.
create or replace function private.sign_in_unlock_agency(p_target uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.agency_id
  from public.memberships m
  join public.profiles p on p.id = m.user_id and p.home_agency_id = m.agency_id
  where m.user_id = p_target
    and (select private.has_agency(m.agency_id))
    and (select private.has_permission(m.agency_id, 'members.unlock_sign_in'))
    and (select public.password_session_active())
  limit 1;
$$;
revoke all on function private.sign_in_unlock_agency(uuid) from public, anon, authenticated;

create or replace function public.staff_sign_in_lock_status(p_target uuid)
returns table (locked boolean, locked_until timestamptz, recent_failures int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Keep in step with ACCOUNT_FAILURE_LIMIT / THROTTLE_WINDOW_MINUTES.
  lock_limit constant int := 5;
  lock_window constant interval := interval '15 minutes';
  keys text[];
  worst int := 0;
  until_at timestamptz;
  bucket text;
  n int;
  fifth timestamptz;
begin
  if p_target is null or private.sign_in_unlock_agency(p_target) is null then
    raise insufficient_privilege using message = 'You do not have permission to unlock sign-in for this person.';
  end if;
  keys := private.sign_in_lock_keys(p_target);
  foreach bucket in array coalesce(keys, array[]::text[]) loop
    select count(*) into n from private.sign_in_failures f
      where f.throttle_key = bucket and f.failed_at > now() - lock_window;
    worst := greatest(worst, n);
    if n >= lock_limit then
      -- The lock lifts when the 5th most recent failure leaves the window.
      select f.failed_at into fifth from private.sign_in_failures f
        where f.throttle_key = bucket and f.failed_at > now() - lock_window
        order by f.failed_at desc offset lock_limit - 1 limit 1;
      until_at := greatest(coalesce(until_at, fifth + lock_window), fifth + lock_window);
    end if;
  end loop;
  return query select until_at is not null, until_at, worst;
end;
$$;
revoke all on function public.staff_sign_in_lock_status(uuid) from public, anon;
grant execute on function public.staff_sign_in_lock_status(uuid) to authenticated;

create or replace function public.unlock_staff_sign_in(p_target uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  agency uuid;
  actor uuid := auth.uid();
  actor_name text;
  target_name text;
  cleared int;
begin
  agency := private.sign_in_unlock_agency(p_target);
  if p_target is null or agency is null then
    raise insufficient_privilege using message = 'You do not have permission to unlock sign-in for this person.';
  end if;
  select full_name into actor_name from public.profiles where id = actor;
  select full_name into target_name from public.profiles where id = p_target;
  delete from private.sign_in_failures
    where throttle_key = any (coalesce(private.sign_in_lock_keys(p_target), array[]::text[]));
  get diagnostics cleared = row_count;
  insert into public.audit_events(agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (agency, actor, 'member.sign_in_unlocked', 'profile', p_target,
    coalesce(actor_name, 'An administrator') || ' unlocked sign-in for ' || coalesce(target_name, 'a staff member') || '.',
    jsonb_build_object('actor_name', actor_name, 'target_name', target_name, 'cleared_failures', cleared));
  return cleared;
end;
$$;
revoke all on function public.unlock_staff_sign_in(uuid) from public, anon;
grant execute on function public.unlock_staff_sign_in(uuid) to authenticated;

-- Browser-written activity cannot impersonate an unlock.
drop policy if exists sign_in_unlock_audit_server_only on public.audit_events;
create policy sign_in_unlock_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action <> 'member.sign_in_unlocked');

-- ----------------------------------------------------------------------------
-- 4. Open-time reset-link check (does not use the link up).
-- ----------------------------------------------------------------------------
create or replace function public.password_recovery_link_usable(p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  link private.password_recovery_links%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
  select * into link from private.password_recovery_links
    where token_hash = extensions.digest(p_token, 'sha256')
      and expires_at > clock_timestamp();
  if not found then return false; end if;
  if not exists (
    select 1 from auth.users u join public.profiles p on p.id = u.id
    where u.id = link.user_id and u.deleted_at is null and p.active
  ) then return false; end if;
  return link.kind = 'staff' or link.recovery_email = private.password_recovery_contact(link.user_id);
end;
$$;
revoke all on function public.password_recovery_link_usable(text) from public, anon, authenticated;
grant execute on function public.password_recovery_link_usable(text) to service_role;

commit;
