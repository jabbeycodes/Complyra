-- Points ledger: late notes, late medication recording and late clock-ins
-- become lasting rows with a balance, warnings, disputes and write-ups.
--
-- The database adds points itself, from the saved record and its own clock.
-- A ledger problem never blocks saving a note, a dose or a punch. Nothing is
-- charged for work that was due before this migration ran.
begin;

-- 1. Agency setting -------------------------------------------------------

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('accountability.roles_charged', 'accountability', 'Who can lose points', 'Direct support professionals only, with house managers, or every role.', 'enum', '', '"dsp_and_house_manager"', null, null, '{dsp,dsp_and_house_manager,everyone}', false, 'agency', 5)
on conflict (key) do nothing;

-- 2. Tables ---------------------------------------------------------------

create table public.lateness_writeups (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'flagged' check (status in ('flagged','issued','waived','withdrawn')),
  balance integer not null,
  level text,
  reason text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  balance_reset boolean not null default false,
  corrective_action_id uuid references public.hr_staff_corrective_actions(id) on delete set null,
  flagged_at timestamptz not null default now()
);
create unique index lateness_writeups_one_open
  on public.lateness_writeups (agency_id, user_id) where status = 'flagged';

create table public.lateness_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  site_id uuid references public.sites(id) on delete set null,
  kind text not null check (kind in ('late_note','late_recording','late_clock_in')),
  points integer not null check (points > 0),
  occurred_at timestamptz not null default now(),
  due_at timestamptz not null,
  source_key text not null,
  dispute_until timestamptz not null,
  dispute_reason text,
  disputed_at timestamptz,
  decision text check (decision in ('kept','removed')),
  decision_reason text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  -- The issued write-up this point went into. The balance drops the point
  -- only when that write-up reset the balance.
  writeup_id uuid references public.lateness_writeups(id) on delete set null,
  cleared boolean not null default false,
  unique (agency_id, source_key)
);
create index lateness_events_user on public.lateness_events (agency_id, user_id, occurred_at desc);

alter table public.lateness_events enable row level security;
alter table public.lateness_events force row level security;
alter table public.lateness_writeups enable row level security;
alter table public.lateness_writeups force row level security;
revoke all on public.lateness_events, public.lateness_writeups from anon, authenticated;
grant select on public.lateness_events, public.lateness_writeups to authenticated;
grant all on public.lateness_events, public.lateness_writeups to service_role;

create policy lateness_events_select on public.lateness_events for select to authenticated
  using ((select private.has_agency(agency_id))
    and private.performance_subject_visible(agency_id, user_id));
create policy lateness_writeups_select on public.lateness_writeups for select to authenticated
  using ((select private.has_agency(agency_id))
    and private.performance_subject_visible(agency_id, user_id));

-- 3. Helpers --------------------------------------------------------------

-- The moment this migration ran. Earlier work is never charged.
do $$
begin
  execute format(
    'create or replace function private.lateness_started_at() returns timestamptz language sql immutable as %L',
    format('select %L::timestamptz', now()));
end $$;

