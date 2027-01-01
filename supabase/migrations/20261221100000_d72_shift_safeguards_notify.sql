-- D72 + Dimension 2 scheduling safeguards (sim 2026-12-21: T585, T588,
-- T602, T603, T604). The client rules live in src/data/shiftSafeguards.ts;
-- this file is their server half, so a write that skips the screen is held
-- to the same rules.
--
--  1. Overlap guard (T585): one person is never on two overlapping
--     non-cancelled shifts (drafts included, any house) unless the
--     scheduler recorded a reason (hr_shifts.overlap_reason). The reason
--     covers the overlap it was written for: a new time, house or person
--     clears a carried-over reason (overlap_reason_at marks a fresh one).
--     A per-person advisory lock serialises the check, so two concurrent
--     overlapping writes for one person cannot both pass.
--  2. Acknowledgement (T604): the staff member taps "Got it"
--     (acknowledge_shift); any change of time, house or person clears it.
--  3. Instant notices (T602): the assigned staff member is notified the
--     moment a shift is published to them, changed, taken off them or
--     cancelled, with a deep link to that shift (/hub/schedule#shift-<id>).
--  4. Reminders (T603): every 15 minutes, pg_cron queues the day-before,
--     morning-of (shifts starting 10:00 AM or later) and 1-hour-before
--     reminders, and tells the house's schedulers when a shift starting in
--     the next 24 hours is still a draft. Deduped per shift, kind and start.
--  5. Audit (T588): cancelling or deleting a shift, and saving an overlap
--     with a reason, write audit_events.
--  6. House names (T604): shift_site_names returns the house name for the
--     caller's own shifts even at a house the caller cannot otherwise read.
--  7. Swap approval (T585/D72): approve_shift_swap moves both shifts and
--     marks the swap approved in ONE transaction under the caller's RLS —
--     all of it lands or none of it does — and each person gets a single
--     "swap approved" notice.
--
-- Times are said on the agency clock (America/Chicago), as the schedule is.

begin;

alter table public.hr_shifts
  add column if not exists acknowledged_at timestamptz,
  add column if not exists overlap_reason text,
  add column if not exists overlap_reason_at timestamptz;

create index if not exists hr_shifts_agency_staff_starts_idx
  on public.hr_shifts (agency_id, staff_id, starts_at);

-- "Tue, Dec 22, 7:00 AM to 3:00 PM" on the agency clock.
create or replace function private.shift_when(p_starts timestamptz, p_ends timestamptz)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select to_char(p_starts at time zone 'America/Chicago', 'Dy, Mon FMDD, FMHH12:MI AM')
      || ' to ' || to_char(p_ends at time zone 'America/Chicago', 'FMHH12:MI AM');
$$;

create or replace function private.shift_site_label(p_site_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select ' at ' || s.name from public.sites s where s.id = p_site_id), '');
$$;

