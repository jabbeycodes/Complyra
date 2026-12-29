-- Shift swaps: the person asked can say yes, and the database keeps the rules
-- the swap board shows.
--
-- hr_shift_swaps.target_staff_id meant two things: who was asked, and who
-- took it. The claim policy only matched swaps nobody was named on, so the
-- person a swap was offered to pressed Claim and nothing could be saved.
--
--  1. accepted_at records the yes. The server stamps it; a client cannot.
--     It stays empty on swaps claimed before this file: nothing recorded
--     whether those were asked or claimed.
--  2. The person asked may accept, and anyone with the hub may still claim an
--     open swap. Both are refused once the shift is off the schedule, not
--     published or started, or when they already work then.
--  3. A person can offer only their own published shift that has not started,
--     once at a time. post_shift_swap_for already asked this of managers; a
--     direct insert by the owner skipped it.
--  4. Claiming or deciding a swap cannot change which shift or person it is
--     about, or drop the shift asked for in exchange.
--  5. A yes covers the shift as it was: moving either shift to another time or
--     house clears it, as hr_shift_guard does with "Got it".
--
-- Approval is unchanged: a schedule manager may still approve a swap that has
-- no recorded yes, and the approval list now says so.
--
-- Either order with the app is safe; until this is applied, accepting a swap
-- offered to a named person keeps failing. Safe to run twice. Changes no rows.

begin;

alter table public.hr_shift_swaps
  add column if not exists accepted_at timestamptz;

create or replace function private.hr_shift_swap_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_offered public.hr_shifts;
begin
  -- Seeds, sweeps and foreign-key actions are not judged.
  if auth.uid() is null or pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.accepted_at := null;
    -- Someone else's shift is left to row-level security, which refuses it
    -- without saying anything about it.
    if new.requester_id is distinct from auth.uid() then
      return new;
    end if;
    -- Held so the same shift cannot be offered twice at the same moment.
    select * into v_offered from public.hr_shifts
     where id = new.offered_shift_id and agency_id = new.agency_id and staff_id = auth.uid()
     for update;
    if not found then
      return new;
    end if;
    if v_offered.status <> 'published' or v_offered.starts_at <= now() then
      raise exception 'Only a published shift that has not started can be swapped.' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.hr_shift_swaps w
      where w.offered_shift_id = v_offered.id and w.status = 'pending'
        -- One left behind by whoever had the shift before does not count.
        and w.requester_id = new.requester_id
    ) then
      raise exception 'This shift is already offered for swap.' using errcode = 'P0001';
    end if;
    return new;
  end if;

  new.agency_id := old.agency_id;
  new.requester_id := old.requester_id;
  new.offered_shift_id := old.offered_shift_id;
  new.accepted_at := old.accepted_at;

  if not (old.status = 'pending' and new.status = 'pending' and new.target_staff_id = auth.uid()) then
    -- Cancelling or deciding.
    new.target_staff_id := old.target_staff_id;
    new.requested_shift_id := old.requested_shift_id;
    return new;
  end if;

  -- Update policies add up: the owner's cancel right or a manager's decide
  -- right would otherwise carry a claim past hr_shift_swaps_claim.
  if old.requester_id = auth.uid() then
    raise exception 'This is your own shift. A coworker can claim it.' using errcode = 'P0001';
  end if;
  if old.target_staff_id is distinct from auth.uid() and old.target_staff_id is not null then
    raise exception 'This shift was offered to someone else.' using errcode = 'P0001';
  end if;
  if private.role_key_in(old.agency_id, '{auditor}') then
    raise exception 'Auditors are read-only and cannot change shift swaps.' using errcode = '42501';
  end if;
  if old.accepted_at is not null then
    raise exception 'You already accepted this swap.' using errcode = 'P0001';
  end if;

  -- A yes says yes to what was asked, and decides nothing.
  new.requested_shift_id := coalesce(old.requested_shift_id, new.requested_shift_id);
  new.decided_by := old.decided_by;
  new.decided_at := old.decided_at;
  new.decision_note := old.decision_note;

  -- Held so a manager's edit cannot land between this check and the yes.
  select * into v_offered from public.hr_shifts where id = old.offered_shift_id for share;
  if v_offered.id is null or v_offered.staff_id is distinct from old.requester_id
     or v_offered.status <> 'published' or v_offered.starts_at <= now() then
    raise exception 'This shift can no longer be swapped. It has started or is off the schedule.' using errcode = 'P0001';
  end if;
  if new.requested_shift_id is not null and not exists (
    select 1 from public.hr_shifts s
    where s.id = new.requested_shift_id and s.agency_id = old.agency_id
      and s.staff_id = auth.uid() and s.status = 'published' and s.starts_at > now()
  ) then
    raise exception 'The shift asked for in exchange is not available.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.hr_shifts s
    where s.agency_id = old.agency_id and s.staff_id = auth.uid()
      and s.status <> 'cancelled' and s.id is distinct from new.requested_shift_id
      and s.starts_at < v_offered.ends_at and s.ends_at > v_offered.starts_at
  ) then
    raise exception 'You already work during this shift.' using errcode = 'P0001';
  end if;
  new.accepted_at := now();
  return new;
end;
$$;

revoke all on function private.hr_shift_swap_guard() from public, anon, authenticated;

drop trigger if exists hr_shift_swaps_guard on public.hr_shift_swaps;
create trigger hr_shift_swaps_guard
before insert or update on public.hr_shift_swaps
for each row execute function private.hr_shift_swap_guard();

create or replace function private.hr_shift_swap_unaccept()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.hr_shift_swaps
     set accepted_at = null
   where status = 'pending' and accepted_at is not null
     and (offered_shift_id = new.id or requested_shift_id = new.id);
  return null;
end;
$$;

revoke all on function private.hr_shift_swap_unaccept() from public, anon, authenticated;

drop trigger if exists hr_shifts_swap_unaccept on public.hr_shifts;
create trigger hr_shifts_swap_unaccept
after update on public.hr_shifts
for each row
when (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at or new.site_id is distinct from old.site_id)
execute function private.hr_shift_swap_unaccept();

drop policy if exists hr_shift_swaps_claim on public.hr_shift_swaps;
create policy hr_shift_swaps_claim on public.hr_shift_swaps
for update to authenticated
using (
  status = 'pending'
  and accepted_at is null
  and requester_id <> (select auth.uid())
  and (target_staff_id is null or target_staff_id = (select auth.uid()))
  and (select private.has_permission(agency_id, 'hub.access'))
)
with check (
  status = 'pending'
  and target_staff_id = (select auth.uid())
);

commit;
