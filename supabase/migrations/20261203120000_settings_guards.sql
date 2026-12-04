-- Settings audit 2026-12-03.
-- 1. Agency administrators may configure consent types (was: agency-wide program manager only).
-- 2. The administrator role can never lose the two permissions that keep an agency manageable.
--    The app already refused this; a direct table update did not.
-- 3. A signature method list with every method off is refused.

create or replace function public.save_consent_types(p_agency_id uuid,p_types jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
 if not private.has_agency(p_agency_id) or not exists(select 1 from public.memberships where agency_id=p_agency_id and user_id=auth.uid() and (role_key='administrator' or (role_key='program_manager' and site_id is null)) and (expires_on is null or expires_on>=(now() at time zone 'America/Chicago')::date)) then raise exception 'An administrator or agency-wide program manager configures consent types.' using errcode='42501'; end if;
 if jsonb_typeof(p_types)<>'array' or jsonb_array_length(p_types) not between 1 and 50 then raise exception 'Use up to 50 consent types.'; end if;
 if exists(select 1 from jsonb_array_elements(p_types) t where coalesce(t->>'id','') !~ '^[a-z][a-z0-9_-]{0,49}$' or length(trim(coalesce(t->>'label','')))=0 or jsonb_typeof(t->'required') is distinct from 'boolean' or jsonb_typeof(t->'medication') is distinct from 'boolean') or
 (select count(*) from jsonb_array_elements(p_types))<>(select count(distinct t->>'id') from jsonb_array_elements(p_types) t) then raise exception 'Use unique consent type keys and nonempty labels.'; end if;
 if not exists(select 1 from jsonb_array_elements(p_types) t where t->>'id'='medication' and t->'medication'='true'::jsonb) then raise exception 'Keep the medication administration consent type.'; end if;
 if exists(select 1 from jsonb_array_elements(private.consent_types(p_agency_id)) t where exists(select 1 from public.individual_consents c where c.agency_id=p_agency_id and c.type_id=t->>'id') and not exists(select 1 from jsonb_array_elements(p_types) n where n->>'id'=t->>'id' and n->'medication'=t->'medication')) then raise exception 'Keep types referenced by consent history and their medication classification.'; end if;
 insert into public.consent_type_settings(agency_id,types,updated_by) values(p_agency_id,p_types,auth.uid()) on conflict(agency_id) do update set types=excluded.types,updated_by=excluded.updated_by;
end;
$$;

create or replace function private.guard_administrator_role_permissions()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Guards signed-in users. Migrations run without one and may still repair a role.
  if auth.uid() is null then
    return new;
  end if;
  if new.template_key is distinct from old.template_key then
    raise exception 'A role keeps its template.' using errcode = '42501';
  end if;
  if new.template_key = 'administrator' and (
    ((old.permissions->'members.assign_roles') = 'true'::jsonb
      and (new.permissions->'members.assign_roles') is distinct from 'true'::jsonb)
    or ((old.permissions->'roles.manage') = 'true'::jsonb
      and (new.permissions->'roles.manage') is distinct from 'true'::jsonb)
  ) then
    raise exception 'The administrator role must keep role-assignment and role-management access.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_administrator_role_permissions() from public, anon, authenticated;

drop trigger if exists agency_roles_guard_administrator on public.agency_roles;
create trigger agency_roles_guard_administrator
before update on public.agency_roles
for each row execute function private.guard_administrator_role_permissions();

-- not valid: existing rows are left alone, new writes are checked.
alter table public.agency_signature_settings
  drop constraint if exists agency_signature_settings_one_method;
alter table public.agency_signature_settings
  add constraint agency_signature_settings_one_method
  check (coalesce(allow_draw, false) or coalesce(allow_type, false) or coalesce(allow_upload, false)) not valid;
