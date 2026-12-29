-- ============================================================================
-- Early clock-ins match the person's nearest published shift (2026-12-28)
--
-- The time-exception derivation only matched a clock-in to a shift that had
-- already started. Someone who clocked in two minutes early and never clocked
-- out had no shift, so the missed clock-out waited 16 hours instead of 15
-- minutes past the shift end; early for the second of two back-to-back shifts
-- read as hours late for the first.
--
--   private.match_published_shift  the one SQL statement of the match (mirror:
--     findPublishedShiftForPunch in src/data/hr.ts). Nearest start wins:
--       * the person's own shift, from 4 hours before its start (the reach
--         private.hr_punches_lateness already gives an early clock-in) to 60
--         minutes after its end;
--       * an unassigned shift at the punch's house, only once it has started;
--       * never a shift that starts at or after the clock-out.
--     For shifts already started, nearest start is the old latest start, so
--     those matches do not change.
--   private.derive_time_exceptions_core  the 20261218213000 body, unchanged
--     except that both shift lookups call the function above.
--
-- Derived only: no table, row, policy or stored hours change. Safe to re-run.
-- ============================================================================

create or replace function private.match_published_shift(
  p_agency_id uuid, p_staff_id uuid, p_site_id uuid,
  p_clock_in timestamptz, p_clock_out timestamptz default null
)
returns public.hr_shifts
language sql
stable
security definer
set search_path = public
as $$
  select hs.*
  from public.hr_shifts hs
  where hs.agency_id = p_agency_id
    and hs.status = 'published'
    and p_clock_in <= hs.ends_at + interval '60 minutes'
    and (
      (hs.staff_id = p_staff_id and p_clock_in >= hs.starts_at - interval '4 hours')
      or (hs.staff_id is null and (hs.site_id is null or hs.site_id = p_site_id)
          and p_clock_in >= hs.starts_at)
    )
    and (p_clock_in >= hs.starts_at or p_clock_out is null or p_clock_out > hs.starts_at)
  order by abs(extract(epoch from (hs.starts_at - p_clock_in))), hs.starts_at, hs.id
  limit 1;
