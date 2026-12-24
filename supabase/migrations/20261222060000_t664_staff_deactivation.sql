-- ============================================================================
-- T664 (2026-12-22): staff account deactivation and reactivation.
--
-- Before this, a leaver's sign-in could not be revoked from the product: the
-- only sign-in controls were a 15-minute lockout and a password reset.
--
--   public.deactivate_staff(target, reason, confirmed)
--   public.reactivate_staff(target, reason, confirmed)
--   public.staff_account_status(target)     status, history, what would change
--
-- Deactivating, in one transaction:
--   * profiles.active = false, deactivated_at stamped. Sign-in, self-service
--     recovery, staff password reset, private.has_agency and the kiosk
--     credential check already refuse an inactive profile.
--   * auth.users.banned_until set, so the auth server itself refuses the
--     password (the sign-in edge function is not the only door).
--   * auth.sessions and refresh tokens deleted. public.require_live_auth_session
--     (20261205100000) runs before every API request, so a token already in a
--     browser is dead on its next request, and stays dead after reactivation.
--   * the agency membership is ENDED (expires_on = yesterday), not deleted.
--     An ended membership is what every roster query, RLS helper, reminder
--     sweep and the last-administrator trigger already treat as "not here
--     any more". The previous end date is kept and restored.
--   * an open kiosk sign-in is cut off now; punches made before it still sync.
--   * future shifts become open shifts, their weekly pattern stops counting
--     as coverage, and their pending swap offers are cancelled.
-- Nothing they signed, worked or wrote is changed: every record keeps its id.
--
-- Guards: live session + members.deactivate (Administrator and HR by default,
-- switchable per role; seeded by 20261222060100); same agency; never
-- yourself; an administrator only by an administrator; never the agency's
-- last working administrator; never the platform owner; never someone who
-- still works at another agency (the login is shared). Memberships are ended,
-- not deleted, so one that has ended elsewhere does not count.
--
-- The reason is personnel information. It is kept in private.staff_deactivations
-- and shown only to holders of members.deactivate, not in the Activity log.
--
-- Idempotent.
-- ============================================================================

begin;

alter table public.profiles add column if not exists deactivated_at timestamptz;
comment on column public.profiles.deactivated_at is
  'T664: set while the account is deactivated. Written only by deactivate_staff / reactivate_staff.';

create table if not exists private.staff_deactivations (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null,
  deactivated_by uuid references public.profiles (id) on delete set null,
  deactivated_by_name text not null,
  deactivated_at timestamptz not null default clock_timestamp(),
  -- What reactivation puts back.
  was_active boolean not null,
  prior_expires_on date,
  ended_on date not null,
  prior_banned_until timestamptz,
  banned_until timestamptz not null,
  paused_pattern_ids uuid[] not null default '{}',
  released_shifts integer not null default 0,
  reactivated_by uuid references public.profiles (id) on delete set null,
  reactivated_by_name text,
  reactivated_at timestamptz,
  reactivated_reason text
);
create unique index if not exists staff_deactivations_open_idx
  on private.staff_deactivations (user_id) where reactivated_at is null;
create index if not exists staff_deactivations_history_idx
  on private.staff_deactivations (agency_id, user_id, deactivated_at desc);
alter table private.staff_deactivations enable row level security;
revoke all on private.staff_deactivations from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The stamp is server-written, and an inactive account cannot be switched on
-- around it (for example by finishing an old activation link).
-- ---------------------------------------------------------------------------
create or replace function private.guard_staff_deactivation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('complyrer.staff_deactivation', true), '') = 'on' then
    return new;
  end if;
  new.deactivated_at := old.deactivated_at;
  if new.deactivated_at is not null and new.active then
    raise insufficient_privilege using
      message = 'This account is deactivated. An administrator can reactivate it from Staff.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_staff_deactivation() from public, anon, authenticated;
-- "zz": after profiles_protect_identity has reverted a browser's own edits.
drop trigger if exists zz_profiles_guard_staff_deactivation on public.profiles;
create trigger zz_profiles_guard_staff_deactivation
before update on public.profiles
for each row execute function private.guard_staff_deactivation();

-- A deactivated person cannot be put on a shift that has not ended.
create or replace function private.refuse_deactivated_shift_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.staff_id is null or new.status = 'cancelled' or new.ends_at <= now() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.staff_id is not distinct from old.staff_id
     and old.status <> 'cancelled' and old.ends_at > now() then
    return new;
  end if;
  -- FOR SHARE waits for a deactivation in progress, so neither can miss the other.
  perform 1 from public.profiles p where p.id = new.staff_id for share;
  if exists (select 1 from public.profiles p where p.id = new.staff_id and p.deactivated_at is not null) then
    raise exception 'This person''s account is deactivated. Choose someone else for the shift.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_deactivated_shift_staff() from public, anon, authenticated;
