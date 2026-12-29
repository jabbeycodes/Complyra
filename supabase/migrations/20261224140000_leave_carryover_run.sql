-- Year-end leave carryover: a preview, a once-a-year run, and a reminder.
--
-- apply_accrual_carryover() has existed since 20260916130000, but no screen
-- and no schedule called it, so no agency's cap was ever applied.
--
-- The run removes hours and the ledger is append-only, so it is not left to a
-- timer. HR previews who carries what and confirms; a daily job (the same
-- pg_cron pattern as the other sweeps) reminds pay-settings holders until it
-- is done. The job never moves hours.
--
--   preview_leave_carryover(agency, basis, year)            reads only
--   run_leave_carryover(agency, basis, year, fingerprint)   posts once
--   private.sweep_leave_carryover_due()                     reminds
--
-- Rules, in one place (private.leave_carryover_lines):
--   * hours = every ledger entry before the boundary; the policy's cap carries,
--     the rest is removed; zero and negative balances are left alone (as before);
--   * boundary = January 1, or each person's leave anniversary (as before);
--   * NEW: the policy must have been in effect on the boundary. A policy added
--     in September cannot remove hours for the January before it;
--   * NEW: a person's leave type is never carried twice within 11 months, even
--     if a backdated entry moves their anniversary;
--   * NEW: people whose access has ended are left out. Their balance is part
--     of their final pay, not next year's leave.
--
-- Guards: one calendar run per agency and year (unique index); one ledger row
-- per person, leave type and boundary (the existing submission key); the run
-- is refused when balances moved after the preview.
--
-- Safe to run twice. Changes no existing row. Needs 20261224010000.

begin;

-- 1. The record of each run -----------------------------------------------

