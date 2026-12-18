-- ============================================================================
-- D59 server-side (founder ruling; follow-up flagged at PR #474, resolved
-- 2026-12-17 under D66/D59): there are no breaks in this product. PR #474
-- removed BREAK / END BREAK from every kiosk surface; this makes the rule hold
-- at the DATA LAYER, so no caller can create a break punch by going around
-- the UI.
--
--   * One guard on public.hr_punches itself (hr_punches_0_no_new_break,
--     BEFORE INSERT OR UPDATE OF kind). Every punch writer passes through
--     this table, so one rule covers them all:
--       - public.submit_kiosk_punch (kiosk, anon)
--       - the in-app / phone Time Clock (direct insert under
--         hr_punches_insert_remote)
--       - reviewer direct inserts (hr_punches_insert_review)
--       - public.add_punch_for_staff / public.edit_punch (manager)
--       - public.decide_missed_punch_report (only ever writes in/out)
--     It refuses a NEW break_in / break_out row, and refuses turning an
--     existing punch INTO a break kind. It also binds service_role and the
--     table owner: triggers fire for every role.
--   * public.submit_kiosk_punch is re-created with one added check: a break
--     kind is refused with a plain message right after the token and clock
--     pass are verified. Everything else in the body is unchanged (T262):
--     same token gate, same clock-pass gate and 7-day sync window, same
--     punch-time window, same insert. in / out / transfer behave exactly as
--     before. Lockout and credential behaviour live in
--     verify_kiosk_credential, which this migration does not touch.
--   * private.assert_manager_punch_input: only its message changes. It still
--     accepts break kinds so a manager can correct the TIME of a historical
--     break punch (kind unchanged); the guard above refuses adding one or
--     turning a punch into one.
--
-- HISTORY IS UNTOUCHED: no data migration. The hr_punches_kind_check
-- constraint keeps break_in / break_out so historical rows stay valid and
-- readable; an open historical break still closes on clock-out exactly as
-- #474 left it (the clock-out is an ordinary 'out' punch, which this guard
-- does not touch). A historical break row may still be edited (time, review
-- fields) and deleted under the existing rules.
--
-- Idempotent: create-or-replace / drop-if-exists.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. The data-layer guard.
-- ----------------------------------------------------------------------------

create or replace function private.refuse_new_break_punch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind in ('break_in', 'break_out')
     and (tg_op = 'INSERT' or new.kind is distinct from old.kind) then
    raise exception 'There are no break punches. Clock in, clock out, or transfer instead.'
      using errcode = 'P0001',
            hint = 'D59: breaks are not punched in this product. Historical break records stay readable.';
  end if;
  return new;
end;
$$;

comment on function private.refuse_new_break_punch() is
  'D59: refuses a new break_in / break_out punch, or turning a punch into one. Historical break rows stay valid, readable and editable (kind unchanged).';

revoke all on function private.refuse_new_break_punch() from public, anon, authenticated;

-- "0" so it runs before the other hr_punches row triggers (they fire in name
-- order): a refused break never reaches the lock / lateness / audit triggers.
drop trigger if exists hr_punches_0_no_new_break on public.hr_punches;
create trigger hr_punches_0_no_new_break
  before insert or update of kind on public.hr_punches
  for each row execute function private.refuse_new_break_punch();

-- ----------------------------------------------------------------------------
-- 2. Kiosk punch writing: the T262 body plus one plain refusal.
-- ----------------------------------------------------------------------------