drop trigger if exists hr_shifts_refuse_deactivated on public.hr_shifts;
create trigger hr_shifts_refuse_deactivated
before insert or update of staff_id, status, ends_at on public.hr_shifts
for each row execute function private.refuse_deactivated_shift_staff();

-- Storage requests do not pass through PostgREST's pre-request check, and a
-- few file policies read the role or the file path without checking the
-- session. Same rule as private.has_agency: a token whose session has ended
-- opens no files, and neither does a deactivated account.
--
-- A token with NO session_id claim is let past the session check, on purpose,
-- as in has_agency and require_live_auth_session. The auth server puts a
-- session_id in every token it issues for a sign-in, so no browser holds one
-- without it; only a caller with the signing key can make one. It still has to
-- satisfy each bucket's own policy. Some of those (a person's own signature
-- image) look only at the file path, so the account is checked here as well.
create or replace function private.storage_access_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select ((select auth.jwt()->>'session_id') is null or (select public.password_session_active()))
    and not exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.deactivated_at is not null
    );
$$;
revoke all on function private.storage_access_live() from public, anon;
grant execute on function private.storage_access_live() to authenticated;
drop policy if exists storage_live_session_required on storage.objects;
create policy storage_live_session_required on storage.objects as restrictive
for all to authenticated
using ((select private.storage_access_live()))
with check ((select private.storage_access_live()));

-- ---------------------------------------------------------------------------
-- Who may act on whom.
-- ---------------------------------------------------------------------------

-- The agency the caller manages this person in, or NULL.
create or replace function private.staff_deactivation_agency(p_target uuid)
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
    and (select public.password_session_active())
    and private.has_agency(m.agency_id)
    and private.has_permission(m.agency_id, 'members.deactivate')
  limit 1;
$$;
revoke all on function private.staff_deactivation_agency(uuid) from public, anon, authenticated;

-- Why the caller may not change this account, in words for the screen, or NULL.
create or replace function private.staff_deactivation_block(p_agency uuid, p_actor uuid, p_target uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Chicago')::date;
  target_admin boolean;
begin
  if p_actor = p_target then
    return 'You cannot deactivate your own account. Ask another administrator.';
  end if;
  if exists (select 1 from public.profiles where id = p_target and platform_admin) then
    return 'The platform owner account cannot be deactivated here.';
  end if;
  select coalesce(m.role_key, m.role::text) = 'administrator' into target_admin
    from public.memberships m where m.agency_id = p_agency and m.user_id = p_target;
  if target_admin and not exists (
    select 1 from public.memberships m
    where m.agency_id = p_agency and m.user_id = p_actor
      and coalesce(m.role_key, m.role::text) = 'administrator'
  ) then
    return 'Only an administrator can deactivate or reactivate an administrator.';
  end if;
  if target_admin
     and exists (select 1 from public.profiles where id = p_target and deactivated_at is null)
     and not exists (
       select 1 from public.memberships m join public.profiles p on p.id = m.user_id
       where m.agency_id = p_agency and m.user_id <> p_target
         and coalesce(m.role_key, m.role::text) = 'administrator'
         and p.active and (m.expires_on is null or m.expires_on >= today)
     ) then
    return 'This is the agency''s only administrator. Give someone else the administrator role first.';
  end if;
  if exists (
    select 1 from public.memberships m
    where m.user_id = p_target and m.agency_id <> p_agency
      and (m.expires_on is null or m.expires_on >= today)
  ) then
    return 'This person also works for another agency with the same sign-in. Contact Complyrer support.';
  end if;
  return null;
end;
$$;
revoke all on function private.staff_deactivation_block(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.staff_upcoming_shifts(p_agency uuid, p_target uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.hr_shifts s
  where s.agency_id = p_agency and s.staff_id = p_target
    and s.status <> 'cancelled' and s.starts_at > now();
$$;
revoke all on function private.staff_upcoming_shifts(uuid, uuid) from public, anon, authenticated;

-- Clocked in now: the latest clock-in or clock-out is a clock-in. Same rule
-- and 8-day window as the kiosk (public.kiosk_punch_state).
create or replace function private.staff_clocked_in(p_agency uuid, p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.kind = 'in' from public.hr_punches p
    where p.agency_id = p_agency and p.staff_id = p_target and p.kind in ('in', 'out')
      and p.punched_at between now() - interval '8 days' and now()
    order by p.punched_at desc, p.created_at desc limit 1
  ), false);
$$;
revoke all on function private.staff_clocked_in(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Status and history for the access panel.
-- ---------------------------------------------------------------------------
create or replace function public.staff_account_status(p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  agency uuid := private.staff_deactivation_agency(p_target);
begin
  if p_target is null or agency is null then
    raise insufficient_privilege using message = 'You do not have permission to manage this person''s account.';
  end if;
  return (
    select jsonb_build_object(
      'status', case when p.deactivated_at is not null then 'deactivated'
                     when p.active then 'active' else 'not_started' end,
      'deactivatedAt', p.deactivated_at,
      'blocked', private.staff_deactivation_block(agency, auth.uid(), p_target),
      'upcomingShifts', private.staff_upcoming_shifts(agency, p_target),
      'clockedIn', private.staff_clocked_in(agency, p_target),
      'shiftInProgress', exists (
        select 1 from public.hr_shifts s
        where s.agency_id = agency and s.staff_id = p_target and s.status <> 'cancelled'
          and s.starts_at <= now() and s.ends_at > now()),
      'history', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', d.id, 'reason', d.reason, 'deactivatedBy', d.deactivated_by_name,
          'deactivatedAt', d.deactivated_at, 'reactivatedBy', d.reactivated_by_name,
          'reactivatedAt', d.reactivated_at, 'reactivatedReason', d.reactivated_reason
        ) order by d.deactivated_at desc)
        from private.staff_deactivations d
        where d.agency_id = agency and d.user_id = p_target), '[]'::jsonb))
    from public.profiles p where p.id = p_target
  );
