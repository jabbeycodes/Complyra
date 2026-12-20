-- T493 (health-log trust basics, slice 1): void-with-reason replaces hard
-- delete on health tracker entries.
--
-- Before: the chart offered "Remove", a hard DELETE of a clinical record
-- (author, or any ger.review holder), leaving no trace that the entry had
-- ever existed. Therap-parity record keeping, and this app's own Menu
-- record (menu_entries.deleted_at + void_reason), keep a removed entry on
-- the record with who removed it, when, and why.
--
-- After:
--   1. health_track_entries gains voided_at / voided_by / void_reason.
--   2. public.void_health_track_entry(entry, reason) is the only way to
--      void: SECURITY DEFINER, same authorization as the existing
--      correct_health_track_entry path (agency member, health.record, can
--      read the entry — own-home scope or the nurse agency-wide read — and
--      is the author or an oversight role), a non-blank reason, and the
--      voider + time stamped server-side.
--   3. A guard trigger keeps the void honest: the void columns change only
--      inside that RPC, and a voided entry is frozen in full afterwards —
--      every column, including agency, Individual, author and created_at
--      (no un-void, no editing, no re-pointing). The one exception is
--      voided_by going null through its FK when that profile is deleted.
--   4. Hard DELETE is withdrawn from authenticated callers (grant revoked,
--      delete policies dropped). Cascades from an Individual's deletion
--      and service-role maintenance are unaffected.
--
-- No data is changed: existing rows stay active (voided_at null).
-- The app filters voided rows client-side, so app code that ships before
-- this migration is applied keeps reading correctly; only Void needs it.

begin;

-- ── 1. Void columns ──────────────────────────────────────────────────────
alter table public.health_track_entries
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references public.profiles (id) on delete set null,
  add column if not exists void_reason text;

-- ── 2. Guard: the void is RPC-only, and a voided record is frozen ────────
create or replace function private.guard_health_track_void()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_voided_by_nulled_by_fk boolean;
begin
  -- voided_by may go null only through its own FK (on delete set null):
  -- the referenced profile must really be gone. A direct "set voided_by =
  -- null" while that profile still exists would erase who voided the
  -- record, so it is refused like any other change.
  v_voided_by_nulled_by_fk := false;
  if old.voided_by is not null and new.voided_by is null then
    v_voided_by_nulled_by_fk :=
      not exists (select 1 from public.profiles p where p.id = old.voided_by);
  end if;

  -- A voided record is frozen in full: every column, compared as a whole
  -- row so a column added later is covered too. Only the FK-driven
  -- voided_by null above is let through. This covers ownership columns as
  -- well (agency_id, individual_id, recorded_by_user_id, created_at), so a
  -- voided clinical record can never be moved to another Individual or
  -- re-attributed, independently of the general ownership guard.
  if old.voided_at is not null
     and (to_jsonb(new) - 'voided_by') is distinct from (to_jsonb(old) - 'voided_by') then
    raise exception 'A voided health record cannot be changed.'
      using errcode = 'P0001';
  end if;
  if old.voided_at is not null
     and new.voided_by is distinct from old.voided_by
     and not v_voided_by_nulled_by_fk then
    raise exception 'A voided health record cannot be changed.'
      using errcode = 'P0001';
  end if;

  -- On an active record, the void columns change only inside the void RPC.
  if old.voided_at is null
     and (new.voided_at, new.void_reason, new.voided_by)
         is distinct from (old.voided_at, old.void_reason, old.voided_by) then
    if coalesce(current_setting('app.health_track_void', true), '') <> 'on' then
      raise exception 'Void a health record through the void path, with a reason.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists health_track_entries_void_guard on public.health_track_entries;
create trigger health_track_entries_void_guard
before update on public.health_track_entries
for each row execute function private.guard_health_track_void();

-- A direct insert cannot arrive pre-voided.
alter table public.health_track_entries
  drop constraint if exists health_track_entries_void_shape;
alter table public.health_track_entries
  add constraint health_track_entries_void_shape
  check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and coalesce(trim(void_reason), '') <> '')
  );

create or replace function private.guard_health_track_insert_not_voided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then
    raise exception 'A health record cannot be recorded as already voided.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists health_track_entries_insert_not_voided on public.health_track_entries;
create trigger health_track_entries_insert_not_voided
before insert on public.health_track_entries
for each row execute function private.guard_health_track_insert_not_voided();

-- ── 3. The void path ─────────────────────────────────────────────────────
create or replace function public.void_health_track_entry(
  p_entry_id uuid,
  p_reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_entry public.health_track_entries;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  select * into v_entry from public.health_track_entries where id = p_entry_id;
  if not found then
    raise exception 'Health record not found.' using errcode = 'P0002';
  end if;
  if not (select private.has_agency(v_entry.agency_id)) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if not (select private.has_permission(v_entry.agency_id, 'health.record')) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if not (
    (select private.can_read_individual(v_entry.agency_id, v_entry.individual_id))
    or (select private.role_key_in(v_entry.agency_id, '{nurse}'))
  ) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if not (
    v_entry.recorded_by_user_id = (select auth.uid())
    or (select private.role_key_in(v_entry.agency_id, '{administrator,compliance_admin,house_manager,program_manager,nurse}'))
  ) then
    raise exception 'You can only void health records you recorded.' using errcode = '42501';
  end if;
  if v_entry.voided_at is not null then
    raise exception 'This health record is already voided.' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Give a reason for voiding this entry.' using errcode = 'P0001';
  end if;
  if length(trim(p_reason)) > 500 then
    raise exception 'Keep the void reason under 500 characters.' using errcode = 'P0001';
  end if;

  perform set_config('app.health_track_void', 'on', true);
  update public.health_track_entries set
    voided_at = now(),
    voided_by = auth.uid(),
    void_reason = trim(p_reason)
  where id = p_entry_id;
  perform set_config('app.health_track_void', '', true);
  return p_entry_id;
end;
$$;

revoke all on function public.void_health_track_entry(uuid, text) from public;
grant execute on function public.void_health_track_entry(uuid, text) to authenticated;

-- ── 4. No hard delete for callers ────────────────────────────────────────
drop policy if exists health_track_entries_delete on public.health_track_entries;
drop policy if exists health_track_entries_audit_individual_scope_delete on public.health_track_entries;
revoke delete on public.health_track_entries from authenticated;

commit;
