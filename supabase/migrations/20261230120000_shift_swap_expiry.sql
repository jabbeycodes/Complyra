-- Shift swaps: one that can no longer go ahead does not stop its shift being
-- offered again.
--
-- An expired swap keeps status 'pending': the app works the expiry out when it
-- shows the swap, and nothing is rewritten. Both "already offered" checks read
-- the status alone. So when someone offered Friday for a coworker's Tuesday and
-- Tuesday passed, Friday could not be offered again, and the expired swap has
-- nothing left to press to clear it.
--
--  1. private.hr_shift_swap_expired holds the rule the app shows
--     (swapExpiredReason in src/data/swapEligibility.ts). Change both together.
--  2. The owner's own post (hr_shift_swap_guard) and a manager's
--     (post_shift_swap_for) ask it. Each is otherwise as it was in
--     20261229050000 and 20261222030000.
--
-- Deciding is unchanged: a shift under way with someone named on the swap has
-- not expired and can still be approved.
--
-- Apply before or with the app. Until then the app offers the shift and the
-- database still answers "already offered". Safe to run twice. Changes no rows.

begin;

create or replace function private.hr_shift_swap_expired(p_swap public.hr_shift_swaps)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  -- A shift that is not found matches nothing, so it is never called past.
  select p_swap.status = 'pending' and exists (
    select 1 from public.hr_shifts s
    where s.agency_id = p_swap.agency_id
      and (
        (s.id in (p_swap.offered_shift_id, p_swap.requested_shift_id) and s.ends_at <= now())
        or (s.id = p_swap.offered_shift_id and p_swap.target_staff_id is null and s.starts_at <= now())
      )
  );
$$;

revoke all on function private.hr_shift_swap_expired(public.hr_shift_swaps) from public, anon, authenticated;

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
        and not private.hr_shift_swap_expired(w)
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

create or replace function public.post_shift_swap_for(
  p_staff_id uuid,
  p_offered_shift_id uuid,
  p_requested_shift_id uuid default null,
  p_target_staff_id uuid default null
)
returns setof public.hr_shift_swaps
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_offered public.hr_shifts;
  v_requested public.hr_shifts;
  v_swap public.hr_shift_swaps;
  v_actor text;
begin
  -- Held so two managers cannot post the same shift twice.
  select * into v_offered from public.hr_shifts where id = p_offered_shift_id for update;
  if v_offered.id is null
     or not private.has_permission(v_offered.agency_id, 'hub.manage_schedule')
     or not coalesce(
       (v_offered.site_id is not null and private.hr_scope_site(v_offered.agency_id, v_offered.site_id))
       or (v_offered.site_id is null and private.hr_scope_subject(v_offered.agency_id, p_staff_id)),
       false) then
    raise exception 'You can post a swap only for shifts at houses you schedule.' using errcode = '42501';
  end if;
  if p_staff_id is null or v_offered.staff_id is distinct from p_staff_id then
    raise exception 'That shift is not on this person''s schedule.' using errcode = 'P0001';
  end if;
  if v_offered.status <> 'published' or v_offered.starts_at <= now() then
    raise exception 'Only a published shift that has not started can be swapped.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.hr_shift_swaps w
    where w.offered_shift_id = v_offered.id and w.status = 'pending'
    and not private.hr_shift_swap_expired(w)
  ) then
    raise exception 'This shift is already offered for swap.' using errcode = 'P0001';
  end if;

  if p_target_staff_id is not null then
    if p_target_staff_id = p_staff_id then
      raise exception 'Choose a different person to take the shift.' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.memberships m
      where m.agency_id = v_offered.agency_id and m.user_id = p_target_staff_id
        and coalesce(m.role_key, '') <> 'auditor'
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    ) or not coalesce(private.hr_scope_subject(v_offered.agency_id, p_target_staff_id), false) then
      raise exception 'You can offer a swap only to staff you schedule.' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.hr_shifts s
      where s.agency_id = v_offered.agency_id and s.staff_id = p_target_staff_id
        and s.status <> 'cancelled' and s.id is distinct from p_requested_shift_id
        and s.starts_at < v_offered.ends_at and s.ends_at > v_offered.starts_at
    ) then
      raise exception 'The other person already works during this shift.' using errcode = 'P0001';
    end if;
  end if;

  if p_requested_shift_id is not null then
    select * into v_requested from public.hr_shifts
     where id = p_requested_shift_id and agency_id = v_offered.agency_id;
    if v_requested.id is null or p_target_staff_id is null
       or v_requested.staff_id is distinct from p_target_staff_id
       or v_requested.status <> 'published' or v_requested.starts_at <= now()
       or not coalesce(private.hr_scope_site(v_offered.agency_id, v_requested.site_id), false) then
      raise exception 'The shift asked for in exchange is not available.' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.hr_shifts s
      where s.agency_id = v_offered.agency_id and s.staff_id = p_staff_id
        and s.status <> 'cancelled' and s.id <> v_offered.id
        and s.starts_at < v_requested.ends_at and s.ends_at > v_requested.starts_at
    ) then
      raise exception 'The shift asked for in exchange overlaps one this person already works.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.hr_shift_swaps
    (agency_id, requester_id, offered_shift_id, requested_shift_id, target_staff_id, status)
  values (v_offered.agency_id, p_staff_id, v_offered.id, p_requested_shift_id, p_target_staff_id, 'pending')
  returning * into v_swap;

  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_offered.agency_id, auth.uid(), 'shift_swap.posted_for_staff', 'hr_shift_swap', v_swap.id,
    'Shift swap posted for a staff member: ' || private.shift_when(v_offered.starts_at, v_offered.ends_at)
      || private.shift_site_label(v_offered.site_id),
    jsonb_build_object('staff_id', p_staff_id, 'offered_shift_id', v_offered.id,
                       'requested_shift_id', p_requested_shift_id, 'target_staff_id', p_target_staff_id)
  );

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select v_offered.agency_id, n.user_id, 'hr.swap_requested', n.title, n.body,
         '/hub/schedule', 'hr_shift_swap', v_swap.id::text,
         'hr.swap_requested:' || v_swap.id || ':' || n.user_id
  from (values
    (p_staff_id, 'Your shift was offered for swap',
     coalesce(nullif(v_actor, ''), 'Your manager') || ' offered your shift '
       || private.shift_when(v_offered.starts_at, v_offered.ends_at) || private.shift_site_label(v_offered.site_id)
       || '. You still work it until the swap is approved.'),
    (p_target_staff_id, 'You were asked to take a shift',
     private.shift_when(v_offered.starts_at, v_offered.ends_at) || private.shift_site_label(v_offered.site_id)
       || '. It is not yours until the swap is approved.')
  ) as n(user_id, title, body)
  where n.user_id is not null and n.user_id is distinct from auth.uid()
  on conflict (agency_id, dedupe_key) where dedupe_key is not null do nothing;

  return next v_swap;
end;
$$;

revoke all on function public.post_shift_swap_for(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.post_shift_swap_for(uuid, uuid, uuid, uuid) to authenticated;

commit;
