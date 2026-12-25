-- Controlled medication count at every shift change.
--
-- Until now the only count was the Medication board's "Record delivery count":
-- one person, no schedule, and a difference told nobody (T271). This adds a
-- count that is due at each of the home's shift changes. The outgoing and the
-- oncoming staff member count together and each sign with their own password.
-- The database works out the expected figure. A difference needs an
-- explanation, flags the medication and the home, and tells the house manager
-- and RN at the moment it is found, not when the count is finished.
--
--   controlled_med_counts        one per home and shift change; a recount
--                                before the second signature replaces it and
--                                the first version is kept
--   controlled_med_count_lines   expected and counted per medication, and the
--                                finding that closes a discrepancy
--
-- Members read these tables through site-scoped policies and write only
-- through the functions below. Signatures use the app's existing password
-- check (signature_reauth, written only by the apply-signature function).
--
-- The expected figure is the one record_medication_delivery already used, moved
-- into private.expected_med_count so both share it. One correction: a PRN dose
-- was compared with the last count by date, so a dose given before a count on
-- the same day came off twice. It is now compared by time, unless the count
-- was back-dated.
--
-- Hosted half is not automatic: apply this file after the merge and record
-- its version. Until then the app says the count is unavailable.

begin;

-- 1. Which medications are controlled ---------------------------------------

alter table public.medications add column if not exists controlled_since timestamptz;
comment on column public.medications.controlled_since is
  'When the medication was marked controlled. Shift counts are owed from this moment.';
update public.medications set controlled_since = now() where controlled and controlled_since is null;

create or replace function private.medications_controlled_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(current_setting('complyra.controlled_reason', true), '')), '');
begin
  if tg_op = 'UPDATE' and new.controlled = old.controlled then
    if v_uid is not null then new.controlled_since := old.controlled_since; end if;
    return new;
  end if;
  if tg_op = 'INSERT' and not new.controlled then
    new.controlled_since := null;
    return new;
  end if;

  if new.controlled then
    if v_uid is not null and not private.role_key_in(new.agency_id, '{administrator,program_manager,house_manager,nurse}') then
      raise exception 'Only an RN, house manager, program manager or administrator can mark a medication controlled.'
        using errcode = '42501';
    end if;
    new.controlled_since := now();
  else
    if v_uid is not null and not private.role_key_in(new.agency_id, '{administrator,program_manager,nurse}') then
      raise exception 'Only an RN, program manager or administrator can take a medication off the controlled count.'
        using errcode = '42501';
    end if;
    if v_uid is not null and v_reason is null then
      raise exception 'Say why this medication no longer needs a count.' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from controlled_med_count_lines l
      where l.medication_id = new.id and l.is_discrepancy and l.resolved_at is null and l.superseded_at is null
    ) then
      raise exception 'Close the open count discrepancy first.' using errcode = 'P0001';
    end if;
    new.controlled_since := null;
  end if;

  if v_uid is not null then
    insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (new.agency_id, v_uid, 'medication.controlled_changed', 'medication', new.id,
      case when new.controlled
        then new.name || ' marked controlled. It is counted at every shift change.'
        else new.name || ' is no longer counted as controlled. Reason: ' || v_reason end);
  end if;
  return new;
end;
$$;
revoke all on function private.medications_controlled_guard() from public, anon, authenticated;

-- 2. Counts ------------------------------------------------------------------

create table if not exists public.controlled_med_counts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  site_id uuid not null,
  count_date date not null,
  shift_block text not null check (shift_block in ('day', 'evening', 'overnight')),
  change_at timestamptz not null,
  status text not null default 'awaiting_second' check (status in ('awaiting_second', 'complete', 'replaced')),
  counted_at timestamptz not null default now(),
  outgoing_user_id uuid not null references public.profiles (id),
  outgoing_name text not null,
  oncoming_user_id uuid references public.profiles (id),
  oncoming_name text,
  oncoming_signed_at timestamptz,
  replaced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, agency_id),
  foreign key (site_id, agency_id) references public.sites (id, agency_id) on delete cascade,
  constraint controlled_med_counts_two_people check (oncoming_user_id is null or oncoming_user_id <> outgoing_user_id),
  constraint controlled_med_counts_complete_signed check (
    (status = 'complete') = (oncoming_user_id is not null and oncoming_name is not null and oncoming_signed_at is not null))
);
create unique index if not exists controlled_med_counts_one_per_shift
  on public.controlled_med_counts (site_id, count_date, shift_block) where status <> 'replaced';
create index if not exists controlled_med_counts_site_idx on public.controlled_med_counts (agency_id, site_id, change_at desc);
create index if not exists controlled_med_counts_outgoing_idx on public.controlled_med_counts (outgoing_user_id);
create index if not exists controlled_med_counts_oncoming_idx on public.controlled_med_counts (oncoming_user_id);

