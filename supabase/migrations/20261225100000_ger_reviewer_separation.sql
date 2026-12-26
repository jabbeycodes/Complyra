-- Event reports (GER): whoever reported an event cannot approve or close it,
-- and a missed deadline shows who was told. Builds on 20261224170000 (T777).
--
--   1. ger_reports_separation_guard refuses the reporter's own approval and
--      closure, for every role. A one-administrator agency gets no exception:
--      the report says nobody else can, and the overdue notice says what to do.
--   2. Approving a Critical report with no immediate actions or witnesses
--      needs a review note saying why.
--   3. The deadline sweep reaches the assigned owner wherever they are placed,
--      stops asking the reporter to approve, and never leaves a missed
--      deadline with nobody told. The same notices can be sent at once.
--
-- No data is changed. Reports already approved or closed by their reporter
-- stay as they are. Apply BEFORE the app ships; the old app keeps working.

begin;

-- ---------------------------------------------------------------------------
-- Who can act. can_own_ger's rule, for any event report permission.
-- ---------------------------------------------------------------------------

create or replace function private.can_act_on_ger(p_agency_id uuid, p_user_id uuid, p_site_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select coalesce((ar.permissions ->> p_permission)::boolean, false)
      and (
        r.role_key in ('administrator', 'program_manager', 'nurse')
        or m.site_id = p_site_id
        or (r.role_key = 'house_manager' and exists (
          select 1 from public.staff_assignments a
          where a.agency_id = p_agency_id and a.user_id = p_user_id
            and a.individual_id is null and a.site_id = p_site_id
            and a.starts_on <= (now() at time zone 'America/Chicago')::date
            and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
        ))
      )
    from public.memberships m
    cross join lateral (select private.active_member_role(p_agency_id, p_user_id) as role_key) r
    join public.agency_roles ar
      on ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
    where m.agency_id = p_agency_id and m.user_id = p_user_id and r.role_key is not null
    limit 1
  ), false);
$$;