$$;
revoke all on function private.match_published_shift(uuid, uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

create or replace function private.derive_time_exceptions_core(
  p_agency_id uuid, p_from date, p_to date, p_staff_id uuid default null
)
returns table (
  ex_key text,
  ex_kind text,
  ex_severity text,
  ex_staff_id uuid,
  ex_site_id uuid,
  ex_work_date date,
  ex_at timestamptz,
  ex_punch_id uuid,
  ex_report_id uuid,
  ex_punch_at timestamptz,
  ex_shift_starts_at timestamptz,
  ex_shift_ends_at timestamptz,
  ex_worked_minutes integer,
  ex_scheduled_minutes integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_grace integer;
  v_now timestamptz := now();
  v_window_start timestamptz := ((p_from - 1)::timestamp at time zone 'America/Chicago');
  v_window_end timestamptz := ((p_to + 2)::timestamp at time zone 'America/Chicago');
  v_staff uuid;
  p record;
  v_open_id uuid;
  v_open_at timestamptz;
  v_open_site uuid;
  v_in_date date;
  v_date date;
  s public.hr_shifts%rowtype;
  v_days jsonb;
  v_day jsonb;
  v_mins integer;
  v_sched integer;
  v_deadline timestamptz;
  d record;
begin
  select pr.grace_minutes into v_grace from public.hr_punch_rules pr where pr.agency_id = p_agency_id;
  v_grace := greatest(coalesce(v_grace, 5), 0);

  for v_staff in
    select distinct hp.staff_id
    from public.hr_punches hp
    where hp.agency_id = p_agency_id
      and hp.punched_at >= v_window_start and hp.punched_at < v_window_end
      and (p_staff_id is null or hp.staff_id = p_staff_id)
  loop
    v_open_id := null;
    v_open_at := null;
    v_open_site := null;
    v_days := '{}'::jsonb;

    for p in
      select hp.id, hp.kind, hp.punched_at, hp.site_id, hp.offline, hp.auto_clockout
      from public.hr_punches hp
      where hp.agency_id = p_agency_id
        and hp.staff_id = v_staff
        and hp.punched_at >= v_window_start and hp.punched_at < v_window_end
      order by hp.punched_at, hp.id
    loop
      v_date := (p.punched_at at time zone 'America/Chicago')::date;

      if coalesce(p.offline, false) and v_date between p_from and p_to then
        return query select 'offline:' || p.id::text, 'offline_punch'::text, 'non_critical'::text,
          v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
          null::timestamptz, null::timestamptz, null::integer, null::integer;
      end if;
      if coalesce(p.auto_clockout, false) and v_date between p_from and p_to then
        return query select 'auto_clockout:' || p.id::text, 'auto_clockout'::text, 'non_critical'::text,
          v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
          null::timestamptz, null::timestamptz, null::integer, null::integer;
      end if;

      if p.kind = 'in' then
        if v_open_id is not null then
          if v_date between p_from and p_to then
            return query select 'extra_in:' || p.id::text, 'extra_in'::text, 'critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              null::timestamptz, null::timestamptz, null::integer, null::integer;
          end if;
        else
          v_open_id := p.id;
          v_open_at := p.punched_at;
          v_open_site := p.site_id;
        end if;
      elsif p.kind = 'out' then
        if v_open_id is null then
          if v_date between p_from and p_to then
            return query select 'missed_in:' || p.id::text, 'missed_in'::text, 'critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              null::timestamptz, null::timestamptz, null::integer, null::integer;
          end if;
        else
          -- Close the session (v_open_* → p).
          v_in_date := (v_open_at at time zone 'America/Chicago')::date;
          s := private.match_published_shift(p_agency_id, v_staff, v_open_site, v_open_at, p.punched_at);
          if s.id is not null and v_open_at > s.starts_at + make_interval(mins => v_grace)
             and v_in_date between p_from and p_to then
            return query select 'late_in:' || v_open_id::text, 'late_in'::text, 'non_critical'::text,
              v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
              s.starts_at, s.ends_at, null::integer, null::integer;
          end if;
          if s.id is not null and p.punched_at < s.ends_at - make_interval(mins => v_grace)
             and v_date between p_from and p_to then
            return query select 'early_out:' || p.id::text, 'early_out'::text, 'non_critical'::text,
              v_staff, p.site_id, v_date, p.punched_at, p.id, null::uuid, p.punched_at,
              s.starts_at, s.ends_at, null::integer, null::integer;
          end if;
          v_day := coalesce(
            v_days -> v_in_date::text,
            jsonb_build_object('worked', 0, 'shifts', '{}'::jsonb, 'site', to_jsonb(v_open_site))
          );
          v_mins := greatest(round(extract(epoch from (p.punched_at - v_open_at)) / 60.0)::integer, 0);
          v_day := jsonb_set(v_day, '{worked}', to_jsonb((v_day ->> 'worked')::integer + v_mins));
          if s.id is not null and not ((v_day -> 'shifts') ? s.id::text) then
            v_day := jsonb_set(v_day, array['shifts', s.id::text],
              to_jsonb(greatest(round(extract(epoch from (s.ends_at - s.starts_at)) / 60.0)::integer, 0)));
          end if;
          v_days := jsonb_set(v_days, array[v_in_date::text], v_day);
          v_open_id := null;
          v_open_at := null;
          v_open_site := null;
        end if;
      end if;
      -- break_in / break_out / transfer: timeline events, never pairable.
    end loop;

    -- A session still open at the end of the window.
    if v_open_id is not null then
      v_in_date := (v_open_at at time zone 'America/Chicago')::date;
      s := private.match_published_shift(p_agency_id, v_staff, v_open_site, v_open_at, null);
      if s.id is not null and v_open_at > s.starts_at + make_interval(mins => v_grace)
         and v_in_date between p_from and p_to then
        return query select 'late_in:' || v_open_id::text, 'late_in'::text, 'non_critical'::text,
          v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
          s.starts_at, s.ends_at, null::integer, null::integer;
      end if;
      v_deadline := case
        when s.id is not null then s.ends_at + interval '15 minutes'
        else v_open_at + interval '16 hours'
      end;
      if v_now > v_deadline and v_in_date between p_from and p_to then
        return query select 'missed_out:' || v_open_id::text, 'missed_out'::text, 'critical'::text,
          v_staff, v_open_site, v_in_date, v_open_at, v_open_id, null::uuid, v_open_at,
          s.starts_at, s.ends_at, null::integer, null::integer;
      end if;
    end if;

    -- Worked past schedule, per work day that had a matched published shift.
    for d in select e.key, e.value from jsonb_each(v_days) e loop
      v_date := d.key::date;
      select coalesce(sum((x.value #>> '{}')::integer), 0) into v_sched
      from jsonb_each(d.value -> 'shifts') x;
      if v_sched > 0 and (d.value ->> 'worked')::integer > v_sched + v_grace
         and v_date between p_from and p_to then
        return query select 'over_schedule:' || v_staff::text || ':' || d.key, 'over_schedule'::text,
          'non_critical'::text, v_staff, (d.value ->> 'site')::uuid, v_date,
          ((v_date + time '12:00') at time zone 'UTC'), null::uuid, null::uuid, null::timestamptz,
          null::timestamptz, null::timestamptz, (d.value ->> 'worked')::integer, v_sched;
      end if;
    end loop;
  end loop;

  -- Employee-reported missed punches waiting for a decision.
  return query
    select 'report:' || r.id::text, 'reported_missed_punch'::text, 'critical'::text,
      r.staff_id, r.site_id, r.work_date,
      coalesce(r.claimed_in_at, r.claimed_out_at, r.created_at), null::uuid, r.id,
      coalesce(r.claimed_in_at, r.claimed_out_at),
      null::timestamptz, null::timestamptz, null::integer, null::integer
    from public.hr_missed_punch_reports r
    where r.agency_id = p_agency_id
      and r.status = 'pending'
      and r.work_date between p_from and p_to
      and (p_staff_id is null or r.staff_id = p_staff_id);
end;
$$;

revoke all on function private.derive_time_exceptions_core(uuid, date, date, uuid) from public, anon, authenticated;
