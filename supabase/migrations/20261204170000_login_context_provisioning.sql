create or replace function public.login_context()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id,
      'full_name', p.full_name,
      'email', p.email,
      'job_title', p.job_title,
      'username', p.username,
      'must_change_password', p.must_change_password,
      'home_agency_id', p.home_agency_id,
      'platform_admin', coalesce(p.platform_admin, false)
    ),
    'membership', case
      when m.user_id is null then null
      else jsonb_build_object(
        'agency_id', m.agency_id,
        'role', m.role,
        'role_key', m.role_key,
        'site_id', m.site_id,
        'expires_on', m.expires_on
      )
    end,
    'agency', case
      when a.id is null then null
      else jsonb_build_object(
        'id', a.id,
        'name', a.name,
        'agency_code', a.agency_code,
        'status', a.status,
        'provisioned_by', a.provisioned_by
      )
    end
  )
  from public.profiles p
  left join lateral (
    select *
    from public.memberships m
    where m.user_id = p.id
    order by m.created_at
    limit 1
  ) m on true
  left join public.agencies a on a.id = m.agency_id
  where p.id = auth.uid();
$$;

revoke all on function public.login_context() from public;
grant execute on function public.login_context() to authenticated;
