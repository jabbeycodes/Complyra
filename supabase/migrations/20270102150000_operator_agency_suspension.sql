-- ============================================================================
-- The operator can suspend an agency, and reactivate it
--
-- There was no way to pause an approved agency. Setting its status by hand
-- would not have been enough either: has_agency() checks the status, but the
-- permission helpers (has_permission, role_key_in, is_privileged,
-- is_agency_admin) do not, and more than 40 functions and many policies use
-- only those. Staff already signed in would have kept much of their access.
--
-- So it is one rule at the doors into the database, as for the public demo
-- (20270101180000), and the helpers stay as they are:
--
--   1. Tables and functions (PostgREST): the request hook refuses every
--      request from a suspended agency's staff, except the sign-in lookup that
--      tells them why. New tables and functions need nothing extra.
--   2. Files (Storage) do not run the hook: one restrictive policy.
--
-- Edge functions that write for a signed-in caller ask demo_writes_locked()
-- as that caller first. The hook refuses that call too, so they stop there.
--
-- Nothing is deleted, and reactivating restores everything. Family viewers
-- are already refused unless the agency is active. House time clocks and
-- links sent to applicants or signers do not use a staff sign-in and are not
-- affected, so hours worked are still recorded.
--
-- Needs 20270102130000 (private.require_operator and the decision record).
-- Idempotent.
-- ============================================================================

begin;

alter table public.agencies drop constraint if exists agencies_status_chk;
alter table public.agencies add constraint agencies_status_chk
  check (status in ('pending', 'active', 'rejected', 'suspended'));

-- agencies.active = false already shut staff out, but the operator saw the
-- agency as Active and could not turn it back on. One state for both.
update public.agencies set status = 'suspended', active = true
where status = 'active' and not active
  and id <> '00000000-0000-4000-8000-000000000090';

-- Held: a current member of a suspended agency who belongs to no active one.
-- The platform owner is never held.
create or replace function private.agency_access_suspended(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    join public.agencies a on a.id = m.agency_id
    where m.user_id = p_user and a.status = 'suspended'
  )
  and not exists (
    select 1 from public.memberships m
    join public.agencies a on a.id = m.agency_id
    where m.user_id = p_user and a.status = 'active' and a.active
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  )
  and not exists (select 1 from public.profiles p where p.id = p_user and p.platform_admin);
$$;
revoke all on function private.agency_access_suspended(uuid) from public, anon, authenticated;

create or replace function private.own_agency_open()
returns boolean language sql stable security definer set search_path = ''
as $$ select not private.agency_access_suspended((select auth.uid())) $$;
revoke all on function private.own_agency_open() from public, anon;
grant execute on function private.own_agency_open() to authenticated;

-- 1. Tables and functions. The session and demo checks are unchanged
-- (20261205100000, 20270101180000).
create or replace function public.require_live_auth_session()
returns void language plpgsql volatile set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' then
    if auth.jwt()->>'session_id' is not null and not public.password_session_active() then
      raise sqlstate 'PT401' using message = 'Your session has ended. Sign in again.';
    end if;
    if coalesce(current_setting('request.path', true), '') <> '/rpc/login_context'
      and not private.own_agency_open() then
      raise sqlstate 'PT403' using message = 'Your agency''s access is suspended. Contact Complyrer.';
    end if;
    if public.demo_writes_locked() then
      perform set_config('transaction_read_only', 'on', true);
    end if;
  end if;
end;
$$;
revoke all on function public.require_live_auth_session() from public;
grant execute on function public.require_live_auth_session() to anon, authenticated, service_role;

-- 2. Files.
drop policy if exists suspended_agency_no_files on storage.objects;
create policy suspended_agency_no_files on storage.objects as restrictive
for all to authenticated
using ((select private.own_agency_open())) with check ((select private.own_agency_open()));

-- The operator's switch. Reviewing an application stays a separate decision
-- (operator_transition_agency), so a stale Approve can never reactivate.
create or replace function public.operator_set_agency_access(
  p_agency_id uuid, p_status text, p_reason text
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_agency public.agencies%rowtype;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform private.require_operator();
  if p_status is null or p_status not in ('active', 'suspended') then
    raise exception 'Choose suspend or reactivate.';
  end if;
  if length(v_reason) not between 1 and 1000 then
    raise exception 'Add a reason of up to 1,000 characters.';
  end if;

  select * into v_agency from public.agencies where id = p_agency_id for update;
  if not found then
    raise exception 'Agency not found.';
  end if;
  if v_agency.id = '00000000-0000-4000-8000-000000000090' then
    raise exception 'Complyrer''s own agency cannot be suspended.';
  end if;
  if v_agency.status not in ('active', 'suspended') then
    raise exception 'Only an approved agency can be suspended.';
  end if;
  if v_agency.status = p_status then
    raise exception '%', case p_status when 'suspended' then 'This agency is already suspended.'
      else 'This agency is already active.' end;
  end if;

  update public.agencies set status = p_status where id = v_agency.id;
  insert into public.operator_agency_lifecycle (agency_id, actor_id, from_status, to_status, reason)
  values (v_agency.id, auth.uid(), v_agency.status, p_status, v_reason);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency.id, auth.uid(), 'agency.status', 'agency', v_agency.id,
    v_agency.name || case p_status when 'suspended' then ' suspended: ' else ' reactivated: ' end || v_reason,
    jsonb_build_object('from', v_agency.status, 'to', p_status));
end;
$$;
revoke all on function public.operator_set_agency_access(uuid, text, text) from public, anon;
grant execute on function public.operator_set_agency_access(uuid, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
