-- ============================================================================
-- QA AUDITOR GRANT (founder spec, 2026-12-07): "the QA items are checked by a
-- user holding an auditor role that an administrator grants".
--
-- Additive, per-person grant of ONE permission — qa.audit (mark QA items,
-- finalize the audit, decide disputes) — stored in the existing per-person
-- grant table hr_staff_permission_grants (permission_key = 'qa.audit').
-- Source of truth for the rules: src/data/qaAuditorGrant.ts.
--
--   * private.has_permission honours an ACTIVE qa.audit grant for an
--     eligible member (program_manager) of the agency whose membership is
--     current. Template permissions are unchanged (body from the latest
--     definition on main, 20261120120000_central_day_defaults.sql).
--     COORDINATION: open PR #427 (20261208100000_isp_configuration_p1.sql)
--     redefines this same function to honour per-person grants of
--     documents.upload / documents.review / isp.configure. This definition
--     carries THAT branch too (the union), so applying the two migrations
--     in either order on a fresh database ends with both. On hosted, apply
--     this one AFTER #427's if #427 lands first — never the reverse.
--   * Only administrators (roles.manage) write qa.audit grant rows. The
--     pre-existing hub.manage_pay_settings write policy (built for
--     remote-punch grants) applied to EVERY key: a program manager or HR
--     member (both hold hub.manage_pay_settings) could insert a grant for
--     themselves. It is narrowed to hub.remote_punch rows only.
--   * A guard trigger enforces: granted_by = the caller; the person is an
--     eligible member of the agency; a revoke only stamps revoked_at /
--     revoked_by = the caller and can never be undone (history is kept).
--
-- Idempotent: create or replace / drop policy if exists.
-- ============================================================================
begin;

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
    p_key = any (array['documents.upload', 'documents.review', 'isp.configure'])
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

-- Remote-punch (pay-settings) policies: hub.remote_punch rows only.
-- Every other per-person grant is read by administrators (roles.manage).
drop policy if exists hr_staff_permission_grants_select on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_select on public.hr_staff_permission_grants
for select to authenticated
using (
  staff_id = auth.uid()
  or (permission_key = 'hub.remote_punch' and (select private.has_permission(agency_id, 'hub.manage_pay_settings')))
  or (permission_key <> 'hub.remote_punch' and (select private.has_permission(agency_id, 'roles.manage')))
);

drop policy if exists hr_staff_permission_grants_write on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_write on public.hr_staff_permission_grants
for all to authenticated
using (permission_key = 'hub.remote_punch' and (select private.has_permission(agency_id, 'hub.manage_pay_settings')))
with check (permission_key = 'hub.remote_punch' and (select private.has_permission(agency_id, 'hub.manage_pay_settings')));

-- QA auditor grants: administrators only (roles.manage is template-locked
-- to the administrator role).
drop policy if exists qa_auditor_grants_insert on public.hr_staff_permission_grants;
create policy qa_auditor_grants_insert on public.hr_staff_permission_grants
for insert to authenticated
with check (permission_key = 'qa.audit' and (select private.has_permission(agency_id, 'roles.manage')));

drop policy if exists qa_auditor_grants_update on public.hr_staff_permission_grants;
create policy qa_auditor_grants_update on public.hr_staff_permission_grants
for update to authenticated
using (permission_key = 'qa.audit' and (select private.has_permission(agency_id, 'roles.manage')))
with check (permission_key = 'qa.audit' and (select private.has_permission(agency_id, 'roles.manage')));
-- No delete policy for qa.audit rows: revocation is a soft revoke.

create or replace function private.guard_qa_auditor_grant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.permission_key, old.permission_key) <> 'qa.audit' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.revoked_at is not null or new.revoked_by is not null then
      raise exception 'A new QA auditor grant cannot start revoked.';
    end if;
    if auth.uid() is not null and new.granted_by is distinct from auth.uid() then
      raise exception 'A QA auditor grant must be recorded as granted by you.';
    end if;
    if not exists (
      select 1 from public.memberships m
      where m.user_id = new.staff_id
        and m.agency_id = new.agency_id
        and coalesce(m.role_key, m.role::text) = 'program_manager'
    ) then
      raise exception 'QA auditing can be granted to program managers, whose access already covers every house.';
    end if;
    return new;
  end if;
  -- UPDATE: only a revoke, once, stamped with the caller.
  if old.revoked_at is not null then
    raise exception 'A revoked QA auditor grant cannot be changed. Grant again instead.';
  end if;
  if new.agency_id is distinct from old.agency_id
     or new.staff_id is distinct from old.staff_id
     or new.permission_key is distinct from old.permission_key
     or new.granted_by is distinct from old.granted_by
     or new.granted_at is distinct from old.granted_at then
    raise exception 'Only revoking a QA auditor grant is allowed.';
  end if;
  if new.revoked_at is null then
    raise exception 'Only revoking a QA auditor grant is allowed.';
  end if;
  if auth.uid() is not null and new.revoked_by is distinct from auth.uid() then
    raise exception 'A QA auditor revoke must be recorded as revoked by you.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_qa_auditor_grant on public.hr_staff_permission_grants;
create trigger guard_qa_auditor_grant
before insert or update on public.hr_staff_permission_grants
for each row execute function private.guard_qa_auditor_grant();

commit;
