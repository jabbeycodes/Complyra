-- Operational settings an agency administrator can change (founder decisions,
-- 2026-12-02), with defaults, and the first consumer: event report deadlines.
--
--   1. Two more setting types (text, date) and the new catalog rows. Rows whose
--      feature is not built yet are stored and labelled "Not in use yet" in
--      the app (waitsFor in src/data/rules.ts).
--   2. Note grace defaults to 30 minutes (0 to 60) and is unlocked for agency
--      administrators. A value an agency already saved is kept.
--   3. ger_reports gets deadline clocks, stamped by a trigger at first
--      submission from the settings in force then. Earlier reports get none.
--   4. A sweep that tells reviewers and managers about missed deadlines.

begin;

alter table public.rule_definitions drop constraint rule_definitions_value_type_check;
alter table public.rule_definitions add constraint rule_definitions_value_type_check
  check (value_type in ('number', 'boolean', 'enum', 'number_list', 'text', 'date'));

create or replace function public.set_rule_value(
  p_agency_id uuid,
  p_key text,
  p_value jsonb,
  p_reason text,
  p_site_id uuid default null,
  p_effective_from timestamptz default now(),
  p_lock text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_def rule_definitions;
  v_operator boolean := private.is_platform_admin();
  v_num numeric;
  v_item jsonb;
  v_id uuid;
  v_name text;
begin
  select * into v_def from rule_definitions where key = p_key;
  if v_def.key is null then
    raise exception 'Unknown setting.' using errcode = 'P0002';
  end if;

  if not v_operator then
    if not (private.has_agency(p_agency_id) and private.role_key_in(p_agency_id, '{administrator}')) then
      raise exception 'Only the Complyrer operator or an agency administrator can change settings.' using errcode = '42501';
    end if;
    if private.rule_lock(p_agency_id, p_key) <> 'agency' then
      raise exception 'This setting is locked by Complyrer.' using errcode = '42501';
    end if;
    if p_lock is not null then
      raise exception 'Only the Complyrer operator can lock or unlock settings.' using errcode = '42501';
    end if;
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Add a reason for the change.' using errcode = 'P0001';
  end if;
  if p_effective_from < now() - interval '5 minutes' then
    raise exception 'Changes can''t be backdated; they apply from now or a future time.' using errcode = 'P0001';
  end if;
  if p_site_id is not null and not v_def.site_adjustable then
    raise exception 'This setting applies to the whole agency, not one site.' using errcode = 'P0001';
  end if;
  if p_value is null and p_lock is null then
    raise exception 'Nothing to change.' using errcode = 'P0001';
  end if;

  if p_value is not null then
    case v_def.value_type
      when 'number' then
        if jsonb_typeof(p_value) <> 'number' then
          raise exception '% must be a number.', v_def.label using errcode = 'P0001';
        end if;
        v_num := (p_value #>> '{}')::numeric;
        if (v_def.min_value is not null and v_num < v_def.min_value)
           or (v_def.max_value is not null and v_num > v_def.max_value) then
          raise exception '% must be between % and %.', v_def.label,
            coalesce(v_def.min_value::text, '…'), coalesce(v_def.max_value::text, '…') using errcode = 'P0001';
        end if;
      when 'boolean' then
        if jsonb_typeof(p_value) <> 'boolean' then
          raise exception '% must be on or off.', v_def.label using errcode = 'P0001';
        end if;
      when 'enum' then
        if jsonb_typeof(p_value) <> 'string' or not ((p_value #>> '{}') = any (v_def.allowed_values)) then
          raise exception '% must be one of: %.', v_def.label, array_to_string(v_def.allowed_values, ', ') using errcode = 'P0001';
        end if;
      when 'number_list' then
        if jsonb_typeof(p_value) <> 'array' then
          raise exception '% must be a list of numbers.', v_def.label using errcode = 'P0001';
        end if;
        for v_item in select * from jsonb_array_elements(p_value) loop
          if jsonb_typeof(v_item) <> 'number'
             or (v_def.min_value is not null and (v_item #>> '{}')::numeric < v_def.min_value)
             or (v_def.max_value is not null and (v_item #>> '{}')::numeric > v_def.max_value) then
            raise exception '% must be numbers between % and %.', v_def.label,
              coalesce(v_def.min_value::text, '…'), coalesce(v_def.max_value::text, '…') using errcode = 'P0001';
          end if;
        end loop;
      when 'text' then
        if jsonb_typeof(p_value) <> 'string'
           or length(p_value #>> '{}') > coalesce(v_def.max_value, 200) then
          raise exception '% must be % characters or fewer.', v_def.label,
            coalesce(v_def.max_value, 200) using errcode = 'P0001';
        end if;
      when 'date' then
        if jsonb_typeof(p_value) <> 'string'
           or not ((p_value #>> '{}') = '' or (p_value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$') then
          raise exception '% must be a calendar date.', v_def.label using errcode = 'P0001';
        end if;
        if (p_value #>> '{}') <> '' then
          begin
            perform (p_value #>> '{}')::date;
          exception when others then
            raise exception '% must be a calendar date.', v_def.label using errcode = 'P0001';
          end;
        end if;
    end case;
  end if;

  select full_name into v_name from profiles where id = auth.uid();
  insert into rule_values (agency_id, site_id, key, value, lock, effective_from, reason,
                           set_by, set_by_name, set_as_operator)
  values (p_agency_id, p_site_id, p_key, p_value, p_lock, greatest(p_effective_from, now()),
          trim(p_reason), auth.uid(), coalesce(v_name, ''), v_operator)
  returning id into v_id;
  return v_id;
end;
$$;

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('events.critical_approve_hours', 'events', 'Critical: approve', 'Hours after the report is submitted. A shorter state deadline still applies.', 'number', 'hours', '12', 1, 168, '{}', false, 'agency', 10),
  ('events.critical_followup_hours', 'events', 'Critical: start follow-up', 'Hours after the report is submitted.', 'number', 'hours', '48', 1, 720, '{}', false, 'agency', 11),
  ('events.critical_close_days', 'events', 'Critical: close', 'Days after the report is submitted.', 'number', 'days', '3', 1, 90, '{}', false, 'agency', 12),
  ('events.high_approve_hours', 'events', 'High: approve', 'Hours after the report is submitted. A shorter state deadline still applies.', 'number', 'hours', '24', 1, 168, '{}', false, 'agency', 20),
  ('events.high_followup_hours', 'events', 'High: start follow-up', 'Hours after the report is submitted.', 'number', 'hours', '72', 1, 720, '{}', false, 'agency', 21),
  ('events.high_close_days', 'events', 'High: close', 'Days after the report is submitted.', 'number', 'days', '5', 1, 90, '{}', false, 'agency', 22),
  ('events.moderate_approve_hours', 'events', 'Moderate: approve', 'Hours after the report is submitted. A shorter state deadline still applies.', 'number', 'hours', '48', 1, 168, '{}', false, 'agency', 30),
  ('events.moderate_followup_hours', 'events', 'Moderate: start follow-up', 'Hours after the report is submitted.', 'number', 'hours', '120', 1, 720, '{}', false, 'agency', 31),
  ('events.moderate_close_days', 'events', 'Moderate: close', 'Days after the report is submitted.', 'number', 'days', '10', 1, 90, '{}', false, 'agency', 32),
  ('events.low_approve_hours', 'events', 'Low: approve', 'Hours after the report is submitted. A shorter state deadline still applies.', 'number', 'hours', '72', 1, 168, '{}', false, 'agency', 40),
  ('events.low_followup_hours', 'events', 'Low: start follow-up', 'Hours after the report is submitted.', 'number', 'hours', '168', 1, 720, '{}', false, 'agency', 41),
  ('events.low_close_days', 'events', 'Low: close', 'Days after the report is submitted.', 'number', 'days', '14', 1, 90, '{}', false, 'agency', 42),
  ('filing.entered_by', 'filing', 'Who enters the state report', 'Enters the event in the state system and records its number here.', 'enum', '', '"program_manager"', null, null, '{program_manager,house_manager,administrator}', false, 'agency', 10),
  ('filing.backup', 'filing', 'Backup for the state report', '', 'enum', '', '"administrator"', null, null, '{administrator,program_manager,house_manager}', false, 'agency', 20),
  ('documentation.plan_change_acknowledgment', 'documentation', 'Staff acknowledge a changed plan', 'Before recording against the new plan. Block never stops an urgent note.', 'enum', '', '"warn"', null, null, '{off,warn,block}', false, 'agency', 20),
  ('documentation.plan_change_escalate_days', 'documentation', 'Tell the house manager after', 'Days a changed plan stays unacknowledged.', 'number', 'days', '3', 1, 30, '{}', false, 'agency', 30),
  ('monthly.provider_summary_due_day', 'monthly', 'Provider summary due day', 'Day of the following month. Check your contract.', 'number', '', '10', 1, 28, '{}', false, 'agency', 10),
  ('monthly.provider_summary_signer', 'monthly', 'Who signs the provider summary', '', 'enum', '', '"program_manager"', null, null, '{program_manager,house_manager,nurse}', false, 'agency', 20),
  ('monthly.rn_oversight_time', 'monthly', 'RN oversight each month', 'The required time depends on the service. Ask your RN.', 'enum', '', '"not_set"', null, null, '{not_set,30_minutes,75_minutes}', false, 'agency', 30),
  ('coverage.on_call_after_minutes', 'coverage', 'Tell the on-call program manager after', 'Minutes a shift stays uncovered. The house manager is told first.', 'number', 'minutes', '30', 0, 240, '{}', false, 'agency', 10),
  ('counts.two_signatures', 'counts', 'Two signatures at every shift change', '', 'boolean', '', 'true', null, null, '{}', false, 'agency', 10),
  ('counts.backup_signer', 'counts', 'Second signer when nobody is coming in', '', 'enum', '', '"house_manager"', null, null, '{house_manager,nurse,program_manager}', false, 'agency', 20),
  ('cutover.appointments_source', 'cutover', 'Appointments: official record', '', 'enum', '', '"therap"', null, null, '{therap,complyrer}', false, 'agency', 10),
  ('cutover.appointments_date', 'cutover', 'Appointments: cutover date', '', 'date', '', '""', null, null, '{}', false, 'agency', 11),
  ('cutover.vitals_source', 'cutover', 'Vitals: official record', '', 'enum', '', '"therap"', null, null, '{therap,complyrer}', false, 'agency', 20),
  ('cutover.vitals_date', 'cutover', 'Vitals: cutover date', '', 'date', '', '""', null, null, '{}', false, 'agency', 21),
  ('cutover.bowels_source', 'cutover', 'Bowel records: official record', '', 'enum', '', '"therap"', null, null, '{therap,complyrer}', false, 'agency', 30),
  ('cutover.bowels_date', 'cutover', 'Bowel records: cutover date', '', 'date', '', '""', null, null, '{}', false, 'agency', 31),
  ('profile.address', 'profile', 'Agency address', 'For the letterhead on printed documents.', 'text', '', '""', null, 200, '{}', false, 'agency', 10),
  ('profile.phone', 'profile', 'Agency phone', 'For the letterhead on printed documents.', 'text', '', '""', null, 40, '{}', false, 'agency', 20),
  ('profile.time_zone', 'profile', 'Time zone', '', 'enum', '', '"America/Chicago"', null, null, '{America/New_York,America/Chicago,America/Denver,America/Phoenix,America/Los_Angeles}', false, 'agency', 30)
on conflict (key) do nothing;

-- Note grace ---------------------------------------------------------------

update public.rule_definitions
set platform_default = '30'::jsonb, min_value = 0, max_value = 60, default_lock = 'agency'
where key = 'documentation.note_grace_minutes';

-- Event deadline clocks ----------------------------------------------------

alter table public.ger_reports
  add column submitted_at timestamptz,
  add column approve_due_at timestamptz,
  add column follow_up_due_at timestamptz,
  add column close_due_at timestamptz,
  add column follow_up_started_at timestamptz;

-- Writers can never set or move a clock: every value comes from here.
-- Returning and resubmitting keeps the first submission time; a changed
-- severity recalculates from that time with the settings in force then.
create or replace function private.ger_reports_stamp_deadlines()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefix text := 'events.' || lower(new.severity);
begin
  if tg_op = 'INSERT' then
    new.submitted_at := null;
    new.approve_due_at := null;
    new.follow_up_due_at := null;
    new.close_due_at := null;
    new.follow_up_started_at := null;
  else
    new.submitted_at := old.submitted_at;
    new.approve_due_at := old.approve_due_at;
    new.follow_up_due_at := old.follow_up_due_at;
    new.close_due_at := old.close_due_at;
    new.follow_up_started_at := old.follow_up_started_at;
  end if;

  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status <> 'submitted') then
    new.submitted_at := coalesce(new.submitted_at, now());
    new.approve_due_at := new.submitted_at + make_interval(secs =>
        (private.rule_number(new.agency_id, null, v_prefix || '_approve_hours', new.submitted_at) * 3600)::double precision);
    new.follow_up_due_at := new.submitted_at + make_interval(secs =>
        (private.rule_number(new.agency_id, null, v_prefix || '_followup_hours', new.submitted_at) * 3600)::double precision);
    new.close_due_at := new.submitted_at + make_interval(secs =>
        (private.rule_number(new.agency_id, null, v_prefix || '_close_days', new.submitted_at) * 86400)::double precision);
  end if;

  if new.resolution_status = 'unaddressed' then
    new.follow_up_started_at := null;
  elsif new.follow_up_started_at is null then
    new.follow_up_started_at := now();
  end if;
  return new;
end;
$$;

-- Named to run after the scope, site and workflow triggers.
create trigger ger_reports_zz_stamp_deadlines
before insert or update on public.ger_reports
for each row execute function private.ger_reports_stamp_deadlines();

-- Missed deadlines ---------------------------------------------------------

-- One notice per missed deadline per person. Approval goes to people who can
-- approve (ger.review); follow-up and closing to people who work it
-- (ger.resolve).
create or replace function private.sweep_event_deadlines(p_agency_id uuid, p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  for v_row in
    select r.id, r.site_id, r.individual_id, r.event_type, r.severity, i.full_name,
           d.kind, d.due_at
    from public.ger_reports r
    join public.individuals i on i.id = r.individual_id and i.agency_id = r.agency_id
    cross join lateral (values
      ('approve', r.approve_due_at, r.status = 'approved'),
      ('follow_up', r.follow_up_due_at, r.resolution_status <> 'unaddressed'),
      ('close', r.close_due_at, r.resolution_status = 'resolved')
    ) as d(kind, due_at, done)
    where r.agency_id = p_agency_id
      and r.status in ('submitted', 'approved', 'returned')
      and not d.done
      and d.due_at < p_now
  loop
    perform private.notify_permission_holders(
      p_agency_id, v_row.site_id,
      case when v_row.kind = 'approve' then 'ger.review' else 'ger.resolve' end,
      'incident.followup',
      case v_row.kind
        when 'approve' then 'Event approval overdue'
        when 'follow_up' then 'Event follow-up overdue'
        else 'Event not closed on time'
      end,
      v_row.full_name || ': the ' || v_row.severity || ' event report (' || v_row.event_type || ') was due ' ||
        to_char(v_row.due_at at time zone 'America/Chicago', 'Mon FMDD, FMHH12:MI AM') || '.',
      '/plans/' || v_row.individual_id::text,
      'ger_report', v_row.id::text,
      'incident.deadline:' || v_row.id::text || ':' || v_row.kind);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function private.sweep_all_event_deadlines()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare a record;
begin
  for a in select id from public.agencies where status = 'active' loop
    perform private.sweep_event_deadlines(a.id);
  end loop;
end;
$$;

revoke all on function private.ger_reports_stamp_deadlines() from public;
revoke all on function private.sweep_event_deadlines(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.sweep_all_event_deadlines() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('event-deadlines', '*/15 * * * *', 'select private.sweep_all_event_deadlines()');
  end if;
end $$;

commit;
