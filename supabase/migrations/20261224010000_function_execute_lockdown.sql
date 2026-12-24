-- Function access: close the maintenance functions to callers.
--
-- Root cause. Supabase's default privileges grant EXECUTE on every new
-- public-schema function to anon and authenticated BY NAME. Many migrations
-- wrote "revoke all on function ... from public", which removes only the
-- PUBLIC pseudo-role's grant, so those functions stayed callable by anyone
-- with the publishable key. Four of them check nothing themselves:
--   apply_accrual_carryover(any agency, any date)  writes ledger rows that
--     forfeit leave; also granted to every signed-in user outright
--   flag_late_checklists()          updates checklists in every agency
--   sweep_delegation_ack_overdue()  sends notices in every agency
--   username_taken(agency, name)    answers whether a sign-in name exists
-- and prune_notifications() let any member delete the agency's notices.
--
-- This migration
--   1. gives carryover its documented check (hub.manage_pay_settings);
--   2. limits the delegation sweep to agencies where the caller holds the
--      permission the app already checks; the scheduled job is unchanged;
--   3. leaves jobs with no signed-in caller to the service role;
--   4. removes anon from every public function outside the public intake,
--      cover sheet and kiosk pages, and from the default for new ones.
-- supabase/tests/function_execute_grants.sql pins the anon list, so a new
-- function that is open to signed-out callers fails CI.
--
-- Idempotent. No table or data change. Roll back by re-granting EXECUTE.

begin;

-- 1. Year-end carryover (body otherwise as in 20261205170000) -------------

