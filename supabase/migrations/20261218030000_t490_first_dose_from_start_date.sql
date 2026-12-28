-- T490 / D66: an activated order's first scheduled dose derives from the
-- ORDER'S START DATE, not the activation timestamp (Therap parity).
--
-- T119 (20261210120000_med_activation_next_due_dose.sql) stamped the first
-- dose at the next due time after activation. A once-daily 8:00 order that
-- starts today but was activated after 8:00 therefore read "Before the first
-- scheduled dose" all day, with tomorrow as the first markable slot, and a
-- back-dated start (including an order discontinued and re-added with an
-- earlier start date) silently skipped every dose in between. Therap
-- schedules from the order's start: a dose due today is recordable today and
-- a back-dated start surfaces the doses in between.
--
-- New rule (agency day, America/Chicago, as every other agency-day rule):
--   * first dose = the earliest dose time on the order's start date —
--     whether that date is in the past, today, or in the future;
--   * no start date (cannot happen for medication_orders, start_date is
--     NOT NULL; kept for callers of the helper): the activation day;
--   * PRN / no dose times: nothing is scheduled -> null.
-- Slots from the start date onward are on the schedule; those already past
-- read late / overdue / "no record" in the usual way. A future start shows
-- nothing markable early. The signature, the activation trigger and the
-- first-dose write guard are unchanged. The TS twin is firstDueDose() in
-- src/data/doseSchedule.ts.
--
-- Consent is untouched (D65: recording is never blocked by a consent gap).
--
-- Idempotent.

create or replace function private.med_first_due_dose(
  p_times text[],
  p_start_date date,
  p_at timestamptz,
  out first_date date,
  out first_time text
)
language plpgsql
stable
set search_path = public
as $$
declare
  v_times text[];
begin
  select coalesce(array_agg(t order by split_part(t, ':', 1)::integer * 60 + split_part(t, ':', 2)::integer), '{}')
    into v_times
  from (
    select distinct btrim(x) as t
    from unnest(coalesce(p_times, '{}'::text[])) as x
    where btrim(x) ~ '^[0-9]{1,2}:[0-9]{2}$'
  ) s;
  if cardinality(v_times) = 0 then
    return; -- PRN / no fixed times: nothing to schedule
  end if;
  first_date := coalesce(p_start_date, (coalesce(p_at, now()) at time zone 'America/Chicago')::date);
  first_time := v_times[1];
end;
$$;

revoke all on function private.med_first_due_dose(text[], date, timestamptz) from public;

comment on column public.med_inventory.first_dose_date is
  'T490: agency day of the activated order''s first scheduled dose = the order''s start date; slots before (first_dose_date, first_dose_time) are not scheduled. Null = no cutoff.';
comment on column public.med_inventory.first_dose_time is
  'T490: HH:MM of the activated order''s first scheduled dose (earliest dose time on the start date, agency clock).';

-- Correct the stamps the T119 rule wrote on orders that are still active:
-- a stamp later than the order's start date's first dose time hid doses the
-- order made owed (the T490 defect). Each active order's medication is
-- re-stamped from its start date. Only moves a stamp EARLIER (never hides a
-- slot that is on the MAR today); rows without a stamp, discontinued orders
-- and off-order meds are untouched. Runs through the activation-stamp
-- bypass the first-dose guard honours.
do $$
begin
  -- One statement, so the transaction-local bypass holds however the
  -- migration runner batches statements.
  perform set_config('complyrer.med_first_dose_stamp', 'on', true);
  update public.med_inventory i
     set first_dose_date = fx.first_date,
         first_dose_time = fx.first_time
    from (
      select inv.agency_id, inv.medication_id, f.first_date, f.first_time
      from public.med_inventory inv
      join public.medication_orders o
        on o.medication_id = inv.medication_id
       and o.agency_id = inv.agency_id
       and o.status = 'active'
      cross join lateral private.med_first_due_dose(inv.dose_times, o.start_date, o.activated_at) f
      where inv.first_dose_date is not null
        and f.first_date is not null
        and (f.first_date, split_part(f.first_time, ':', 1)::integer * 60 + split_part(f.first_time, ':', 2)::integer)
            < (inv.first_dose_date, split_part(coalesce(inv.first_dose_time, '00:00'), ':', 1)::integer * 60
                                    + split_part(coalesce(inv.first_dose_time, '00:00'), ':', 2)::integer)
    ) fx
   where i.agency_id = fx.agency_id
     and i.medication_id = fx.medication_id;
  perform set_config('complyrer.med_first_dose_stamp', 'off', true);
end;
$$;
