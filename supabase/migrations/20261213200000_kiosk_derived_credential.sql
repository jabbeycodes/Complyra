-- ============================================================================
-- T262 (product call, Joshua 2026-12-13): the kiosk clock-in/out credential is
-- the employee's EMPLOYEE NUMBER (T261, public.hr_staff_employee_numbers) plus
-- the LAST 4 DIGITS of their Social Security number. The credential is DERIVED
-- from the staff record, never issued: there is no PIN, no PIN issuance and no
-- PIN reset. Verification always reads the live values, so editing the
-- employee number (Pay settings) or correcting the last 4 retires the old
-- combination the moment it is saved.
--
--   * Where the last 4 comes from (private.kiosk_ssn_last4):
--       - T263's completed Applicant Cover Sheet, through T263's own accessor
--         private.staff_ssn_last4 (the sheet follows a hired candidate onto
--         the staff record). HR never re-types what the platform holds.
--       - private.hr_staff_ssn_last4: HR adds or corrects it on the staff
--         record where no sheet exists (or the sheet's value is wrong). ONLY
--         the 4 digits are stored. The newer of the two wins, so an HR
--         correction overrides an older sheet, and a newly signed sheet
--         overrides an older HR entry.
--   * HR access (public.clock_sign_in_manage): the same seat that sees T263's
--     masked SSN — private.can_manage_candidates (HR / administrator holding
--     members.invite). It lists each staff member's sign-in status (number,
--     where the last 4 comes from, or MISSING) and adds / corrects / removes
--     the HR entry. The digits are NEVER returned by any function: HR sees
--     only "on file (cover sheet)", "on file (HR)" or "missing". Every change
--     writes an employee.* Activity entry naming the person, never the digits.
--   * Kiosk verification (public.verify_kiosk_credential, anon + authenticated
--     like the old verify_kiosk_pin): employee number + last 4 in, yes/no out.
--     The last 4 never leaves the database and is never written to any table
--     other than private.hr_staff_ssn_last4 (audit rows carry the employee
--     number attempted, the time, the site and the kiosk token — never the
--     digits).
--       - Unknown number and wrong last 4 get the SAME refusal
--         (reason 'bad_credential', same attempts_left): lockouts are kept per
--         employee number ATTEMPTED, whether or not anyone holds it, so the
--         response never says which half failed.
--       - A staff member with no last 4 on file gets reason
--         'credential_missing' (plain "HR needs to add it" message on the
--         kiosk). No fallback PIN exists.
--       - Lockout follows the repo's existing kiosk pattern (verify_kiosk_pin):
--         5 consecutive failures lock that employee number for 15 minutes;
--         success clears it. When the window has passed the count starts over.
--       - Success returns the staff member's name and photo (the compensating
--         control shown on the kiosk) and a short-lived CLOCK PASS.
--   * Punch writing (public.submit_kiosk_punch, re-created): requires the clock
--     pass from a successful verification. The staff member comes from the
--     pass, not from the caller, so a kiosk token alone can no longer punch
--     anyone in. The punch keeps the device's original timestamp (offline
--     queue), but only inside the pass's sign-in window: a punch time must
--     fall between the verification and 15 minutes after it (2 minutes of
--     clock skew either side), and a queued punch must reach the server
--     within 7 days of its sign-in.
--   * Retirement of the old kiosk PIN: public.verify_kiosk_pin is dropped and
--     the old submit_kiosk_punch(token, staff_id, ...) signature is dropped.
--     Issued PINs stop working for clock-in/out once this is applied.
--     public.hr_clock_credentials stays (the remote-punch admin list still
--     reads its employee_id_number) and is otherwise untouched.
--
-- Idempotent: if-not-exists / create-or-replace / drop-if-exists.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- Storage: HR-entered last 4, per-number lockouts, clock passes.
-- ----------------------------------------------------------------------------

create table if not exists private.hr_staff_ssn_last4 (
  agency_id uuid not null references public.agencies (id) on delete cascade,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  last4 text not null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (agency_id, staff_id),
  constraint hr_staff_ssn_last4_digits check (last4 ~ '^[0-9]{4}$' and last4 <> '0000')
);

comment on table private.hr_staff_ssn_last4 is
  'T262: the last 4 of a staff member''s SSN as HR entered it for kiosk clock sign-in. Only the 4 digits are stored; no function returns them.';

