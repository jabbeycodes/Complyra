-- Who opened a chart (HIPAA audit controls, 45 CFR 164.312(b)).
--
-- Hosted has had public.phi_access_log since September 2026: triggers write a
-- row for every create, edit and delete on 30 record tables. No migration ever
-- created it, and nothing recorded that a chart was OPENED.
--
-- Part A builds, from the repo, what hosted already has (read from the hosted
-- catalog on 2026-12-24). On hosted these statements change nothing.
-- Part B closes three gaps in it:
--   * anon and authenticated held every privilege on the table. Row policies
--     stopped their writes; the privileges are now gone as well.
--   * log_phi_access() let any member write view / export rows with any
--     person id and free-form details. Nothing calls it. Service role only now.
--   * the discharged-person write guard sat on the log itself, so opening an
--     archived chart could not be logged, and closing an exempt staff record
--     about a discharged person failed on its own log entry.
-- Part C adds record_chart_view() and list_chart_views().
--
-- One view entry per viewer and person every 15 minutes, counted from the last
-- entry written. Reloads and tab switches inside that time add nothing.
--
-- Safe to run twice. Existing rows are not touched.

begin;

-- ----------------------------------------------------------------------------
-- A. The log, as hosted has it.
-- ----------------------------------------------------------------------------

create table if not exists public.phi_access_log (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  user_id uuid,
  action text not null,
  record_type text not null,
  record_id text not null,
  individual_id uuid,
  created_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  device_id text,
  details jsonb not null default '{}'::jsonb,
  constraint phi_access_log_action_check
    check (action = any (array['view', 'create', 'update', 'delete', 'export']))
);

create index if not exists phi_access_log_agency_time_idx on public.phi_access_log (agency_id, created_at desc);
create index if not exists phi_access_log_user_idx on public.phi_access_log (user_id, created_at desc);
create index if not exists phi_access_log_record_idx on public.phi_access_log (record_type, record_id, created_at desc);
create index if not exists phi_access_log_individual_idx on public.phi_access_log (individual_id, created_at desc)
  where individual_id is not null;

alter table public.phi_access_log enable row level security;
alter table public.phi_access_log force row level security;

drop policy if exists audit_active_membership on public.phi_access_log;
create policy audit_active_membership on public.phi_access_log as restrictive for all to authenticated
  using (private.has_agency(agency_id)) with check (private.has_agency(agency_id));
drop policy if exists audit_individual_scope on public.phi_access_log;
create policy audit_individual_scope on public.phi_access_log as restrictive for all to authenticated
  using (individual_id is null or private.can_read_individual(agency_id, individual_id))
  with check (individual_id is null or private.can_read_individual(agency_id, individual_id));
drop policy if exists phi_access_log_select on public.phi_access_log;
create policy phi_access_log_select on public.phi_access_log for select to authenticated
  using (private.role_key_in(agency_id, '{administrator,compliance_admin,auditor}'::text[]));
select private.apply_viewer_guard('public.phi_access_log');

-- private.phi_audit_trigger() is already in 20260915240000. Only missing
-- triggers are created, so hosted takes no table locks here.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'adaptive_equipment', 'chart_files', 'clinical_renewals',
    'delegation_acknowledgments', 'delegation_training_materials', 'document_uploads',
    'documents', 'emergency_drills', 'equipment_month_logs',
    'hm_dsp_reviews', 'hm_weekly_checklists', 'home_safety_reports',
    'individual_delegation_assignments', 'individual_profiles', 'individuals',
    'med_dose_exceptions', 'med_inventory', 'medication_deliveries',
    'medications', 'mileage_trips', 'obligation_signatures',
    'obligations', 'prn_dose_logs', 'site_facts',
    'site_reviews', 'staff_certificates', 'training_checklists',
    'training_countersignatures', 'training_requirements', 'training_signoffs'
  ] loop
    if not exists (
      select 1 from pg_trigger
      where tgrelid = format('public.%I', v_table)::regclass
        and tgname = 'phi_audit_' || v_table and not tgisinternal
    ) then
      execute format(
        'create trigger %I after insert or delete or update on public.%I '
        'for each row execute function private.phi_audit_trigger()',
        'phi_audit_' || v_table, v_table);
    end if;
  end loop;
