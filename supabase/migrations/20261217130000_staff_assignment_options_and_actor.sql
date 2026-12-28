-- ============================================================================
-- T478 (major, sim retest 2026-12-17): a GRANTED house manager could not add
-- an extra house. With members.manage_assignments granted per person, the
-- house manager saw the "Extra houses and people" section, but the House
-- picker was empty and the "One person" picker listed only their own house's
-- people.
--
-- Root cause: the pickers were fed from the viewer's WORKSPACE (sites /
-- individuals), which RLS scopes to the viewer's own houses. A single-house
-- manager's workspace holds one house — their own, usually also the staffer's
-- home house, which the picker drops — so nothing was left. The write RPC
-- (add_staff_assignment) was never the problem: it already accepts any house
-- or person in the staffer's agency once the caller holds the permission.
--
-- Fix: the pickers read their options from the data layer, gated by the SAME
-- check the writes use:
--
--   list_staff_assignment_options(user) — the houses and people the caller
--     may assign this staffer TO: the agency's houses minus the staffer's
--     membership home house and houses they already hold a current house
--     assignment to; the agency's people minus those they already hold a
--     current person assignment to. Refused without
--     private.can_manage_staff_assignments(); refused for a staffer outside
--     the caller's agency. It returns a house name, and a person's name and
--     house — only what is needed to pick — and reads nothing else.
--
-- Write authority is NOT widened: add_staff_assignment / end_staff_assignment
-- keep every check (agency, permission, shape, dates, duplicates). No access
-- rule changes (can_read_site / dsp_works_at_site / can_read_individual are
-- untouched), no membership home change, no roster change.
--
-- T477 (minor, same surface): the staff_assignment.added / .ended Activity
-- entries now NAME THE ACTOR in their detail, the way the permission-change
-- entries (access.permission_granted / _revoked) already do. The two RPCs
-- below are the 20261217100000 definitions with only the detail text (and
-- the actor-name lookup) changed. Still no Individual's name in the log.
--
-- Idempotent: create-or-replace functions only.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Picker options for one staffer.
-- ----------------------------------------------------------------------------

create or replace function public.list_staff_assignment_options(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_home uuid;
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;

  select m.site_id into v_home from public.memberships m
  where m.user_id = p_user_id and m.agency_id = v_agency_id limit 1;

  return jsonb_build_object(
    'houses', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name, s.id)
      from public.sites s
      where s.agency_id = v_agency_id
        and s.id is distinct from v_home
        and not exists (
          select 1 from public.staff_assignments a
          where a.agency_id = v_agency_id and a.user_id = p_user_id
            and a.individual_id is null and a.site_id = s.id
            and (a.ends_on is null or a.ends_on >= v_today)
        )
    ), '[]'::jsonb),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.full_name, 'site_id', i.site_id, 'site_name', s.name
      ) order by i.full_name, i.id)
      from public.individuals i
      left join public.sites s on s.id = i.site_id and s.agency_id = i.agency_id
      where i.agency_id = v_agency_id
        and not exists (
          select 1 from public.staff_assignments a
          where a.agency_id = v_agency_id and a.user_id = p_user_id
            and a.individual_id = i.id
            and (a.ends_on is null or a.ends_on >= v_today)
        )
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.list_staff_assignment_options(uuid) from public, anon;
grant execute on function public.list_staff_assignment_options(uuid) to authenticated;

comment on function public.list_staff_assignment_options(uuid) is
  'T478: the houses and people a members.manage_assignments holder may assign one staffer to (agency-wide, minus the staffer''s home house and current assignments). Same gate as add_staff_assignment; read-only.';

-- ----------------------------------------------------------------------------
-- 2. Add — unchanged except the Activity detail names the actor (T477).
-- ----------------------------------------------------------------------------

