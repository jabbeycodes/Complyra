-- ============================================================================
-- Lateness balance (2026-12-02). Production kept only an audit line for each
-- late clock-in, so no balance fell and no write-up was ever flagged.
--
-- Reaching the agency's write-up number tells the managers to review one; it
-- never issues it. A corrective action a manager files while the balance is
-- at that number returns the balance to 0 (when the agency's rule says so).
-- Waiving is simply not filing, and leaves the balance alone.
-- Points start from this migration; older audit lines are not counted.
-- ============================================================================

create table public.hr_lateness_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  kind text not null check (kind in ('late_recording', 'late_note', 'late_clock_in')),
  points integer not null check (points > 0),
  occurred_at timestamptz not null default clock_timestamp(),
  source_key text not null,
  unique (agency_id, source_key)
);

create index hr_lateness_events_staff_idx
  on public.hr_lateness_events (agency_id, staff_id, occurred_at);

alter table public.hr_lateness_events enable row level security;
alter table public.hr_lateness_events force row level security;

create policy hr_lateness_events_select on public.hr_lateness_events
for select to authenticated
using (
  (staff_id = auth.uid() and (select private.has_agency(agency_id)))
  or (select private.hr_subject_team_visible(agency_id, staff_id))
);

revoke all on public.hr_lateness_events from anon, authenticated;
grant select on public.hr_lateness_events to authenticated;

alter table public.hr_staff_corrective_actions
  add column if not exists resets_lateness_at timestamptz;

comment on column public.hr_staff_corrective_actions.resets_lateness_at is
  'Set by the server when this was filed at the write-up balance. Points up to this moment are settled.';