end $$;

-- The two hosted functions, bodies unchanged.
CREATE OR REPLACE FUNCTION public.list_phi_access_log(p_user_id uuid DEFAULT NULL::uuid, p_record_type text DEFAULT NULL::text, p_record_id text DEFAULT NULL::text, p_action text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS SETOF phi_access_log
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
  select l.*
  from public.phi_access_log l
  where private.role_key_in(
      l.agency_id,
      '{administrator,compliance_admin,auditor}'::text[]
    )
    and (p_user_id is null or l.user_id = p_user_id)
    and (p_record_type is null or l.record_type = p_record_type)
    and (p_record_id is null or l.record_id = p_record_id)
    and (p_action is null or l.action = p_action)
    and (p_from is null or l.created_at >= p_from)
    and (p_to is null or l.created_at <= p_to)
  order by l.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 1000)
  offset greatest(coalesce(p_offset, 0), 0);
$function$;

CREATE OR REPLACE FUNCTION public.log_phi_access(p_action text, p_record_type text, p_record_id text, p_individual_id uuid DEFAULT NULL::uuid, p_user_agent text DEFAULT NULL::text, p_device_id text DEFAULT NULL::text, p_details jsonb DEFAULT '{}'::jsonb, p_agency_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare
  v_agency uuid;
  v_id uuid;
  v_headers jsonb;
  v_ip text;
  v_allowed text[] := array[
    'individuals', 'individual_profiles', 'chart_files', 'medications',
    'medication_deliveries', 'med_dose_exceptions', 'prn_dose_logs',
    'med_inventory', 'training_checklists', 'training_signoffs',
    'training_countersignatures', 'training_requirements',
    'staff_certificates', 'obligations', 'obligation_signatures',
    'delegation_acknowledgments', 'delegation_training_materials',
    'individual_delegation_assignments', 'documents', 'document_uploads',
    'home_safety_reports', 'site_reviews', 'emergency_drills',
    'hm_weekly_checklists', 'mileage_trips', 'hm_dsp_reviews',
    'adaptive_equipment', 'equipment_month_logs', 'clinical_renewals',
    'site_facts', 'phi_access_log', 'workspace_export'
  ];
begin
  if p_action not in ('view', 'export') then
    raise exception 'log_phi_access only accepts view/export, got %', p_action;
  end if;
  if not (p_record_type = any (v_allowed)) then
    raise exception 'log_phi_access: unknown record_type %', p_record_type;
  end if;
  if p_agency_id is not null then
    -- Export against a parent record (e.g. a site-level PDF) or a virtual
    -- record (e.g. a filtered access-log export, a workspace CSV): the row
    -- cannot be looked up by id, so the caller supplies the agency they
    -- exported from; membership is still verified server-side.
    if not private.has_agency(p_agency_id) then
      raise exception 'log_phi_access: access denied';
    end if;
    v_agency := p_agency_id;
  else
    -- Agency is resolved from the referenced row, never trusted from the client.
    v_id := p_record_id::uuid;
    execute format(
      'select agency_id from public.%I where id = $1',
      p_record_type
    ) using v_id into v_agency;
    if v_agency is null then
      raise exception 'log_phi_access: % % not found', p_record_type, p_record_id;
    end if;
    -- The caller must belong to the agency they are reporting access to.
    if not private.has_agency(v_agency) then
      raise exception 'log_phi_access: access denied';
    end if;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    v_ip := v_headers ->> 'x-forwarded-for';
  exception when others then
    v_ip := null;
  end;

  insert into public.phi_access_log (
    agency_id, user_id, action, record_type, record_id, individual_id,
    ip_address, user_agent, device_id, details
  ) values (
    v_agency,
    auth.uid(),
    p_action,
    p_record_type,
    p_record_id,
    p_individual_id,
    v_ip,
    p_user_agent,
    p_device_id,
    coalesce(p_details, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$function$;

-- ----------------------------------------------------------------------------
-- B. Close the gaps.
-- ----------------------------------------------------------------------------

revoke all on public.phi_access_log from public, anon, authenticated;
grant select on public.phi_access_log to authenticated;

revoke all on function public.list_phi_access_log(uuid, text, text, text, timestamptz, timestamptz, integer, integer)
  from public, anon;
grant execute on function public.list_phi_access_log(uuid, text, text, text, timestamptz, timestamptz, integer, integer)
  to authenticated, service_role;
revoke all on function public.log_phi_access(text, text, text, uuid, text, text, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.log_phi_access(text, text, text, uuid, text, text, jsonb, uuid) to service_role;

-- 20261225180000's list with one row added (the last).
create or replace function private.discharge_write_guard_exemptions()
returns table (table_name text, mode text, reason text)
language sql
immutable
as $$
  values
    -- Insert-only guard: no NEW report for a discharged person; a report about
    -- something that happened before the discharge can still be reviewed and
    -- closed.
    ('ger_reports', 'insert_only',
     'Event reports: new reports refused; pre-discharge reports must still be reviewed and closed.'),
    ('controlled_med_count_lines', 'insert_only',
     'Controlled counts: no new count for a discharged person; a difference found before the discharge must still be closed.'),
    -- Lifecycle records written by discharge / re-admit / transfer themselves.
    ('ownership_assignments', 'exempt',
     'T777: who owns the ISP admission and each event report follow-up. Written only by triggers and set_admission_owner (which refuses a discharged person); a discharged person''s open event reports still change hands.'),
    ('fall_report_prompts', 'exempt',
     'T791: asks for an event report after a shift note says someone fell and was hurt. Written only by triggers and dismiss_fall_prompt; a prompt open at discharge must still be answered.'),
    ('individual_discharges', 'exempt',
     'Written only by discharge_individual / readmit_individual (no client write policy); the discharge row is written for a discharged person by design.'),
    ('individual_transfers', 'exempt',
     'Written only by transfer_individual (no client write policy); a discharged person cannot be moved (transfer_person_for_caller refuses).'),
    -- Append-only history written by triggers / RPCs on a guarded parent
    -- table; clients can only select them. The parent''s guard already refuses
    -- the write that would produce a history row.
    ('staff_assignment_history', 'exempt',
     'Archive of removed assignments, written by the staff_assignments delete trigger, including during the discharge itself; no client access.'),
    ('behavior_entry_history', 'exempt', 'Correction history of behavior_entries (guarded); trigger-written, select-only.'),
    ('health_track_entry_history', 'exempt', 'Correction history of health_track_entries (guarded); trigger-written, select-only.'),
    ('med_dose_mark_history', 'exempt', 'Correction history of med_dose_marks (guarded); trigger-written, select-only.'),
    ('menu_entry_history', 'exempt', 'Correction history of menu_entries (guarded); trigger-written, select-only.'),
    ('shift_note_history', 'exempt', 'Correction history of shift_notes (guarded); trigger-written, select-only.'),
    ('consent_packet_audit', 'exempt', 'Audit trail of consent_packets (guarded); RPC-written, select-only.'),
    -- Staff-side and house-side records that name a person but belong to the
    -- staff member, the house or the audit. They must keep working after the
    -- person leaves (end a pattern, waive training, void a purchase, score an
    -- audit item). Batch writers that create them skip discharged people.
    ('hr_staffing_patterns', 'exempt',
     'HR staffing pattern of a staff member; HR must still end or edit a pattern that named a person who has left.'),
    ('training_requirements', 'exempt',
     'Staff training line; must still be waived or completed after the person leaves. Generators skip discharged people.'),
    ('training_checklists', 'exempt',
     'Staff sign-off record for person-specific training; the staff member''s training history, not the person''s chart.'),
    ('house_card_entries', 'exempt',
     'House money ledger (site-scoped); past purchases attributed to the person must still be voided or corrected. The person picker lists active people only.'),
    ('message_threads', 'exempt',
     'Internal messaging; every reply touches the thread row. Readers are already limited by can_read_individual.'),
    ('qa_audit_items', 'exempt',
     'QA audit of the record; auditors read the archive and must still score, dispute and resolve items about a discharged person.'),
    ('phi_access_log', 'exempt',
     'Append-only access log, written by triggers and record_chart_view (no client write grant); opening an archived chart, or closing a staff record about a discharged person, must still be logged.')
$$;
drop trigger if exists zz_discharged_read_only on public.phi_access_log;

-- ----------------------------------------------------------------------------
-- C. Chart views.
-- ----------------------------------------------------------------------------

create or replace function public.record_chart_view(p_individual_id uuid, p_surface text default 'web')
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_agency uuid;
  v_headers jsonb;
begin
  if v_user is null then
    raise exception 'Sign in to open a chart.' using errcode = '42501';
  end if;
  -- The agency comes from the person's own record, never from the caller. The
  -- check is the one that decides who may read the person at all.
  select i.agency_id into v_agency from public.individuals i where i.id = p_individual_id;
  if v_agency is null or not private.can_read_individual(v_agency, p_individual_id) then
    raise exception 'That person was not found in your access.' using errcode = 'P0002';
  end if;

  -- Two tabs opening the same chart together still write one entry.
  perform pg_advisory_xact_lock(hashtextextended('chart_view:' || v_user || ':' || p_individual_id, 0));
  if exists (
    select 1 from public.phi_access_log l
    where l.user_id = v_user and l.individual_id = p_individual_id
      and l.action = 'view' and l.record_type = 'individuals'
      and l.created_at > now() - interval '15 minutes'
  ) then
    return false;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;

  insert into public.phi_access_log
    (agency_id, user_id, action, record_type, record_id, individual_id, ip_address, user_agent, details)
  values
    (v_agency, v_user, 'view', 'individuals', p_individual_id::text, p_individual_id,
     v_headers ->> 'x-forwarded-for', left(v_headers ->> 'user-agent', 512),
     jsonb_build_object('source', 'client', 'surface',
       case when p_surface in ('web', 'ios', 'android') then p_surface else 'web' end));
  return true;
end;
$$;
revoke all on function public.record_chart_view(uuid, text) from public, anon;
grant execute on function public.record_chart_view(uuid, text) to authenticated;
comment on function public.record_chart_view(uuid, text) is
  'Records that the signed-in caller opened a chart: one phi_access_log view row per viewer and person every 15 minutes. Returns true when a row was written. The viewer, agency and time are set here, never by the caller.';

-- Same readers as phi_access_log_select, plus the audit.read permission.
create or replace function public.list_chart_views(
  p_agency_id uuid,
  p_terms text[] default null,
  p_limit integer default 40
)
returns table (id uuid, viewed_at timestamptz, viewer_name text, individual_name text, surface text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_agency_id is null
    or not private.has_agency(p_agency_id)
    or not private.role_key_in(p_agency_id, array['administrator', 'auditor'])
    or not private.has_permission(p_agency_id, 'audit.read')
  then
    raise exception 'Only administrators and auditors can see who viewed a chart.' using errcode = '42501';
  end if;
  return query
    select l.id, l.created_at, coalesce(nullif(btrim(p.full_name), ''), 'A staff member'), i.full_name,
      coalesce(l.details ->> 'surface', 'web')
    from public.phi_access_log l
    join public.individuals i on i.id = l.individual_id and i.agency_id = l.agency_id
    left join public.profiles p on p.id = l.user_id
    where l.agency_id = p_agency_id and l.action = 'view' and l.record_type = 'individuals'
      and private.can_read_individual(l.agency_id, l.individual_id)
      and not exists (
        select 1 from unnest(coalesce(p_terms, array[]::text[])) as term
        where strpos(lower(coalesce(p.full_name, '') || ' ' || i.full_name), lower(term)) = 0
      )
    order by l.created_at desc
    limit least(greatest(coalesce(p_limit, 40), 1), 200);
end;
$$;
revoke all on function public.list_chart_views(uuid, text[], integer) from public, anon;
grant execute on function public.list_chart_views(uuid, text[], integer) to authenticated;
comment on function public.list_chart_views(uuid, text[], integer) is
  'Who opened which chart, newest first, for administrators and auditors of the agency. Every search word must appear in the staff or person name.';

commit;