create table if not exists private.hr_kiosk_credential_lockouts (
  agency_id uuid not null references public.agencies (id) on delete cascade,
  -- The employee number as ATTEMPTED (normalized digits), whether or not
  -- anyone holds it: an unknown number and a wrong last 4 must look the same.
  employee_number text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  last_failed_at timestamptz,
  primary key (agency_id, employee_number)
);

create table if not exists private.hr_kiosk_clock_passes (
  pass_hash text primary key,
  agency_id uuid not null references public.agencies (id) on delete cascade,
  site_id uuid not null,
  token_id uuid not null references public.hr_kiosk_tokens (id) on delete cascade,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists hr_kiosk_clock_passes_issued_idx
  on private.hr_kiosk_clock_passes (issued_at);

alter table private.hr_staff_ssn_last4 enable row level security;
alter table private.hr_staff_ssn_last4 force row level security;
alter table private.hr_kiosk_credential_lockouts enable row level security;
alter table private.hr_kiosk_credential_lockouts force row level security;
alter table private.hr_kiosk_clock_passes enable row level security;
alter table private.hr_kiosk_clock_passes force row level security;

revoke all on private.hr_staff_ssn_last4 from public, anon, authenticated;
revoke all on private.hr_kiosk_credential_lockouts from public, anon, authenticated;
revoke all on private.hr_kiosk_clock_passes from public, anon, authenticated;

-- Kiosk audit: the new credential events, and which kiosk token was used.
alter table public.hr_kiosk_audit add column if not exists token_id uuid;
alter table public.hr_kiosk_audit drop constraint if exists hr_kiosk_audit_event_check;
alter table public.hr_kiosk_audit
  add constraint hr_kiosk_audit_event_check check (event in (
    'pin_failed', 'pin_locked', 'pin_ok', 'token_revoked', 'token_rotated',
    'credential_ok', 'credential_failed', 'credential_locked', 'credential_missing'));

comment on table public.hr_clock_credentials is
  'Legacy kiosk PIN store. Retired as a clock credential by T262 (employee number + SSN last 4); employee_id_number is still read by the remote-punch admin list.';

-- ----------------------------------------------------------------------------
-- Derived values.
-- ----------------------------------------------------------------------------

-- The effective last 4 and where it came from. Server-side only.
create or replace function private.kiosk_ssn_last4(p_agency uuid, p_staff uuid)
returns table (last4 text, source text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_hr private.hr_staff_ssn_last4;
  v_sheet_last4 text;
  v_sheet_at timestamptz;
begin
  select * into v_hr from private.hr_staff_ssn_last4 h
    where h.agency_id = p_agency and h.staff_id = p_staff;
  -- T263's accessor: the completed cover sheet's derived last 4.
  v_sheet_last4 := private.staff_ssn_last4(p_agency, p_staff);
  if v_sheet_last4 is not null then
    select max(s.completed_at) into v_sheet_at from private.applicant_cover_sheets s
      where s.agency_id = p_agency and s.employee_id = p_staff and s.state = 'complete';
  end if;
  if v_hr.last4 is not null
     and (v_sheet_last4 is null or v_hr.updated_at >= coalesce(v_sheet_at, '-infinity'::timestamptz)) then
    return query select v_hr.last4, 'hr'::text;
  elsif v_sheet_last4 is not null then
    return query select v_sheet_last4, 'cover_sheet'::text;
  else
    return query select null::text, null::text;
  end if;
end;
$$;

revoke all on function private.kiosk_ssn_last4(uuid, uuid) from public, anon, authenticated;

-- The staff photo shown on the kiosk after a correct entry. Main has no staff
-- photo store yet (staff profiles show initials avatars); this is the single
-- place a staff photo source plugs in. Returns null until then.
create or replace function private.staff_photo_url(p_agency uuid, p_staff uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select null::text;
$$;

revoke all on function private.staff_photo_url(uuid, uuid) from public, anon, authenticated;

-- Digits only, leading zeros dropped: "0105" and "105" are the same number.
create or replace function private.normalize_kiosk_employee_number(p_value text)
returns text
language sql immutable set search_path = '' as $$
  select nullif(ltrim(regexp_replace(coalesce(p_value, ''), '\s', '', 'g'), '0'), '');
$$;

revoke all on function private.normalize_kiosk_employee_number(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Kiosk verification: employee number + last 4 -> yes/no.
-- ----------------------------------------------------------------------------

drop function if exists public.verify_kiosk_pin(text, text, text);

create or replace function public.verify_kiosk_credential(
  p_token text,
  p_employee_number text,
  p_ssn_last4 text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token public.hr_kiosk_tokens;
  v_key text;
  v_number integer;
  v_staff uuid;
  v_lock private.hr_kiosk_credential_lockouts;
  v_expected text;
  v_attempts integer;
  v_locked_until timestamptz;
  v_pass text;
  v_pass_expires timestamptz;
  v_name text;
  v_detail text;
begin
  select * into v_token from public.hr_kiosk_tokens t
  where t.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and t.active and t.revoked_at is null
  limit 1;
  if v_token.id is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;

  v_key := private.normalize_kiosk_employee_number(p_employee_number);
  if v_key is null or v_key !~ '^[0-9]{1,12}$' then
    insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event, detail)
    values (v_token.agency_id, v_token.site_id, v_token.id, left(coalesce(p_employee_number, ''), 20),
            'credential_failed', 'not an employee number');
    return jsonb_build_object('ok', false, 'reason', 'bad_credential', 'attempts_left', null);
  end if;

  -- One verification per number at a time, so the failure count is exact.
  perform pg_advisory_xact_lock(hashtextextended('kiosk_credential:' || v_token.agency_id::text || ':' || v_key, 0));

  select * into v_lock from private.hr_kiosk_credential_lockouts l
    where l.agency_id = v_token.agency_id and l.employee_number = v_key;

  if v_lock.locked_until is not null and v_lock.locked_until > now() then
    insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event, detail)
    values (v_token.agency_id, v_token.site_id, v_token.id, v_key, 'credential_failed', 'refused: number is locked');
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', v_lock.locked_until);
  end if;
  -- A lock whose window has passed is cleared: the count starts over.
  if v_lock.locked_until is not null then
    v_lock.failed_attempts := 0;
  end if;

  if length(v_key) <= 9 then
    v_number := v_key::integer;
  end if;

  select e.staff_id into v_staff
  from public.hr_staff_employee_numbers e
  join public.memberships m on m.agency_id = e.agency_id and m.user_id = e.staff_id
  join public.profiles p on p.id = e.staff_id and p.active and p.deleted_at is null
  where e.agency_id = v_token.agency_id and e.employee_number = v_number
  limit 1;

  if v_staff is not null then
    select k.last4 into v_expected from private.kiosk_ssn_last4(v_token.agency_id, v_staff) k;
    if v_expected is null then
      insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event, detail)
      values (v_token.agency_id, v_token.site_id, v_token.id, v_key, 'credential_missing',
              'no SSN last 4 on the staff record');
      return jsonb_build_object('ok', false, 'reason', 'credential_missing');
    end if;
  end if;

  if v_staff is not null and coalesce(p_ssn_last4, '') ~ '^[0-9]{4}$' and p_ssn_last4 = v_expected then
    delete from private.hr_kiosk_credential_lockouts l
      where l.agency_id = v_token.agency_id and l.employee_number = v_key;
    update public.hr_kiosk_tokens set last_used_at = now() where id = v_token.id;
    insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event)
    values (v_token.agency_id, v_token.site_id, v_token.id, v_key, 'credential_ok');

    -- The clock pass: raw value to the kiosk once, only its digest stored.
    delete from private.hr_kiosk_clock_passes where issued_at < now() - interval '8 days';
    v_pass := encode(extensions.gen_random_bytes(32), 'hex');
    v_pass_expires := now() + interval '15 minutes';
    insert into private.hr_kiosk_clock_passes (pass_hash, agency_id, site_id, token_id, staff_id, issued_at, expires_at)
    values (encode(extensions.digest(v_pass, 'sha256'), 'hex'), v_token.agency_id, v_token.site_id,
            v_token.id, v_staff, now(), v_pass_expires);

    select p.full_name into v_name from public.profiles p where p.id = v_staff;
    return jsonb_build_object(
      'ok', true,
      'staff_id', v_staff,
      'display_name', v_name,
      'photo_url', private.staff_photo_url(v_token.agency_id, v_staff),
      'pass', v_pass,
      'pass_expires_at', v_pass_expires
    );
  end if;

  -- Unknown number or wrong last 4: one shape, one count.
  v_attempts := coalesce(v_lock.failed_attempts, 0) + 1;
  v_locked_until := case when v_attempts >= 5 then now() + interval '15 minutes' end;
  insert into private.hr_kiosk_credential_lockouts (agency_id, employee_number, failed_attempts, locked_until, last_failed_at)
  values (v_token.agency_id, v_key, v_attempts, v_locked_until, now())
  on conflict (agency_id, employee_number) do update
    set failed_attempts = excluded.failed_attempts,
        locked_until = excluded.locked_until,
        last_failed_at = excluded.last_failed_at;

  -- HR's audit may say which half failed; the kiosk response never does.
  v_detail := case when v_staff is null then 'no active staff member holds this number'
                   else 'last 4 did not match' end;
  if v_locked_until is not null then
    insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event, detail)
    values (v_token.agency_id, v_token.site_id, v_token.id, v_key, 'credential_locked',
            format('%s; locked for 15 minutes after %s failed attempts', v_detail, v_attempts));
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', v_locked_until);
  end if;

  insert into public.hr_kiosk_audit (agency_id, site_id, token_id, employee_id_number, event, detail)
  values (v_token.agency_id, v_token.site_id, v_token.id, v_key, 'credential_failed',
          format('%s; %s of 5 attempts used', v_detail, v_attempts));
  return jsonb_build_object('ok', false, 'reason', 'bad_credential', 'attempts_left', 5 - v_attempts);
