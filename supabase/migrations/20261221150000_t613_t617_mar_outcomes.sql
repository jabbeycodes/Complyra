-- Medication journey T613–T617 (sim, 2026-12-21): MAR outcomes, the
-- script gate on every activation path, inventory deduction, finalized
-- doses, PRN from the MAR Day.
--
-- T613 — the script gate on ALL activation paths. D61's guard only refused
-- the draft -> active UPDATE. An order could still become (or stay) active
-- without a script by: an INSERT straight in as 'active'; any other
-- status flip into 'active' (e.g. discontinued -> active); or clearing the
-- script on an order that is already active. The guard now refuses every
-- write whose result is an active order with no script, except a write to
-- an order that was ALREADY active with no script (the legacy rows below),
-- so an RN can still edit, discontinue or attach the script to them.
-- Legacy rows: orders activated before D61 (hosted had 24 on 2026-12-21)
-- are NOT deactivated — that would silently stop care-critical doses with
-- no clinical review. Each one is flagged instead: one audit_events row per
-- order ("medication_order.script_missing_flagged"), and the app shows the
-- order as "Active · Script missing" with an RN prompt to upload it. The
-- flag clears itself the moment a script is attached (it is derived from
-- status + prescription_file_id; the audit row stays as history).
--
-- T614 — Refused / Held / Wasted are MAR administration outcomes. T545
-- made Refused and Held dose marks; Wasted (a prepared dose destroyed and
-- not given — dropped, spat out, contaminated) joins them. One source of
-- truth: the dose mark is the outcome (one per medication x day x time,
-- what the Day pass, the month grid, the summary counts and the unmarked-
-- dose sweep read); the med_dose_exceptions row saved next to it is the
-- supply event (reason, pills) and is paired with the mark, never counted
-- as a second outcome. Existing exception rows with no mark (recorded
-- before T545, or from the inventory card) are reconciled: each fills the
-- earliest unmarked, scheduled, already-due dose slot of that med that day
-- — exactly where the month grid already displayed it — as a mark stamped
-- with the exception's author and time, plus an audit_events row. An
-- exception with no free slot stays a supply-only row (the grid lists it
-- under the day's exceptions).
--
-- T615 — inventory deduction. Only Given (scheduled), PRN doses and
-- Wasted pills leave the bottle; refused and held pills stay on hand. The
-- server's expected-count RPC already did this for scheduled meds; its PRN
-- branch still subtracted exceptions "of every kind". It now subtracts
-- Wasted only (the client projection changes in the same PR).
--
-- T616 — a finalized dose cannot be silently re-charted. A recorded mark
-- changes only through public.correct_med_dose_mark, which now requires a
-- correction reason. Every correction archives the prior version in
-- med_dose_mark_history (a new row, with the reason it was replaced) and
-- stamps the reason on the mark. A direct UPDATE by a signed-in user
-- (PostgREST PATCH, bypassing the RPC) is refused by the identity guard:
-- the reason travels in a transaction-local setting that only the RPC
-- sets. Service-role writes (imports, migrations) carry no user and are
-- unaffected.
--
-- Hosted half: NOT auto-deployed. Apply this file to hosted right after
-- the merge and record version 20261221150000 in
-- supabase_migrations.schema_migrations. App code that ships first sees
-- the 5-argument correct_med_dose_mark refuse corrections ("needs a
-- reason") and a check-violation on a Wasted mark — nothing is lost.
-- Idempotent: or-replace / if-not-exists / drop-if-exists throughout.

begin;

-- ── T613: script gate on every path into 'active' ──────────────────────
create or replace function private.medication_orders_d61_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_file record;
begin
  -- Service-role / migration writes carry no user; RLS is not in play there.
  if v_uid is not null then
    if tg_op = 'INSERT' then
      if new.source is distinct from 'pcsp'
         and not (select private.holds_rn_role(new.agency_id)) then
        raise exception 'Only an RN can add a medication order.'
          using errcode = 'insufficient_privilege';
      end if;
    elsif not (select private.holds_rn_role(new.agency_id)) then
      raise exception 'Only an RN can change a medication order (edit, activate, discard, discontinue, or attach its script).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if tg_op = 'UPDATE'
     and new.prescription_file_id is distinct from old.prescription_file_id
     and old.status not in ('draft', 'active') then
    raise exception 'A script can only be attached to a draft or active order.'
      using errcode = 'check_violation';
  end if;

  if new.prescription_file_id is not null
     and (tg_op = 'INSERT' or new.prescription_file_id is distinct from old.prescription_file_id) then
    select f.kind, f.individual_id into v_file
    from public.chart_files f
    where f.id = new.prescription_file_id and f.agency_id = new.agency_id;
    if not found or v_file.kind <> 'prescription' or v_file.individual_id <> new.individual_id then
      raise exception 'The script must be a prescription uploaded to this Individual''s chart.'
        using errcode = 'check_violation';
    end if;
  end if;

  -- T613: no write may produce an active order without a script — not an
  -- INSERT, not any status flip into active, not removing the script from
  -- an active order. The only pass is a write to an order that was
  -- already active without a script (pre-D61 legacy rows, flagged below),
  -- so the RN can still edit, discontinue or attach the script to it.
  if new.status = 'active' and new.prescription_file_id is null then
    if tg_op = 'INSERT' or old.status is distinct from 'active' then
      raise exception 'This order cannot be activated yet: the prescription (script) for % has not been uploaded. Upload the script, then activate.',
        new.medication_name
        using errcode = 'check_violation';
    elsif old.prescription_file_id is not null then
      raise exception 'The script for % cannot be removed from an active order. Upload a replacement instead.',
        new.medication_name
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists medication_orders_d61_guard on public.medication_orders;
create trigger medication_orders_d61_guard
before insert or update on public.medication_orders
for each row execute function private.medication_orders_d61_guard();

-- Flag (never deactivate) the legacy active orders with no script.
insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
select o.agency_id,
       null,
       'medication_order.script_missing_flagged',
       'medication_order',
       o.id,
       format('%s is active with no prescription (script) on file. It was activated before scripts were required, so it stays active and doses keep recording; an RN needs to upload the script.', o.medication_name),
       jsonb_build_object('source', 'T613', 'activated_at', o.activated_at)
from public.medication_orders o
where o.status = 'active'
  and o.prescription_file_id is null
  and not exists (
    select 1 from public.audit_events a
    where a.target_id = o.id and a.action = 'medication_order.script_missing_flagged'
  );

-- ── T614: Wasted joins the MAR dose outcomes ───────────────────────────
do $$
declare
  existing record;
begin
  for existing in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.med_dose_marks'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.med_dose_marks drop constraint %I', existing.conname);
  end loop;
end;
$$;

alter table public.med_dose_marks
  add constraint med_dose_marks_status_check
  check (status in ('given', 'missed', 'loa', 'on_hold', 'refused', 'held', 'wasted'));

-- ── T616: corrections carry a reason; history keeps it ─────────────────
alter table public.med_dose_marks
  add column if not exists correction_reason text;
alter table public.med_dose_mark_history
  add column if not exists correction_reason text;

create or replace function private.med_dose_marks_identity_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_med_individual uuid;
  v_reason text := nullif(btrim(coalesce(current_setting('complyra.mar_correction_reason', true), '')), '');
begin
  select m.individual_id into v_med_individual
  from public.medications m
  where m.id = new.medication_id and m.agency_id = new.agency_id;

  if v_med_individual is null or v_med_individual <> new.individual_id then
    raise exception 'This medication does not belong to that Individual.'
      using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    -- A first mark is never a correction.
    new.correction_reason := null;
  end if;

  if tg_op = 'UPDATE' then
    if new.agency_id is distinct from old.agency_id
       or new.individual_id is distinct from old.individual_id
       or new.medication_id is distinct from old.medication_id
       or new.dose_date is distinct from old.dose_date
       or new.dose_time is distinct from old.dose_time then
      raise exception 'A MAR entry''s medication and dose time cannot be changed.'
        using errcode = 'P0001';
    end if;

    -- T616: a recorded dose is final. A signed-in user changes it only as
    -- a deliberate correction with a reason (public.correct_med_dose_mark
    -- sets it for this statement); a bare UPDATE is refused.
    if v_uid is not null then
      if v_reason is null then
        raise exception 'A recorded dose cannot be changed without a correction reason. Use Correct this entry and say why.'
          using errcode = 'P0001';
      end if;
      new.correction_reason := v_reason;
    end if;

    insert into public.med_dose_mark_history (
      mark_id, agency_id, individual_id, medication_id, dose_date, dose_time,
      status, marked_by, marked_by_name, marked_at, replaced_by, correction_reason
    ) values (
      old.id, old.agency_id, old.individual_id, old.medication_id, old.dose_date,
      old.dose_time, old.status, old.marked_by, old.marked_by_name, old.marked_at,
      v_uid, coalesce(v_reason, new.correction_reason)
    );
  end if;

  -- The recorder is always the signed-in user (service jobs keep what they set).
  if v_uid is not null then
    new.marked_by := v_uid;
    new.marked_by_name := coalesce(
      (select p.full_name from public.profiles p where p.id = v_uid),
      new.marked_by_name
    );
    new.marked_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists med_dose_marks_identity_guard on public.med_dose_marks;
create trigger med_dose_marks_identity_guard
before insert or update on public.med_dose_marks
for each row execute function private.med_dose_marks_identity_guard();

-- The old 5-argument correction RPC carried no reason: retire it.
drop function if exists public.correct_med_dose_mark(uuid, timestamptz, text, boolean, text);

-- Same atomic compare-and-set as 20261031280000 (security invoker, so the
-- caller's RLS on med_dose_marks still decides who may correct), plus the
-- required reason, handed to the identity guard for this statement only.
create or replace function public.correct_med_dose_mark(
  p_mark_id uuid,
  p_base_marked_at timestamptz,
  p_status text,
  p_late boolean,
  p_late_reason text,
  p_correction_reason text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_correction_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'A correction needs a reason. Say why this dose record is being corrected.'
      using errcode = 'P0001';
  end if;

  perform set_config('complyra.mar_correction_reason', v_reason, true);
  update public.med_dose_marks
     set status = p_status,
         late = p_late,
         late_reason = p_late_reason
   where id = p_mark_id
     and marked_at = p_base_marked_at;

  if not found then
    perform set_config('complyra.mar_correction_reason', '', true);
    raise exception 'DOSE_MARK_CONFLICT'
      using errcode = 'P0001',
            detail = 'The MAR entry changed after it was loaded; reload before correcting.';
  end if;
  perform set_config('complyra.mar_correction_reason', '', true);
end;
$$;

revoke all on function public.correct_med_dose_mark(uuid, timestamptz, text, boolean, text, text) from public, anon;
grant execute on function public.correct_med_dose_mark(uuid, timestamptz, text, boolean, text, text) to authenticated;

-- ── T614: reconcile exception rows that have no dose mark ──────────────
do $$
declare
  ex record;
  slot text;
  v_inv record;
  v_name text;
  v_mark uuid;
  v_paired_ids uuid[] := '{}';
begin
  -- Exceptions already paired with a mark of the same kind on the same day
  -- (T545 writes) are left alone: pair them in creation order, as the app
  -- does, so each mark consumes one exception.
  for ex in
    select e.id, e.medication_id, e.occurred_on, e.kind,
           row_number() over (partition by e.medication_id, e.occurred_on, e.kind order by e.created_at, e.id) as rn
    from public.med_dose_exceptions e
  loop
    if ex.rn <= (select count(*) from public.med_dose_marks k
                 where k.medication_id = ex.medication_id
                   and k.dose_date = ex.occurred_on
                   and k.status = ex.kind) then
      v_paired_ids := v_paired_ids || ex.id;
    end if;
  end loop;

  for ex in
    select e.*
    from public.med_dose_exceptions e
    join public.medications m on m.id = e.medication_id and m.agency_id = e.agency_id
    where m.kind = 'scheduled'
      and not (e.id = any (v_paired_ids))
      and e.occurred_on <= (now() at time zone 'America/Chicago')::date
    order by e.created_at, e.id
  loop
    select i.dose_times, i.first_dose_date, i.first_dose_time into v_inv
    from public.med_inventory i
    where i.medication_id = ex.medication_id and i.agency_id = ex.agency_id;
    if not found or v_inv.dose_times is null then
      continue;
    end if;

    select t into slot
    from unnest(v_inv.dose_times) as t
    where t ~ '^\d{2}:\d{2}$'
      and not exists (
        select 1 from public.med_dose_marks k
        where k.medication_id = ex.medication_id
          and k.dose_date = ex.occurred_on
          and k.dose_time = t)
      and (v_inv.first_dose_date is null
           or ex.occurred_on > v_inv.first_dose_date
           or (ex.occurred_on = v_inv.first_dose_date
               and t >= coalesce(v_inv.first_dose_time, '00:00')))
      and ((ex.occurred_on + t::time) at time zone 'America/Chicago') <= now()
    order by t
    limit 1;
    if slot is null then
      continue;
    end if;

    select p.full_name into v_name from public.profiles p where p.id = ex.created_by;
    insert into public.med_dose_marks (
      agency_id, individual_id, medication_id, dose_date, dose_time, status,
      marked_by, marked_by_name, marked_at, late, late_reason
    ) values (
      ex.agency_id, ex.individual_id, ex.medication_id, ex.occurred_on, slot, ex.kind,
      ex.created_by, coalesce(v_name, ''), ex.created_at, false, null
    )
    returning id into v_mark;

    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      ex.agency_id, null, 'med_dose_mark.reconciled_from_exception', 'med_dose_mark', v_mark,
      format('The %s dose on %s is now recorded as %s on the MAR, from the %s supply exception recorded at the time (reason: %s).',
             slot, ex.occurred_on, initcap(ex.kind), ex.kind, ex.reason),
      jsonb_build_object('source', 'T614', 'exception_id', ex.id)
    );
  end loop;
end;
$$;

-- ── T615: the server's PRN expected count subtracts Wasted only ────────
create or replace function public.record_medication_delivery(p_medication_id uuid, p_remaining numeric, p_daily numeric, p_counted_on date, p_expected numeric default null, p_variance_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m medications%rowtype;
  daily numeric;
  note text := nullif(btrim(coalesce(p_variance_reason, '')), '');
  base medication_deliveries%rowtype;
  utc_today date := (now() at time zone 'UTC')::date;
  expected numeric := null;
  expected_label text;
begin
  select * into m from medications where id = p_medication_id for update;
  if m.id is null or not private.can_read_individual(m.agency_id, m.individual_id)
    or not private.role_key_in(m.agency_id, array['administrator','house_manager','degreed_professional_manager','nurse']) then
    raise exception 'Medication not found or count access denied.';
  end if;
  if p_remaining is null or p_remaining::text in ('NaN','Infinity','-Infinity') or p_remaining < 0 or p_counted_on is null then
    raise exception 'Enter a valid count and date.';
  end if;

  -- SERVER-AUTHORITATIVE EXPECTED COUNT. Computed here from persisted
  -- records only; the caller's p_expected is never trusted (see the
  -- stale/spoofed-expectation rejection below). Mirrors the countdown
  -- the clients render (expectedCountNow -> medCountdown /
  -- projectMedInventory), whose "today" is the UTC date (todayIso):
  --   * Baseline: the newest delivery/count row (counted_on desc, then
  --     created_at desc). With no delivery row, the medication row's
  --     maintained count (dated by last_delivery_on) is the baseline;
  --     with neither, the med was never counted and expected stays null.
  --   * Scheduled, delivery baseline: baseline pills minus one dose's
  --     pills (the baseline row's pills_per_day over the med's recorded
  --     dose times) for every Given MAR mark whose scheduled Central
  --     moment (dose_date + dose_time in America/Chicago) is strictly
  --     after the moment the baseline was recorded and whose date is
  --     not in the future, minus Wasted exception pills recorded after
  --     the baseline. Missed/LOA/on-hold marks and Refused/Held
  --     exceptions never move the count.
  --   * PRN: the projection's current count — baseline pills minus PRN
  --     doses and Wasted exception pills (T615: refused and held pills
  --     stay on hand) dated inside
  --     [baseline date, today]. A baseline with no dose logs at all
  --     falls back to the medication row's lower maintained count (a
  --     direct count correction), exactly as the projection does.
  --   * Scheduled, maintained count: the row's count as-is — both
  --     backends already net recorded doses into it.
  -- The result is rounded to hundredths and floored at zero, as in the
  -- client definition.
  select * into base from medication_deliveries
    where medication_id = m.id
    order by counted_on desc, created_at desc, id desc
    limit 1;
  if base.id is not null then
    if m.kind = 'prn' then
      expected := greatest(0, round((
        case when not exists (select 1 from prn_dose_logs where medication_id = m.id)
               and m.remaining_pills < base.remaining_pills
             then m.remaining_pills else base.remaining_pills end
        - coalesce((select sum(pills_used) from prn_dose_logs
                     where medication_id = m.id and pills_used > 0
                       and logged_on >= base.counted_on and logged_on <= utc_today), 0)
        - coalesce((select sum(pills_affected) from med_dose_exceptions
                     where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                       and occurred_on >= base.counted_on and occurred_on <= utc_today), 0)
      ) * 100) / 100);
    else
      expected := greatest(0, round((
        base.remaining_pills
        - (select count(*) from med_dose_marks
            where medication_id = m.id and status = 'given'
              and dose_date <= utc_today
              and (dose_date + dose_time::time) at time zone 'America/Chicago' > base.created_at)
          * (base.pills_per_day / greatest(1, coalesce((select cardinality(dose_times) from med_inventory where medication_id = m.id), 0)))
        - coalesce((select sum(pills_affected) from med_dose_exceptions
                     where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                       and created_at > base.created_at), 0)
      ) * 100) / 100);
    end if;
  elsif m.last_delivery_on is not null then
    if m.kind = 'prn' then
      expected := greatest(0, round((
        m.remaining_pills
        - coalesce((select sum(pills_used) from prn_dose_logs
                     where medication_id = m.id and pills_used > 0
                       and logged_on >= m.last_delivery_on and logged_on <= utc_today), 0)
        - coalesce((select sum(pills_affected) from med_dose_exceptions
                     where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                       and occurred_on >= m.last_delivery_on and occurred_on <= utc_today), 0)
      ) * 100) / 100);
    else
      expected := greatest(0, round(m.remaining_pills * 100) / 100);
    end if;
  end if;

  if expected is not null then
    expected_label := case when expected = trunc(expected) then trunc(expected)::bigint::text
                           else rtrim(round(expected, 2)::text, '0') end;
    -- A supplied expectation that disagrees with the server's figure
    -- means the caller's snapshot is stale or fabricated. The count is
    -- refused outright — a variance note cannot launder it — so the
    -- caller re-reads the medication and counts against fresh figures.
    if p_expected is not null and round(p_expected * 100) <> round(expected * 100) then
      raise exception 'The expected count changed on the server: % pills on hand are now expected. Review the medication and record the count again.', expected_label;
    end if;
    if round(p_remaining * 100) <> round(expected * 100) and note is null then
      raise exception 'The count differs from the expected % pills on hand. Add a note explaining the variance.', expected_label;
    end if;
  end if;

  daily := case when m.kind = 'prn' then 0 else p_daily end;
  if m.kind = 'scheduled' and (daily is null or daily::text in ('NaN','Infinity','-Infinity') or daily <= 0) then
    raise exception 'Set pills per day for a scheduled medication.';
  end if;
  update medications set remaining_pills = p_remaining, pills_per_day = daily, last_delivery_on = p_counted_on, last_countdown_on = p_counted_on where id = m.id;
  insert into medication_deliveries(agency_id, medication_id, counted_on, remaining_pills, pills_per_day, recorded_by, expected_pills, variance_reason)
    values(m.agency_id, m.id, p_counted_on, p_remaining, daily, auth.uid(), expected,
      case when expected is not null and round(p_remaining * 100) <> round(expected * 100) then note else null end);
  insert into audit_events(agency_id, actor_id, action, target_type, target_id, detail)
    values(m.agency_id, auth.uid(), 'medication.delivery', 'medication', m.id,
      'Recorded count: ' || p_remaining::text ||
      case when expected is not null and round(p_remaining * 100) <> round(expected * 100)
        then ' (expected ' || expected_label || ' — variance: ' || note || ')' else '' end);
end $$;

revoke all on function public.record_medication_delivery(uuid, numeric, numeric, date, numeric, text) from public, anon;
grant execute on function public.record_medication_delivery(uuid, numeric, numeric, date, numeric, text) to authenticated;

commit;
