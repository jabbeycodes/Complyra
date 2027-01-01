-- Leave carryover: a policy HR turned off still sets the limit when it was the
-- last one.
--
-- Joshua's ruling, Dec 28, 2026: "Keep balance, carry under last policy".
-- private.leave_carryover_lines only read active policies, so turning one off
-- (or replacing it in January before the run) meant nobody was listed and no
-- limit applied.
--
-- One policy governs each person's leave type at the boundary (January 1 or
-- the anniversary): of those that had started by then, the active one, or
-- else the last one to start. So:
--   * a policy that starts after the boundary still takes nothing;
--   * an end date before the boundary still means nothing is taken, and an
--     older policy does not step in for it (20261228170000);
--   * the policy governs only the basis it is written for.
-- People whose access has ended, the 11-month guard and once a year are
-- unchanged.
--
-- Each line now names its policy, limit, start date and whether it is active.
-- The run copies whole lines into its activity entry, so the entry records
-- them too. The preview adds policyActive and policyStartsOn for the screen; an
-- app that does not know them ignores them.
--
-- Safe to run twice. Changes no rows. Needs 20261228170000.

begin;

-- The result gains columns, which create or replace cannot do. The callers
-- are plpgsql and string-bodied SQL, so they find the new one by name.
drop function if exists private.leave_carryover_lines(uuid, date, text);
create function private.leave_carryover_lines(
  p_agency_id uuid, p_as_of date, p_basis text
)
returns table (
  staff_id uuid, leave_type text, boundary date,
  balance numeric, carried numeric, forfeited numeric, balance_after numeric,
  policy_id uuid, cap numeric, policy_active boolean, policy_starts_on date
)
language sql
stable
security definer
set search_path = ''
as $$
  with earned as (
    select l.staff_id, l.leave_type, min(l.period_start) as first_entry
    from public.hr_accrual_ledger l
    where l.agency_id = p_agency_id
      and exists (
        select 1 from public.memberships m
        where m.agency_id = p_agency_id and m.user_id = l.staff_id
          and (m.expires_on is null or m.expires_on >= p_as_of)
      )
    group by l.staff_id, l.leave_type
  ),
  dated as (
    -- Adding whole years to the first entry turns February 29 into 28 when
    -- needed. age() counts the anniversaries that have passed.
    select e.*, case when p_basis = 'anniversary'
      then (e.first_entry + make_interval(years => greatest(extract(year from age(p_as_of, e.first_entry))::int, 0)))::date
      else make_date(extract(year from p_as_of)::int, 1, 1) end as boundary
    from earned e
  ),
  governed as (
    select d.staff_id, d.leave_type, d.boundary, g.id as policy_id, g.carryover_cap_hours as cap, g.active as policy_active,
           g.effective_from as policy_starts_on
    from dated d
    cross join lateral (
      select p.id, p.carryover_cap_hours, p.carryover_basis, p.effective_from, p.effective_to, p.active
      from public.hr_accrual_policies p
      where p.agency_id = p_agency_id and p.leave_type = d.leave_type and p.effective_from <= d.boundary
      order by p.active desc, p.effective_from desc, p.created_at desc, p.id desc
      limit 1
    ) g
    -- Checked after the choice, so an older policy never stands in.
    where g.carryover_basis = p_basis
      and (g.effective_to is null or g.effective_to >= d.boundary)
  ),
  summed as (
    select g.staff_id, g.leave_type, g.boundary, g.policy_id, g.cap, g.policy_active, g.policy_starts_on,
      sum(l.accrued - l.used + l.adjustment) filter (where l.period_start < g.boundary) as before_boundary,
      sum(l.accrued - l.used + l.adjustment) as now_balance
    from governed g
    join public.hr_accrual_ledger l
      on l.agency_id = p_agency_id and l.staff_id = g.staff_id and l.leave_type = g.leave_type
    group by g.staff_id, g.leave_type, g.boundary, g.policy_id, g.cap, g.policy_active, g.policy_starts_on
  )
  select s.staff_id, s.leave_type, s.boundary, s.before_boundary,
         least(s.before_boundary, s.cap), greatest(s.before_boundary - s.cap, 0),
         s.now_balance - greatest(s.before_boundary - s.cap, 0),
         s.policy_id, s.cap, s.policy_active, s.policy_starts_on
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

-- As in 20261224140000, plus policyActive and policyStartsOn on each line.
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
      'carried', trim_scale(l.carried), 'forfeited', trim_scale(l.forfeited), 'balanceAfter', trim_scale(l.balance_after),
      'policyActive', l.policy_active, 'policyStartsOn', l.policy_starts_on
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

notify pgrst, 'reload schema';

commit;