revoke all on function private.shift_site_label(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1 + 2. Guard: overlap refusal, acknowledgement integrity.
-- ---------------------------------------------------------------------------

create or replace function private.hr_shift_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_moved boolean := false;
  v_relocated boolean := false;
  v_fresh_reason boolean := false;
  v_clash record;
begin
  if tg_op = 'INSERT' then
    new.acknowledged_at := null;
    v_moved := true;
    v_fresh_reason := true;
  else
    -- Only acknowledge_shift may set the acknowledgement.
    if new.acknowledged_at is distinct from old.acknowledged_at
       and coalesce(current_setting('complyrer.shift_ack', true), '') <> 'on' then
      new.acknowledged_at := old.acknowledged_at;
    end if;
    v_moved := new.staff_id is distinct from old.staff_id
      or new.starts_at <> old.starts_at
      or new.ends_at <> old.ends_at
      or new.site_id is distinct from old.site_id
      or (old.status = 'cancelled' and new.status <> 'cancelled')
      or (old.status = 'scheduled' and new.status = 'published');
    v_relocated := new.staff_id is distinct from old.staff_id
      or new.starts_at <> old.starts_at
      or new.ends_at <> old.ends_at
      or new.site_id is distinct from old.site_id;
    -- A new time, house or person needs a fresh "Got it".
    if v_relocated then
      new.acknowledged_at := null;
    end if;
    -- A reason justifies the overlap it was written for. A write that
    -- moves the shift keeps a reason only if it carries a fresh one: new
    -- words, or the same words with a new overlap_reason_at stamp.
    v_fresh_reason := new.overlap_reason is distinct from old.overlap_reason
      or new.overlap_reason_at is distinct from old.overlap_reason_at;
    if v_relocated and not v_fresh_reason then
      new.overlap_reason := null;
    end if;
  end if;

  new.overlap_reason := nullif(btrim(coalesce(new.overlap_reason, '')), '');
  -- The server stamps when a reason was given; the client's value only
  -- signals "this one is new".
  if new.overlap_reason is null then
    new.overlap_reason_at := null;
  elsif v_fresh_reason then
    new.overlap_reason_at := clock_timestamp();
  end if;

  if v_moved and new.status <> 'cancelled' and new.staff_id is not null and new.overlap_reason is null then
    -- Serialise every check for this person: a concurrent overlapping
    -- write waits here, then its check sees the first one's row.
    perform pg_advisory_xact_lock(
      hashtextextended('hr_shift_guard:' || new.agency_id::text || ':' || new.staff_id::text, 0)
    );
    select s.starts_at, s.ends_at into v_clash
    from public.hr_shifts s
    where s.agency_id = new.agency_id
      and s.staff_id = new.staff_id
      and s.id <> new.id
      and s.status <> 'cancelled'
      and s.starts_at < new.ends_at
      and s.ends_at > new.starts_at
    order by s.starts_at
    limit 1;
    if found then
      raise exception 'This person already has an overlapping shift (%). One person cannot work two shifts at once: change the time or the person, or record the reason for the overlap.',
        private.shift_when(v_clash.starts_at, v_clash.ends_at)
        using errcode = '23P01';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_guard() from public, anon, authenticated;

drop trigger if exists hr_shifts_guard on public.hr_shifts;
create trigger hr_shifts_guard
before insert or update on public.hr_shifts
for each row execute function private.hr_shift_guard();

-- The staff member confirms they have seen this version of their shift.
create or replace function public.acknowledge_shift(p_shift_id uuid)
returns setof public.hr_shifts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_found boolean;
begin
  perform set_config('complyrer.shift_ack', 'on', true);
  return query
    update public.hr_shifts
       set acknowledged_at = coalesce(acknowledged_at, now())
     where id = p_shift_id
       and staff_id = auth.uid()
       and status = 'published'
    returning *;
  -- Read FOUND before PERFORM resets it.
  v_found := found;
  perform set_config('complyrer.shift_ack', 'off', true);
  if not v_found then
    raise exception 'Only the person on this published shift can confirm it.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.acknowledge_shift(uuid) from public, anon;
grant execute on function public.acknowledge_shift(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Instant notices to the staff member.
-- ---------------------------------------------------------------------------

create or replace function private.notify_shift_staff(
  p_shift public.hr_shifts, p_staff_id uuid, p_type text, p_title text, p_body text
) returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (
    p_shift.agency_id, p_staff_id, p_type, p_title, p_body,
    '/hub/schedule#shift-' || p_shift.id, 'hr_shift', p_shift.id::text,
    p_type || ':' || p_shift.id || ':' || p_staff_id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint
  )
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
$$;

revoke all on function private.notify_shift_staff(public.hr_shifts, uuid, text, text, text) from public, anon, authenticated;

create or replace function private.hr_shift_notify()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old_visible boolean := false;
  v_new_visible boolean := false;
begin
  -- approve_shift_swap moves both shifts in one transaction and sends each
  -- person one "swap approved" notice (hr_shift_swaps_notify), so the
  -- per-row cancel + schedule pair is not sent for its writes.
  if tg_op = 'UPDATE' and coalesce(current_setting('complyrer.shift_swap', true), '') <> '' then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    v_old_visible := old.status = 'published' and old.staff_id is not null;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new_visible := new.status = 'published' and new.staff_id is not null;
  end if;

  -- The person it was published to loses it: cancelled for them.
  if v_old_visible and (not v_new_visible or new.staff_id is distinct from old.staff_id) then
    perform private.notify_shift_staff(
      old, old.staff_id, 'hr.shift_cancelled', 'Your shift was cancelled',
      private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id)
        || ' is no longer on your schedule. You do not work it.'
    );
  end if;

  if v_new_visible and (not v_old_visible or new.staff_id is distinct from old.staff_id) then
    perform private.notify_shift_staff(
      new, new.staff_id, 'hr.shift_scheduled', 'You are scheduled',
      private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || '. Open it to see the details and tap Got it.'
    );
  elsif v_new_visible and v_old_visible
        and (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at
             or new.site_id is distinct from old.site_id) then
    perform private.notify_shift_staff(
      new, new.staff_id, 'hr.shift_changed', 'Your shift changed',
      'Now ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)
        || '. It was ' || private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id)
        || '. Open it and tap Got it.'
    );
  end if;

  return coalesce(new, old);
