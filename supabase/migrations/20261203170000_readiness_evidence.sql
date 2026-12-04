-- Audit readiness evidence (audit item C1).
--
-- Audit Me scored the DMH checklist from placeholders. This migration:
--   1. Lets an agency map its readiness requirements to DMH checks
--      (hr_readiness_requirements.dmh_requirement_id / dmh_record_keys).
--   2. Adds the agency settings for coverage, the at-risk window and how a
--      missing staff record counts.
--   3. public.readiness_evidence(agency): a read-only view of the records
--      behind the staff checks. The caller needs audit.read. Each source
--      carries its own state, so "not permitted" never looks like "none".
--      Agency-wide roles see the agency; everyone else sees staff of the
--      homes private.can_read_site lets them read.

begin;

-- 1. Mapping -------------------------------------------------------------

alter table public.hr_readiness_requirements
  add column if not exists dmh_requirement_id text,
  add column if not exists dmh_record_keys text[] not null default '{}';

comment on column public.hr_readiness_requirements.dmh_requirement_id is
  'DMH check this requirement is evidence for (ids in src/data/dmhRequirements.ts); null = not mapped.';
comment on column public.hr_readiness_requirements.dmh_record_keys is
  'Certificate names or training topic ids that satisfy it; empty = the requirement key.';

-- 2. Agency settings -----------------------------------------------------

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('audit.readiness_coverage_percent', 'audit', 'Checks evaluated before a readiness percentage shows', 'Below this share of evaluated checks, Audit Me shows no percentage.', 'number', 'percent', '75', 50, 100, '{}', false, 'agency', 10),
  ('audit.readiness_at_risk_days', 'audit', 'Readiness at-risk window', 'A renewal due within this many days shows as At risk in Audit Me.', 'number', 'days', '30', 0, 365, '{}', false, 'agency', 20),
  ('audit.missing_staff_records', 'audit', 'A missing staff record counts as', 'Not evaluated: the check waits for the record. Unmet: the check fails.', 'enum', '', '"not_evaluated"', null, null, '{not_evaluated,unmet}', false, 'agency', 30)
on conflict (key) do nothing;

-- 3. Scoped read ---------------------------------------------------------