end;
$$;

-- Shared opening of both changes: permission, input, agency lock, guards.
create or replace function private.begin_staff_account_change(
  p_target uuid, p_reason text, p_confirmed boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  agency uuid := private.staff_deactivation_agency(p_target);
  denied constant text := 'You do not have permission to manage this person''s account.';
  block text;
begin
  if p_target is null or agency is null then
    raise insufficient_privilege using message = denied;
  end if;
  if p_confirmed is distinct from true or length(btrim(coalesce(p_reason, ''))) not between 1 and 1000 then
    raise sqlstate '22023' using message = 'Enter a reason and confirm the change.';
  end if;
  -- One account change at a time per agency: two administrators cannot
  -- deactivate each other in the same moment. Re-check after the wait.
  perform 1 from public.agencies where id = agency for update;
  if private.staff_deactivation_agency(p_target) is distinct from agency then
    raise insufficient_privilege using message = denied;
  end if;
  block := private.staff_deactivation_block(agency, auth.uid(), p_target);
  if block is not null then
    raise exception '%', block using errcode = 'P0001';
  end if;
  return agency;
end;
$$;
revoke all on function private.begin_staff_account_change(uuid, text, boolean) from public, anon, authenticated;

create or replace function public.deactivate_staff(p_target uuid, p_reason text, p_confirmed boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  agency uuid := private.begin_staff_account_change(p_target, p_reason, p_confirmed);
  actor uuid := auth.uid();
  yesterday date := (now() at time zone 'America/Chicago')::date - 1;
  actor_name text;
  target public.profiles%rowtype;
  prior_end date;
  prior_ban timestamptz;
  ban timestamptz := now() + interval '100 years';
  patterns uuid[];
  released integer;
begin
  select * into target from public.profiles where id = p_target for update;
  if target.deactivated_at is not null then
    raise exception 'This account is already deactivated.' using errcode = 'P0001';
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'An administrator') into actor_name
    from public.profiles where id = actor;

  select banned_until into prior_ban from auth.users where id = p_target for update;
  update auth.users set banned_until = ban, recovery_token = '', updated_at = now()
    where id = p_target;
  if not found then
    raise exception 'This person has no sign-in to turn off.' using errcode = 'P0001';
  end if;
  perform private.end_password_sessions(p_target);
  delete from private.password_recovery_links where user_id = p_target;

  perform set_config('complyra.allow_identity_update', 'on', true);
  perform set_config('complyrer.staff_deactivation', 'on', true);
  update public.profiles set active = false, deactivated_at = clock_timestamp() where id = p_target;
  perform set_config('complyrer.staff_deactivation', '', true);
  perform set_config('complyra.allow_identity_update', 'off', true);

  select expires_on into prior_end from public.memberships
    where agency_id = agency and user_id = p_target;
  update public.memberships set expires_on = yesterday
    where agency_id = agency and user_id = p_target
      and (expires_on is null or expires_on > yesterday);

  update private.hr_kiosk_clock_passes set expires_at = now()
    where staff_id = p_target and expires_at > now();

  update public.hr_shift_swaps set status = 'cancelled'
    where agency_id = agency and status = 'pending'
      and (requester_id = p_target or target_staff_id = p_target);
  update public.hr_shifts set staff_id = null
    where agency_id = agency and staff_id = p_target
      and status <> 'cancelled' and starts_at > now();
  get diagnostics released = row_count;
  with paused as (
    update public.hr_staffing_patterns set active = false
      where agency_id = agency and staff_id = p_target and active
      returning id
  ) select coalesce(array_agg(id), '{}') into patterns from paused;

  insert into private.staff_deactivations
    (agency_id, user_id, reason, deactivated_by, deactivated_by_name, was_active,
     prior_expires_on, ended_on, prior_banned_until, banned_until, paused_pattern_ids, released_shifts)
  values (agency, p_target, btrim(p_reason), actor, actor_name, target.active,
    prior_end, yesterday, prior_ban, ban, patterns, released);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (agency, actor, 'member.deactivated', 'profile', p_target,
    actor_name || ' deactivated ' || target.full_name || '''s account. Sign-in is off.'
      || case when released = 1 then ' 1 upcoming shift is now open.'
              when released > 1 then ' ' || released || ' upcoming shifts are now open.' else '' end,
    jsonb_build_object('actor_name', actor_name, 'target_name', target.full_name, 'released_shifts', released));
  return jsonb_build_object('releasedShifts', released);
end;
$$;

create or replace function public.reactivate_staff(p_target uuid, p_reason text, p_confirmed boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  agency uuid := private.begin_staff_account_change(p_target, p_reason, p_confirmed);
  actor uuid := auth.uid();
  today date := (now() at time zone 'America/Chicago')::date;
  actor_name text;
  target public.profiles%rowtype;
  episode private.staff_deactivations%rowtype;
  end_date date;
  held_until timestamptz;
begin
  select * into target from public.profiles where id = p_target for update;
  select * into episode from private.staff_deactivations
    where user_id = p_target and agency_id = agency and reactivated_at is null for update;
  if target.deactivated_at is null or episode.id is null then
    raise exception 'This account is not deactivated.' using errcode = 'P0001';
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'An administrator') into actor_name
    from public.profiles where id = actor;

  -- Lift only our own hold: one that was already there comes back, and one
  -- placed since then stays.
  update auth.users set banned_until = episode.prior_banned_until, updated_at = now()
    where id = p_target and banned_until = episode.banned_until;
  select banned_until into held_until from auth.users where id = p_target;

  -- Put their own end date back, unless someone set a new one meanwhile.
  update public.memberships set expires_on = episode.prior_expires_on
    where agency_id = agency and user_id = p_target and expires_on = episode.ended_on;
  select expires_on into end_date from public.memberships where agency_id = agency and user_id = p_target;

  perform set_config('complyra.allow_identity_update', 'on', true);
  perform set_config('complyrer.staff_deactivation', 'on', true);
  update public.profiles set active = episode.was_active, deactivated_at = null where id = p_target;
  perform set_config('complyrer.staff_deactivation', '', true);
  perform set_config('complyra.allow_identity_update', 'off', true);

  update public.hr_staffing_patterns set active = true
    where agency_id = agency and staff_id = p_target and id = any (episode.paused_pattern_ids)
      and (effective_to is null or effective_to >= today);

  update private.staff_deactivations set reactivated_by = actor, reactivated_by_name = actor_name,
    reactivated_at = clock_timestamp(), reactivated_reason = btrim(p_reason)
    where id = episode.id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (agency, actor, 'member.reactivated', 'profile', p_target,
    actor_name || ' reactivated ' || target.full_name || '''s account.',
    jsonb_build_object('actor_name', actor_name, 'target_name', target.full_name));
  return jsonb_build_object(
    'accessEnded', end_date is not null and end_date < today,
    'signInHeld', held_until is not null and held_until > now());
end;
$$;

revoke all on function public.staff_account_status(uuid),
  public.deactivate_staff(uuid, text, boolean),
  public.reactivate_staff(uuid, text, boolean) from public, anon;
grant execute on function public.staff_account_status(uuid),
  public.deactivate_staff(uuid, text, boolean),
  public.reactivate_staff(uuid, text, boolean) to authenticated;

-- Browser-written activity cannot impersonate either entry.
drop policy if exists staff_deactivation_audit_server_only on public.audit_events;
create policy staff_deactivation_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action not in ('member.deactivated', 'member.reactivated'));

notify pgrst, 'reload schema';

commit;