create table if not exists private.leave_carryover_runs (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  basis text not null check (basis in ('calendar_year', 'anniversary')),
  carryover_year integer not null,
  people integer not null,
  carried_hours numeric not null,
  forfeited_hours numeric not null,
  -- Null when the service role ran it.
  run_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Anniversaries fall all year, so those runs repeat; the submission key keeps
-- each person's anniversary to one entry.
create unique index if not exists leave_carryover_runs_once_a_year_idx
  on private.leave_carryover_runs (agency_id, carryover_year)
  where basis = 'calendar_year';
create index if not exists leave_carryover_runs_agency_idx
  on private.leave_carryover_runs (agency_id, basis, carryover_year);

alter table private.leave_carryover_runs enable row level security;
alter table private.leave_carryover_runs force row level security;
revoke all on private.leave_carryover_runs from public, anon, authenticated;

-- 2. Who carries what -----------------------------------------------------

create or replace function private.leave_carryover_lines(
  p_agency_id uuid, p_as_of date, p_basis text
)
returns table (
  staff_id uuid, leave_type text, boundary date,
  balance numeric, carried numeric, forfeited numeric, balance_after numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with covered as (
    select l.staff_id, l.leave_type, p.carryover_cap_hours as cap, p.effective_from, p.effective_to,
           min(l.period_start) as first_entry
    from public.hr_accrual_ledger l
    join public.hr_accrual_policies p
      on p.agency_id = l.agency_id and p.leave_type = l.leave_type
     and p.active and p.carryover_basis = p_basis
     and (p.effective_to is null or p.effective_to >= p_as_of)
    where l.agency_id = p_agency_id
      and exists (
        select 1 from public.memberships m
        where m.agency_id = p_agency_id and m.user_id = l.staff_id
          and (m.expires_on is null or m.expires_on >= p_as_of)
      )
    group by l.staff_id, l.leave_type, p.carryover_cap_hours, p.effective_from, p.effective_to
  ),
  dated as (
    -- Adding whole years to the first entry turns February 29 into 28 when
    -- needed. age() counts the anniversaries that have passed.
    select c.*, case when p_basis = 'anniversary'
      then (c.first_entry + make_interval(years => greatest(extract(year from age(p_as_of, c.first_entry))::int, 0)))::date
      else make_date(extract(year from p_as_of)::int, 1, 1) end as boundary
    from covered c
  ),
  summed as (
    select d.staff_id, d.leave_type, d.boundary, d.cap,
      sum(l.accrued - l.used + l.adjustment) filter (where l.period_start < d.boundary) as before_boundary,
      sum(l.accrued - l.used + l.adjustment) as now_balance
    from dated d
    join public.hr_accrual_ledger l
      on l.agency_id = p_agency_id and l.staff_id = d.staff_id and l.leave_type = d.leave_type
    where d.effective_from <= d.boundary
    group by d.staff_id, d.leave_type, d.boundary, d.cap
  )
  select s.staff_id, s.leave_type, s.boundary, s.before_boundary,
         least(s.before_boundary, s.cap), greatest(s.before_boundary - s.cap, 0),
         s.now_balance - greatest(s.before_boundary - s.cap, 0)
  from summed s
  where s.before_boundary > 0
    and not exists (
      select 1 from public.hr_accrual_ledger k
      where k.agency_id = p_agency_id and k.staff_id = s.staff_id and k.leave_type = s.leave_type
        and k.submission_key like 'carryover:%'
        -- Not only the same boundary: a backdated entry moves an anniversary,
        -- and the same year must not be taken twice.
        and k.period_start > s.boundary - interval '11 months'
    )
$$;
revoke all on function private.leave_carryover_lines(uuid, date, text) from public, anon, authenticated;

create or replace function private.leave_carryover_fingerprint(p_agency_id uuid, p_as_of date, p_basis text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(
    concat_ws('|', l.staff_id, l.leave_type, l.boundary, trim_scale(l.balance), trim_scale(l.carried), trim_scale(l.balance_after)),
    ';' order by l.staff_id, l.leave_type), ''))
  from private.leave_carryover_lines(p_agency_id, p_as_of, p_basis) l
$$;
revoke all on function private.leave_carryover_fingerprint(uuid, date, text) from public, anon, authenticated;

create or replace function private.leave_carryover_run_summary(p_agency_id uuid, p_basis text, p_year integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'people', r.people, 'carriedHours', trim_scale(r.carried_hours), 'forfeitedHours', trim_scale(r.forfeited_hours),
    'ranAt', r.created_at, 'ranBy', coalesce(nullif(btrim(p.full_name), ''), 'Complyrer'))
  from private.leave_carryover_runs r
  left join public.profiles p on p.id = r.run_by
  where r.agency_id = p_agency_id and r.basis = p_basis and r.carryover_year = p_year
  order by r.created_at desc
  limit 1
$$;
revoke all on function private.leave_carryover_run_summary(uuid, text, integer) from public, anon, authenticated;

-- 3. The only thing that posts carryover ----------------------------------

create or replace function private.post_leave_carryover(p_agency_id uuid, p_as_of date, p_basis text)
returns table (staff_id uuid, leave_type text, carried numeric, forfeited numeric)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_year integer := extract(year from p_as_of)::int;
  v_lines jsonb;
  v_people integer;
  v_carried numeric;
  v_forfeited numeric;
  v_run uuid;
  v_actor text;
begin
  -- No entry may land between reading the balances and posting.
  lock table public.hr_accrual_ledger in share row exclusive mode;

  if p_basis = 'calendar_year' and exists (
    select 1 from private.leave_carryover_runs r
    where r.agency_id = p_agency_id and r.basis = p_basis and r.carryover_year = v_year
  ) then
    return;
  end if;

  select jsonb_agg(to_jsonb(l)), count(distinct l.staff_id), sum(l.carried), sum(l.forfeited)
    into v_lines, v_people, v_carried, v_forfeited
  from private.leave_carryover_lines(p_agency_id, p_as_of, p_basis) l;
  if v_lines is null then
    return;
  end if;

  insert into private.leave_carryover_runs
    (agency_id, basis, carryover_year, people, carried_hours, forfeited_hours, run_by)
  values (p_agency_id, p_basis, v_year, v_people, v_carried, v_forfeited, auth.uid())
  returning id into v_run;

  -- balance is recomputed, and created_by stamped, by the ledger's own trigger.
  insert into public.hr_accrual_ledger
    (agency_id, staff_id, period_start, leave_type, accrued, used, adjustment, balance, note, submission_key)
  select p_agency_id, l.staff_id, l.boundary, l.leave_type, 0, 0, -l.forfeited, l.carried,
         'carryover ' || extract(year from l.boundary)::int,
         'carryover:' || l.staff_id || ':' || l.leave_type || ':' || l.boundary
  from jsonb_to_recordset(v_lines) as l(staff_id uuid, leave_type text, boundary date, carried numeric, forfeited numeric);

  select nullif(btrim(full_name), '') into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency_id, auth.uid(), 'leave.carryover_run', 'leave_carryover_run', v_run,
    coalesce(v_actor, 'Complyrer') || ' ran the ' || v_year
      || case when p_basis = 'anniversary' then ' work-anniversary' else '' end || ' leave carryover: '
      || v_people || case when v_people = 1 then ' person, ' else ' people, ' end
      || trim_scale(v_carried) || ' hours carried over, ' || trim_scale(v_forfeited) || ' hours over the limit removed.',
    jsonb_build_object('basis', p_basis, 'year', v_year, 'lines', v_lines));

  -- Each person is told what happened to their own hours.
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select p_agency_id, l.staff_id, 'hr.leave_carryover', 'Your leave carried over',
    string_agg(
      case l.leave_type when 'pto' then 'Earned Time Off' else initcap(l.leave_type) end || ': ' || trim_scale(l.carried) || ' hours carried into '
        || case when p_basis = 'anniversary' then 'your new work year' else v_year::text end
        || case when l.forfeited > 0 then ', ' || trim_scale(l.forfeited) || ' hours over the limit were removed.' else '.' end,
      ' ' order by l.leave_type),
    '/hub/timeoff', 'leave_carryover_run', v_run::text, 'leave_carryover:' || v_run || ':' || l.staff_id
  from jsonb_to_recordset(v_lines) as l(staff_id uuid, leave_type text, carried numeric, forfeited numeric)
  group by l.staff_id
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;

  return query
    select l.staff_id, l.leave_type, l.carried, l.forfeited
    from jsonb_to_recordset(v_lines) as l(staff_id uuid, leave_type text, carried numeric, forfeited numeric);