create or replace function public.readiness_evidence(p_agency_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_agency_wide boolean;
  v_certs boolean;
  v_trainings boolean;
  v_events boolean;
  v_staff jsonb := '[]'::jsonb;
  v_staff_ids uuid[] := '{}';
  v_requirements jsonb;
  v_cert_rows jsonb := '[]'::jsonb;
  v_training_rows jsonb := '[]'::jsonb;
  v_event_count integer := 0;
begin
  if p_agency_id is null
     or not private.has_agency(p_agency_id)
     or not private.has_permission(p_agency_id, 'audit.read') then
    raise exception 'You do not have permission to read audit readiness.' using errcode = '42501';
  end if;

  v_agency_wide := private.role_key_in(p_agency_id, '{administrator,program_manager,auditor,hr}');
  -- Same readers as the app: CertificateManager, the training roster, GER.
  v_certs := private.has_permission(p_agency_id, 'hr.view_staff')
    or private.has_permission(p_agency_id, 'certificates.manage')
    or private.role_key_in(p_agency_id, '{auditor}');
  v_trainings := private.has_permission(p_agency_id, 'hr.view_staff')
    or private.role_key_in(p_agency_id, '{program_manager,auditor}');
  v_events := private.has_permission(p_agency_id, 'individuals.view')
    and not private.role_key_in(p_agency_id, '{hr}');

  if v_certs or v_trainings then
    -- Auditors are outside reviewers, not staff whose records are due.
    select coalesce(array_agg(s.user_id), '{}'),
           coalesce(jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'name', s.full_name, 'role_key', s.role_key
           ) order by s.full_name, s.user_id), '[]'::jsonb)
      into v_staff_ids, v_staff
    from (
      select distinct on (m.user_id)
        m.user_id, p.full_name, coalesce(m.role_key, m.role::text) as role_key
      from memberships m
      join profiles p on p.id = m.user_id
      where m.agency_id = p_agency_id
        and p.active
        and (m.expires_on is null or m.expires_on >= v_today)
        and coalesce(m.role_key, m.role::text) <> 'auditor'
        and (
          v_agency_wide
          or m.user_id = auth.uid()
          or (m.site_id is not null and private.can_read_site(p_agency_id, m.site_id))
          or exists (
            select 1
            from staff_assignments a
            left join individuals i on i.id = a.individual_id and i.agency_id = a.agency_id
            where a.agency_id = p_agency_id
              and a.user_id = m.user_id
              and a.starts_on <= v_today
              and (a.ends_on is null or a.ends_on >= v_today)
              and coalesce(a.site_id, i.site_id) is not null
              and private.can_read_site(p_agency_id, coalesce(a.site_id, i.site_id))
          )
        )
      order by m.user_id, m.site_id nulls first
    ) s;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'label', r.label, 'kind', r.kind, 'key', r.key,
    'record_keys', r.dmh_record_keys, 'dmh_requirement_id', r.dmh_requirement_id,
    'due_every_days', r.due_every_days, 'required_role_keys', r.required_role_keys
  ) order by r.label, r.id), '[]'::jsonb)
    into v_requirements
  from hr_readiness_requirements r
  where r.agency_id = p_agency_id and r.active and r.dmh_requirement_id is not null;

  -- Only records an active mapping asks for leave the database.
  if v_certs then
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', c.user_id, 'record_key', c.cert_name,
      'recorded_on', c.issued_on, 'expires_on', c.expires_on
    )), '[]'::jsonb)
      into v_cert_rows
    from staff_certificates c
    where c.agency_id = p_agency_id
      and c.user_id = any(v_staff_ids)
      and exists (
        select 1 from hr_readiness_requirements r
        where r.agency_id = p_agency_id and r.active
          and r.dmh_requirement_id is not null and r.kind = 'certificate'
          and lower(btrim(c.cert_name)) in (
            select lower(btrim(k)) from unnest(
              case when cardinality(r.dmh_record_keys) > 0 then r.dmh_record_keys else array[r.key] end
            ) k)
      );
  end if;

  if v_trainings then
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', t.user_id, 'record_key', t.topic_id,
      'recorded_on', s.signed_on, 'expires_on', s.next_due_on
    )), '[]'::jsonb)
      into v_training_rows
    from training_requirements t
    join training_signoffs s on s.requirement_id = t.id and not s.na
    where t.agency_id = p_agency_id
      and t.user_id = any(v_staff_ids)
      and t.status <> 'waived_na'
      and private.training_line_initialed(t.id)
      and exists (
        select 1 from hr_readiness_requirements r
        where r.agency_id = p_agency_id and r.active
          and r.dmh_requirement_id is not null and r.kind = 'training'
          and lower(btrim(t.topic_id)) in (
            select lower(btrim(k)) from unnest(
              case when cardinality(r.dmh_record_keys) > 0 then r.dmh_record_keys else array[r.key] end
            ) k)
      );
  end if;

  if v_events then
    select count(*)::integer into v_event_count
    from ger_reports g
    where g.agency_id = p_agency_id
      and g.status in ('submitted', 'approved')
      and (v_agency_wide or private.can_read_site(p_agency_id, g.site_id));
  end if;

  return jsonb_build_object(
    'staff', v_staff,
    'requirements', v_requirements,
    'certificates', jsonb_build_object(
      'state', case when v_certs then 'ok' else 'not_permitted' end, 'records', v_cert_rows),
    'trainings', jsonb_build_object(
      'state', case when v_trainings then 'ok' else 'not_permitted' end, 'records', v_training_rows),
    'event_reports', jsonb_build_object(
      'state', case when v_events then 'ok' else 'not_permitted' end, 'count', v_event_count)
  );
end;
$$;

revoke all on function public.readiness_evidence(uuid) from public, anon;
grant execute on function public.readiness_evidence(uuid) to authenticated;

commit;