end;
$$;

comment on function public.verify_kiosk_credential(text, text, text) is
  'T262 kiosk sign-in: employee number + SSN last 4 checked server-side. Returns yes/no (plus name, photo and a clock pass on yes). The last 4 is never returned, stored from this input, or logged.';

revoke all on function public.verify_kiosk_credential(text, text, text) from public;
grant execute on function public.verify_kiosk_credential(text, text, text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Punch writing: needs a clock pass. Replaces submit_kiosk_punch(token,
-- staff_id, ...), which let any holder of a kiosk token punch anyone.
-- ----------------------------------------------------------------------------

drop function if exists public.submit_kiosk_punch(text, uuid, text, timestamptz, text, uuid, jsonb, text, uuid, boolean);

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
  'Kiosk punch submission (T262). Needs an active kiosk token AND a clock pass from verify_kiosk_credential on that token; the staff member comes from the pass. The punch keeps the device time inside the pass window. verification_method is always kiosk_pin; remote derives false.';

revoke all on function public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean) from public;
grant execute on function public.submit_kiosk_punch(text, text, text, timestamptz, text, uuid, jsonb, text, uuid, boolean) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- HR: sign-in status per staff member, add / correct / remove the last 4.
-- ----------------------------------------------------------------------------

create or replace function private.clock_sign_in_row(p_agency uuid, p_staff uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_number integer;
  v_source text;
  v_locked timestamptz;
  v_name text;
begin
  select e.employee_number into v_number from public.hr_staff_employee_numbers e
    where e.agency_id = p_agency and e.staff_id = p_staff;
  select k.source into v_source from private.kiosk_ssn_last4(p_agency, p_staff) k;
  if v_number is not null then
    select l.locked_until into v_locked from private.hr_kiosk_credential_lockouts l
      where l.agency_id = p_agency and l.employee_number = v_number::text and l.locked_until > now();
  end if;
  select p.full_name into v_name from public.profiles p where p.id = p_staff;
  return jsonb_build_object(
    'staffId', p_staff,
    'fullName', v_name,
    'employeeNumber', v_number,
    'last4Source', v_source,
    'lockedUntil', v_locked);
end;
$$;

revoke all on function private.clock_sign_in_row(uuid, uuid) from public, anon, authenticated;

create or replace function public.clock_sign_in_manage(
  p_agency uuid,
  p_action text,
  p_staff uuid default null,
  p_last4 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before text;
  v_name text;
  v_number integer;
  v_action text;
  v_detail text;
  v_digits text;
begin
  if auth.uid() is null or not private.has_agency(p_agency) or not private.can_manage_candidates(p_agency) then
    raise exception 'Only HR can see or change the last 4 used for clock sign-in.' using errcode = '42501';
  end if;

  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(private.clock_sign_in_row(p_agency, m.user_id) order by p.full_name, m.user_id)
      from public.memberships m
      join public.profiles p on p.id = m.user_id and p.deleted_at is null
      where m.agency_id = p_agency
    ), '[]'::jsonb);
  end if;

  if p_action not in ('set', 'clear', 'unlock') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  if p_staff is null or not exists (
    select 1 from public.memberships m where m.agency_id = p_agency and m.user_id = p_staff
  ) then
    raise exception 'That person is not a member of this agency.' using errcode = '22023';
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_name
    from public.profiles p where p.id = p_staff;
  v_name := coalesce(v_name, 'a staff member');

  if p_action = 'unlock' then
    select e.employee_number into v_number from public.hr_staff_employee_numbers e
      where e.agency_id = p_agency and e.staff_id = p_staff;
    if v_number is not null then
      delete from private.hr_kiosk_credential_lockouts l
        where l.agency_id = p_agency and l.employee_number = v_number::text;
    end if;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (p_agency, auth.uid(), 'employee.clock_sign_in_unlocked', 'profile', p_staff,
            format('Kiosk clock sign-in unlocked for %s.', v_name),
            jsonb_build_object('staff_id', p_staff, 'employee_number', v_number));
    return private.clock_sign_in_row(p_agency, p_staff);
  end if;

  select k.last4 into v_before from private.kiosk_ssn_last4(p_agency, p_staff) k;

  if p_action = 'set' then
    v_digits := regexp_replace(coalesce(p_last4, ''), '[\s-]', '', 'g');
    if v_digits !~ '^[0-9]{4}$' or v_digits = '0000' then
      raise exception 'Enter the last 4 digits of the Social Security number.' using errcode = '22023';
    end if;
    insert into private.hr_staff_ssn_last4 (agency_id, staff_id, last4, updated_by, updated_at)
    values (p_agency, p_staff, v_digits, auth.uid(), now())
    on conflict (agency_id, staff_id) do update
      set last4 = excluded.last4, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    v_action := case when v_before is null then 'employee.clock_ssn_last4_added' else 'employee.clock_ssn_last4_corrected' end;
    v_detail := case when v_before is null
      then format('Last 4 of the SSN added to %s''s staff record for kiosk clock sign-in.', v_name)
      else format('Last 4 of the SSN corrected on %s''s staff record for kiosk clock sign-in.', v_name) end;
  else
    if not exists (select 1 from private.hr_staff_ssn_last4 h where h.agency_id = p_agency and h.staff_id = p_staff) then
      return private.clock_sign_in_row(p_agency, p_staff);
    end if;
    delete from private.hr_staff_ssn_last4 h where h.agency_id = p_agency and h.staff_id = p_staff;
    v_action := 'employee.clock_ssn_last4_removed';
    v_detail := format('HR-entered last 4 of the SSN removed from %s''s staff record.', v_name);
  end if;

  -- Never the digits: the person, the change, and where the value now comes from.
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency, auth.uid(), v_action, 'profile', p_staff, v_detail,
          jsonb_build_object('staff_id', p_staff,
            'source_after', (select k.source from private.kiosk_ssn_last4(p_agency, p_staff) k)));
  return private.clock_sign_in_row(p_agency, p_staff);