create or replace function private.lateness_balance(p_agency_id uuid, p_staff_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(e.points), 0)::integer
  from public.hr_lateness_events e
  where e.agency_id = p_agency_id
    and e.staff_id = p_staff_id
    and (
      coalesce(private.rule_value(p_agency_id, null, 'accountability.reset_after_writeup') #>> '{}', 'true') = 'false'
      or e.occurred_at > coalesce((
        select max(a.resets_lateness_at)
        from public.hr_staff_corrective_actions a
        where a.agency_id = p_agency_id and a.staff_id = p_staff_id
      ), '-infinity'::timestamptz)
    );
$$;

revoke all on function private.lateness_balance(uuid, uuid) from public;

create or replace function private.mark_lateness_writeup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.resets_lateness_at := null;
  -- A replacement for an earlier record is not a second write-up.
  if new.supersedes_id is null
     and private.lateness_balance(new.agency_id, new.staff_id) >= coalesce(
       private.rule_number(new.agency_id, null, 'accountability.writeup_threshold'), 10) then
    new.resets_lateness_at := clock_timestamp();
  end if;
  return new;
end;
$$;

create trigger hr_staff_corrective_actions_lateness
before insert on public.hr_staff_corrective_actions
for each row execute function private.mark_lateness_writeup();

-- The column is the server's: a later edit cannot set or clear it.
create or replace function private.keep_lateness_writeup()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.resets_lateness_at := old.resets_lateness_at;
  return new;
end;
$$;

create trigger hr_staff_corrective_actions_lateness_keep
before update on public.hr_staff_corrective_actions
for each row execute function private.keep_lateness_writeup();

-- ----------------------------------------------------------------------------
-- Posting one point. Only the two entry points below call this.
-- ----------------------------------------------------------------------------

create or replace function private.post_late_clock_in(
  p_agency_id uuid, p_site_id uuid, p_staff_id uuid,
  p_scheduled_start timestamptz, p_punched_at timestamptz, p_source_key text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_minutes integer := greatest(0, coalesce(private.rule_number(p_agency_id, p_site_id, 'accountability.late_clock_in_minutes'), 15)::integer);
  v_points integer := greatest(1, coalesce(private.rule_number(p_agency_id, p_site_id, 'accountability.points_per_late_item'), 1)::integer);
  v_threshold integer := coalesce(private.rule_number(p_agency_id, null, 'accountability.writeup_threshold'), 10)::integer;
  v_balance integer;
  v_before integer;
  v_warning integer;
  v_body text;
begin
  -- On time, or exactly at the saved minutes, is not late.
  if p_punched_at <= p_scheduled_start + make_interval(mins => v_minutes) then
    return false;
  end if;

  -- One at a time per person, so two points cannot read the same balance.
  perform pg_advisory_xact_lock(hashtextextended(p_agency_id::text || p_staff_id::text, 0));

  insert into public.hr_lateness_events (agency_id, staff_id, site_id, kind, points, source_key)
  values (p_agency_id, p_staff_id, p_site_id, 'late_clock_in', v_points, p_source_key)
  on conflict (agency_id, source_key) do nothing;
  if not found then
    return false;
  end if;

  v_balance := private.lateness_balance(p_agency_id, p_staff_id);
  v_before := v_balance - v_points;
  v_body := format('Clocking in more than %s minutes late costs %s point. Your lateness balance is now -%s.',
    v_minutes, v_points, v_balance);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (p_agency_id, p_staff_id, 'accountability.point', 'profile', p_staff_id,
    format('Late clock-in costs %s point. balance=-%s source=%s', v_points, v_balance, p_source_key));

  insert into public.notifications
    (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values
    (p_agency_id, p_staff_id, null, 'accountability.warning', 'Late clock-in', v_body, '/hub', 'profile', p_source_key, p_source_key)
  on conflict (agency_id, dedupe_key) do nothing;

  if v_before < v_threshold and v_balance >= v_threshold then
    insert into public.notifications
      (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select p_agency_id, people.user_id, null, 'accountability.writeup', 'Lateness write-up to review',
      case when people.user_id = p_staff_id
        then format('Your lateness balance reached -%s. A manager will review a write-up.', v_balance)
        else format('%s reached a lateness balance of -%s. Review whether a write-up is due.',
          coalesce((select full_name from public.profiles where id = p_staff_id), 'A staff member'), v_balance)
      end,
      '/hub', 'profile', p_source_key,
      'accountability.writeup:' || p_source_key || ':' || people.user_id
    from (
      select p_staff_id as user_id
      union
      select m.user_id
      from public.memberships m
      where m.agency_id = p_agency_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
        and (
          m.role_key in ('administrator', 'program_manager', 'hr')
          or (m.role_key = 'house_manager' and m.site_id in (
            select p_site_id
            union
            select sm.site_id from public.memberships sm
            where sm.agency_id = p_agency_id and sm.user_id = p_staff_id
          ))
        )
    ) people
    on conflict (agency_id, dedupe_key) do nothing;
  else
    select max(level.value::integer) into v_warning
    from jsonb_array_elements_text(
      coalesce(private.rule_value(p_agency_id, null, 'accountability.warning_levels'), '[5,8,9]'::jsonb)) level
    where level.value::integer > v_before and level.value::integer <= v_balance;
    if v_warning is not null then
      insert into public.notifications
        (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
      values
        (p_agency_id, p_staff_id, null, 'accountability.warning', 'Lateness warning',
         format('Your lateness balance reached -%s. A write-up is reviewed at -%s.', v_warning, v_threshold),
         '/hub', 'profile', p_source_key, 'accountability.warning:' || p_source_key || ':' || v_warning)
      on conflict (agency_id, dedupe_key) do nothing;
    end if;
  end if;
  return true;
end;
$$;

revoke all on function private.post_late_clock_in(uuid, uuid, uuid, timestamptz, timestamptz, text) from public;

create or replace function public.note_late_clock_in(
  p_agency_id uuid, p_staff_id uuid, p_scheduled_start timestamptz,
  p_punched_at timestamptz, p_source_key text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site uuid;
  v_source text := left(btrim(coalesce(p_source_key, '')), 200);
begin
  if auth.uid() is null or not private.has_agency(p_agency_id)
     or (p_staff_id <> auth.uid() and not private.hr_subject_team_visible(p_agency_id, p_staff_id)) then
    raise exception 'You cannot record a clock-in point for someone else.' using errcode = '42501';
  end if;
  if v_source = '' or p_scheduled_start is null then
    return false;
  end if;
  -- The point follows a real clock-in.
  select p.site_id into v_site
  from public.hr_punches p
  where p.agency_id = p_agency_id and p.staff_id = p_staff_id
    and p.kind = 'in' and p.punched_at = p_punched_at
  limit 1;
  if not found then
    return false;
  end if;
  return private.post_late_clock_in(p_agency_id, v_site, p_staff_id, p_scheduled_start, p_punched_at, v_source);
end;
$$;

revoke all on function public.note_late_clock_in(uuid, uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.note_late_clock_in(uuid, uuid, timestamptz, timestamptz, text) to authenticated;

-- What a person, or their manager, may see.
create or replace function public.lateness_balance(p_agency_id uuid, p_staff_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not private.has_agency(p_agency_id)
     or (p_staff_id <> auth.uid() and not private.hr_subject_team_visible(p_agency_id, p_staff_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return private.lateness_balance(p_agency_id, p_staff_id);
end;
$$;

revoke all on function public.lateness_balance(uuid, uuid) from public, anon;
grant execute on function public.lateness_balance(uuid, uuid) to authenticated;

create or replace function public.note_kiosk_late_clock_in(
  p_token text,
  p_staff_id uuid,
  p_scheduled_start timestamptz,
  p_punched_at timestamptz,
  p_source_key text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token public.hr_kiosk_tokens%rowtype;
  v_source text := left(btrim(coalesce(p_source_key, '')), 200);
begin
  if v_source = '' or p_scheduled_start is null or p_punched_at is null then
    return false;
  end if;

  select * into v_token
  from public.hr_kiosk_tokens
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and active
    and revoked_at is null
  limit 1;
  if v_token.id is null then
    raise exception 'invalid kiosk token';
  end if;

  if not exists (
    select 1 from public.memberships m
    where m.user_id = p_staff_id and m.agency_id = v_token.agency_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  ) then
    return false;
  end if;

  -- The point follows a real kiosk clock-in. A token alone cannot invent one.
  if not exists (
    select 1 from public.hr_punches p
    where p.agency_id = v_token.agency_id and p.site_id = v_token.site_id
      and p.staff_id = p_staff_id and p.kind = 'in'
      and p.verification_method = 'kiosk_pin' and p.punched_at = p_punched_at
  ) then
    return false;
  end if;

  return private.post_late_clock_in(
    v_token.agency_id, v_token.site_id, p_staff_id, p_scheduled_start, p_punched_at, v_source);
end;
$$;
