-- House switch for phone clock-in (founder decision 2026-12-04).
--
-- Each house carries "clock in and out from the phone", on by default. When a
-- house turns it off, staff whose home house it is (memberships.site_id)
-- cannot punch from the hub / phone Time Clock; the house kiosk is untouched.
-- The individual hub.remote_punch grant is still required as before.

alter table public.sites
  add column if not exists phone_clock_enabled boolean not null default true;

comment on column public.sites.phone_clock_enabled is
  'When false, staff whose home house this is cannot clock in or out from the phone/hub Time Clock (kiosk unaffected).';

-- True when the user's home house allows phone punches (or they have none).
create or replace function private.phone_clock_allowed_for(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select s.phone_clock_enabled
    from public.memberships m
    join public.sites s on s.id = m.site_id and s.agency_id = m.agency_id
    where m.agency_id = p_agency_id and m.user_id = p_user_id
  ), true);
$$;

revoke all on function private.phone_clock_allowed_for(uuid, uuid) from public;
grant execute on function private.phone_clock_allowed_for(uuid, uuid) to authenticated;

-- For the signed-in user's own Time Clock screen. Pass the agency the punch
-- is for (the session's agency) so the screen and the punch rule agree;
-- without it, the profile's home agency is used.
create or replace function public.phone_clock_allowed(p_agency_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select private.phone_clock_allowed_for(coalesce(p_agency_id, p.home_agency_id), auth.uid())
    from public.profiles p where p.id = auth.uid()
  ), true);
$$;

revoke all on function public.phone_clock_allowed(uuid) from public;
grant execute on function public.phone_clock_allowed(uuid) to authenticated;

-- Agency administrators and program managers change any house in their
-- agency; a house manager only their own house.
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
  if v_agency is null or not (
    private.role_key_in(v_agency, '{administrator,compliance_admin,program_manager}')
    or exists (
      select 1 from public.memberships m
      where m.user_id = auth.uid() and m.agency_id = v_agency
        and m.role_key = 'house_manager' and m.site_id = p_site_id
    )
  ) then
    raise exception 'Only an agency administrator, a program manager, or this house''s manager can change phone clock-in.'
      using errcode = '42501';
  end if;
  update public.sites set phone_clock_enabled = p_enabled where id = p_site_id;
end;
$$;

revoke all on function public.set_site_phone_clock(uuid, boolean) from public;
grant execute on function public.set_site_phone_clock(uuid, boolean) to authenticated;

-- Every change is audited, whichever path wrote it.
create or replace function private.audit_site_phone_clock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.phone_clock_enabled is distinct from old.phone_clock_enabled then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'site.phone_clock_changed', 'site', new.id,
      case when new.phone_clock_enabled
        then 'Phone clock-in turned on for ' || new.name
        else 'Phone clock-in turned off for ' || new.name end,
      jsonb_build_object('enabled', new.phone_clock_enabled)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists sites_audit_phone_clock on public.sites;
create trigger sites_audit_phone_clock after update of phone_clock_enabled on public.sites
for each row execute function private.audit_site_phone_clock();

-- The phone/hub punch path now also needs the home house to allow it.
drop policy if exists hr_punches_insert_remote on public.hr_punches;
create policy hr_punches_insert_remote on public.hr_punches
for insert to authenticated
with check (
  staff_id = auth.uid()
  and verification_method <> 'kiosk_pin'
  and (select private.has_staff_permission(agency_id, auth.uid(), 'hub.remote_punch'))
  and (select private.phone_clock_allowed_for(agency_id, auth.uid()))
);

-- Timecard reviewers can enter punches (hr_punches_insert_review). Their own
-- phone punches follow the house switch too; entries for their staff do not.
drop policy if exists hr_punches_insert_review on public.hr_punches;
create policy hr_punches_insert_review on public.hr_punches
for insert to authenticated
with check (
  verification_method <> 'kiosk_pin'
  and (select private.has_permission(agency_id, 'hub.review_timecards'))
  and (
    (select private.hr_scope_site(agency_id, site_id))
    or (
      site_id is null
      and (select private.hr_scope_subject(agency_id, staff_id))
    )
  )
  and (
    staff_id <> (select auth.uid())
    or (select private.phone_clock_allowed_for(agency_id, auth.uid()))
  )
);
