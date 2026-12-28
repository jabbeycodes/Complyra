-- T665 (2026-12-22): Staff readiness said "No staff are assigned" for a house
-- whose staff already had training sheets.
--
-- isp_configuration_readiness() looked for staff by home house or by a
-- person-level assignment. Since D68 (20261218140000) staff also reach a
-- person through a HOUSE-level assignment (site_id set, individual_id null).
-- The chart's training sheets and the readiness score count those staff
-- (currentHouseStaffIds, src/data/individualTransfer.ts); this function did not.
--
-- Body = 20261208100000 with the house-level assignment added. Permission and
-- scope checks, roles and the returned shape are unchanged. No data changes.
-- Idempotent (create or replace).

create or replace function public.isp_configuration_readiness(
  p_program_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_site uuid;
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  select * into v_program from public.isp_programs where id = p_program_id;
  if v_program.id is null
     or not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'ISP data not found.';
  end if;
  if not (private.has_permission(v_program.agency_id, 'isp.configure')
          or private.has_permission(v_program.agency_id, 'acknowledgments.manage')) then
    raise exception 'You do not have permission to view readiness.';
  end if;
  select site_id into v_site from public.individuals where id = v_program.individual_id;

  return jsonb_build_object(
    'program_id', v_program.id,
    'status', v_program.status,
    'approved_at', v_program.approved_at,
    'requires_acknowledgement', v_program.requires_acknowledgement,
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'name', s.full_name,
        'role_key', s.role_key,
        'acknowledged_at', (
          select a.acknowledged_at from public.isp_program_acknowledgements a
          where a.program_id = v_program.id and a.staff_user_id = s.user_id
            and a.published_at = v_program.approved_at
          limit 1)
      ) order by s.full_name)
      from (
        select distinct m.user_id, p.full_name, coalesce(m.role_key, m.role::text) as role_key
        from public.memberships m
        join public.profiles p on p.id = m.user_id and p.active
        where m.agency_id = v_program.agency_id
          and (m.expires_on is null or m.expires_on >= v_today)
          and coalesce(m.role_key, m.role::text) in ('dsp', 'house_manager', 'nurse')
          and (m.site_id = v_site
               or exists (
                 select 1 from public.staff_assignments sa
                 where sa.user_id = m.user_id and sa.agency_id = m.agency_id
                   and (sa.individual_id = v_program.individual_id
                        or (sa.individual_id is null and sa.site_id = v_site))
                   and sa.starts_on <= v_today
                   and (sa.ends_on is null or sa.ends_on >= v_today)))
      ) s
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.isp_configuration_readiness(uuid) from public, anon;
grant execute on function public.isp_configuration_readiness(uuid) to authenticated;
