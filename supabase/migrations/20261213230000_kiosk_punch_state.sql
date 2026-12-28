-- ============================================================================
-- A2 (accepted 2026-12-13, found in the T262 retest): the kiosk's punch state
-- must come from the SERVER-CONFIRMED record.
--
-- Root cause: the kiosk device is sessionless (anon). hr_punches_select is
-- granted `to authenticated` only, so every direct hr_punches read the kiosk
-- made — the "is this person clocked in" status and the store-side duplicate
-- guard — returned ZERO rows. A worker who had clocked in signed in again and
-- was shown "Not clocked in" with Clock Out disabled, and a second clock-in
-- went straight through.
--
-- public.kiosk_punch_state(p_token, p_pass): the same gate as
-- submit_kiosk_punch — an active kiosk token AND a clock pass issued on that
-- token by verify_kiosk_credential, under 7 days old (a queued punch syncs
-- inside that window). The staff member comes from the pass, never from the
-- caller. Returns only that person's own punches (kind + time) from the last
-- 8 days — enough for the open clock-in, an overnight shift across midnight,
-- and matching a queued punch to its server copy. No other staff data, no
-- site fields, no hashes.
--
-- Read-only. submit_kiosk_punch and verify_kiosk_credential (T262, live) are
-- not touched.
--
-- Idempotent: create-or-replace; grants re-applied.
-- ============================================================================

begin;

create or replace function public.kiosk_punch_state(
  p_token text,
  p_pass text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_token public.hr_kiosk_tokens%rowtype;
  v_pass private.hr_kiosk_clock_passes%rowtype;
begin
  select * into v_token
  from public.hr_kiosk_tokens t
  where t.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and t.active
    and t.revoked_at is null
  limit 1;

  if v_token.id is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;

  select * into v_pass
  from private.hr_kiosk_clock_passes cp
  where cp.pass_hash = encode(extensions.digest(coalesce(p_pass, ''), 'sha256'), 'hex')
    and cp.token_id = v_token.id;

  if v_pass.pass_hash is null or now() > v_pass.issued_at + interval '7 days' then
    return jsonb_build_object('ok', false, 'reason', 'bad_pass');
  end if;

  return jsonb_build_object(
    'ok', true,
    'staff_id', v_pass.staff_id,
    'punches', coalesce((
      select jsonb_agg(jsonb_build_object('kind', p.kind, 'punched_at', p.punched_at)
                       order by p.punched_at, p.created_at)
      from public.hr_punches p
      where p.agency_id = v_token.agency_id
        and p.staff_id = v_pass.staff_id
        and p.punched_at >= now() - interval '8 days'
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.kiosk_punch_state(text, text) is
  'A2: the signed-in person''s own recent punches for the kiosk (sessionless devices cannot read hr_punches). Needs an active kiosk token and a clock pass from verify_kiosk_credential on it; the staff member comes from the pass. Read-only.';

revoke all on function public.kiosk_punch_state(text, text) from public;
grant execute on function public.kiosk_punch_state(text, text) to anon, authenticated;

do $$
begin
  if to_regprocedure('public.kiosk_punch_state(text, text)') is null then
    raise exception 'A2 migration guard: public.kiosk_punch_state is missing';
  end if;
  if to_regclass('private.hr_kiosk_clock_passes') is null then
    raise exception 'A2 migration guard: T262''s private.hr_kiosk_clock_passes is missing';
  end if;
end;
$$;

commit;
