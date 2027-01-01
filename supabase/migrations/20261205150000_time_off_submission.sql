-- Submit through one transaction so the request, its days and its history
-- become visible together, after both submission checks pass.
create or replace function public.submit_time_off_request(
  p_agency_id uuid,
  p_site_id uuid,
  p_kind text,
  p_starts_on date,
  p_ends_on date,
  p_reason text,
  p_days jsonb
)
returns public.hr_time_off_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff_id uuid := auth.uid();
  v_request public.hr_time_off_requests;
  v_existing public.hr_time_off_requests;
  v_total numeric;
  v_balance numeric;
  v_available numeric;
  v_days jsonb;
  v_count bigint;
  v_distinct_count bigint;
  v_valid_days boolean;
begin
  if v_staff_id is null
     or not exists (
       select 1 from public.memberships m
       where m.agency_id = p_agency_id and m.user_id = v_staff_id
         and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
     )
     or private.time_off_is_auditor(p_agency_id) then
    raise exception 'You cannot submit time off for this agency.' using errcode = '42501';
  end if;

  if p_kind is null or p_kind not in ('vacation', 'pto', 'sick', 'bereavement', 'unpaid')
     or p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on
     or char_length(coalesce(p_reason, '')) > 500
     or jsonb_typeof(p_days) is distinct from 'array' then
    raise exception 'Enter a valid time-off type, date range, note and days.' using errcode = '23514';
  end if;

  select sum(d.hours), jsonb_agg(jsonb_build_array(d.day_date, d.hours) order by d.day_date),
         count(*), count(distinct d.day_date),
         bool_and(coalesce(d.day_date between p_starts_on and p_ends_on
                           and d.hours > 0 and d.hours <= 24, false))
    into v_total, v_days, v_count, v_distinct_count, v_valid_days
  from jsonb_to_recordset(p_days) as d(day_date date, hours numeric);

  if v_count = 0 or v_count <> v_distinct_count or not v_valid_days then
    raise exception 'Add unique days within the request dates, each with more than 0 and at most 24 hours.'
      using errcode = '23514';
  end if;

  -- Serialize submissions against the same leave bank, including different
  -- date ranges that would otherwise both spend the same available hours.
  perform pg_advisory_xact_lock(hashtextextended(
    'time-off:' || p_agency_id || ':' || v_staff_id || ':' || p_kind, 0));

  select r.* into v_existing
  from public.hr_time_off_requests r
  where r.agency_id = p_agency_id and r.staff_id = v_staff_id and r.kind = p_kind
    and r.status in ('pending', 'approved')
    and r.starts_on = p_starts_on and r.ends_on = p_ends_on and r.total_hours = v_total
    -- Older multi-step submissions could leave only the parent row.
    and coalesce(v_days = (
      select jsonb_agg(jsonb_build_array(d.day_date, d.hours) order by d.day_date)
      from public.hr_time_off_request_days d where d.request_id = r.id
    ), true)
  order by r.created_at, r.id
  limit 1;
  if found then
    raise exception 'A matching % time-off request already exists for % to % (%h, request %).',
      v_existing.status, v_existing.starts_on, v_existing.ends_on, trim_scale(v_total), v_existing.id
      using errcode = '23505';
  end if;

  if p_kind <> 'unpaid' then
    select l.balance into v_balance
    from public.hr_accrual_ledger l
    where l.agency_id = p_agency_id and l.staff_id = v_staff_id and l.leave_type = p_kind
    order by l.period_start desc, l.created_at desc, l.id desc
    limit 1;

    select coalesce(v_balance, 0) - coalesce(sum(r.total_hours), 0) into v_available
    from public.hr_time_off_requests r
    where r.agency_id = p_agency_id and r.staff_id = v_staff_id and r.kind = p_kind
      and r.status = 'pending';

    if v_total > v_available then
      raise exception 'Not enough % balance. Available: %h. Requested: %h.',
        p_kind, trim_scale(v_available), trim_scale(v_total) using errcode = '23514';
    end if;
  end if;

  insert into public.hr_time_off_requests (agency_id, site_id, staff_id, kind, starts_on, ends_on, reason)
  values (p_agency_id, p_site_id, v_staff_id, p_kind, p_starts_on, p_ends_on, coalesce(p_reason, ''))
  returning * into v_request;

  insert into public.hr_time_off_request_days (agency_id, request_id, day_date, hours)
  select p_agency_id, v_request.id, d.day_date, d.hours
  from jsonb_to_recordset(p_days) as d(day_date date, hours numeric);

  insert into public.hr_time_off_events (agency_id, request_id, actor_id, event)
  values (p_agency_id, v_request.id, v_staff_id, 'submitted');

  select * into v_request from public.hr_time_off_requests where id = v_request.id;
  return v_request;
end;
$$;

revoke all on function public.submit_time_off_request(uuid, uuid, text, date, date, text, jsonb)
  from public, anon;
grant execute on function public.submit_time_off_request(uuid, uuid, text, date, date, text, jsonb)
  to authenticated;

-- Require the submission path and keep checked fields fixed. Existing RLS
-- and transition triggers still govern notes, decisions and cancellations.
revoke insert, update on public.hr_time_off_requests from authenticated;
grant update (reason, status, decided_by, decided_at, decision_note, cancelled_by, cancelled_at, cancel_reason)
  on public.hr_time_off_requests to authenticated;
revoke insert, update on public.hr_time_off_request_days from authenticated;
