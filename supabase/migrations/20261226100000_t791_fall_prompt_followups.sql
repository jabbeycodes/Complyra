-- T791 follow-ups: when an event report asked for by a shift note is due, and
-- when a dismissed reminder asks again.
--
--   1. The notice gave its due time in Central, whatever the agency's own time
--      zone. It now uses agencies.timezone, and names any zone but Central, as
--      appointment notices do. The deadline itself is an instant and does not
--      move.
--   2. A task comment that newly said a fall never reopened a dismissed
--      reminder. An edit deletes every comment and saves them all again, so
--      the trigger could not tell new words from old ones and always assumed
--      old. Setting a reminder aside now keeps WHICH parts of the note said a
--      fall (the summary, or a task's id; never the words), and a part that
--      was not among them asks again. Rewording an answered part does not.
--
-- Unchanged: one open reminder per fall, a reason is required, managers are
-- told when a non-manager sets one aside, and who may see or close one.
-- Reminders already set aside are treated as having answered everything their
-- note says today, so a deploy sends no notices. No app release is needed
-- first; either order works.

begin;

alter table public.fall_report_prompts
  add column if not exists said_when_dismissed text[] not null default '{}';

-- ---------------------------------------------------------------------------
-- 1. The agency's clock.
-- ---------------------------------------------------------------------------

-- "Dec 26, 7:05 AM Mountain time". Central, the everyday clock, goes unsaid.
-- The labels match AGENCY_TIMEZONES in the app (a unit test checks).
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

-- 20261225180000's function; only the due time changed.
create or replace function private.notify_fall_prompt(p_prompt public.fall_report_prompts, p_kind text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_site uuid;
  v_person text;
  v_day text := to_char(p_prompt.note_date, 'Mon FMDD');
  v_author uuid;
  v_people uuid[];
  v_count integer;
begin
  select site_id, full_name into v_site, v_person
  from public.individuals where id = p_prompt.individual_id and agency_id = p_prompt.agency_id;

  select m.user_id into v_author
  from public.memberships m
  join public.agency_roles ar on ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
  where m.agency_id = p_prompt.agency_id and m.user_id = p_prompt.author_user_id
    and private.active_member_role(m.agency_id, m.user_id) is not null
    and coalesce((ar.permissions ->> 'ger.create')::boolean, false)
  limit 1;

  if p_kind = 'needed' and v_author is not null then
    v_people := array[v_author];
  else
    select array_agg(m.user_id) into v_people
    from public.memberships m
    where m.agency_id = p_prompt.agency_id
      and (m.site_id is null or m.site_id = v_site or private.active_member_role(m.agency_id, m.user_id) = 'house_manager')
      and private.can_act_on_ger(m.agency_id, m.user_id, v_site, 'ger.resolve');
    if v_people is null then
      select array_agg(m.user_id) into v_people
      from public.memberships m
      where m.agency_id = p_prompt.agency_id
        and private.active_member_role(m.agency_id, m.user_id) = 'administrator';
    end if;
    if p_kind = 'overdue' and v_author is not null then v_people := v_people || v_author; end if;
  end if;

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select p_prompt.agency_id, u, 'incident.followup',
    case p_kind when 'needed' then 'Event report needed: a fall with an injury'
                when 'overdue' then 'Event report overdue: a fall with an injury'
                else 'A fall was marked as not needing an event report' end,
    coalesce(v_person, 'An Individual') || ': ' || case p_kind
      when 'needed' then 'a shift note for ' || v_day || ' says this person fell and was hurt. File an event report by '
        || private.agency_clock_time(p_prompt.agency_id, p_prompt.due_at) || ', or say why one is not needed.'
      when 'overdue' then 'a shift note for ' || v_day || ' says this person fell and was hurt. No event report has been submitted.'
      else 'the shift note is from ' || v_day || '. ' || coalesce(nullif(p_prompt.dismissed_by_name, ''), 'A staff member')
        || ' said no report is needed. Open this to check the reason.' end,
    '/plans/' || p_prompt.individual_id || '#chart-shift-notes', 'fall_prompt', p_prompt.id::text,
    'fall_prompt:' || p_prompt.id || ':' || p_kind || ':' || u
  from (select distinct unnest(v_people) as u) people
  on conflict (agency_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. What a dismissal answered.
-- ---------------------------------------------------------------------------

-- The parts of a note that say a fall with an injury: 'summary', a task's id
-- for its comment, and 'note' when it only shows with all of them together.
create or replace function private.note_fall_parts(p_note_id uuid, p_summary text)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with comments as (
    select s.task_id::text as task, string_agg(s.comment, E'\n') as said
    from public.shift_note_task_scores s where s.note_id = p_note_id group by s.task_id
  ), parts as (
    select 'note' as part, coalesce(p_summary, '') || E'\n' || coalesce((select string_agg(c.said, E'\n') from comments c), '') as said
    union all select 'summary', p_summary
    union all select c.task, c.said from comments c
  )
  select coalesce(array_agg(p.part), '{}') from parts p where private.says_fall_with_injury(p.said);
$$;

-- A part that stopped saying a fall is no longer answered: if it says one
-- again later, that is news.
create or replace function private.forget_unsaid_falls(p_note_id uuid, p_summary text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.fall_report_prompts p
  set said_when_dismissed = array(select part from unnest(p.said_when_dismissed) part where part = any (now_said.parts))
  from (select private.note_fall_parts(p_note_id, p_summary) as parts) now_said
  where p.note_id = p_note_id and p.status = 'dismissed' and not (p.said_when_dismissed <@ now_said.parts);
$$;

update public.fall_report_prompts p
set said_when_dismissed = private.note_fall_parts(p.note_id, n.summary)
from public.shift_notes n
where n.id = p.note_id and p.status = 'dismissed' and p.said_when_dismissed = '{}';

-- Opens a reminder if some part of the note says a fall nobody has answered.
create or replace function private.check_note_for_fall(p_note_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note public.shift_notes;
  v_parts text[];
  v_prompt public.fall_report_prompts;
  v_same uuid;
  v_report uuid;
begin
  select * into v_note from public.shift_notes where id = p_note_id and deleted_at is null;
  if v_note.id is null then return; end if;
  v_parts := private.note_fall_parts(p_note_id, v_note.summary);
  if v_parts = '{}' then return; end if;

  perform private.lock_fall_prompts(v_note.individual_id);
  if exists (select 1 from public.fall_report_prompts p where p.note_id = p_note_id and p.status <> 'dismissed') then return; end if;
  -- Every part that says a fall was already answered.
  if v_parts <@ coalesce((select array_agg(part) from public.fall_report_prompts p, unnest(p.said_when_dismissed) part
                          where p.note_id = p_note_id and p.status = 'dismissed'), '{}') then return; end if;

  select p.id into v_same from public.fall_report_prompts p
  where p.agency_id = v_note.agency_id and p.individual_id = v_note.individual_id and p.status = 'open'
    and p.note_date between v_note.note_date - 1 and v_note.note_date + 1
  order by p.created_at limit 1;
  if v_same is null then
    select g.id into v_report from public.ger_reports g
    where g.agency_id = v_note.agency_id and private.ger_covers_fall(g, v_note.individual_id, v_note.note_date)
    order by g.submitted_at limit 1;
  end if;

  if v_same is not null or v_report is not null then
    -- Not asked again, but on the record: a second fall would look the same.
    if not exists (select 1 from public.audit_events e
                   where e.agency_id = v_note.agency_id and e.action = 'fall_prompt.same_fall' and e.target_id = p_note_id) then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_note.agency_id, auth.uid(), 'fall_prompt.same_fall', 'shift_note', p_note_id,
              case when v_same is not null then 'A shift note mentions a fall that is already waiting for an event report'
                   else 'A shift note mentions a fall that already has an event report' end,
              jsonb_build_object('individual_id', v_note.individual_id, 'fall_prompt_id', v_same, 'ger_report_id', v_report));
    end if;
    return;
  end if;

  insert into public.fall_report_prompts (agency_id, individual_id, note_id, note_date, author_user_id, author_name, due_at)
  values (v_note.agency_id, v_note.individual_id, p_note_id, v_note.note_date, v_note.staff_user_id, v_note.staff_name,
          now() + make_interval(secs => (private.rule_number(v_note.agency_id, null, 'events.high_approve_hours', now()) * 3600)::double precision))
  returning * into v_prompt;
  -- The person is in the metadata, never the sentence: HR reads this feed (T535).
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_note.agency_id, auth.uid(), 'fall_prompt.opened', 'fall_prompt', v_prompt.id,
          'A shift note says someone fell and was hurt: event report asked for',
          jsonb_build_object('individual_id', v_note.individual_id, 'note_id', p_note_id));
  perform private.notify_fall_prompt(v_prompt, 'needed');
end;
$$;

create or replace function private.shift_notes_fall_prompt()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- The app saves the note first and replaces its comments afterwards, so the
  -- comments read here are still the previous version's (as in
  -- shift_notes_keep_history).
  if tg_op = 'UPDATE' then perform private.forget_unsaid_falls(new.id, old.summary); end if;
  perform private.check_note_for_fall(new.id);
  return null;
exception when others then
  raise warning 'fall prompt check failed for shift note %: %', new.id, sqlerrm;
  return null;
end;
$$;

create or replace function private.shift_note_scores_fall_prompt()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note uuid;
begin
  for v_note in select distinct s.note_id from saved s where tg_op = 'UPDATE' or btrim(s.comment) <> '' loop
    perform private.check_note_for_fall(v_note);
    -- An insert can be one of several, so only an update shows the whole note.
    if tg_op = 'UPDATE' then
      perform private.forget_unsaid_falls(v_note, (select n.summary from public.shift_notes n where n.id = v_note));
    end if;
  end loop;
  return null;
exception when others then
  raise warning 'fall prompt check failed for shift note comments: %', sqlerrm;
  return null;
end;
$$;

drop function if exists private.check_note_for_fall(uuid, boolean);

-- Same checks and refusals as before; it also keeps what it answered.
create or replace function public.dismiss_fall_prompt(p_prompt_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prompt public.fall_report_prompts;
  v_reason text := btrim(coalesce(p_reason, ''), E' \t\r\n');
  v_manager boolean;
begin
  select * into v_prompt from public.fall_report_prompts where id = p_prompt_id;
  v_manager := private.has_permission(v_prompt.agency_id, 'ger.resolve');
  if v_prompt.id is null or (select private.viewer_account())
     or not (private.can_read_individual(v_prompt.agency_id, v_prompt.individual_id)
             or private.role_key_in(v_prompt.agency_id, '{nurse}'))
     or not (v_manager or v_prompt.author_user_id is not distinct from auth.uid()) then
    raise exception 'This reminder was not found, or it is not yours to close.' using errcode = '42501';
  end if;
  -- After this person's lock, so a comment being saved right now is either
  -- answered by this reason or asks again; never lost between the two.
  perform private.lock_fall_prompts(v_prompt.individual_id);
  select * into v_prompt from public.fall_report_prompts where id = p_prompt_id for update;
  if v_prompt.status is distinct from 'open' then
    raise exception 'This reminder is already closed.' using errcode = 'P0001';
  end if;
  if v_reason = '' then
    raise exception 'Say why no event report is needed.' using errcode = 'check_violation';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Reasons are limited to 500 characters.' using errcode = 'check_violation';
  end if;
  update public.fall_report_prompts
  set status = 'dismissed', dismiss_reason = v_reason,
      said_when_dismissed = private.note_fall_parts(note_id, (select n.summary from public.shift_notes n where n.id = note_id)),
      dismissed_by = auth.uid(), closed_at = now(),
      dismissed_by_name = coalesce((select full_name from public.profiles where id = auth.uid()), '')
  where id = p_prompt_id returning * into v_prompt;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_prompt.agency_id, auth.uid(), 'fall_prompt.dismissed', 'fall_prompt', v_prompt.id,
          'A fall in a shift note was marked as not needing an event report. The reason is on the reminder.',
          jsonb_build_object('individual_id', v_prompt.individual_id, 'note_id', v_prompt.note_id));
  if not v_manager then perform private.notify_fall_prompt(v_prompt, 'dismissed'); end if;
end;
$$;
revoke all on function public.dismiss_fall_prompt(uuid, text) from public, anon;
grant execute on function public.dismiss_fall_prompt(uuid, text) to authenticated;

revoke all on function private.agency_clock_time(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.note_fall_parts(uuid, text) from public, anon, authenticated;
revoke all on function private.forget_unsaid_falls(uuid, text) from public, anon, authenticated;
revoke all on function private.check_note_for_fall(uuid) from public, anon, authenticated;
revoke all on function private.notify_fall_prompt(public.fall_report_prompts, text) from public, anon, authenticated;
revoke all on function private.shift_notes_fall_prompt() from public, anon, authenticated;
revoke all on function private.shift_note_scores_fall_prompt() from public, anon, authenticated;

commit;
