-- Deadline notices on the agency's own clock.
--
-- Two notices gave their deadline in Central, whatever agencies.timezone says:
--   1. an event report past its approval, follow-up or closing time;
--   2. a lateness point's last day to dispute.
-- Both now read the agency's clock. Where a time is shown, any zone but Central
-- is named, as appointment notices do. An agency with no zone set, or one that
-- is not a time zone, reads Central.
--
-- Unchanged: when anything is due, who is told, and the dedupe keys. Deadlines
-- are instants and are still compared as instants. Notices already sent keep
-- their words. The app and this file can go live in either order.

begin;

-- "Dec 26, 7:05 AM Mountain time". Central, the everyday clock, goes unsaid.
-- The same function as in 20261226100000 (fall reminders), so either file can
-- be applied first or alone. The labels match AGENCY_TIMEZONES in the app (a
-- unit test checks).
create or replace function private.agency_clock_time(p_agency_id uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select to_char(p_at at time zone z.tz, 'Mon FMDD, FMHH12:MI AM')
    || case z.tz
         when 'America/Chicago' then ''
         when 'America/New_York' then ' Eastern time'
         when 'America/Denver' then ' Mountain time'
         when 'America/Phoenix' then ' Arizona time'
         when 'America/Los_Angeles' then ' Pacific time'
         when 'America/Anchorage' then ' Alaska time'
         when 'Pacific/Honolulu' then ' Hawaii time'
         else ' ' || z.tz
       end
  from (select private.appointment_zone((select a.timezone from public.agencies a where a.id = p_agency_id)) as tz) z;
$$;

-- "Dec 26": the agency's calendar day.
create or replace function private.agency_clock_day(p_agency_id uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select to_char(p_at at time zone private.appointment_zone(
    (select a.timezone from public.agencies a where a.id = p_agency_id)), 'Mon FMDD');
$$;

-- 20261225100000's function; only the due time changed.
create or replace function private.notify_ger_deadline(p_ger public.ger_reports, p_kind text, p_due_at timestamptz)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_permission text := case when p_kind = 'approve' then 'ger.review' else 'ger.resolve' end;
  -- The reporter may work the follow-up, but not approve or close.
  v_reporter_can boolean := p_kind in ('follow_up', 'due_date');
  v_people uuid[];
  v_stuck boolean := false;
  v_person text;
  v_title text;
  v_body text;
  v_count integer;
begin
  select array_agg(m.user_id) into v_people
  from public.memberships m
  where m.agency_id = p_ger.agency_id
    and (v_reporter_can or m.user_id is distinct from p_ger.created_by_user_id)
    and (m.site_id is null or m.site_id = p_ger.site_id or m.user_id = p_ger.assigned_manager_user_id
         or private.active_member_role(m.agency_id, m.user_id) = 'house_manager')
    and private.can_act_on_ger(m.agency_id, m.user_id, p_ger.site_id, v_permission);

  if v_people is null then
    select array_agg(o.user_id) into v_people from private.ger_other_people(p_ger, v_permission) o;
  end if;
  if v_people is null then
    v_stuck := true;
    select array_agg(m.user_id) into v_people
    from public.memberships m
    where m.agency_id = p_ger.agency_id
      and private.active_member_role(m.agency_id, m.user_id) = 'administrator';
  end if;

  select full_name into v_person from public.individuals where id = p_ger.individual_id and agency_id = p_ger.agency_id;
  v_title := case p_kind when 'approve' then 'Event approval overdue' when 'close' then 'Event not closed on time'
                         else 'Event follow-up overdue' end
    || case when v_stuck then ': nobody else can ' || case p_kind when 'approve' then 'approve it' when 'close' then 'close it' else 'work it' end else '' end;
  v_body := coalesce(v_person, 'An Individual') || ': the ' || p_ger.severity || ' event report (' || p_ger.event_type || ') was due ' ||
    case when p_kind = 'due_date' then to_char(p_ger.resolution_due_on, 'Mon FMDD')
         else private.agency_clock_time(p_ger.agency_id, p_due_at) end || '.'
    || case when v_stuck then ' Whoever reported an event cannot approve or close it. Give another person the administrator or program manager role so they can.' else '' end;

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select p_ger.agency_id, u, 'incident.followup', v_title, v_body, '/plans/' || p_ger.individual_id, 'ger_report', p_ger.id::text,
         -- The app's own key for a picked date, so the two never double up.
         case when p_kind = 'due_date' then 'incident.followup:ger:' || p_ger.id || ':overdue:' || p_ger.resolution_due_on || ':hm:' || u
              else 'incident.deadline:' || p_ger.id || ':' || p_kind || ':' || u end
  from (select distinct unnest(v_people) as u) people
  on conflict (agency_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 20261203150000's function; only the dispute date changed.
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
      then format(' You can dispute it until %s.', private.agency_clock_day(p_agency_id, v_event.dispute_until))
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

revoke all on function private.agency_clock_time(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.agency_clock_day(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.notify_ger_deadline(public.ger_reports, text, timestamptz) from public, anon, authenticated;
revoke all on function private.post_lateness(uuid, uuid, uuid, text, timestamptz, text, text, text, text) from public, anon, authenticated;

commit;