create table if not exists public.controlled_med_count_lines (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  count_id uuid not null,
  site_id uuid not null,
  individual_id uuid not null,
  medication_id uuid not null,
  individual_name text not null,
  medication_name text not null,
  strength text not null default '',
  -- Null when the medication had never been counted: nothing to differ from.
  expected numeric check (expected >= 0),
  counted numeric not null check (counted >= 0),
  is_discrepancy boolean not null generated always as (expected is not null and round(expected * 100) <> round(counted * 100)) stored,
  explanation text,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id),
  resolved_by_name text,
  finding text,
  -- The same medication was off again on a recount, which carries the flag.
  superseded_at timestamptz,
  unique (count_id, medication_id),
  foreign key (count_id, agency_id) references public.controlled_med_counts (id, agency_id) on delete cascade,
  foreign key (medication_id, agency_id) references public.medications (id, agency_id) on delete cascade,
  foreign key (individual_id, agency_id) references public.individuals (id, agency_id) on delete cascade,
  constraint controlled_med_lines_explained check (
    expected is null or round(expected * 100) = round(counted * 100) or nullif(btrim(coalesce(explanation, '')), '') is not null),
  constraint controlled_med_lines_finding check (
    resolved_at is null or (resolved_by is not null and nullif(btrim(coalesce(finding, '')), '') is not null))
);
create index if not exists controlled_med_lines_open_idx on public.controlled_med_count_lines (agency_id, site_id)
  where is_discrepancy and resolved_at is null and superseded_at is null;
create index if not exists controlled_med_lines_medication_idx on public.controlled_med_count_lines (medication_id);
create index if not exists controlled_med_lines_individual_idx on public.controlled_med_count_lines (individual_id);
create index if not exists controlled_med_lines_resolved_by_idx on public.controlled_med_count_lines (resolved_by);

drop trigger if exists medications_controlled_guard on public.medications;
create trigger medications_controlled_guard before insert or update on public.medications
for each row execute function private.medications_controlled_guard();