create or replace function private.can_own_ger(p_agency_id uuid, p_user_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select private.can_act_on_ger(p_agency_id, p_user_id, p_site_id, 'ger.resolve');
$$;

-- Everyone but the reporter who can approve (ger.review) or close (ger.resolve).
create or replace function private.ger_other_people(p_ger public.ger_reports, p_permission text)
returns table (user_id uuid, full_name text, role_key text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.user_id, p.full_name, private.active_member_role(m.agency_id, m.user_id)
  from public.memberships m join public.profiles p on p.id = m.user_id
  where m.agency_id = p_ger.agency_id
    and m.user_id is distinct from p_ger.created_by_user_id
    and private.can_act_on_ger(m.agency_id, m.user_id, p_ger.site_id, p_permission);
$$;

-- What a Critical report must say. src/data/ger.ts gerMissingDetails.
create or replace function private.ger_missing_details(p_ger public.ger_reports)
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p_ger.severity <> 'Critical' then '{}'::text[] else
    array_remove(array[
      case when btrim(p_ger.immediate_actions, E' \t\r\n') = '' then 'immediate actions' end,
      case when btrim(p_ger.witnesses, E' \t\r\n') = '' then 'witnesses' end
    ], null) end;
$$;

-- ---------------------------------------------------------------------------
-- 1. and 2. The guard. Beside the workflow guard, which is unchanged.
-- ---------------------------------------------------------------------------

create or replace function private.ger_reports_separation_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_is_reporter boolean := coalesce(old.created_by_user_id = auth.uid(), false);
  v_missing text[];
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if v_is_reporter then
      raise exception 'You reported this event, so someone else has to approve it.' using errcode = 'check_violation';
    end if;
    v_missing := private.ger_missing_details(new);
    if cardinality(v_missing) > 0 and btrim(new.review_note, E' \t\r\n') = '' then
      raise exception 'This Critical report is incomplete: % are missing. Return it, or say in the review note why it can be approved.',
        array_to_string(v_missing, ' and ')
        using errcode = 'check_violation';
    end if;
  end if;
  -- Closing it, or changing a closure someone else signed. Reopening is fine.
  if v_is_reporter and new.resolution_status = 'resolved'
     and (old.resolution_status, old.closure_note, old.resolved_by_user_id, old.resolved_at,
          old.investigation_required, old.investigation_notes, old.resolution_due_on, old.assigned_manager_user_id)
       is distinct from
         (new.resolution_status, new.closure_note, new.resolved_by_user_id, new.resolved_at,
          new.investigation_required, new.investigation_notes, new.resolution_due_on, new.assigned_manager_user_id) then
    raise exception 'You reported this event, so someone else has to close it.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists ger_reports_separation_guard on public.ger_reports;
create trigger ger_reports_separation_guard
before update on public.ger_reports
for each row execute function private.ger_reports_separation_guard();

-- ---------------------------------------------------------------------------
-- 3. Missed deadlines: which, who is told, and the record of it.
-- ---------------------------------------------------------------------------

-- due_date is the follow-up date a manager picked; the other three are clocks.
create or replace function private.ger_missed_deadlines(p_ger public.ger_reports, p_now timestamptz default now())
returns table (kind text, due_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select d.kind, d.due_at
  from (values
    ('approve', p_ger.approve_due_at, p_ger.status = 'approved'),
    ('follow_up', p_ger.follow_up_due_at, p_ger.resolution_status <> 'unaddressed'),
    ('close', p_ger.close_due_at, p_ger.resolution_status = 'resolved'),
    ('due_date', (p_ger.resolution_due_on + 1)::timestamp at time zone 'America/Chicago',
      p_ger.resolution_status = 'resolved' or p_ger.status = 'returned')
  ) as d(kind, due_at, done)
  where p_ger.status in ('submitted', 'approved', 'returned')
    and not d.done and d.due_at < p_now;
$$;

-- Tells, once each, the people placed at the home or agency-wide who can act,
-- and the assigned owner. If that is nobody, everyone else who can act; if
-- there is no such person, the reporter or an administrator, saying so.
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
         else to_char(p_due_at at time zone 'America/Chicago', 'Mon FMDD, FMHH12:MI AM') end || '.'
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

-- Same schedule and same result (missed deadlines found). The app already
-- sends the notice for a picked due date when a list is opened.
create or replace function private.sweep_event_deadlines(p_agency_id uuid, p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ger public.ger_reports;
  v_missed record;
  v_count integer := 0;
begin
  for v_ger in
    select * from public.ger_reports
    where agency_id = p_agency_id and status in ('submitted', 'approved', 'returned')
      and (status <> 'approved' or resolution_status <> 'resolved')
      and least(approve_due_at, follow_up_due_at, close_due_at) < p_now
  loop
    for v_missed in select * from private.ger_missed_deadlines(v_ger, p_now) where kind <> 'due_date' loop
      perform private.notify_ger_deadline(v_ger, v_missed.kind, v_missed.due_at);
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;

-- Who may read the handoff and the notice record: ger_handoff's rule, unchanged.
create or replace function private.can_read_ger_handoff(p_ger public.ger_reports)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(p_ger.id is not null
    and private.has_permission(p_ger.agency_id, 'individuals.view')
    and not private.role_key_in(p_ger.agency_id, '{hr}')
    and (private.can_read_individual(p_ger.agency_id, p_ger.individual_id)
         or private.role_key_in(p_ger.agency_id, '{nurse}'))
    and (not private.role_key_in(p_ger.agency_id, '{dsp}') or p_ger.created_by_user_id is not distinct from auth.uid()), false);
$$;

-- Every notice the app sent about a report, and which deadline it was for.
create or replace function private.ger_notices(p_ger public.ger_reports)
returns table (reason text, kind text, role_key text, full_name text, sent_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when x.dedupe_key like 'incident.followup:ger:%:overdue:%' or x.dedupe_key like 'incident.deadline:%'
              then 'overdue' else 'submitted' end,
         case when x.dedupe_key like 'incident.followup:ger:%:overdue:%' then 'due_date'
              when x.dedupe_key like 'incident.deadline:%' then split_part(x.dedupe_key, ':', 3) end,
         x.role_key, p.full_name, x.created_at
  from public.notifications x left join public.profiles p on p.id = x.user_id
  where x.agency_id = p_ger.agency_id and x.entity_type = 'ger_report' and x.entity_id = p_ger.id::text
    and (x.dedupe_key like 'incident.followup:ger:%' or x.dedupe_key like 'incident.deadline:%');
$$;

revoke all on function private.can_act_on_ger(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.can_own_ger(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.ger_other_people(public.ger_reports, text) from public, anon, authenticated;
revoke all on function private.ger_missing_details(public.ger_reports) from public, anon, authenticated;
revoke all on function private.ger_reports_separation_guard() from public, anon, authenticated;
revoke all on function private.ger_missed_deadlines(public.ger_reports, timestamptz) from public, anon, authenticated;
revoke all on function private.notify_ger_deadline(public.ger_reports, text, timestamptz) from public, anon, authenticated;
revoke all on function private.sweep_event_deadlines(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.can_read_ger_handoff(public.ger_reports) from public, anon, authenticated;
revoke all on function private.ger_notices(public.ger_reports) from public, anon, authenticated;

-- 20261224170000's function, with who can approve and close (never the
-- reporter), whether the caller may send the overdue notices, and each
-- notice's deadline.
create or replace function public.ger_handoff(p_ger_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ger public.ger_reports;
  v_owner public.ownership_assignments;
begin
  select * into v_ger from public.ger_reports where id = p_ger_id;
  if not private.can_read_ger_handoff(v_ger) then
    raise exception 'Event report not found.' using errcode = '42501';
  end if;
  v_owner := private.current_admission_owner(v_ger.agency_id, v_ger.individual_id);
  return jsonb_build_object(
    'candidates', case when private.has_permission(v_ger.agency_id, 'ger.resolve') then (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', c.full_name, 'role_key', c.role_key)
                                order by c.full_name, c.user_id), '[]'::jsonb)
      from (
        select m.user_id, p.full_name, private.active_member_role(m.agency_id, m.user_id) as role_key
        from public.memberships m join public.profiles p on p.id = m.user_id
        where m.agency_id = v_ger.agency_id and private.can_own_ger(m.agency_id, m.user_id, v_ger.site_id)
      ) c) else '[]'::jsonb end,
    'approvers', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', o.user_id, 'name', o.full_name, 'role_key', o.role_key)
                                order by o.full_name, o.user_id), '[]'::jsonb)
      from private.ger_other_people(v_ger, 'ger.review') o),
    'closers', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', o.user_id, 'name', o.full_name, 'role_key', o.role_key)
                                order by o.full_name, o.user_id), '[]'::jsonb)
      from private.ger_other_people(v_ger, 'ger.resolve') o),
    'can_notify', private.has_permission(v_ger.agency_id, 'ger.resolve') or private.has_permission(v_ger.agency_id, 'ger.review'),
    'admission_owner', case when private.can_own_admission(v_ger.agency_id, v_owner.owner_user_id)
      then jsonb_build_object('user_id', v_owner.owner_user_id, 'name', v_owner.owner_name) end,
    'assignments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', o.owner_name, 'user_id', o.owner_user_id, 'assigned_by_name', o.assigned_by_name,
        'assigned_at', o.created_at, 'notified_at', o.notified_at) order by o.seq), '[]'::jsonb)
      from public.ownership_assignments o where o.ger_report_id = v_ger.id),
    'notices', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'reason', n.reason, 'kind', n.kind, 'role_key', n.role_key, 'name', n.full_name, 'sent_at', n.sent_at)
        order by n.sent_at, n.full_name, n.role_key), '[]'::jsonb)
      from private.ger_notices(v_ger) n)
  );