end;
$$;

comment on function public.clock_sign_in_manage(uuid, text, uuid, text) is
  'T262 HR seat (private.can_manage_candidates): list clock sign-in status, set/clear the HR-entered SSN last 4, unlock a locked number. Never returns the digits; every change is Activity-logged without them.';

revoke all on function public.clock_sign_in_manage(uuid, text, uuid, text) from public, anon;
grant execute on function public.clock_sign_in_manage(uuid, text, uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Guardrail.
-- ----------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['hr_staff_ssn_last4', 'hr_kiosk_credential_lockouts', 'hr_kiosk_clock_passes']
  loop
    if to_regclass('private.' || t) is null then
      raise exception 'T262 migration guard: private.% is missing', t;
    end if;
    if not (select c.relrowsecurity and c.relforcerowsecurity from pg_class c where c.oid = ('private.' || t)::regclass) then
      raise exception 'T262 migration guard: private.% lacks forced row level security', t;
    end if;
  end loop;
  if to_regprocedure('public.verify_kiosk_pin(text, text, text)') is not null then
    raise exception 'T262 migration guard: the retired verify_kiosk_pin still exists';
  end if;
  if to_regprocedure('public.submit_kiosk_punch(text, uuid, text, timestamptz, text, uuid, jsonb, text, uuid, boolean)') is not null then
    raise exception 'T262 migration guard: the token-only submit_kiosk_punch still exists';
  end if;
  if to_regprocedure('private.staff_ssn_last4(uuid, uuid)') is null then
    raise exception 'T262 migration guard: T263''s private.staff_ssn_last4 is missing';
  end if;
end;
$$;

commit;
