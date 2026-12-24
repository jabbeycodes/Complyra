-- ============================================================================
-- D64 ripple (founder ruling D64, 2026-12-17; retest finding 2026-12-18):
-- two pay-adjacent time-clock controls were still Program-Manager-editable by
-- default after D64 (PR #480). Under D64's principle — supervisors own time,
-- HR / payroll admins own money and the payroll cycle — they join the same
-- grantable-permission family as the payroll powers:
--
--   timeclock.manage_kiosk_credentials   the house kiosks' pairing credentials:
--                                        generate, rotate and revoke a kiosk
--                                        token (public.hr_kiosk_tokens). Was
--                                        hub.manage_schedule (held by the PM and
--                                        the house manager) at the data layer and
--                                        hub.manage_staffing in the UI.
--   timeclock.manage_remote_punch        each home's "clock in and out from the
--                                        phone" switch (sites.phone_clock_enabled)
--                                        — public.set_site_phone_clock was
--                                        role-locked to administrator / program
--                                        manager / the home's house manager, and
--                                        sites_write let a PM flip the column
--                                        directly.
--
-- Defaults (seed refresh 20261218020100): HR + Administrator. Every other
-- role, the PM included, does not hold them; an administrator grants either
-- one to any one staff member (Manage access → set_pipeline_permission_grant,
-- roles.manage, Activity-logged with the actor), and can revoke it the same
-- way. The per-person hub.remote_punch grant itself is unchanged (already
-- hub.manage_pay_settings, HR + administrator since D64). Kiosk clock sign-in
-- (employee number + SSN last 4) is unchanged (the HR seat, T262). Timecard
-- approval (hub.review_timecards) is untouched.
--
-- Enforcement is at the data layer, on every write path:
--   1. private.has_permission() honours per-person grants of both keys (the
--      #427 / D64 grant union).
--   2. hr_kiosk_tokens: the hub.manage_schedule write policy is dropped. Row
--      policies only scope writes to the caller's agency; a BEFORE trigger
--      (private.guard_hr_kiosk_token, security invoker) refuses every client
--      insert / update without timeclock.manage_kiosk_credentials with a
--      plain 42501 (not an RLS silent no-op), and stamps created_by
--      server-side. Kiosk sign-in / punch functions that touch the row as its
--      owner (last_used_at) are unaffected. No client delete (tokens are
--      revoked, never deleted). Creates and revokes are Activity-logged with
--      the actor (timeclock.kiosk_token_created / _revoked — the workforce
--      slice of the log).
--   3. sites.phone_clock_enabled: public.set_site_phone_clock checks the
--      permission; a BEFORE trigger (private.guard_site_phone_clock) refuses
--      a direct client insert or update of the column without it, so
--      sites_write is no side door. The existing audit trigger keeps logging
--      every change with the actor (site.phone_clock_changed).
--   4. Grant rows for both keys are written ONLY by
--      set_pipeline_permission_grant() (restrictive backstop policies).
--   5. Existing agencies: both keys are new, so the seed refresh's inherit
--      step gives stored HR / Administrator copies true and every other
--      stored copy (the PM's included) false. Section 6 below makes the PM
--      and house-manager copies explicit anyway.
--
-- Functions re-created from 20261217140000 with only the grantable-key lists
-- (and labels) extended. MERGE NOTE: PR #482 (D62 intake drafts) also
-- re-creates pipeline_permission_label / set_pipeline_permission_grant /
-- list_pipeline_permission_grants; whichever of the two lands second must
-- carry the other's keys (CI's grant tests fail loudly if one set is lost).
--
-- Idempotent: create-or-replace functions, drop-if-exists policies/triggers.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Grant union + the per-person grant path carry the two keys.
-- ----------------------------------------------------------------------------

create or replace function private.has_permission(p_agency_id uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (ar.permissions ->> p_key)::boolean
    from public.memberships m
    join public.agency_roles ar
      on ar.agency_id = m.agency_id
     and ar.template_key = coalesce(m.role_key, m.role::text)
    where m.user_id = auth.uid()
      and m.agency_id = p_agency_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    limit 1
  ), false)
  or (
    -- ISP workflow P1 (#427): pipeline capabilities grantable per person.
    -- D64: the payroll powers and pay settings, the same way.
    -- D64 ripple: the time-clock controls, the same way.
    p_key = any (array['documents.upload', 'documents.review', 'isp.configure',
      'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
      'payroll.export', 'hub.manage_pay_settings',
      'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch'])
    and exists (
      select 1
      from public.hr_staff_permission_grants g
      join public.memberships m
        on m.user_id = g.staff_id
       and m.agency_id = g.agency_id
      where g.agency_id = p_agency_id
        and g.staff_id = auth.uid()
        and g.permission_key = p_key
        and g.revoked_at is null
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
  )
  or (
    -- QA auditor grant: program managers only.
    p_key = 'qa.audit'
    and exists (
      select 1
      from public.memberships m
      join public.hr_staff_permission_grants g
        on g.agency_id = m.agency_id
       and g.staff_id = m.user_id
       and g.permission_key = 'qa.audit'
       and g.revoked_at is null
      where m.user_id = auth.uid()
        and m.agency_id = p_agency_id
        and coalesce(m.role_key, m.role::text) = 'program_manager'
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
  );
$$;

create or replace function private.pipeline_permission_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'documents.upload' then 'Upload a PCSP'
    when 'documents.review' then 'Review PCSP proposals (Add / Decline)'
    when 'isp.configure' then 'Edit and publish ISP data'
    when 'hr.reveal_cover_sheet_values' then 'Reveal full cover sheet values (SSN, date of birth, license)'
    when 'members.manage_assignments' then 'Add or end staff house and person assignments'
    when 'payroll.create_period' then 'Create pay periods'
    when 'payroll.lock_period' then 'Lock pay periods'
    when 'payroll.reopen_period' then 'Reopen locked or exported pay periods'
    when 'payroll.export' then 'Export payroll'
    when 'hub.manage_pay_settings' then 'Edit pay settings and pay rates'
    when 'timeclock.manage_kiosk_credentials' then 'Pair house kiosks (kiosk tokens)'
    when 'timeclock.manage_remote_punch' then 'Turn phone clock-in on or off for homes'
    else p_key
  end;
$$;

create or replace function public.set_pipeline_permission_grant(
  p_staff_id uuid,
  p_permission_key text,
  p_granted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
  v_row public.hr_staff_permission_grants%rowtype;
  v_actor_name text;
  v_staff_name text;
begin
  if p_permission_key is null
     or p_permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure',
       'hr.reveal_cover_sheet_values', 'members.manage_assignments',
       'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
       'payroll.export', 'hub.manage_pay_settings',
       'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch']) then
    raise exception 'That permission cannot be granted here.';
  end if;

  select m.agency_id into v_agency_id
  from public.memberships m
  where m.user_id = p_staff_id
    and exists (
      select 1 from public.memberships c
      where c.user_id = auth.uid() and c.agency_id = m.agency_id
    )
  limit 1;
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can change access.';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = p_staff_id;

  if coalesce(p_granted, false) then
    select * into v_row
    from public.hr_staff_permission_grants
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    limit 1;
    if v_row.id is null then
      insert into public.hr_staff_permission_grants
        (agency_id, staff_id, permission_key, granted_by)
      values (v_agency_id, p_staff_id, p_permission_key, auth.uid())
      returning * into v_row;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_granted', 'profile', p_staff_id,
        format('%s granted %s the permission "%s".',
          coalesce(v_actor_name, 'An administrator'), coalesce(v_staff_name, 'a staff member'),
          private.pipeline_permission_label(p_permission_key)),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  else
    update public.hr_staff_permission_grants
    set revoked_at = now(), revoked_by = auth.uid()
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    returning * into v_row;
    if v_row.id is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_revoked', 'profile', p_staff_id,
        format('%s revoked the permission "%s" from %s.',
          coalesce(v_actor_name, 'An administrator'),
          private.pipeline_permission_label(p_permission_key),
          coalesce(v_staff_name, 'a staff member')),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  end if;

  return coalesce(to_jsonb(v_row), '{}'::jsonb);
end;
$$;

create or replace function public.list_pipeline_permission_grants()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
begin
  select agency_id into v_agency_id from public.memberships where user_id = auth.uid() limit 1;
  if v_agency_id is null or not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can view access grants.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id,
      'agency_id', g.agency_id,
      'staff_id', g.staff_id,
      'permission_key', g.permission_key,
      'granted_by', g.granted_by,
      'granted_by_name', coalesce(gp.full_name, ''),
      'granted_at', g.granted_at,
      'revoked_at', g.revoked_at,
      'revoked_by', g.revoked_by
    ) order by g.granted_at desc)
    from public.hr_staff_permission_grants g
    left join public.profiles gp on gp.id = g.granted_by
    where g.agency_id = v_agency_id
      and g.permission_key = any (array['documents.upload', 'documents.review', 'isp.configure',
        'hr.reveal_cover_sheet_values', 'members.manage_assignments',
        'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
        'payroll.export', 'hub.manage_pay_settings',
        'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: grant rows for these keys are written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged).
drop policy if exists hr_staff_permission_grants_timeclock_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_timeclock_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> all (array['timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch']));

drop policy if exists hr_staff_permission_grants_timeclock_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_timeclock_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> all (array['timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch']))
with check (permission_key <> all (array['timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch']));

drop policy if exists hr_staff_permission_grants_timeclock_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_timeclock_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> all (array['timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch']));

