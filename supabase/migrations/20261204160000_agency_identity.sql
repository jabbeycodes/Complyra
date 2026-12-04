alter table public.agencies
  add column address text,
  add column phone text,
  add column email text,
  add column provider_type text,
  add column license_number text,
  add column timezone text;

create function public.update_agency_identity(p_agency_id uuid, p_identity jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_agency_admin(p_agency_id) then
    raise exception 'Only an agency administrator can edit organization details.' using errcode = '42501';
  end if;
  update public.agencies
  set address = nullif(left(trim(p_identity->>'address'), 240), ''),
      phone = nullif(left(trim(p_identity->>'phone'), 240), ''),
      email = nullif(left(trim(p_identity->>'email'), 240), ''),
      provider_type = nullif(left(trim(p_identity->>'providerType'), 240), ''),
      license_number = nullif(left(trim(p_identity->>'licenseNumber'), 240), ''),
      timezone = nullif(left(trim(p_identity->>'timezone'), 240), '')
  where id = p_agency_id;
end;
$$;

revoke all on function public.update_agency_identity(uuid, jsonb) from public;
grant execute on function public.update_agency_identity(uuid, jsonb) to authenticated;