end;
$$;
revoke all on function public.ger_handoff(uuid) from public, anon;
grant execute on function public.ger_handoff(uuid) to authenticated;

-- Overdue notices for a list of reports. Reports the caller cannot read are
-- left out, not refused, so one of them does not hide the rest.
create or replace function public.ger_overdue_notices(p_ger_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'ger_id', g.id, 'kind', n.kind, 'name', n.full_name, 'role_key', n.role_key, 'sent_at', n.sent_at)
    order by n.sent_at, n.full_name, n.role_key), '[]'::jsonb)
  from public.ger_reports g
  cross join lateral private.ger_notices(g) n
  where g.id = any (p_ger_ids) and private.can_read_ger_handoff(g) and n.reason = 'overdue';
$$;
revoke all on function public.ger_overdue_notices(uuid[]) from public, anon;
grant execute on function public.ger_overdue_notices(uuid[]) to authenticated;

-- Send the overdue notices now, without waiting for the sweep.
create or replace function public.notify_ger_overdue(p_ger_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ger public.ger_reports;
  v_missed record;
  v_told integer := 0;
begin
  select * into v_ger from public.ger_reports where id = p_ger_id for update;
  if not private.can_read_ger_handoff(v_ger) then
    raise exception 'Event report not found.' using errcode = '42501';
  end if;
  if not (private.has_permission(v_ger.agency_id, 'ger.resolve') or private.has_permission(v_ger.agency_id, 'ger.review')) then
    raise exception 'Only a manager or nurse can send overdue notices.' using errcode = '42501';
  end if;
  for v_missed in select * from private.ger_missed_deadlines(v_ger) loop
    v_told := v_told + private.notify_ger_deadline(v_ger, v_missed.kind, v_missed.due_at);
  end loop;
  if v_told > 0 then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_ger.agency_id, auth.uid(), 'ger.overdue_notified', 'ger_report', v_ger.id,
            'Overdue event report: notices sent', jsonb_build_object('individual_id', v_ger.individual_id, 'notices', v_told));
  end if;
  return public.ger_handoff(p_ger_id);
end;
$$;
revoke all on function public.notify_ger_overdue(uuid) from public, anon;
grant execute on function public.notify_ger_overdue(uuid) to authenticated;

commit;
