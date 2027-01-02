-- Leave carryover: the policy in effect on the boundary governs it.
--
-- The rule is "the policy in effect on January 1 (or the anniversary)", but
-- private.leave_carryover_lines also asked for the policy to still be in
-- effect on the day HR ran it. One that ended on January 15 was skipped when
-- HR ran the carryover on January 20, and nobody's limit was applied.
--
-- The end date is now compared with the boundary, like the start date. The
-- rest of the function is as in 20261224140000: a policy HR turned off,
-- people whose access has ended, and the 11-month guard are unchanged.
-- The preview, the run and the reminder all read this function.
--
-- Safe to run twice. Changes no rows. Needs 20261224140000.

begin;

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
    -- In effect on the boundary, not on the day HR gets to it.
    where d.effective_from <= d.boundary
      and (d.effective_to is null or d.effective_to >= d.boundary)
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

commit;