-- ----------------------------------------------------------------------------
-- 2. hr_kiosk_tokens: rows scope writes to the caller's agency; the guard
--    decides each one. No delete policy.
-- ----------------------------------------------------------------------------

drop policy if exists hr_kiosk_tokens_write on public.hr_kiosk_tokens;

drop policy if exists hr_kiosk_tokens_insert on public.hr_kiosk_tokens;
create policy hr_kiosk_tokens_insert on public.hr_kiosk_tokens
for insert to authenticated
with check ((select private.has_agency(agency_id)));

drop policy if exists hr_kiosk_tokens_update on public.hr_kiosk_tokens;
create policy hr_kiosk_tokens_update on public.hr_kiosk_tokens
for update to authenticated
using ((select private.has_agency(agency_id)))
with check ((select private.has_agency(agency_id)));

-- Runs as the caller (security invoker) so it can tell a client statement
-- (current_user authenticated / anon) from one issued inside a
-- security-definer function (current_user = the owner) — the technique of
-- private.guard_hr_pay_period (20261217140000). No signed-in user (service
-- role, seeds, scheduled jobs): not restricted, as in every other HR guard.
create or replace function private.guard_hr_kiosk_token()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null or current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if not private.has_permission(new.agency_id, 'timeclock.manage_kiosk_credentials') then
    raise exception 'You don''t have permission to manage kiosk pairing tokens.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    new.last_used_at := null;
    new.active := true;
    new.revoked_at := null;
    return new;
  end if;
  if new.id is distinct from old.id
     or new.agency_id is distinct from old.agency_id
     or new.site_id is distinct from old.site_id
     or new.token_hash is distinct from old.token_hash
     or new.label is distinct from old.label
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at
     or new.last_used_at is distinct from old.last_used_at then
    raise exception 'A kiosk token can only be revoked. Generate a new one instead.' using errcode = 'P0001';
  end if;
  if (old.revoked_at is not null or not old.active) and (new.revoked_at is null or new.active) then
    raise exception 'A revoked kiosk token stays revoked. Generate a new one instead.' using errcode = 'P0001';
  end if;
  if not new.active or new.revoked_at is not null then
    new.active := false;
    new.revoked_at := coalesce(old.revoked_at, new.revoked_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists hr_kiosk_tokens_guard on public.hr_kiosk_tokens;
create trigger hr_kiosk_tokens_guard before insert or update on public.hr_kiosk_tokens
for each row execute function private.guard_hr_kiosk_token();

create or replace function private.audit_hr_kiosk_token()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text;
  v_site text;
begin
  select full_name into v_actor from public.profiles where id = auth.uid();
  select name into v_site from public.sites where id = new.site_id;
  if tg_op = 'INSERT' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, auth.uid(), 'timeclock.kiosk_token_created', 'hr_kiosk_token', new.id,
      format('%s paired a kiosk for %s%s.', coalesce(v_actor, 'Someone'), coalesce(v_site, 'a home'),
        case when new.label is not null then format(' (%s)', new.label) else '' end),
      jsonb_build_object('site_id', new.site_id, 'label', new.label, 'actor_name', v_actor));
  elsif old.revoked_at is null and new.revoked_at is not null then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (new.agency_id, auth.uid(), 'timeclock.kiosk_token_revoked', 'hr_kiosk_token', new.id,
      format('%s revoked a kiosk token for %s%s.', coalesce(v_actor, 'Someone'), coalesce(v_site, 'a home'),
        case when new.label is not null then format(' (%s)', new.label) else '' end),
      jsonb_build_object('site_id', new.site_id, 'label', new.label, 'actor_name', v_actor));
  end if;
  return new;