create or replace function public.apply_accrual_carryover(
  p_agency_id uuid,
  p_as_of date default (now() at time zone 'America/Chicago')::date
)
returns table (
  staff_id uuid,
  leave_type text,
  carried numeric,
  forfeited numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_year int := extract(year from p_as_of)::int;
  v_cal_boundary date := make_date(v_year, 1, 1);
  v_boundary date;
  v_anchor date;
  v_anniversary date;
  v_m int;
  v_d int;
  v_leap boolean := (v_year % 4 = 0) and (v_year % 100 <> 0 or v_year % 400 = 0);
  v_balance numeric;
  v_carried numeric;
  v_forfeited numeric;
begin
  -- A signed-in caller needs the pay-settings power in this agency and cannot
  -- run a year that has not started: the row forfeits hours and the ledger is
  -- append-only. The yearly job (service role / database owner) carries no
  -- "authenticated" claim and is unchanged.
  if coalesce(auth.role(), '') = 'authenticated' then
    if not private.has_permission(p_agency_id, 'hub.manage_pay_settings') then
      raise exception 'You do not have permission to do that.' using errcode = '42501';
    end if;
    if p_as_of > (now() at time zone 'America/Chicago')::date then
      raise exception 'Carryover cannot be run for a date in the future.' using errcode = 'P0001';
    end if;
  end if;

  -- Staff + leave types covered by an active policy as of the run date.
  for r in
    select distinct
      l.staff_id,
      l.leave_type,
      p.carryover_cap_hours,
      p.carryover_basis
    from public.hr_accrual_ledger l
    join public.hr_accrual_policies p
      on p.agency_id = l.agency_id
     and p.leave_type = l.leave_type
     and p.active
     and p.effective_from <= p_as_of
     and (p.effective_to is null or p.effective_to >= p_as_of)
    where l.agency_id = p_agency_id
  loop
    if r.carryover_basis = 'anniversary' then
      -- profiles carries no hire-date column, so anchor the anniversary year
      -- to this staff member's earliest ledger period_start for the leave
      -- type.
      select min(l2.period_start) into v_anchor
      from public.hr_accrual_ledger l2
      where l2.agency_id = p_agency_id
        and l2.staff_id = r.staff_id
        and l2.leave_type = r.leave_type;
      v_m := extract(month from v_anchor)::int;
      v_d := extract(day from v_anchor)::int;
      if v_m = 2 and v_d = 29 and not v_leap then
        v_d := 28;
      end if;
      v_anniversary := make_date(v_year, v_m, v_d);
      if v_anniversary > p_as_of then
        v_anniversary := (v_anniversary - interval '1 year')::date;
      end if;
      v_boundary := v_anniversary;
    else
      v_boundary := v_cal_boundary;
    end if;

    -- H-04: the balance before the boundary is the sum of every entry in
    -- the chain before it — originals and reversals alike.
    select sum(l3.accrued - l3.used + l3.adjustment) into v_balance
    from public.hr_accrual_ledger l3
    where l3.agency_id = p_agency_id
      and l3.staff_id = r.staff_id
      and l3.leave_type = r.leave_type
      and l3.period_start < v_boundary;

    if v_balance is null or v_balance <= 0 then
      continue;
    end if;

    v_carried := least(v_balance, r.carryover_cap_hours);
    v_forfeited := greatest(v_balance - r.carryover_cap_hours, 0);

    insert into public.hr_accrual_ledger
      (agency_id, staff_id, pay_period_id, period_start, leave_type,
       accrued, used, adjustment, balance, note, submission_key)
    values
      (p_agency_id, r.staff_id, null, v_boundary, r.leave_type,
       0, 0, v_carried - v_balance, v_carried,
       'carryover ' || extract(year from v_boundary)::int,
       'carryover:' || r.staff_id || ':' || r.leave_type || ':' || v_boundary)
    on conflict (agency_id, submission_key) where submission_key is not null
    do nothing;

    if found then
      staff_id := r.staff_id;
      leave_type := r.leave_type;
      carried := v_carried;
      forfeited := v_forfeited;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.apply_accrual_carryover(uuid, date) from public, anon;
grant execute on function public.apply_accrual_carryover(uuid, date) to authenticated, service_role;

-- 2. Delegation reminders (body as in 20261120120000, plus the agency) ----

create or replace function private.sweep_delegation_ack_overdue(p_agency_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_added integer;
begin
  -- 1) Staff reminders: one per overdue (assignment, staff).
  with overdue as (
    select distinct
      m.agency_id,
      m.assignment_id,
      m.site_id,
      m.approved_at,
      (m.published_content ->> 'templateName') as template_name,
      (m.published_content ->> 'individualName') as individual_name,
      mem.user_id
    from public.delegation_training_materials m
    join public.individual_delegation_assignments a
      on a.id = m.assignment_id and a.status = 'assigned'
    join public.memberships mem
      on mem.agency_id = m.agency_id
     and (mem.site_id = m.site_id or mem.site_id is null)
     and (mem.expires_on is null or mem.expires_on >= (now() at time zone 'America/Chicago')::date)
    left join public.delegation_acknowledgments ack
      on ack.assignment_id = m.assignment_id
     and ack.staff_id = mem.user_id
     and ack.signed_at is not null
    where m.status = 'published'
      and (p_agency_id is null or m.agency_id = p_agency_id)
      and m.approved_at < now() - interval '7 days'
      and ack.id is null
  ),
  ins as (
    insert into public.notifications
      (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select
      agency_id,
      user_id,
      'delegation.ack_overdue',
      'Delegation acknowledgment overdue',
      template_name || ' for ' || individual_name ||
        ' was published ' || extract(day from (now() - approved_at))::int ||
        ' days ago. Review it and sign your acknowledgment.',
      '/delegations/templates',
      'delegation_assignment',
      assignment_id::text,
      'delegation.ack_overdue:' || assignment_id::text || ':' || user_id::text
    from overdue
    on conflict (agency_id, dedupe_key) do nothing
    returning 1
  )
  select count(*) into v_added from ins;
  v_count := v_count + v_added;

  -- 2) Manager summaries: one per overdue assignment per manager
  --    (delegation.activate holders at the site or agency-wide).
  with overdue_assignments as (
    select distinct
      m.agency_id, m.assignment_id, m.site_id,
      (m.published_content ->> 'templateName') as template_name,
      (m.published_content ->> 'individualName') as individual_name,
      count(*) filter (
        where ack.id is null
      ) over (partition by m.assignment_id) as outstanding
    from public.delegation_training_materials m
    join public.individual_delegation_assignments a
      on a.id = m.assignment_id and a.status = 'assigned'
    join public.memberships mem
      on mem.agency_id = m.agency_id
     and (mem.site_id = m.site_id or mem.site_id is null)
     and (mem.expires_on is null or mem.expires_on >= (now() at time zone 'America/Chicago')::date)
    left join public.delegation_acknowledgments ack
      on ack.assignment_id = m.assignment_id
     and ack.staff_id = mem.user_id
     and ack.signed_at is not null
    where m.status = 'published'
      and (p_agency_id is null or m.agency_id = p_agency_id)
      and m.approved_at < now() - interval '7 days'
  ),
  managers as (
    select distinct
      oa.agency_id, oa.assignment_id, oa.template_name, oa.individual_name,
      oa.outstanding, mem.user_id
    from overdue_assignments oa
    join public.memberships mem
      on mem.agency_id = oa.agency_id
     and (mem.site_id = oa.site_id or mem.site_id is null)
     and (mem.expires_on is null or mem.expires_on >= (now() at time zone 'America/Chicago')::date)
    join public.agency_roles ar
      on ar.agency_id = mem.agency_id
     and ar.template_key = coalesce(mem.role_key, mem.role::text)
    where coalesce((ar.permissions ->> 'delegation.activate')::boolean, false)
  ),
  ins2 as (
    insert into public.notifications
      (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select
      agency_id,
      user_id,
      'delegation.ack_overdue',
      'Delegation acknowledgments overdue',
      outstanding::int || ' staff still need to sign ' || template_name ||
        ' for ' || individual_name || '.',
      '/delegations/templates',
      'delegation_assignment',
      assignment_id::text,
      'delegation.ack_overdue:mgr:' || assignment_id::text || ':' || user_id::text
    from managers
    on conflict (agency_id, dedupe_key) do nothing
    returning 1
  )
  select count(*) into v_added from ins2;
  v_count := v_count + v_added;

  return v_count;
end;
$$;

revoke all on function private.sweep_delegation_ack_overdue(uuid) from public, anon, authenticated;
comment on function private.sweep_delegation_ack_overdue(uuid) is
  'Queues overdue delegation reminders for one agency, or every agency when null. Reached only through public.sweep_delegation_ack_overdue().';

create or replace function public.sweep_delegation_ack_overdue()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_allowed boolean := false;
  r record;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return private.sweep_delegation_ack_overdue(null);
  end if;

  for r in
    select distinct m.agency_id
    from public.memberships m
    where m.user_id = auth.uid()
  loop
    if private.has_permission(r.agency_id, 'delegation.training.review')
       or private.has_permission(r.agency_id, 'delegation.activate') then
      v_allowed := true;
      v_count := v_count + private.sweep_delegation_ack_overdue(r.agency_id);
    end if;
  end loop;

  if not v_allowed then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  return v_count;
end;
$$;

revoke all on function public.sweep_delegation_ack_overdue() from public, anon;
grant execute on function public.sweep_delegation_ack_overdue() to authenticated, service_role;

-- 3. Jobs and helpers no signed-in screen calls ---------------------------

revoke all on function public.flag_late_checklists() from public, anon, authenticated;
revoke all on function public.prune_notifications(uuid, integer) from public, anon, authenticated;
revoke all on function public.provision_agency_roles(uuid) from public, anon, authenticated;
revoke all on function public.provision_agency_starter_documents(uuid) from public, anon, authenticated;
revoke all on function public.username_taken(uuid, text) from public, anon, authenticated;
grant execute on function public.flag_late_checklists() to service_role;
grant execute on function public.prune_notifications(uuid, integer) to service_role;
grant execute on function public.provision_agency_roles(uuid) to service_role;
grant execute on function public.provision_agency_starter_documents(uuid) to service_role;
grant execute on function public.username_taken(uuid, text) to service_role;

-- 4. Signed-out callers ---------------------------------------------------

do $$
declare
  f record;
  v_authenticated boolean;
  v_service boolean;
begin
  for f in
    select p.oid, p.oid::regprocedure::text as signature
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prorettype <> 'trigger'::regtype
      and p.prorettype <> 'event_trigger'::regtype
      and p.proowner = current_user::regrole
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in (
        'candidate_intake_public', 'cover_sheet_public',
        'verify_kiosk_credential', 'resolve_kiosk_token', 'kiosk_punch_state',
        'submit_kiosk_punch', 'note_kiosk_late_clock_in',
        'normalize_agency_code', 'require_live_auth_session')
  loop
    -- Some functions reach authenticated only through PUBLIC; keep that.
    v_authenticated := has_function_privilege('authenticated', f.oid, 'execute');
    v_service := has_function_privilege('service_role', f.oid, 'execute');
    execute format('revoke execute on function %s from public, anon', f.signature);
    if v_authenticated then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
    if v_service then
      execute format('grant execute on function %s to service_role', f.signature);
    end if;
  end loop;
end;
$$;

alter default privileges in schema public revoke execute on functions from anon;

commit;