end;
$$;

revoke all on function private.hr_shift_notify() from public, anon, authenticated;

drop trigger if exists hr_shifts_notify on public.hr_shifts;
create trigger hr_shifts_notify
after insert or update or delete on public.hr_shifts
for each row execute function private.hr_shift_notify();

-- ---------------------------------------------------------------------------
-- 5. Audit: cancel, delete, overlap override.
-- ---------------------------------------------------------------------------

create or replace function private.hr_shift_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      old.agency_id, auth.uid(), 'shift.deleted', 'hr_shift', old.id,
      'Shift deleted: ' || private.shift_when(old.starts_at, old.ends_at) || private.shift_site_label(old.site_id),
      jsonb_build_object('staff_id', old.staff_id, 'site_id', old.site_id, 'status', old.status,
                         'starts_at', old.starts_at, 'ends_at', old.ends_at, 'title', old.title)
    );
    return old;
  end if;
  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.cancelled', 'hr_shift', new.id,
      'Shift cancelled: ' || private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id),
      jsonb_build_object('staff_id', old.staff_id, 'site_id', new.site_id, 'previous_status', old.status,
                         'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  end if;
  if new.overlap_reason is not null
     and (tg_op = 'INSERT'
          or new.overlap_reason is distinct from old.overlap_reason
          or new.overlap_reason_at is distinct from old.overlap_reason_at) then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (
      new.agency_id, auth.uid(), 'shift.overlap_override', 'hr_shift', new.id,
      'Overlapping shift saved with a reason: ' || new.overlap_reason,
      jsonb_build_object('staff_id', new.staff_id, 'site_id', new.site_id,
                         'starts_at', new.starts_at, 'ends_at', new.ends_at)
    );
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_audit() from public, anon, authenticated;

drop trigger if exists hr_shifts_audit on public.hr_shifts;
create trigger hr_shifts_audit
after insert or update or delete on public.hr_shifts
for each row execute function private.hr_shift_audit();

-- ---------------------------------------------------------------------------
-- 6. House names for the caller's own shifts.
-- ---------------------------------------------------------------------------

create or replace function public.shift_site_names(p_site_ids uuid[])
returns table (site_id uuid, site_name text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.id, s.name
  from public.sites s
  where s.id = any(p_site_ids)
    and exists (
      select 1 from public.memberships m
      where m.agency_id = s.agency_id and m.user_id = auth.uid()
    )
    and (
      (select private.can_read_site(s.agency_id, s.id))
      or exists (
        select 1 from public.hr_shifts h
        where h.site_id = s.id and h.staff_id = auth.uid() and h.status <> 'cancelled'
      )
    );
$$;

revoke all on function public.shift_site_names(uuid[]) from public, anon;
grant execute on function public.shift_site_names(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Swap approval: one transaction, one notice per person.
-- ---------------------------------------------------------------------------

-- SECURITY INVOKER: the caller's own row-level security decides what it may
-- change (hr_shift_swaps_decide, hr_shifts_write), exactly as the separate
-- client writes did. Any failure raises, which rolls back every write.
create or replace function public.approve_shift_swap(p_swap_id uuid, p_note text default null)
returns setof public.hr_shift_swaps
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_swap public.hr_shift_swaps;
  v_rows integer;
begin
  -- FOR UPDATE passes only if the caller may decide this swap (the UPDATE
  -- policy), and holds it so two approvals cannot race.
  select * into v_swap from public.hr_shift_swaps where id = p_swap_id for update;
  if not found then
    raise exception 'This shift swap was not found, or you cannot decide it.' using errcode = '42501';
  end if;
  if v_swap.status <> 'pending' then
    raise exception 'This shift swap has already been decided.' using errcode = '55000';
  end if;
  if v_swap.target_staff_id is null then
    raise exception 'This swap has no one to assign the shift to.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.hr_shifts s
    where s.id = v_swap.offered_shift_id and s.staff_id = v_swap.requester_id and s.status <> 'cancelled'
  ) then
    raise exception 'This swap is out of date: the offered shift is no longer on the requester''s schedule.' using errcode = '55000';
  end if;
  if v_swap.requested_shift_id is not null and not exists (
    select 1 from public.hr_shifts s
    where s.id = v_swap.requested_shift_id and s.staff_id = v_swap.target_staff_id and s.status <> 'cancelled'
  ) then
    raise exception 'This swap is out of date: the requested shift is no longer on the other person''s schedule.' using errcode = '55000';
  end if;

  perform set_config('complyrer.shift_swap', p_swap_id::text, true);

  if v_swap.requested_shift_id is not null then
    -- Two people trading same-time shifts would briefly hold both (an
    -- overlap the guard refuses), so the offered shift is released first.
    -- Inside this transaction nobody ever sees it unassigned.
    update public.hr_shifts set staff_id = null
     where id = v_swap.offered_shift_id and agency_id = v_swap.agency_id;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'You cannot change the offered shift.' using errcode = '42501';
    end if;
    update public.hr_shifts set staff_id = v_swap.requester_id
     where id = v_swap.requested_shift_id and agency_id = v_swap.agency_id;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'You cannot change the requested shift.' using errcode = '42501';
    end if;
  end if;
  update public.hr_shifts set staff_id = v_swap.target_staff_id
   where id = v_swap.offered_shift_id and agency_id = v_swap.agency_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'You cannot change the offered shift.' using errcode = '42501';
  end if;

  return query
    update public.hr_shift_swaps
       set status = 'approved',
           decided_by = auth.uid(),
           decided_at = now(),
           decision_note = nullif(btrim(coalesce(p_note, '')), ''),
           updated_at = now()
     where id = p_swap_id
    returning *;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'You cannot decide this shift swap.' using errcode = '42501';
  end if;
  perform set_config('complyrer.shift_swap', '', true);
end;
$$;

revoke all on function public.approve_shift_swap(uuid, text) from public, anon;
grant execute on function public.approve_shift_swap(uuid, text) to authenticated;

-- One notice per person when approve_shift_swap approves a swap. A swap
-- approved any other way keeps the per-row shift notices instead.
create or replace function private.hr_shift_swap_notify()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_offered public.hr_shifts;
  v_requested public.hr_shifts;
  v_offered_when text;
  v_requested_when text;
begin
  if new.status <> 'approved' or old.status = 'approved'
     or coalesce(current_setting('complyrer.shift_swap', true), '') <> new.id::text then
    return new;
  end if;
  select * into v_offered from public.hr_shifts where id = new.offered_shift_id;
  v_offered_when := private.shift_when(v_offered.starts_at, v_offered.ends_at) || private.shift_site_label(v_offered.site_id);
  if new.requested_shift_id is not null then
    select * into v_requested from public.hr_shifts where id = new.requested_shift_id;
    v_requested_when := private.shift_when(v_requested.starts_at, v_requested.ends_at) || private.shift_site_label(v_requested.site_id);
  end if;

  -- The person who took the offered shift.
  if v_offered.status = 'published' and new.target_staff_id is not null then
    perform private.notify_shift_staff(
      v_offered, new.target_staff_id, 'hr.shift_changed', 'Your shift swap was approved',
      'You now work ' || v_offered_when
        || coalesce(' instead of ' || v_requested_when, '')
        || '. Open it and tap Got it.'
    );
  end if;

  -- The person who asked for the swap.
  if v_requested.id is not null then
    if v_requested.status = 'published' then
      perform private.notify_shift_staff(
        v_requested, new.requester_id, 'hr.shift_changed', 'Your shift swap was approved',
        'You now work ' || v_requested_when || ' instead of ' || v_offered_when || '. Open it and tap Got it.'
      );
    end if;
  elsif v_offered.status = 'published' then
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (
      new.agency_id, new.requester_id, 'hr.shift_changed', 'Your shift swap was approved',
      'You no longer work ' || v_offered_when || '. Someone else works it now.',
      '/hub/schedule', 'hr_shift', v_offered.id::text,
      'hr.shift_swapped:' || new.id || ':' || new.requester_id
    )
    on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.hr_shift_swap_notify() from public, anon, authenticated;

drop trigger if exists hr_shift_swaps_notify on public.hr_shift_swaps;
create trigger hr_shift_swaps_notify
after update on public.hr_shift_swaps
for each row execute function private.hr_shift_swap_notify();

-- ---------------------------------------------------------------------------
-- 4. Reminders (pg_cron, every 15 minutes).
-- ---------------------------------------------------------------------------

create or replace function private.sweep_shift_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total integer := 0;
  v_rows integer;
begin
  -- Day before: from 24 h until 3 h before the start.
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select h.agency_id, h.staff_id, 'hr.shift_reminder', 'You work tomorrow',
         private.shift_when(h.starts_at, h.ends_at) || private.shift_site_label(h.site_id) || '.',
         '/hub/schedule#shift-' || h.id, 'hr_shift', h.id::text,
         'shift_reminder:' || h.id || ':day_before:' || extract(epoch from h.starts_at)::bigint || ':' || h.staff_id
  from public.hr_shifts h
  join public.agencies a on a.id = h.agency_id and a.status = 'active'
  where h.status = 'published' and h.staff_id is not null
    and p_now >= h.starts_at - interval '24 hours'
    and p_now < h.starts_at - interval '3 hours'
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  v_total := v_total + v_rows;

  -- Morning of: from 7:00 AM on the start day, for shifts starting 10:00 AM
  -- or later, until 1 h before the start.
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select h.agency_id, h.staff_id, 'hr.shift_reminder', 'You work today',
         to_char(h.starts_at at time zone 'America/Chicago', 'FMHH12:MI AM') || ' to '
           || to_char(h.ends_at at time zone 'America/Chicago', 'FMHH12:MI AM')
           || private.shift_site_label(h.site_id) || '.',
         '/hub/schedule#shift-' || h.id, 'hr_shift', h.id::text,
         'shift_reminder:' || h.id || ':morning_of:' || extract(epoch from h.starts_at)::bigint || ':' || h.staff_id
  from public.hr_shifts h
  join public.agencies a on a.id = h.agency_id and a.status = 'active'
  where h.status = 'published' and h.staff_id is not null
    and (h.starts_at at time zone 'America/Chicago')::date = (p_now at time zone 'America/Chicago')::date
    and extract(hour from h.starts_at at time zone 'America/Chicago') >= 10
    and extract(hour from p_now at time zone 'America/Chicago') >= 7
    and p_now < h.starts_at - interval '1 hour'
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  v_total := v_total + v_rows;

  -- One hour before, until the start.
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select h.agency_id, h.staff_id, 'hr.shift_reminder', 'Your shift starts in 1 hour',
         to_char(h.starts_at at time zone 'America/Chicago', 'FMHH12:MI AM') || ' to '
           || to_char(h.ends_at at time zone 'America/Chicago', 'FMHH12:MI AM')
           || private.shift_site_label(h.site_id) || '. Clock in when you arrive.',
         '/hub/schedule#shift-' || h.id, 'hr_shift', h.id::text,
         'shift_reminder:' || h.id || ':hour_before:' || extract(epoch from h.starts_at)::bigint || ':' || h.staff_id
  from public.hr_shifts h
  join public.agencies a on a.id = h.agency_id and a.status = 'active'
  where h.status = 'published' and h.staff_id is not null
    and p_now >= h.starts_at - interval '1 hour'
    and p_now < h.starts_at
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  v_total := v_total + v_rows;

  -- The scheduler's end: a draft starting in the next 24 hours is invisible
  -- to staff. Tell the administrators, program managers and that house's
  -- house manager once per shift and start time.
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select distinct h.agency_id, m.user_id, 'hr.shift_unpublished_soon', 'A shift starts soon but is not published',
         private.shift_when(h.starts_at, h.ends_at) || private.shift_site_label(h.site_id)
           || ' is still a draft, so staff cannot see it. Publish it in Team Schedule.',
         '/hub/team-schedule', 'hr_shift', h.id::text,
         'shift_unpublished:' || h.id || ':' || extract(epoch from h.starts_at)::bigint || ':' || m.user_id
  from public.hr_shifts h
  join public.agencies a on a.id = h.agency_id and a.status = 'active'
  join public.memberships m on m.agency_id = h.agency_id
  where h.status = 'scheduled'
    and h.starts_at > p_now
    and h.starts_at <= p_now + interval '24 hours'
    and (m.expires_on is null or m.expires_on >= (p_now at time zone 'America/Chicago')::date)
    and (
      coalesce(m.role_key, m.role::text) in ('administrator', 'program_manager')
      or (coalesce(m.role_key, m.role::text) = 'house_manager' and m.site_id is not distinct from h.site_id and h.site_id is not null)
    )
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_rows = row_count;
  v_total := v_total + v_rows;

  return v_total;
end;
$$;

revoke all on function private.sweep_shift_reminders(timestamptz) from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('shift-reminders', '*/15 * * * *', 'select private.sweep_shift_reminders()');
  end if;
end $$;

commit;
