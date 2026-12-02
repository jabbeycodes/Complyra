-- Intake Phase 4: physician order reminders + Audit Me.
--
-- Until now the physician-orders renewal only showed passively in Audit
-- Me; nobody was told it was coming due, and a printed letter waiting on
-- the physician was invisible. This migration:
--
--   1. Adds the agency setting expirations.order_signature_followup_days
--      (default 14): how long after printing a renewal letter before
--      managers are reminded the signed copy has not come back. The
--      existing expirations.order_reminder_days ([30, 14, 7]) drives the
--      due-soon reminders.
--   2. private.sweep_physician_orders(agency): bell notices to everyone
--      holding documents.review at the Individual's site —
--        physician_order.due_soon           once per reminder band per cycle
--        physician_order.overdue            once per cycle
--        physician_order.signature_pending  every follow-up period while
--                                           a printed letter is unsigned
--      Bands match reminderBand() in src/data/rules.ts: 20 days out with
--      [30, 14, 7] is the 30-day reminder; a first run at 5 days sends
--      only the 7-day one.
--   3. A daily pg_cron job (when pg_cron is installed), like the consents
--      register sweep.
--   4. public.list_open_physician_order_letters(agency): printed letters
--      still awaiting signature with their follow-up date, for Audit Me.

begin;

-- 1. Agency setting ------------------------------------------------------

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('expirations.order_signature_followup_days', 'expirations', 'Physician order letter follow-up', 'Days after a renewal letter is printed before managers are reminded the signed copy has not come back.', 'number', 'days', '14', 1, 90, '{}', false, 'agency', 15)
on conflict (key) do nothing;

-- 2. Reminder band (mirror of reminderBand in src/data/rules.ts) --------

create or replace function private.reminder_band(p_days_remaining integer, p_thresholds jsonb)
returns integer
language sql
immutable
as $$
  select case
    when p_days_remaining is null or p_days_remaining < 0 then null
    else (
      select min(t)
      from (
        select (value #>> '{}')::integer as t
        from jsonb_array_elements(
          case when jsonb_typeof(p_thresholds) = 'array' then p_thresholds else '[]'::jsonb end
        )
        where jsonb_typeof(value) = 'number' and (value #>> '{}')::numeric >= 0
      ) bands
      where t >= p_days_remaining
    )
  end;
$$;

-- 3. The sweep ------------------------------------------------------------

create or replace function private.sweep_physician_orders(
  p_agency_id uuid,
  p_today date default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'America/Chicago')::date);
  v_thresholds jsonb := private.rule_value(p_agency_id, null, 'expirations.order_reminder_days');
  v_followup integer := greatest(1, coalesce(
    private.rule_number(p_agency_id, null, 'expirations.order_signature_followup_days'), 14)::integer);
  v_row record;
  v_days integer;
  v_band integer;
  v_waited integer;
  v_count integer := 0;
begin
  -- Due soon / overdue, one renewal per Individual.
  for v_row in
    select r.id, r.next_due_on, i.id as individual_id, i.full_name, i.site_id
    from public.clinical_renewals r
    join public.individuals i on i.id = r.individual_id and i.agency_id = r.agency_id
    where r.agency_id = p_agency_id
      and r.kind = 'physician_orders'
  loop
    v_days := v_row.next_due_on - v_today;
    if v_days < 0 then
      perform private.notify_permission_holders(
        p_agency_id, v_row.site_id, 'documents.review',
        'physician_order.overdue',
        'Physician orders overdue',
        v_row.full_name || ': annual physician orders were due ' ||
          to_char(v_row.next_due_on, 'Mon FMDD, YYYY') ||
          '. Prepare the renewal letter from the chart.',
        '/plans/' || v_row.individual_id::text || '#annuals-heading',
        'clinical_renewal', v_row.id::text,
        'physician_order.overdue:' || v_row.id::text || ':' || v_row.next_due_on::text);
      v_count := v_count + 1;
    else
      v_band := private.reminder_band(v_days, v_thresholds);
      if v_band is not null then
        perform private.notify_permission_holders(
          p_agency_id, v_row.site_id, 'documents.review',
          'physician_order.due_soon',
          'Physician orders due soon',
          v_row.full_name || ': annual physician orders are due ' ||
            to_char(v_row.next_due_on, 'Mon FMDD, YYYY') ||
            case when v_days = 0 then ' (today)' else ' (in ' || v_days || ' days)' end ||
            '. Prepare the renewal letter from the chart.',
          '/plans/' || v_row.individual_id::text || '#annuals-heading',
          'clinical_renewal', v_row.id::text,
          'physician_order.due_soon:' || v_row.id::text || ':' || v_row.next_due_on::text || ':' || v_band);
        v_count := v_count + 1;
      end if;
    end if;
  end loop;

  -- Printed letters whose signed copy has not come back.
  for v_row in
    select q.id, q.printed_at, i.id as individual_id, i.full_name, i.site_id
    from public.physician_order_requests q
    join public.individuals i on i.id = q.individual_id and i.agency_id = q.agency_id
    where q.agency_id = p_agency_id
      and q.status = 'awaiting_signature'
      and q.printed_at is not null
  loop
    v_waited := v_today - (v_row.printed_at at time zone 'America/Chicago')::date;
    if v_waited >= v_followup then
      perform private.notify_permission_holders(
        p_agency_id, v_row.site_id, 'documents.review',
        'physician_order.signature_pending',
        'Signed physician orders not back',
        v_row.full_name || ': the renewal letter was printed ' || v_waited ||
          ' days ago and the signed copy has not been uploaded.',
        '/plans/' || v_row.individual_id::text || '#annuals-heading',
        'physician_order_request', v_row.id::text,
        -- One notice per follow-up period while the letter stays unsigned.
        'physician_order.signature_pending:' || v_row.id::text || ':' || (v_waited / v_followup));
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

create or replace function private.sweep_all_physician_orders()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare a record;
begin
  for a in select id from public.agencies where status = 'active' loop
    perform private.sweep_physician_orders(a.id);
  end loop;
end;
$$;

revoke all on function private.reminder_band(integer, jsonb) from public;
revoke all on function private.sweep_physician_orders(uuid, date) from public, anon, authenticated;
revoke all on function private.sweep_all_physician_orders() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('physician-orders-daily', '20 6 * * *', 'select private.sweep_all_physician_orders()');
  end if;
end $$;

-- 4. Open letters for Audit Me ------------------------------------------

create or replace function public.list_open_physician_order_letters(p_agency_id uuid)
returns table (
  id uuid,
  individual_id uuid,
  printed_on date,
  follow_up_on date
)
language sql
stable
security definer
set search_path = public
as $$
  select q.id,
         q.individual_id,
         (q.printed_at at time zone 'America/Chicago')::date,
         ((q.printed_at at time zone 'America/Chicago')::date
           + greatest(1, coalesce(private.rule_number(p_agency_id, null, 'expirations.order_signature_followup_days'), 14))::integer)
  from public.physician_order_requests q
  where q.agency_id = p_agency_id
    and q.status = 'awaiting_signature'
    and q.printed_at is not null
    and private.has_agency(p_agency_id)
    and private.can_read_individual(q.agency_id, q.individual_id)
  order by q.printed_at;
$$;

grant execute on function public.list_open_physician_order_letters(uuid) to authenticated;

commit;