end;
$$;

revoke all on function private.audit_hr_kiosk_token() from public, anon, authenticated;

drop trigger if exists hr_kiosk_tokens_audit on public.hr_kiosk_tokens;
create trigger hr_kiosk_tokens_audit after insert or update of revoked_at, active on public.hr_kiosk_tokens
for each row execute function private.audit_hr_kiosk_token();

-- ----------------------------------------------------------------------------
-- 3. The phone clock-in switch: the RPC checks the permission; the guard
--    makes a direct client write to the column refuse the same way.
-- ----------------------------------------------------------------------------

create or replace function public.list_site_phone_clock(p_agency_id uuid)
returns table (
  id uuid,
  name text,
  phone_clock_enabled boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_agency_id is null or not private.has_permission(p_agency_id, 'timeclock.manage_remote_punch') then
    return;
  end if;
  return query
    select s.id, s.name, s.phone_clock_enabled
    from public.sites s
    where s.agency_id = p_agency_id
    order by s.name;
end;
$$;

revoke all on function public.list_site_phone_clock(uuid) from public;
grant execute on function public.list_site_phone_clock(uuid) to authenticated;

create or replace function public.set_site_phone_clock(p_site_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
begin
  select agency_id into v_agency from public.sites where id = p_site_id;
  if v_agency is null or not private.has_permission(v_agency, 'timeclock.manage_remote_punch') then
    raise exception 'You don''t have permission to change phone clock-in.' using errcode = '42501';
  end if;
  update public.sites set phone_clock_enabled = coalesce(p_enabled, true) where id = p_site_id;
end;
$$;

revoke all on function public.set_site_phone_clock(uuid, boolean) from public;
grant execute on function public.set_site_phone_clock(uuid, boolean) to authenticated;

create or replace function private.guard_site_phone_clock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null or current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.phone_clock_enabled is distinct from true
       and not private.has_permission(new.agency_id, 'timeclock.manage_remote_punch') then
      raise exception 'You don''t have permission to change phone clock-in.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.phone_clock_enabled is distinct from old.phone_clock_enabled
     and not private.has_permission(new.agency_id, 'timeclock.manage_remote_punch') then
    raise exception 'You don''t have permission to change phone clock-in.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists sites_guard_phone_clock on public.sites;
create trigger sites_guard_phone_clock before insert or update of phone_clock_enabled on public.sites
for each row execute function private.guard_site_phone_clock();

-- ----------------------------------------------------------------------------
-- 4. Existing agencies: the stored Program Manager and house manager copies
--    carry both keys as off. (Both keys are new, so the seed refresh's
--    inherit step would already add them as false; this makes it explicit
--    and survives a stored copy that somehow carries them.) HR and
--    Administrator copies inherit true from the seed refresh.
-- ----------------------------------------------------------------------------

update public.agency_roles
set permissions = permissions || '{"timeclock.manage_kiosk_credentials":false,"timeclock.manage_remote_punch":false}'::jsonb
where template_key in ('program_manager', 'house_manager');

commit;