create or replace function private.lateness_balance(p_agency_id uuid, p_user_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(sum(points), 0)::integer from lateness_events
  where agency_id = p_agency_id and user_id = p_user_id
    and decision is distinct from 'removed' and not cleared;
$$;

-- Points that have not gone into an issued write-up yet.
create or replace function private.lateness_toward_writeup(p_agency_id uuid, p_user_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(sum(points), 0)::integer from lateness_events
  where agency_id = p_agency_id and user_id = p_user_id
    and decision is distinct from 'removed' and writeup_id is null;
$$;

create or replace function private.lateness_charged(p_agency_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    where m.agency_id = p_agency_id and m.user_id = p_user_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and case coalesce(private.rule_value(p_agency_id, null, 'accountability.roles_charged') #>> '{}', 'dsp_and_house_manager')
        when 'everyone' then true
        when 'dsp' then m.role_key = 'dsp'
        else m.role_key in ('dsp','house_manager')
      end
  );
$$;

create or replace function private.lateness_notify(
  p_agency_id uuid, p_user_id uuid, p_type text, p_title text, p_body text,
  p_entity_id uuid, p_dedupe text
) returns void language sql security definer set search_path = public as $$
  insert into notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (p_agency_id, p_user_id, p_type, p_title, p_body, '/hub', 'lateness', p_entity_id::text, p_dedupe)
  on conflict (agency_id, dedupe_key) do nothing;
$$;

-- The people who decide for this staff member: the home's managers, the
-- program managers and the administrators. Never the staff member.
create or replace function private.lateness_notify_managers(
  p_agency_id uuid, p_user_id uuid, p_type text, p_title text, p_body text,
  p_entity_id uuid, p_dedupe text
) returns void language sql security definer set search_path = public as $$
  select private.lateness_notify(p_agency_id, r.user_id, p_type, p_title, p_body, p_entity_id, p_dedupe || ':' || r.user_id)
  from (
    select distinct m.user_id
    from memberships m
    where m.agency_id = p_agency_id and m.user_id <> p_user_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and (m.role_key in ('administrator','program_manager')
        or (m.role_key = 'house_manager' and exists (
          select 1 from memberships s
          where s.agency_id = p_agency_id and s.user_id = p_user_id and s.site_id is not null
            and (s.expires_on is null or s.expires_on >= (now() at time zone 'America/Chicago')::date)
            and (m.site_id is null or m.site_id = s.site_id))))
  ) r;
$$;

create or replace function private.lateness_lock(p_agency_id uuid, p_user_id uuid)
returns void language sql as $$
  select pg_advisory_xact_lock(hashtextextended('lateness:' || p_agency_id || ':' || p_user_id, 0));
$$;

create or replace function private.lateness_name(p_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(full_name), '') from profiles where id = p_user_id), 'A staff member');
$$;

-- Adds one late item. The same source is never charged twice.
create or replace function private.post_lateness(
  p_agency_id uuid, p_user_id uuid, p_site_id uuid, p_kind text,
  p_due_at timestamptz, p_source_key text, p_title text, p_body text, p_type text
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_points integer;
  v_threshold integer;
  v_before integer;
  v_after integer;
  v_event lateness_events%rowtype;
  v_warning integer;
  v_writeup uuid;
begin
  if p_due_at < private.lateness_started_at() then return; end if;
  if not private.lateness_charged(p_agency_id, p_user_id) then return; end if;
  perform private.lateness_lock(p_agency_id, p_user_id);

  v_points := greatest(1, coalesce(private.rule_number(p_agency_id, null, 'accountability.points_per_late_item'), 1))::integer;
  v_threshold := greatest(1, coalesce(private.rule_number(p_agency_id, null, 'accountability.writeup_threshold'), 10))::integer;
  v_before := private.lateness_balance(p_agency_id, p_user_id);

  insert into lateness_events (agency_id, user_id, site_id, kind, points, due_at, source_key, dispute_until)
  values (p_agency_id, p_user_id, p_site_id, p_kind, v_points, p_due_at, p_source_key,
    now() + make_interval(days => greatest(0, coalesce(private.rule_number(p_agency_id, null, 'accountability.dispute_window_days'), 7))::integer))
  on conflict (agency_id, source_key) do nothing
  returning * into v_event;
  if v_event.id is null then return; end if;

  v_after := v_before + v_points;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (p_agency_id, p_user_id, 'accountability.point', 'profile', p_user_id,
    format('%s: -%s, balance -%s. source=%s', p_title, v_points, v_after, p_source_key));
  perform private.lateness_notify(p_agency_id, p_user_id, p_type, p_title,
    format('%s This costs %s %s. Your balance is -%s.', p_body, v_points,
      case when v_points = 1 then 'point' else 'points' end, v_after)
    || case when v_event.dispute_until > now()
      then format(' You can dispute it until %s.', to_char(v_event.dispute_until at time zone 'America/Chicago', 'Mon FMDD'))
      else '' end,
    v_event.id, p_source_key);

  if private.lateness_toward_writeup(p_agency_id, p_user_id) >= v_threshold then
    insert into lateness_writeups (agency_id, user_id, balance)
    values (p_agency_id, p_user_id, v_after)
    on conflict (agency_id, user_id) where status = 'flagged' do nothing
    returning id into v_writeup;
    if v_writeup is not null then
      perform private.lateness_notify(p_agency_id, p_user_id, 'accountability.writeup', 'Write-up due',
        format('Your balance reached -%s. A manager will review it with you.', v_after),
        v_writeup, 'accountability.writeup:' || v_writeup || ':' || p_user_id);
      perform private.lateness_notify_managers(p_agency_id, p_user_id, 'accountability.writeup', 'Write-up due',
        format('%s reached -%s. Issue or waive the write-up.', private.lateness_name(p_user_id), v_after),
        v_writeup, 'accountability.writeup:' || v_writeup);
    end if;
    return;
  end if;

  select max(level) into v_warning
  from (
    select (value #>> '{}')::integer as level
    from jsonb_array_elements(
      case jsonb_typeof(private.rule_value(p_agency_id, null, 'accountability.warning_levels'))
        when 'array' then private.rule_value(p_agency_id, null, 'accountability.warning_levels')
        else '[]'::jsonb end)
  ) levels
  where level > v_before and level <= v_after;
  if v_warning is not null then
    perform private.lateness_notify(p_agency_id, p_user_id, 'accountability.warning', 'Lateness warning',
      format('Your balance is -%s. A write-up is due at -%s.', v_after, v_threshold),
      v_event.id, 'accountability.warning:' || v_event.id);
  end if;
end;
$$;

-- Removes a point. An open write-up that is no longer earned is withdrawn.
create or replace function private.remove_lateness(p_event_id uuid, p_actor uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event lateness_events%rowtype;
begin
  select * into v_event from lateness_events where id = p_event_id;
  if v_event.id is null then return; end if;
  perform private.lateness_lock(v_event.agency_id, v_event.user_id);
  update lateness_events
    set decision = 'removed', decision_reason = p_reason, decided_by = p_actor,
        decided_by_name = case when p_actor is null then 'Timecard' else private.lateness_name(p_actor) end,
        decided_at = now()
    where id = p_event_id and decision is distinct from 'removed';
  if not found then return; end if;

  update lateness_writeups
    set status = 'withdrawn', decided_at = now(), reason = 'A point was removed.'
    where agency_id = v_event.agency_id and user_id = v_event.user_id and status = 'flagged'
      and private.lateness_toward_writeup(v_event.agency_id, v_event.user_id)
        < greatest(1, coalesce(private.rule_number(v_event.agency_id, null, 'accountability.writeup_threshold'), 10));

  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_event.agency_id, p_actor, 'accountability.point_removed', 'profile', v_event.user_id,
    format('Point removed: %s source=%s', p_reason, v_event.source_key));
  perform private.lateness_notify(v_event.agency_id, v_event.user_id, 'accountability.dispute', 'Point removed',
    format('%s Your balance is -%s.', p_reason, private.lateness_balance(v_event.agency_id, v_event.user_id)),
    v_event.id, 'accountability.removed:' || v_event.id);
end;
$$;

-- 4. What charges a point -------------------------------------------------

create or replace function private.lateness_block(p_shift text)
returns text language sql immutable as $$
  select case
    when s = 'day' or s like 'day %' or s in ('7a–3p','7a-3p') then 'day'
    when s = 'evening' or s like 'evening %' or s in ('3p–11p','3p-11p') then 'evening'
    when s = 'overnight' or s like 'overnight %' or s in ('11p–7a','11p-7a') then 'overnight'
  end
  from (select lower(btrim(coalesce(p_shift, ''))) as s) x;
$$;

-- When a shift block ends at this home. Mirror of shiftBlocksFromStarts in
-- src/data/dueItems.ts: a clock that cannot be used falls back to 6, 2 and 10.
create or replace function private.lateness_block_end(p_site_id uuid, p_date date, p_block text)
returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := coalesce((select facts from site_facts where site_id = p_site_id), '{}'::jsonb);
  t constant text := '^([01]?\d|2[0-3]):[0-5]\d$';
  v_names constant text[] := array['day','evening','overnight'];
  v_index integer := array_position(v_names, p_block);
  v_starts integer[] := '{}';
  v_ends integer[] := '{}';
  v_ok boolean := true;
  v_explicit boolean := false;
  v_start text;
  v_end text;
  v_minute integer;
begin
  if v_index is null then return null; end if;
  for i in 1..3 loop
    v_start := coalesce(f->>(v_names[i] || 'ShiftStart'), '');
    v_end := coalesce(f->>(v_names[i] || 'ShiftEnd'), '');
    if v_start !~ t then v_ok := false; exit; end if;
    v_starts := v_starts || (split_part(v_start, ':', 1)::integer * 60 + split_part(v_start, ':', 2)::integer);
    if v_end <> '' then v_explicit := true; end if;
    v_ends := v_ends || case when v_end ~ t
      then split_part(v_end, ':', 1)::integer * 60 + split_part(v_end, ':', 2)::integer end;
  end loop;

  if v_ok and v_explicit then
    for i in 1..3 loop
      if v_ends[i] is null then v_ok := false; exit; end if;
      if v_ends[i] <= v_starts[i] then v_ends[i] := v_ends[i] + 1440; end if;
      if v_ends[i] - v_starts[i] not between 60 and 960 then v_ok := false; end if;
    end loop;
  elsif v_ok then
    if v_starts[3] < v_starts[1] then v_starts[3] := v_starts[3] + 1440; end if;
    v_ok := v_starts[1] < v_starts[2] and v_starts[2] < v_starts[3];
    v_ends := array[v_starts[2], v_starts[3], v_starts[1] + 1440];
  end if;
  v_minute := case when v_ok then v_ends[v_index] else (array[840, 1320, 1800])[v_index] end;
  return (p_date + make_interval(mins => v_minute)) at time zone 'America/Chicago';
end;
$$;

create or replace function private.shift_notes_lateness()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_block text := private.lateness_block(new.shift);
  v_site uuid;
  v_end timestamptz;
  v_due timestamptz;
begin
  begin
    -- Imports and service jobs have no signed-in author.
    if auth.uid() is null or new.staff_user_id is distinct from auth.uid() then return null; end if;
    select site_id into v_site from individuals where id = new.individual_id and agency_id = new.agency_id;
    select ends_at into v_end from hr_shifts
      where id = new.hr_shift_id and agency_id = new.agency_id
        and staff_id = new.staff_user_id and status <> 'cancelled';
    v_end := coalesce(v_end, private.lateness_block_end(v_site, new.note_date, v_block));
    if v_end is null then return null; end if;
    v_due := v_end + make_interval(mins => greatest(0, coalesce(
      private.rule_number(new.agency_id, v_site, 'documentation.note_grace_minutes'), 5))::integer);
    if now() > v_due then
      perform private.post_lateness(new.agency_id, new.staff_user_id, v_site, 'late_note', v_due,
        format('late_note:%s:%s:%s:%s', new.individual_id, new.note_date,
          coalesce(v_block, new.hr_shift_id::text), new.staff_user_id),
        'Late shift note',
        format('The %s note for %s was saved after the grace period.', new.shift, to_char(new.note_date, 'Mon FMDD')),
        'accountability.warning');
    end if;
  exception when others then
    raise warning 'points ledger: shift note % not checked: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger shift_notes_lateness after insert on public.shift_notes
  for each row execute function private.shift_notes_lateness();

create or replace function private.med_dose_marks_lateness()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_site uuid;
  v_due timestamptz;
begin
  begin
    if auth.uid() is null or new.marked_by is distinct from auth.uid() then return null; end if;
    select site_id into v_site from individuals where id = new.individual_id and agency_id = new.agency_id;
    v_due := ((new.dose_date + new.dose_time::time) at time zone 'America/Chicago')
      + make_interval(mins => (
          greatest(0, coalesce(private.rule_number(new.agency_id, v_site, 'medication.window_after_minutes'), 60))
          + 60 * greatest(0, coalesce(private.rule_number(new.agency_id, v_site, 'medication.late_recording_after_hours'), 8))
        )::integer);
    if now() > v_due then
      perform private.post_lateness(new.agency_id, new.marked_by, v_site, 'late_recording', v_due,
        format('med.late_recording:%s:%s:%s', new.medication_id, new.dose_date, new.dose_time),
        'Late medication recording',
        format('The %s dose for %s was recorded late.', new.dose_time, to_char(new.dose_date, 'Mon FMDD')),
        'med.late_recording');
    end if;
  exception when others then
    raise warning 'points ledger: dose % not checked: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger med_dose_marks_lateness after insert on public.med_dose_marks
  for each row execute function private.med_dose_marks_lateness();

-- The first clock-in of a shift decides. Someone still on the clock from an
-- earlier shift is on time. A manager's corrected timecard removes the point;
-- it never adds one.
create or replace function private.hr_punches_lateness()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_shift hr_shifts%rowtype;
  v_first timestamptz;
  v_before text;
  v_minutes integer;
  v_due timestamptz;
  v_event uuid;
  v_own boolean;
begin
  begin
    if new.kind is distinct from 'in' then return null; end if;
    -- Every shift this punch could start, nearest first.
    select * into v_shift from hr_shifts s
      where s.agency_id = new.agency_id and s.staff_id = new.staff_id and s.status <> 'cancelled'
        and new.punched_at >= s.starts_at - interval '4 hours' and new.punched_at < s.ends_at
      order by abs(extract(epoch from (s.starts_at - new.punched_at))) limit 1;
    if v_shift.id is null then return null; end if;

    v_minutes := greatest(0, coalesce(
      private.rule_number(new.agency_id, v_shift.site_id, 'accountability.late_clock_in_minutes'), 15))::integer;
    v_due := v_shift.starts_at + make_interval(mins => v_minutes);

    select p.kind into v_before from hr_punches p
      where p.agency_id = new.agency_id and p.staff_id = new.staff_id
        and p.punched_at <= v_shift.starts_at and p.punched_at > v_shift.starts_at - interval '24 hours'
      order by p.punched_at desc, p.created_at desc limit 1;
    select min(p.punched_at) into v_first from hr_punches p
      where p.agency_id = new.agency_id and p.staff_id = new.staff_id and p.kind = 'in'
        and p.punched_at > v_shift.starts_at and p.punched_at < v_shift.ends_at;

    v_own := new.verification_method = 'kiosk_pin' or auth.uid() = new.staff_id;
    if coalesce(v_before, 'out') = 'out' and v_first > v_due then
      -- An offline kiosk punch is not charged: its time comes from the device.
      if tg_op = 'INSERT' and v_own and not new.offline then
        perform private.post_lateness(new.agency_id, new.staff_id, v_shift.site_id, 'late_clock_in', v_due,
          'late_clock_in:' || v_shift.id,
          'Late clock-in',
          format('You clocked in more than %s minutes after your %s shift started.', v_minutes,
            to_char(v_shift.starts_at at time zone 'America/Chicago', 'Mon FMDD')),
          'accountability.warning');
      end if;
    elsif auth.uid() is not null and auth.uid() <> new.staff_id then
      select id into v_event from lateness_events
        where agency_id = new.agency_id and user_id = new.staff_id
          and source_key = 'late_clock_in:' || v_shift.id and decision is distinct from 'removed';
      if v_event is not null then
        perform private.remove_lateness(v_event, auth.uid(), 'The corrected timecard shows an on-time clock-in.');
      end if;
    end if;
  exception when others then
    raise warning 'points ledger: punch % not checked: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger hr_punches_lateness after insert or update of punched_at, kind, staff_id on public.hr_punches
  for each row execute function private.hr_punches_lateness();

-- 5. What people do -------------------------------------------------------

create or replace function public.lateness_balances(p_agency_id uuid)
returns table (user_id uuid, full_name text, balance integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.has_agency(p_agency_id) then raise exception 'Not allowed'; end if;
  return query
    select e.user_id, private.lateness_name(e.user_id), sum(e.points)::integer
    from lateness_events e
    where e.agency_id = p_agency_id and e.decision is distinct from 'removed' and not e.cleared
      and exists (select 1 from memberships m where m.agency_id = p_agency_id and m.user_id = e.user_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date))
    group by e.user_id;
end;
$$;

create or replace function public.dispute_lateness_event(p_event_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event lateness_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
begin
  select * into v_event from lateness_events where id = p_event_id for update;
  if v_event.id is null or v_event.user_id is distinct from auth.uid()
     or not private.has_agency(v_event.agency_id) then
    raise exception 'You can dispute only your own points.';
  end if;
  if v_event.disputed_at is not null or v_event.decision is not null then
    raise exception 'This point has already been disputed or decided.';
  end if;
  if now() >= v_event.dispute_until then raise exception 'The time to dispute this point has passed.'; end if;
  if v_reason = '' then raise exception 'Say why this point is wrong.'; end if;
  update lateness_events set disputed_at = now(), dispute_reason = v_reason where id = p_event_id;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_event.agency_id, auth.uid(), 'accountability.disputed', 'profile', v_event.user_id,
    'Point disputed. source=' || v_event.source_key);
  perform private.lateness_notify_managers(v_event.agency_id, v_event.user_id, 'accountability.dispute',
    'Point disputed', private.lateness_name(v_event.user_id) || ' disputed a point. Keep or remove it.',
    v_event.id, 'accountability.dispute:' || v_event.id);
end;
$$;

create or replace function public.decide_lateness_event(p_event_id uuid, p_remove boolean, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event lateness_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
begin
  select * into v_event from lateness_events where id = p_event_id;
  if v_event.id is null or not private.has_agency(v_event.agency_id)
     or not private.performance_can_file(v_event.agency_id, v_event.user_id) then
    raise exception 'You cannot decide this point.';
  end if;
  if v_reason = '' then raise exception 'Give a reason.'; end if;
  perform private.lateness_lock(v_event.agency_id, v_event.user_id);
  select * into v_event from lateness_events where id = p_event_id for update;
  if v_event.decision = 'removed' then raise exception 'This point was already removed.'; end if;
  if p_remove then
    perform private.remove_lateness(p_event_id, auth.uid(), v_reason);
    return;
  end if;
  if p_remove is null or v_event.disputed_at is null or v_event.decision is not null then
    raise exception 'There is no open dispute on this point.';
  end if;
  update lateness_events
    set decision = 'kept', decision_reason = v_reason, decided_by = auth.uid(),
        decided_by_name = private.lateness_name(auth.uid()), decided_at = now()
    where id = p_event_id;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_event.agency_id, auth.uid(), 'accountability.point_kept', 'profile', v_event.user_id,
    format('Point kept after dispute: %s source=%s', v_reason, v_event.source_key));
  perform private.lateness_notify(v_event.agency_id, v_event.user_id, 'accountability.dispute', 'Point kept',
    v_reason, v_event.id, 'accountability.kept:' || v_event.id);
end;
$$;

-- Issue: files the corrective action the staff member signs. Waive: nothing
-- is filed and the balance stays, so the next late item flags a new one.
create or replace function public.decide_lateness_writeup(
  p_writeup_id uuid, p_issue boolean, p_level text, p_reason text,
  p_expectations text default '', p_follow_up_date date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_writeup lateness_writeups%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 2000);
  v_reset boolean;
  v_action uuid;
  v_name text := private.lateness_name(auth.uid());
begin
  select * into v_writeup from lateness_writeups where id = p_writeup_id;
  if v_writeup.id is null or not private.has_agency(v_writeup.agency_id)
     or not private.performance_can_file(v_writeup.agency_id, v_writeup.user_id) then
    raise exception 'You cannot decide this write-up.';
  end if;
  if p_issue is null then raise exception 'Choose to issue or waive the write-up.'; end if;
  if v_reason = '' then raise exception 'Give a reason.'; end if;
  perform private.lateness_lock(v_writeup.agency_id, v_writeup.user_id);
  select * into v_writeup from lateness_writeups where id = p_writeup_id for update;
  if v_writeup.status <> 'flagged' then raise exception 'This write-up was already decided.'; end if;

  if not p_issue then
    update lateness_writeups set status = 'waived', reason = v_reason, decided_by = auth.uid(),
      decided_by_name = v_name, decided_at = now() where id = p_writeup_id;
    perform private.lateness_notify(v_writeup.agency_id, v_writeup.user_id, 'accountability.writeup', 'Write-up waived',
      'Your balance did not change. The next late item is reviewed again.',
      v_writeup.id, 'accountability.waived:' || v_writeup.id);
  else
    if btrim(coalesce(p_expectations, '')) = '' then raise exception 'Say what is expected from now on.'; end if;
    insert into hr_staff_corrective_actions
      (agency_id, staff_id, action_date, issuer_id, issuer_name, level, description, expectations, follow_up_date)
    values (v_writeup.agency_id, v_writeup.user_id, (now() at time zone 'America/Chicago')::date,
      auth.uid(), v_name, p_level, v_reason, btrim(p_expectations), p_follow_up_date)
    returning id into v_action;
    v_reset := coalesce((private.rule_value(v_writeup.agency_id, null, 'accountability.reset_after_writeup') #>> '{}')::boolean, true);
    update lateness_writeups set status = 'issued', level = p_level, reason = v_reason, decided_by = auth.uid(),
      decided_by_name = v_name, decided_at = now(), balance_reset = v_reset, corrective_action_id = v_action,
      balance = private.lateness_balance(agency_id, user_id)
      where id = p_writeup_id;
    update lateness_events set writeup_id = p_writeup_id, cleared = cleared or v_reset
      where agency_id = v_writeup.agency_id and user_id = v_writeup.user_id and writeup_id is null
        and decision is distinct from 'removed';
    perform private.lateness_notify(v_writeup.agency_id, v_writeup.user_id, 'accountability.writeup', 'Write-up to sign',
      format('%s issued a write-up (%s). Open Performance to sign it.', v_name, lower(p_level)),
      v_writeup.id, 'accountability.issued:' || v_writeup.id);
    insert into notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (v_writeup.agency_id, 'hr', 'accountability.writeup', 'Write-up issued',
      format('%s issued a write-up (%s) to %s.', v_name, lower(p_level), private.lateness_name(v_writeup.user_id)),
      '/hub', 'lateness', v_writeup.id::text, 'accountability.issued:' || v_writeup.id || ':hr')
    on conflict (agency_id, dedupe_key) do nothing;
  end if;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_writeup.agency_id, auth.uid(),
    case when p_issue then 'accountability.writeup_issued' else 'accountability.writeup_waived' end,
    'profile', v_writeup.user_id, format('%s%s', case when p_issue then p_level || ': ' else '' end, v_reason));
  return v_action;
end;
$$;

-- The clock-in trigger now charges kiosk punches. This stays so an older
-- kiosk page does not fail, and reports whether a point was added.
create or replace function public.note_kiosk_late_clock_in(
  p_token text, p_staff_id uuid, p_scheduled_start timestamptz, p_punched_at timestamptz, p_source_key text
) returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_token hr_kiosk_tokens%rowtype;
begin
  select * into v_token from hr_kiosk_tokens
    where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and active and revoked_at is null limit 1;
  if v_token.id is null then raise exception 'invalid kiosk token'; end if;
  return exists (
    select 1 from lateness_events e join hr_shifts s on e.source_key = 'late_clock_in:' || s.id
    where e.agency_id = v_token.agency_id and e.user_id = p_staff_id and s.starts_at = p_scheduled_start);
end;
$$;

revoke all on function public.lateness_balances(uuid) from public, anon;
revoke all on function public.dispute_lateness_event(uuid, text) from public, anon;
revoke all on function public.decide_lateness_event(uuid, boolean, text) from public, anon;
revoke all on function public.decide_lateness_writeup(uuid, boolean, text, text, text, date) from public, anon;
grant execute on function public.lateness_balances(uuid) to authenticated;
grant execute on function public.dispute_lateness_event(uuid, text) to authenticated;
grant execute on function public.decide_lateness_event(uuid, boolean, text) to authenticated;
grant execute on function public.decide_lateness_writeup(uuid, boolean, text, text, text, date) to authenticated;

-- Only the triggers and the functions above use these.
revoke all on function private.lateness_balance(uuid, uuid) from public, anon, authenticated;
revoke all on function private.lateness_toward_writeup(uuid, uuid) from public, anon, authenticated;
revoke all on function private.lateness_charged(uuid, uuid) from public, anon, authenticated;
revoke all on function private.lateness_notify(uuid, uuid, text, text, text, uuid, text) from public, anon, authenticated;
revoke all on function private.lateness_notify_managers(uuid, uuid, text, text, text, uuid, text) from public, anon, authenticated;
revoke all on function private.post_lateness(uuid, uuid, uuid, text, timestamptz, text, text, text, text) from public, anon, authenticated;
revoke all on function private.remove_lateness(uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.lateness_name(uuid) from public, anon, authenticated;
revoke all on function private.lateness_block_end(uuid, date, text) from public, anon, authenticated;

commit;