end;
$$;
revoke all on function private.post_leave_carryover(uuid, date, text) from public, anon, authenticated;

-- The original function keeps its name and result for the service role, and
-- now goes through the same rules, guard and log. Signed-in callers use
-- run_leave_carryover(), which cannot skip the preview.
create or replace function public.apply_accrual_carryover(
  p_agency_id uuid,
  p_as_of date default (now() at time zone 'America/Chicago')::date
)
returns table (staff_id uuid, leave_type text, carried numeric, forfeited numeric)
language sql
security definer
set search_path = ''
as $$
  select * from private.post_leave_carryover(p_agency_id, p_as_of, 'calendar_year')
  union all
  select * from private.post_leave_carryover(p_agency_id, p_as_of, 'anniversary')
$$;
revoke all on function public.apply_accrual_carryover(uuid, date) from public, anon, authenticated;
grant execute on function public.apply_accrual_carryover(uuid, date) to service_role;

-- 4. What the Pay settings screen calls ------------------------------------

-- Checks the caller and returns the day the figures are read as of: today for
-- this year, January 1 for a look ahead at next year.
create or replace function private.leave_carryover_as_of(p_agency_id uuid, p_basis text, p_year integer)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_this_year integer := extract(year from v_today)::int;
begin
  if auth.uid() is null or not private.has_permission(p_agency_id, 'hub.manage_pay_settings') then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if p_basis is null or p_basis not in ('calendar_year', 'anniversary') then
    raise exception 'Choose calendar year or work anniversary.' using errcode = 'P0001';
  end if;
  if p_year = v_this_year then
    return v_today;
  end if;
  if p_year = v_this_year + 1 and p_basis = 'calendar_year' then
    return make_date(p_year, 1, 1);
  end if;
  raise exception 'Carryover is only available for this year and next year.' using errcode = 'P0001';
end;
$$;
revoke all on function private.leave_carryover_as_of(uuid, text, integer) from public, anon, authenticated;