create or replace function public.submit_kiosk_punch(
  p_token text,
  p_pass text,
  p_kind text,
  p_punched_at timestamptz,
  p_service_type text,
  p_individual_id uuid,
  p_attestation jsonb,
  p_note text,
  p_shift_id uuid,
  p_offline boolean
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token public.hr_kiosk_tokens%rowtype;
  v_pass private.hr_kiosk_clock_passes%rowtype;
  v_punch_id uuid;
begin
  select * into v_token
  from public.hr_kiosk_tokens
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and active
    and revoked_at is null
  limit 1;

  if v_token.id is null then
    raise exception 'invalid kiosk token';
  end if;

  select * into v_pass
  from private.hr_kiosk_clock_passes cp
  where cp.pass_hash = encode(extensions.digest(coalesce(p_pass, ''), 'sha256'), 'hex')
    and cp.token_id = v_token.id;

  if v_pass.pass_hash is null or now() > v_pass.issued_at + interval '7 days' then
    raise exception 'This kiosk sign-in is not valid. Sign in again with your employee number and last 4.'
      using errcode = '28000';
  end if;

  -- D59: there are no breaks. The kiosk offers clock in, clock out and
  -- transfer only; anything else is refused before it is written.
  if p_kind is null or p_kind not in ('in', 'out', 'transfer') then
    raise exception 'There are no break punches. Clock in, clock out, or transfer instead.'
      using errcode = 'P0001';
  end if;

  -- The device's time is kept (offline queue), but only inside the sign-in.
  if p_punched_at is null or p_punched_at > now() + interval '2 minutes' then
    raise exception 'A punch cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_punched_at < v_pass.issued_at - interval '2 minutes'
     or p_punched_at > v_pass.expires_at + interval '2 minutes' then
    raise exception 'This punch time is outside its kiosk sign-in. Sign in again with your employee number and last 4.'
      using errcode = '28000';
  end if;

  insert into public.hr_punches
    (agency_id, site_id, staff_id, kind, punched_at, source, note,
     shift_id, created_by, service_type, individual_id,
     verification_method, offline, attestation)
  values
    (v_token.agency_id, v_token.site_id, v_pass.staff_id, p_kind, p_punched_at,
     'kiosk', nullif(btrim(coalesce(p_note, '')), ''),
     p_shift_id, v_pass.staff_id,
     nullif(btrim(coalesce(p_service_type, '')), ''),
     p_individual_id, 'kiosk_pin',
     coalesce(p_offline, false), p_attestation)
  returning id into v_punch_id;

  update public.hr_kiosk_tokens
  set last_used_at = now()
  where id = v_token.id;

  return v_punch_id;
end;
$$;

comment on function public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean) is
  'Kiosk punch submission (T262; D59). Needs an active kiosk token AND a clock pass from verify_kiosk_credential on that token; the staff member comes from the pass. Kinds: in / out / transfer only (no break punches, D59). The punch keeps the device time inside the pass window. verification_method is always kiosk_pin; remote derives false.';

revoke all on function public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean) from public;
grant execute on function public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Manager punch input: message only (breaks are not offered).
-- ----------------------------------------------------------------------------

create or replace function private.assert_manager_punch_input(
  p_kind text, p_punched_at timestamptz, p_reason text
)
returns void
language plpgsql
set search_path = public
as $$
begin
  -- break_in / break_out stay accepted HERE only so a historical break's time
  -- can be corrected with its kind unchanged; hr_punches_0_no_new_break
  -- refuses adding a break or turning a punch into one.
  if p_kind is null or p_kind not in ('in', 'out', 'break_in', 'break_out') then
    raise exception 'Pick clock in or clock out.' using errcode = 'P0001';
  end if;
  if p_punched_at is null then
    raise exception 'Pick the punch time.' using errcode = 'P0001';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Add a reason.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function private.assert_manager_punch_input(text, timestamptz, text) from public;

-- ----------------------------------------------------------------------------
-- Guardrail.
-- ----------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.hr_punches'::regclass
      and tgname = 'hr_punches_0_no_new_break'
      and not tgisinternal
      and tgenabled <> 'D'
  ) then
    raise exception 'D59 migration guard: hr_punches_0_no_new_break is missing or disabled';
  end if;
  if to_regprocedure('public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean)') is null then
    raise exception 'D59 migration guard: T262 submit_kiosk_punch is missing';
  end if;
  if to_regprocedure('public.submit_kiosk_punch(text, uuid, text, timestamptz, text, uuid, jsonb, text, uuid, boolean)') is not null then
    raise exception 'D59 migration guard: the retired token-only submit_kiosk_punch is back';
  end if;
end;
$$;

commit;