create or replace function public.add_staff_assignment(
  p_user_id uuid,
  p_site_id uuid default null,
  p_individual_id uuid default null,
  p_starts_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_starts date := coalesce(p_starts_on, (now() at time zone 'America/Chicago')::date);
  v_home uuid;
  v_site public.sites;
  v_individual public.individuals;
  v_staff text;
  v_actor text;
  v_row public.staff_assignments;
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  if (p_site_id is null) = (p_individual_id is null) then
    raise exception 'Choose one house or one person.';
  end if;
  if v_starts > v_today then
    raise exception 'The start date cannot be in the future.';
  end if;

  if p_site_id is not null then
    select * into v_site from public.sites where id = p_site_id and agency_id = v_agency_id;
    if v_site.id is null then
      raise exception 'House not found.';
    end if;
    select m.site_id into v_home from public.memberships m
    where m.user_id = p_user_id and m.agency_id = v_agency_id limit 1;
    if v_home = v_site.id then
      raise exception 'This house is already their home house.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id is null and a.site_id = v_site.id
        and (a.ends_on is null or a.ends_on >= v_today)
    ) then
      raise exception 'They already have a current assignment to this house.';
    end if;
  else
    select * into v_individual from public.individuals
    where id = p_individual_id and agency_id = v_agency_id;
    if v_individual.id is null then
      raise exception 'Person not found.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id = v_individual.id
        and (a.ends_on is null or a.ends_on >= v_today)
    ) then
      raise exception 'They already have a current assignment to this person.';
    end if;
    select * into v_site from public.sites where id = v_individual.site_id and agency_id = v_agency_id;
  end if;

  insert into public.staff_assignments (agency_id, user_id, individual_id, site_id, starts_on, ends_on)
  values (v_agency_id, p_user_id, v_individual.id, v_site.id, v_starts, null)
  returning * into v_row;

  select full_name into v_staff from public.profiles where id = p_user_id;
  select nullif(btrim(full_name), '') into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'staff_assignment.added', 'profile', p_user_id,
    case when v_individual.id is null then
      format('%s added an assignment for %s: house "%s", starting %s, no end date.',
        coalesce(v_actor, 'A staff manager'), coalesce(v_staff, 'a staff member'),
        coalesce(v_site.name, 'a house'), to_char(v_starts, 'YYYY-MM-DD'))
    else
      format('%s added an assignment for %s: one person at house "%s", starting %s, no end date.',
        coalesce(v_actor, 'A staff manager'), coalesce(v_staff, 'a staff member'),
        coalesce(v_site.name, 'a house'), to_char(v_starts, 'YYYY-MM-DD'))
    end,
    jsonb_build_object('assignment_id', v_row.id, 'user_id', p_user_id,
      'kind', case when v_individual.id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id,
      'starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));

  return private.staff_assignment_json(v_row);
end;
$$;
revoke all on function public.add_staff_assignment(uuid, uuid, uuid, date) from public, anon;
grant execute on function public.add_staff_assignment(uuid, uuid, uuid, date) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. End — unchanged except the Activity detail names the actor (T477).
-- ----------------------------------------------------------------------------

create or replace function public.end_staff_assignment(
  p_assignment_id uuid,
  p_ends_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_ends date := coalesce(p_ends_on, (now() at time zone 'America/Chicago')::date);
  v_row public.staff_assignments;
  v_site text;
  v_staff text;
  v_actor text;
begin
  select a.* into v_row from public.staff_assignments a
  where a.id = p_assignment_id
    and exists (select 1 from public.memberships c where c.user_id = auth.uid() and c.agency_id = a.agency_id);
  if v_row.id is null then
    raise exception 'Assignment not found.';
  end if;
  if not private.can_manage_staff_assignments(v_row.agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  if v_row.ends_on is not null and v_row.ends_on < v_today then
    raise exception 'This assignment has already ended.';
  end if;
  if v_ends < v_today - 1 then
    raise exception 'The last day cannot be earlier than yesterday.';
  end if;
  if v_ends < v_row.starts_on - 1 then
    raise exception 'The last day cannot be before the start date.';
  end if;

  update public.staff_assignments set ends_on = v_ends
  where id = v_row.id
  returning * into v_row;

  select s.name into v_site from public.sites s
  left join public.individuals i on i.id = v_row.individual_id and i.agency_id = v_row.agency_id
  where s.id = coalesce(v_row.site_id, i.site_id) and s.agency_id = v_row.agency_id;
  select full_name into v_staff from public.profiles where id = v_row.user_id;
  select nullif(btrim(full_name), '') into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'staff_assignment.ended', 'profile', v_row.user_id,
    format('%s ended an assignment for %s: %s "%s", last day %s.',
      coalesce(v_actor, 'A staff manager'),
      coalesce(v_staff, 'a staff member'),
      case when v_row.individual_id is null then 'house' else 'one person at house' end,
      coalesce(v_site, 'a house'), to_char(v_ends, 'YYYY-MM-DD')),
    jsonb_build_object('assignment_id', v_row.id, 'user_id', v_row.user_id,
      'kind', case when v_row.individual_id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id,
      'starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));

  return private.staff_assignment_json(v_row);
end;
$$;
revoke all on function public.end_staff_assignment(uuid, date) from public, anon;
grant execute on function public.end_staff_assignment(uuid, date) to authenticated;

commit;