create or replace function public.preview_leave_carryover(p_agency_id uuid, p_basis text, p_year integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_as_of date := private.leave_carryover_as_of(p_agency_id, p_basis, p_year);
  v_run jsonb := private.leave_carryover_run_summary(p_agency_id, p_basis, p_year);
  v_closed boolean := p_basis = 'calendar_year' and v_run is not null;
  v_lines jsonb := '[]'::jsonb;
begin
  -- A finished year shows its record, not late entries that can no longer post.
  if not v_closed then
    select coalesce(jsonb_agg(jsonb_build_object(
      'staffId', l.staff_id, 'staffName', coalesce(nullif(btrim(p.full_name), ''), 'Staff member'),
      'leaveType', l.leave_type, 'startsOn', l.boundary, 'balance', trim_scale(l.balance),
      'carried', trim_scale(l.carried), 'forfeited', trim_scale(l.forfeited), 'balanceAfter', trim_scale(l.balance_after)
    ) order by p.full_name, l.staff_id, l.leave_type), '[]'::jsonb) into v_lines
    from private.leave_carryover_lines(p_agency_id, v_as_of, p_basis) l
    left join public.profiles p on p.id = l.staff_id;
  end if;
  return jsonb_build_object(
    'basis', p_basis, 'year', p_year, 'run', v_run, 'lines', v_lines,
    'canRun', not v_closed and v_as_of <= (now() at time zone 'America/Chicago')::date and jsonb_array_length(v_lines) > 0,
    'fingerprint', private.leave_carryover_fingerprint(p_agency_id, v_as_of, p_basis));
end;
$$;
revoke all on function public.preview_leave_carryover(uuid, text, integer) from public, anon;
grant execute on function public.preview_leave_carryover(uuid, text, integer) to authenticated;

create or replace function public.run_leave_carryover(
  p_agency_id uuid, p_basis text, p_year integer, p_fingerprint text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_as_of date := private.leave_carryover_as_of(p_agency_id, p_basis, p_year);
  v_posted integer;
begin
  if v_as_of > (now() at time zone 'America/Chicago')::date then
    raise exception 'The % carryover can be run from January 1, %.', p_year, p_year using errcode = 'P0001';
  end if;
  -- Taken before the checks, so two people pressing the button wait in line.
  lock table public.hr_accrual_ledger in share row exclusive mode;
  if p_basis = 'calendar_year' and private.leave_carryover_run_summary(p_agency_id, p_basis, p_year) is not null then
    raise exception 'The % carryover has already been run. It can only be run once.', p_year using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.leave_carryover_lines(p_agency_id, v_as_of, p_basis)) then
    raise exception 'There is nothing to carry over.' using errcode = 'P0001';
  end if;
  if p_fingerprint is distinct from private.leave_carryover_fingerprint(p_agency_id, v_as_of, p_basis) then
    raise exception 'Leave balances changed since you opened this list. Check the new list, then try again.' using errcode = 'P0001';
  end if;
  select count(*) into v_posted from private.post_leave_carryover(p_agency_id, v_as_of, p_basis);
  return private.leave_carryover_run_summary(p_agency_id, p_basis, p_year);
end;
$$;
revoke all on function public.run_leave_carryover(uuid, text, integer, text) from public, anon;
grant execute on function public.run_leave_carryover(uuid, text, integer, text) to authenticated;

-- A browser cannot write this entry itself.
drop policy if exists leave_carryover_audit_server_only on public.audit_events;
create policy leave_carryover_audit_server_only on public.audit_events as restrictive
for insert to authenticated with check (action <> 'leave.carryover_run');

-- 5. The reminder ----------------------------------------------------------

create or replace function private.sweep_leave_carryover_due(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'America/Chicago')::date;
  v_year integer := extract(year from v_today)::int;
  v_total integer := 0;
  v_rows integer;
  r record;
begin
  for r in
    select a.id as agency_id, b.basis, count(distinct l.staff_id) as people
    from public.agencies a
    cross join (values ('calendar_year'), ('anniversary')) as b(basis)
    cross join lateral private.leave_carryover_lines(a.id, v_today, b.basis) l
    where a.status = 'active'
      -- In December the screen already shows next year.
      and (b.basis = 'anniversary' or extract(month from v_today) < 12)
      and not (b.basis = 'calendar_year' and exists (
        select 1 from private.leave_carryover_runs x
        where x.agency_id = a.id and x.basis = 'calendar_year' and x.carryover_year = v_year))
    group by a.id, b.basis
  loop
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select r.agency_id, m.user_id, 'hr.leave_carryover_due', 'Leave carryover is due',
      r.people || case when r.people = 1 then ' person has' else ' people have' end
        || ' leave hours waiting to carry over. Check the list under Pay settings, then run it. Nothing changes until you do.',
      '/hub/payroll', 'agency', r.agency_id::text,
      'leave_carryover_due:' || r.basis || ':' || to_char(v_today, 'YYYY-MM') || ':' || m.user_id
    from public.memberships m
    where m.agency_id = r.agency_id
      and (m.expires_on is null or m.expires_on >= v_today)
      -- Same two sources as private.has_permission: the role, or a grant by name.
      and (exists (
          select 1 from public.agency_roles ar
          where ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
            and coalesce((ar.permissions ->> 'hub.manage_pay_settings')::boolean, false))
        or exists (
          select 1 from public.hr_staff_permission_grants g
          where g.agency_id = m.agency_id and g.staff_id = m.user_id
            and g.permission_key = 'hub.manage_pay_settings' and g.revoked_at is null))
    on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
    get diagnostics v_rows = row_count;
    v_total := v_total + v_rows;
  end loop;
  return v_total;
end;
$$;
revoke all on function private.sweep_leave_carryover_due(timestamptz) from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 14:30 UTC: 8:30 in the morning Central in winter.
    perform cron.schedule('leave-carryover-due', '30 14 * * *', 'select private.sweep_leave_carryover_due()');
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
