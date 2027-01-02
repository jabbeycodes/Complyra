-- F-541-2 (2026-12-23): Staff readiness and the PCSP signature sheet counted
-- different staff for the same person (hosted: 8 and 6, 4 and 3).
--   - The sheet left out staff whose home house this is when they had no
--     assignment row. Readiness counted them.
--   - Readiness left out staff assigned to the whole house (D68). The sheet
--     has counted them since 20261222110000.
-- One rule now, private.plan_confirming_staff(). Readiness lists exactly these
-- people, and the sheet always includes them, along with everyone assigned and
-- the managers who sign it.
--
-- PR #533 (20261222070000) gives isp_configuration_readiness() the same
-- house-level rule inline, so the two agree whichever is applied last.
-- No data changes: an open sheet gains the missing staff the next time its
-- list is updated. Idempotent (create or replace).

-- Internal: callers check the permission and the Individual's scope first.
create or replace function private.plan_confirming_staff(p_agency_id uuid, p_individual_id uuid)
returns table (user_id uuid, full_name text, role_key text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct m.user_id, p.full_name, coalesce(m.role_key, m.role::text)
  from public.individuals i
  join public.memberships m on m.agency_id = i.agency_id
  join public.profiles p on p.id = m.user_id and p.active
  cross join (select (now() at time zone 'America/Chicago')::date as today) d
  where i.id = p_individual_id
    and i.agency_id = p_agency_id
    and (m.expires_on is null or m.expires_on >= d.today)
    and coalesce(m.role_key, m.role::text) in ('dsp', 'house_manager', 'nurse')
    and (m.site_id = i.site_id
         or exists (
           select 1 from public.staff_assignments sa
           where sa.user_id = m.user_id and sa.agency_id = m.agency_id
             and (sa.individual_id = i.id
                  or (sa.individual_id is null and sa.site_id = i.site_id))
             and sa.starts_on <= d.today
             and (sa.ends_on is null or sa.ends_on >= d.today)));
$$;

revoke all on function private.plan_confirming_staff(uuid, uuid) from public, anon, authenticated;

-- Body = 20261208100000; only where the staff come from changed.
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
        select * from private.plan_confirming_staff(v_program.agency_id, v_program.individual_id)
      ) s
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.isp_configuration_readiness(uuid) from public, anon;
grant execute on function public.isp_configuration_readiness(uuid) to authenticated;

-- Body = 20261222110000 plus the last insert.
create or replace function private.fill_packet_roster(p_packet_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  pkt public.acknowledgment_packets%rowtype;
  person public.individuals%rowtype;
  v_added integer;
  v_managers integer;
  v_confirming integer;
begin
  select * into pkt
  from public.acknowledgment_packets
  where id = p_packet_id
  for update;
  if not found or pkt.status <> 'open' then
    return 0;
  end if;
  select * into person from public.individuals where id = pkt.individual_id;

  insert into public.acknowledgment_rows (
    agency_id, packet_id, user_id, staff_name
  )
  select
    pkt.agency_id,
    pkt.id,
    a.user_id,
    p.full_name
  from public.staff_assignments a
  join public.profiles p on p.id = a.user_id
  where a.agency_id = pkt.agency_id
    and p.active
    and (a.individual_id = pkt.individual_id
         or (a.individual_id is null and a.site_id = person.site_id))
    and a.starts_on <= (now() at time zone 'America/Chicago')::date
    and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
  on conflict (packet_id, user_id) do nothing;
  get diagnostics v_added = row_count;

  insert into public.acknowledgment_rows (
    agency_id, packet_id, user_id, staff_name
  )
  select
    pkt.agency_id,
    pkt.id,
    m.user_id,
    p.full_name
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  where m.agency_id = pkt.agency_id
    and p.active
    and coalesce(m.role_key, m.role::text) in (
      'house_manager',
      'degreed_professional_manager',
      'program_manager'
    )
    and (m.site_id is null or m.site_id = person.site_id)
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  on conflict (packet_id, user_id) do nothing;
  get diagnostics v_managers = row_count;

  insert into public.acknowledgment_rows (
    agency_id, packet_id, user_id, staff_name
  )
  select pkt.agency_id, pkt.id, s.user_id, s.full_name
  from private.plan_confirming_staff(pkt.agency_id, pkt.individual_id) s
  on conflict (packet_id, user_id) do nothing;
  get diagnostics v_confirming = row_count;
  return v_added + v_managers + v_confirming;
end;
$$;

revoke all on function private.fill_packet_roster(uuid) from public, anon, authenticated;