-- Who may see a home's counts: the roles that see medications, in that home.
create or replace function private.can_see_controlled_counts(p_agency_id uuid, p_site_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.can_read_site(p_agency_id, p_site_id)
    and private.role_key_in(p_agency_id, '{administrator,program_manager,house_manager,nurse,dsp,auditor}');
$$;
revoke all on function private.can_see_controlled_counts(uuid, uuid) from public, anon;
grant execute on function private.can_see_controlled_counts(uuid, uuid) to authenticated;

alter table public.controlled_med_counts enable row level security;
alter table public.controlled_med_counts force row level security;
alter table public.controlled_med_count_lines enable row level security;
alter table public.controlled_med_count_lines force row level security;
revoke all on public.controlled_med_counts, public.controlled_med_count_lines from public, anon, authenticated;
grant select on public.controlled_med_counts, public.controlled_med_count_lines to authenticated;

drop policy if exists controlled_med_counts_select on public.controlled_med_counts;
create policy controlled_med_counts_select on public.controlled_med_counts for select to authenticated
using (private.can_read_site(agency_id, site_id) and private.can_see_controlled_counts(agency_id, site_id));
drop policy if exists controlled_med_count_lines_select on public.controlled_med_count_lines;
create policy controlled_med_count_lines_select on public.controlled_med_count_lines for select to authenticated
using (private.can_read_site(agency_id, site_id) and private.can_see_controlled_counts(agency_id, site_id));

-- Family viewers never reach these tables, and nobody writes a new count for a
-- discharged person. The list below is 20261224170000's with one row added.
select private.apply_viewer_guard('public.controlled_med_counts');
select private.apply_viewer_guard('public.controlled_med_count_lines');
create or replace function private.discharge_write_guard_exemptions()
returns table (table_name text, mode text, reason text)
language sql
immutable
as $$
  values
    -- Insert-only guard: no NEW report for a discharged person; a report about
    -- something that happened before the discharge can still be reviewed and
    -- closed.
    ('ger_reports', 'insert_only',
     'Event reports: new reports refused; pre-discharge reports must still be reviewed and closed.'),
    ('controlled_med_count_lines', 'insert_only',
     'Controlled counts: no new count for a discharged person; a difference found before the discharge must still be closed.'),
    -- Lifecycle records written by discharge / re-admit / transfer themselves.
    ('ownership_assignments', 'exempt',
     'T777: who owns the ISP admission and each event report follow-up. Written only by triggers and set_admission_owner (which refuses a discharged person); a discharged person''s open event reports still change hands.'),
    ('individual_discharges', 'exempt',
     'Written only by discharge_individual / readmit_individual (no client write policy); the discharge row is written for a discharged person by design.'),
    ('individual_transfers', 'exempt',
     'Written only by transfer_individual (no client write policy); a discharged person cannot be moved (transfer_person_for_caller refuses).'),
    -- Append-only history written by triggers / RPCs on a guarded parent
    -- table; clients can only select them. The parent''s guard already refuses
    -- the write that would produce a history row.
    ('staff_assignment_history', 'exempt',
     'Archive of removed assignments, written by the staff_assignments delete trigger, including during the discharge itself; no client access.'),
    ('behavior_entry_history', 'exempt', 'Correction history of behavior_entries (guarded); trigger-written, select-only.'),
    ('health_track_entry_history', 'exempt', 'Correction history of health_track_entries (guarded); trigger-written, select-only.'),
    ('med_dose_mark_history', 'exempt', 'Correction history of med_dose_marks (guarded); trigger-written, select-only.'),
    ('menu_entry_history', 'exempt', 'Correction history of menu_entries (guarded); trigger-written, select-only.'),
    ('shift_note_history', 'exempt', 'Correction history of shift_notes (guarded); trigger-written, select-only.'),
    ('consent_packet_audit', 'exempt', 'Audit trail of consent_packets (guarded); RPC-written, select-only.'),
    -- Staff-side and house-side records that name a person but belong to the
    -- staff member, the house or the audit. They must keep working after the
    -- person leaves (end a pattern, waive training, void a purchase, score an
    -- audit item). Batch writers that create them skip discharged people.
    ('hr_staffing_patterns', 'exempt',
     'HR staffing pattern of a staff member; HR must still end or edit a pattern that named a person who has left.'),
    ('training_requirements', 'exempt',
     'Staff training line; must still be waived or completed after the person leaves. Generators skip discharged people.'),
    ('training_checklists', 'exempt',
     'Staff sign-off record for person-specific training; the staff member''s training history, not the person''s chart.'),
    ('house_card_entries', 'exempt',
     'House money ledger (site-scoped); past purchases attributed to the person must still be voided or corrected. The person picker lists active people only.'),
    ('message_threads', 'exempt',
     'Internal messaging; every reply touches the thread row. Readers are already limited by can_read_individual.'),
    ('qa_audit_items', 'exempt',
     'QA audit of the record; auditors read the archive and must still score, dispute and resolve items about a discharged person.')
$$;
revoke all on function private.discharge_write_guard_exemptions() from public, anon;
grant execute on function private.discharge_write_guard_exemptions() to authenticated;
drop trigger if exists zz_discharged_read_only on public.controlled_med_count_lines;
create trigger zz_discharged_read_only before insert on public.controlled_med_count_lines
for each row execute function private.guard_discharged_care_write();

-- 3. The expected figure -----------------------------------------------------

create or replace function private.expected_med_count(p_medication_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  m medications%rowtype;
  base medication_deliveries%rowtype;
  utc_today date := (now() at time zone 'UTC')::date;
  by_time boolean;
begin
  select * into m from medications where id = p_medication_id;
  if m.id is null then return null; end if;
  -- Baseline: the newest count. With none, the medication row's own count;
  -- with neither, the medication was never counted.
  select * into base from medication_deliveries
    where medication_id = m.id
    order by counted_on desc, created_at desc, id desc
    limit 1;

  if base.id is not null and m.kind = 'prn' then
    -- A dose at or before the moment of the count is already out of the
    -- bottle. A back-dated count has no usable moment, so its date is used.
    by_time := base.counted_on >= (base.created_at at time zone 'America/Chicago')::date;
    return trim_scale(greatest(0, round((
      case when not exists (select 1 from prn_dose_logs where medication_id = m.id)
             and m.remaining_pills < base.remaining_pills
           then m.remaining_pills else base.remaining_pills end
      - coalesce((select sum(pills_used) from prn_dose_logs
                   where medication_id = m.id and pills_used > 0
                     and case when by_time then logged_at > base.created_at
                              else logged_on >= base.counted_on and logged_on <= utc_today end), 0)
      - coalesce((select sum(pills_affected) from med_dose_exceptions
                   where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                     and case when by_time then created_at > base.created_at
                              else occurred_on >= base.counted_on and occurred_on <= utc_today end), 0)
    ) * 100) / 100));
  end if;

  if base.id is not null then
    -- Scheduled: one dose's pills for each Given mark whose scheduled moment
    -- is after the count, and Wasted pills recorded after it.
    return trim_scale(greatest(0, round((
      base.remaining_pills
      - (select count(*) from med_dose_marks
          where medication_id = m.id and status = 'given'
            and dose_date <= utc_today
            and (dose_date + dose_time::time) at time zone 'America/Chicago' > base.created_at)
        * (base.pills_per_day / greatest(1, coalesce((select cardinality(dose_times) from med_inventory where medication_id = m.id), 0)))
      - coalesce((select sum(pills_affected) from med_dose_exceptions
                   where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                     and created_at > base.created_at), 0)
    ) * 100) / 100));
  end if;

  if m.last_delivery_on is null then return null; end if;
  if m.kind = 'prn' then
    return trim_scale(greatest(0, round((
      m.remaining_pills
      - coalesce((select sum(pills_used) from prn_dose_logs
                   where medication_id = m.id and pills_used > 0
                     and logged_on >= m.last_delivery_on and logged_on <= utc_today), 0)
      - coalesce((select sum(pills_affected) from med_dose_exceptions
                   where medication_id = m.id and kind = 'wasted' and pills_affected > 0
                     and occurred_on >= m.last_delivery_on and occurred_on <= utc_today), 0)
    ) * 100) / 100));
  end if;
  return trim_scale(greatest(0, round(m.remaining_pills * 100) / 100));
end;
$$;
revoke all on function private.expected_med_count(uuid) from public, anon, authenticated;

-- As in 20261221150000, reading the shared figure.
create or replace function public.record_medication_delivery(p_medication_id uuid, p_remaining numeric, p_daily numeric, p_counted_on date, p_expected numeric default null, p_variance_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m medications%rowtype;
  daily numeric;
  note text := nullif(btrim(coalesce(p_variance_reason, '')), '');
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

  -- The expected count is worked out here from saved records; the caller's
  -- p_expected is only compared with it, never trusted.
  expected := private.expected_med_count(m.id);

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

-- 4. Shift changes -----------------------------------------------------------

create or replace function private.pill_label(p numeric)
returns text language sql immutable as $$
  select case when p = trunc(p) then trunc(p)::bigint::text else rtrim(round(p, 2)::text, '0') end;
$$;
revoke all on function private.pill_label(numeric) from public, anon, authenticated;

-- Every shift change at a home between two moments, from its own shift
-- starts (6 a.m., 2 p.m. and 10 p.m. when it has none). The date is the
-- calendar day of the change. `staffed` is false for a home that is not
-- staffed around the clock when nobody is scheduled in that shift.
create or replace function private.controlled_count_slots(p_site_id uuid, p_from timestamptz, p_to timestamptz)
returns table (count_date date, shift_block text, change_at timestamptz, ends_at timestamptz, staffed boolean)
language sql stable security definer set search_path = public as $$
  with f as (select coalesce((select facts from site_facts where site_id = p_site_id), '{}'::jsonb) as facts),
  starts(block, hhmm) as (
    select v.block, case when f.facts->>v.key ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then f.facts->>v.key else v.fallback end
    from f, (values ('day','dayShiftStart','06:00'), ('evening','eveningShiftStart','14:00'), ('overnight','overnightShiftStart','22:00')) as v(block, key, fallback)
  ),
  changes as (
    select d::date as d, s.block, ((d::date + s.hhmm::time) at time zone 'America/Chicago') as at
    from starts s, generate_series((p_from at time zone 'America/Chicago')::date - 1, (p_to at time zone 'America/Chicago')::date + 2, interval '1 day') d
  ),
  ordered as (select d, block, at, lead(at) over (order by at) as next_at from changes)
  select o.d, o.block, o.at, o.next_at,
    coalesce((select (facts->>'staffed24h')::boolean from f), true) or exists (
      select 1 from hr_shifts h where h.site_id = p_site_id and h.staff_id is not null
        and h.status in ('scheduled', 'published') and h.starts_at < o.next_at and h.ends_at > o.at)
  from ordered o
  where o.at between p_from and p_to and o.next_at is not null
  order by o.at;
$$;
revoke all on function private.controlled_count_slots(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- A count opens an hour before its shift change and closes when the next opens.
create or replace function private.controlled_count_open_slot(p_site_id uuid)
returns table (count_date date, shift_block text, change_at timestamptz, ends_at timestamptz, staffed boolean)
language sql stable security definer set search_path = public as $$
  select * from private.controlled_count_slots(p_site_id, now() - interval '2 days', now() + interval '1 hour')
  order by change_at desc limit 1;
$$;
revoke all on function private.controlled_count_open_slot(uuid) from public, anon, authenticated;

-- What has to be counted: controlled medications of the people living there.
-- A discontinued one stays on the count until none is left in the home.
-- `owed_since`: when it was marked controlled, or when the person came to
-- live in this home if that is later. A home owes nothing from before then.
create or replace function private.controlled_count_medications(p_site_id uuid)
returns table (medication_id uuid, individual_id uuid, individual_name text, name text, strength text, kind text, discontinued boolean, expected numeric, owed_since timestamptz)
language sql stable security definer set search_path = public as $$
  select x.* from (
    select m.id, i.id, i.full_name, m.name, m.strength, m.kind,
      not coalesce(
        (select o.status = 'active' from medication_orders o where o.id = m.source_order_id and o.agency_id = m.agency_id),
        (select bool_or(o.status = 'active') from medication_orders o where o.medication_id = m.id and o.agency_id = m.agency_id),
        true) as discontinued,
      private.expected_med_count(m.id) as expected,
      greatest(m.controlled_since,
        (select max(t.created_at) from individual_transfers t
          where t.agency_id = i.agency_id and t.individual_id = i.id and t.to_site_id = p_site_id),
        (select max(d.created_at) from individual_discharges d
          where d.agency_id = i.agency_id and d.individual_id = i.id and d.kind = 'readmitted' and d.site_id = p_site_id)) as owed_since
    from medications m join individuals i on i.id = m.individual_id and i.agency_id = m.agency_id
    where i.site_id = p_site_id and i.status = 'active' and m.controlled
  ) as x(medication_id, individual_id, individual_name, name, strength, kind, discontinued, expected, owed_since)
  where not x.discontinued or coalesce(x.expected, 0) > 0
  order by x.individual_name, x.name, x.medication_id;
$$;
revoke all on function private.controlled_count_medications(uuid) from public, anon, authenticated;

create or replace function private.controlled_count_line_json(l public.controlled_med_count_lines)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', l.id, 'countId', l.count_id, 'medicationId', l.medication_id, 'individualId', l.individual_id,
    'individualName', l.individual_name, 'medicationName', l.medication_name, 'strength', l.strength,
    'expected', l.expected, 'counted', l.counted, 'isDiscrepancy', l.is_discrepancy, 'explanation', l.explanation,
    'resolvedAt', l.resolved_at, 'resolvedByName', l.resolved_by_name, 'finding', l.finding,
    'countedAt', c.counted_at, 'shiftBlock', c.shift_block, 'countDate', c.count_date,
    'outgoingUserId', c.outgoing_user_id, 'outgoingName', c.outgoing_name,
    'oncomingUserId', c.oncoming_user_id, 'oncomingName', c.oncoming_name)
  from controlled_med_counts c where c.id = l.count_id;
$$;
revoke all on function private.controlled_count_line_json(public.controlled_med_count_lines) from public, anon, authenticated;

create or replace function private.controlled_count_json(p_count public.controlled_med_counts)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p_count.id, 'status', p_count.status, 'countDate', p_count.count_date, 'shiftBlock', p_count.shift_block,
    'changeAt', p_count.change_at, 'countedAt', p_count.counted_at,
    'outgoingUserId', p_count.outgoing_user_id, 'outgoingName', p_count.outgoing_name,
    'oncomingUserId', p_count.oncoming_user_id, 'oncomingName', p_count.oncoming_name, 'oncomingSignedAt', p_count.oncoming_signed_at,
    'lines', coalesce((select jsonb_agg(private.controlled_count_line_json(l) order by l.individual_name, l.medication_name, l.id)
      from controlled_med_count_lines l where l.count_id = p_count.id), '[]'::jsonb));
$$;
revoke all on function private.controlled_count_json(public.controlled_med_counts) from public, anon, authenticated;

-- 5. Reading a home's count --------------------------------------------------
-- The expected figure is not in this payload: the count has to come from the
-- bottle. It is stored on each line when the first person signs, and shown
-- from then on.

create or replace function public.controlled_med_count_status(p_site_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_site sites%rowtype;
  v_slot record;
  v_since timestamptz;
begin
  select * into v_site from sites where id = p_site_id;
  if v_site.id is null or not private.can_see_controlled_counts(v_site.agency_id, v_site.id) then
    raise exception 'Home not found or outside your assigned access.' using errcode = '42501';
  end if;
  select * into v_slot from private.controlled_count_open_slot(p_site_id);
  -- Null when the home has no controlled medications: no count was ever owed.
  select min(owed_since) into v_since from private.controlled_count_medications(p_site_id);

  return jsonb_build_object(
    'siteId', v_site.id,
    'siteName', v_site.name,
    'slot', jsonb_build_object('countDate', v_slot.count_date, 'shiftBlock', v_slot.shift_block,
      'changeAt', v_slot.change_at, 'endsAt', v_slot.ends_at, 'staffed', v_slot.staffed),
    'medications', coalesce((select jsonb_agg(jsonb_build_object(
        'medicationId', m.medication_id, 'individualId', m.individual_id, 'individualName', m.individual_name,
        'name', m.name, 'strength', m.strength, 'kind', m.kind, 'discontinued', m.discontinued)
        order by m.individual_name, m.name, m.medication_id)
      from private.controlled_count_medications(p_site_id) m), '[]'::jsonb),
    'count', (select private.controlled_count_json(c) from controlled_med_counts c
      where c.site_id = p_site_id and c.count_date = v_slot.count_date and c.shift_block = v_slot.shift_block and c.status <> 'replaced'),
    'openDiscrepancies', coalesce((select jsonb_agg(private.controlled_count_line_json(l) order by l.individual_name, l.medication_name, l.id)
      from controlled_med_count_lines l
      where l.agency_id = v_site.agency_id and l.site_id = p_site_id
        and l.is_discrepancy and l.resolved_at is null and l.superseded_at is null), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(jsonb_build_object('countDate', s.count_date, 'shiftBlock', s.shift_block, 'changeAt', s.change_at,
          'oneSignature', exists (select 1 from controlled_med_counts c where c.site_id = p_site_id and c.count_date = s.count_date
            and c.shift_block = s.shift_block and c.status = 'awaiting_second')) order by s.change_at desc)
      from private.controlled_count_slots(p_site_id, greatest(v_since, now() - interval '7 days'), v_slot.change_at - interval '1 second') s
      -- greatest() skips a null, so without this check a home with nothing to
      -- count would be owed the whole week.
      where v_since is not null and s.staffed and not exists (select 1 from controlled_med_counts c where c.site_id = p_site_id
        and c.count_date = s.count_date and c.shift_block = s.shift_block and c.status = 'complete')), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(private.controlled_count_json(c) order by c.counted_at desc)
      from controlled_med_counts c where c.site_id = p_site_id and c.status = 'complete' and c.change_at > now() - interval '14 days'), '[]'::jsonb));
end;
$$;
revoke all on function public.controlled_med_count_status(uuid) from public, anon;
grant execute on function public.controlled_med_count_status(uuid) to authenticated;

-- 6. Signing -----------------------------------------------------------------

-- The caller may sign for this home, and entered their password in the last
-- five minutes (the window apply-signature uses). Returns their name.
create or replace function private.controlled_count_signer(p_agency_id uuid, p_site_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if p_agency_id is null or not private.can_read_site(p_agency_id, p_site_id)
     or not private.role_key_in(p_agency_id, '{administrator,program_manager,house_manager,nurse,dsp}') then
    raise exception 'You cannot sign the controlled count for this home.' using errcode = '42501';
  end if;
  if not exists (select 1 from signature_reauth r where r.user_id = auth.uid()
      and r.reauth_at > now() - interval '5 minutes') then
    raise exception 'Enter your password to sign this count.' using errcode = 'P0001', hint = 'reauth_required';
  end if;
  select nullif(btrim(full_name), '') into v_name from profiles where id = auth.uid();
  return coalesce(v_name, 'Staff member');
end;
$$;
revoke all on function private.controlled_count_signer(uuid, uuid) from public, anon, authenticated;

create or replace function private.controlled_count_log_signature(p_count_id uuid, p_agency_id uuid, p_field text)
returns void language sql security definer set search_path = public as $$
  insert into signature_audit_log (user_id, agency_id, action, document_type, document_id, field_name)
  values (auth.uid(), p_agency_id, 'sign_applied', 'controlled_med_count', p_count_id::text, p_field);
$$;
revoke all on function private.controlled_count_log_signature(uuid, uuid, text) from public, anon, authenticated;

-- The home's house managers and nurses, and the program managers. If that is
-- nobody but the caller, the administrators.
create or replace function private.controlled_count_audience(p_agency_id uuid, p_site_id uuid)
returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  with today as (select (now() at time zone 'America/Chicago')::date as d),
  live as (
    select m.* from memberships m, today
    where m.agency_id = p_agency_id and (m.expires_on is null or m.expires_on >= today.d) and m.user_id is distinct from auth.uid()
  ),
  home as (
    select l.user_id from live l, today
    where l.role_key = 'program_manager'
      or (l.role_key in ('house_manager', 'nurse') and (l.site_id = p_site_id or exists (
        select 1 from staff_assignments a where a.agency_id = p_agency_id and a.user_id = l.user_id
          and a.site_id = p_site_id and a.individual_id is null
          and a.starts_on <= today.d and (a.ends_on is null or a.ends_on >= today.d))))
  )
  select distinct h.user_id from home h
  union
  select distinct l.user_id from live l where l.role_key = 'administrator' and not exists (select 1 from home);
$$;
revoke all on function private.controlled_count_audience(uuid, uuid) from public, anon, authenticated;

create or replace function public.submit_controlled_med_count(p_site_id uuid, p_count_date date, p_shift_block text, p_lines jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site sites%rowtype;
  v_name text;
  v_slot record;
  v_old controlled_med_counts%rowtype;
  v_id uuid;
  v_med record;
  v_line jsonb;
  v_counted numeric;
  v_note text;
  v_off integer := 0;
  v_total integer := 0;
  v_unexplained text;
  v_unexplained_ids jsonb;
begin
  select * into v_site from sites where id = p_site_id;
  v_name := private.controlled_count_signer(v_site.agency_id, v_site.id);
  -- One count at a time per home, and no dose or delivery lands mid-count.
  perform pg_advisory_xact_lock(hashtextextended('controlled_count:' || p_site_id::text, 0));
  perform 1 from medications m join individuals i on i.id = m.individual_id
    where i.site_id = p_site_id and m.controlled order by m.id for update of m;

  select * into v_slot from private.controlled_count_open_slot(p_site_id);
  if p_count_date is distinct from v_slot.count_date or p_shift_block is distinct from v_slot.shift_block then
    raise exception 'This shift''s count has closed. Reload to see the count that is due now.' using errcode = 'P0001';
  end if;
  select * into v_old from controlled_med_counts
    where site_id = p_site_id and count_date = p_count_date and shift_block = p_shift_block and status <> 'replaced';
  if v_old.status = 'complete' then
    raise exception 'This shift''s count is already signed by two people.' using errcode = 'P0001';
  end if;

  select count(*) into v_total from private.controlled_count_medications(p_site_id);
  if v_total = 0 then
    raise exception 'This home has no controlled medications to count.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) <> v_total or exists (
    select 1 from private.controlled_count_medications(p_site_id) m
    where (select count(*) from jsonb_array_elements(p_lines) l where l->>'medicationId' = m.medication_id::text) <> 1
  ) then
    raise exception 'Count every controlled medication on the list before signing.' using errcode = 'P0001';
  end if;

  for v_med in select * from private.controlled_count_medications(p_site_id) loop
    select l into v_line from jsonb_array_elements(p_lines) l where l->>'medicationId' = v_med.medication_id::text;
    v_counted := case when jsonb_typeof(v_line->'counted') = 'number' then (v_line->>'counted')::numeric end;
    if v_counted is null or v_counted < 0 or v_counted > 100000 then
      raise exception 'Enter a valid count for %.', v_med.name using errcode = 'P0001';
    end if;
  end loop;
  -- Every difference with no explanation, named together. The refusal does
  -- not say what was expected, so the recount comes from the bottle too.
  select string_agg(m.name, ', ' order by m.individual_name, m.name, m.medication_id),
         jsonb_agg(m.medication_id order by m.individual_name, m.name, m.medication_id)
    into v_unexplained, v_unexplained_ids
  from private.controlled_count_medications(p_site_id) m
  join jsonb_array_elements(p_lines) l on l->>'medicationId' = m.medication_id::text
  where round(m.expected * 100) <> round((l->>'counted')::numeric * 100)
    and nullif(btrim(coalesce(l->>'explanation', '')), '') is null;
  if v_unexplained is not null then
    raise exception 'The count does not match the records: %. Count again. If it is still off, write what you know.', v_unexplained
      using errcode = 'P0001', hint = 'explanation_required', detail = v_unexplained_ids::text;
  end if;

  if v_old.id is not null then
    update controlled_med_counts set status = 'replaced', replaced_at = now() where id = v_old.id;
    insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (v_site.agency_id, auth.uid(), 'controlled_count.replaced', 'controlled_med_count', v_old.id,
      v_name || ' recounted at ' || v_site.name || ' before the second signature. The first count is kept.');
  end if;
  insert into controlled_med_counts (agency_id, site_id, count_date, shift_block, change_at, outgoing_user_id, outgoing_name)
  values (v_site.agency_id, p_site_id, v_slot.count_date, v_slot.shift_block, v_slot.change_at, auth.uid(), v_name)
  returning id into v_id;

  for v_med in select * from private.controlled_count_medications(p_site_id) loop
    select l into v_line from jsonb_array_elements(p_lines) l where l->>'medicationId' = v_med.medication_id::text;
    v_counted := (v_line->>'counted')::numeric;
    v_note := nullif(btrim(coalesce(v_line->>'explanation', '')), '');
    if v_med.expected is not null and round(v_med.expected * 100) <> round(v_counted * 100) then
      v_off := v_off + 1;
      -- An unfinished count never moved the expected figure, so this is the
      -- same difference seen again: the newer line carries the flag.
      update controlled_med_count_lines l set superseded_at = now()
      from controlled_med_counts c
      where c.id = l.count_id and c.status <> 'complete' and l.count_id <> v_id and l.medication_id = v_med.medication_id
        and l.is_discrepancy and l.resolved_at is null and l.superseded_at is null;
    else
      v_note := null;
    end if;
    insert into controlled_med_count_lines (agency_id, count_id, site_id, individual_id, medication_id, individual_name, medication_name, strength, expected, counted, explanation)
    values (v_site.agency_id, v_id, p_site_id, v_med.individual_id, v_med.medication_id, v_med.individual_name, v_med.name, v_med.strength, v_med.expected, v_counted, v_note);

    if v_note is not null then
      insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
      values (v_site.agency_id, auth.uid(), 'controlled_count.discrepancy', 'medication', v_med.medication_id,
        format('%s at %s: %s expected, %s counted. %s wrote: %s', v_med.name, v_site.name,
          private.pill_label(v_med.expected), private.pill_label(v_counted), v_name, v_note));
      insert into notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
      select v_site.agency_id, a.user_id, 'med.count_discrepancy', 'Controlled count is off',
        format('%s: %s, %s. %s expected, %s counted. %s wrote: %s', v_site.name, v_med.individual_name,
          btrim(v_med.name || ' ' || v_med.strength), private.pill_label(v_med.expected), private.pill_label(v_counted), v_name, v_note),
        '/controlled-counts/' || p_site_id, 'medication', v_med.medication_id::text,
        'med.count_discrepancy:' || v_id || ':' || v_med.medication_id || ':' || a.user_id
      from private.controlled_count_audience(v_site.agency_id, p_site_id) a
      on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end loop;

  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_site.agency_id, auth.uid(), 'controlled_count.signed', 'controlled_med_count', v_id,
    format('%s signed the %s controlled count at %s: %s counted, %s off. Waiting for a second signature.',
      v_name, p_shift_block, v_site.name, v_total, v_off));
  perform private.controlled_count_log_signature(v_id, v_site.agency_id, 'outgoing');
  return v_id;
end;
$$;
revoke all on function public.submit_controlled_med_count(uuid, date, text, jsonb) from public, anon;
grant execute on function public.submit_controlled_med_count(uuid, date, text, jsonb) to authenticated;

create or replace function public.sign_controlled_med_count(p_count_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c controlled_med_counts%rowtype;
  v_name text;
  v_slot record;
  l record;
begin
  select * into c from controlled_med_counts where id = p_count_id;
  v_name := private.controlled_count_signer(c.agency_id, c.site_id);
  perform pg_advisory_xact_lock(hashtextextended('controlled_count:' || c.site_id::text, 0));
  select * into c from controlled_med_counts where id = p_count_id for update;
  if c.status = 'complete' then
    raise exception 'This shift''s count is already signed by two people.' using errcode = 'P0001';
  end if;
  if c.status = 'replaced' then
    raise exception 'This count was replaced by a recount. Reload to sign the new one.' using errcode = 'P0001';
  end if;
  if c.outgoing_user_id = auth.uid() then
    raise exception 'A second person has to sign. You already signed this count.' using errcode = 'P0001';
  end if;
  select * into v_slot from private.controlled_count_open_slot(c.site_id);
  if c.count_date <> v_slot.count_date or c.shift_block <> v_slot.shift_block then
    raise exception 'This shift''s count has closed. Reload to see the count that is due now.' using errcode = 'P0001';
  end if;

  update controlled_med_counts set status = 'complete', oncoming_user_id = auth.uid(), oncoming_name = v_name, oncoming_signed_at = now()
  where id = c.id;

  -- What was in the bottle is the next shift's starting point. A matching
  -- count changes nothing, so it stays out of supply history. A delivery
  -- counted after this one already has the newer figure.
  for l in
    select x.*, m.kind, m.pills_per_day from controlled_med_count_lines x join medications m on m.id = x.medication_id
    where x.count_id = c.id
      and (x.is_discrepancy or x.expected is null or not exists (select 1 from medication_deliveries d where d.medication_id = x.medication_id))
      and not exists (select 1 from medication_deliveries d where d.medication_id = x.medication_id and d.created_at > c.counted_at)
  loop
    insert into medication_deliveries (agency_id, medication_id, counted_on, remaining_pills, pills_per_day, recorded_by, expected_pills, variance_reason, created_at)
    values (c.agency_id, l.medication_id, (c.counted_at at time zone 'UTC')::date, l.counted, case when l.kind = 'prn' then 0 else l.pills_per_day end,
      c.outgoing_user_id, l.expected, l.explanation, c.counted_at);
    -- Doses logged between the two signatures come off this figure too.
    update medications set remaining_pills = l.counted, last_delivery_on = (c.counted_at at time zone 'UTC')::date, last_countdown_on = (c.counted_at at time zone 'UTC')::date
    where id = l.medication_id;
    if l.kind = 'prn' then
      update medications set remaining_pills = private.expected_med_count(l.medication_id) where id = l.medication_id;
    end if;
  end loop;

  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  select c.agency_id, auth.uid(), 'controlled_count.second_signed', 'controlled_med_count', c.id,
    format('%s gave the second signature on the %s controlled count at %s, counted by %s.', v_name, c.shift_block, s.name, c.outgoing_name)
  from sites s where s.id = c.site_id;
  perform private.controlled_count_log_signature(c.id, c.agency_id, 'oncoming');
end;
$$;
revoke all on function public.sign_controlled_med_count(uuid) from public, anon;
grant execute on function public.sign_controlled_med_count(uuid) to authenticated;

-- 7. Closing a discrepancy ---------------------------------------------------

create or replace function public.resolve_controlled_med_discrepancy(p_line_id uuid, p_finding text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  l controlled_med_count_lines%rowtype;
  c controlled_med_counts%rowtype;
  v_finding text := nullif(btrim(coalesce(p_finding, '')), '');
  v_name text;
begin
  select * into l from controlled_med_count_lines where id = p_line_id for update;
  if l.id is null or not private.can_read_site(l.agency_id, l.site_id)
     or not private.role_key_in(l.agency_id, '{administrator,program_manager,house_manager,nurse}') then
    raise exception 'A house manager, RN, program manager or administrator closes a count discrepancy.' using errcode = '42501';
  end if;
  select * into c from controlled_med_counts where id = l.count_id;
  if auth.uid() in (c.outgoing_user_id, c.oncoming_user_id) then
    raise exception 'You signed this count, so someone else has to close it.' using errcode = 'P0001';
  end if;
  if not l.is_discrepancy or l.resolved_at is not null or l.superseded_at is not null then
    raise exception 'This discrepancy is already closed.' using errcode = 'P0001';
  end if;
  if v_finding is null then
    raise exception 'Write what you found.' using errcode = 'P0001';
  end if;
  select coalesce(nullif(btrim(full_name), ''), 'Staff member') into v_name from profiles where id = auth.uid();
  update controlled_med_count_lines set resolved_at = now(), resolved_by = auth.uid(), resolved_by_name = v_name, finding = v_finding where id = l.id;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (l.agency_id, auth.uid(), 'controlled_count.discrepancy_closed', 'medication', l.medication_id,
    format('%s closed the count discrepancy for %s (%s expected, %s counted). Finding: %s', v_name, l.medication_name,
      private.pill_label(l.expected), private.pill_label(l.counted), v_finding));
end;
$$;
revoke all on function public.resolve_controlled_med_discrepancy(uuid, text) from public, anon;
grant execute on function public.resolve_controlled_med_discrepancy(uuid, text) to authenticated;

create or replace function public.set_medication_controlled(p_medication_id uuid, p_controlled boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m medications%rowtype;
begin
  select * into m from medications where id = p_medication_id for update;
  if m.id is null or p_controlled is null or not private.can_read_individual(m.agency_id, m.individual_id) then
    raise exception 'Medication not found.' using errcode = '42501';
  end if;
  -- The guard on medications checks the role and writes the activity entry.
  perform set_config('complyra.controlled_reason', coalesce(p_reason, ''), true);
  update medications set controlled = p_controlled where id = m.id;
  perform set_config('complyra.controlled_reason', '', true);
end;
$$;
revoke all on function public.set_medication_controlled(uuid, boolean, text) from public, anon;
grant execute on function public.set_medication_controlled(uuid, boolean, text) to authenticated;

commit;
