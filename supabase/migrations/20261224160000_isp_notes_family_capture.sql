-- The ISP notes family exists on the hosted project, but no migration ever
-- created it: 14 tables and 2 trigger functions. A fresh environment, a
-- restore or CI could not rebuild production, and the access rules had never
-- been reviewed here.
--
-- Part 1 captures the family as hosted has it (read from the hosted catalog,
-- 2026-12-24). Everything is created only where missing, so on hosted Part 1
-- changes nothing. isp_programs, isp_program_tasks, isp_scoring_methods and
-- isp_program_acknowledgements already have migrations and are not touched.
--
-- Part 2 tightens the access rules to match the other clinical records.
-- It does change hosted. Nothing is widened.
--
-- No screen reads or writes these tables today, and hosted has no rows in them.

begin;

-- ============================================================================
-- Part 1. Capture, exactly as hosted
-- ============================================================================

create table if not exists public.isp_note_settings (
  agency_id uuid not null,
  note_grace_minutes integer default 0 not null,
  nudge_before_minutes integer default 60 not null,
  hm_alert_after_minutes integer default 60 not null,
  dpm_escalation_hours integer default 24 not null,
  contemporaneous_days integer default 5 not null,
  updated_at timestamptz default now() not null,
  constraint isp_note_settings_pkey primary key (agency_id)
);

create table if not exists public.isp_goals (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  individual_id uuid not null,
  title text not null,
  description text default '' not null,
  status text default 'active' not null,
  effective_from date not null,
  effective_to date,
  sort_order integer default 0 not null,
  created_by uuid,
  created_at timestamptz default now() not null,
  constraint isp_goals_pkey primary key (id),
  constraint isp_goals_id_agency_id_key unique (id, agency_id),
  constraint isp_goals_status_check check (status in ('active', 'completed', 'discontinued')),
  constraint isp_goals_individual_id_agency_id_fkey foreign key (individual_id, agency_id) references public.individuals(id, agency_id) on delete cascade
);

create table if not exists public.isp_objectives (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  goal_id uuid not null,
  title text not null,
  measure_of_success text default '' not null,
  responsible_party text default '' not null,
  target_date date,
  status text default 'active' not null,
  sort_order integer default 0 not null,
  created_at timestamptz default now() not null,
  constraint isp_objectives_pkey primary key (id),
  constraint isp_objectives_id_agency_id_key unique (id, agency_id),
  constraint isp_objectives_goal_id_agency_id_fkey foreign key (goal_id, agency_id) references public.isp_goals(id, agency_id) on delete cascade
);

create table if not exists public.isp_trackables (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  objective_id uuid not null,
  name text not null,
  prompt text default '' not null,
  measurement_method text not null,
  rating_min integer,
  rating_max integer,
  rating_labels jsonb,
  frequency text default 'per_shift' not null,
  max_per_shift integer,
  active boolean default true not null,
  sort_order integer default 0 not null,
  created_at timestamptz default now() not null,
  constraint isp_trackables_pkey primary key (id),
  constraint isp_trackables_id_agency_id_key unique (id, agency_id),
  constraint isp_trackables_frequency_check check (frequency in ('per_shift', 'daily', 'per_service')),
  constraint isp_trackables_measurement_method_check check (measurement_method in ('yes_no', 'count', 'rating_scale', 'narrative', 'percentage')),
  constraint isp_trackables_objective_id_agency_id_fkey foreign key (objective_id, agency_id) references public.isp_objectives(id, agency_id) on delete cascade
);

create table if not exists public.isp_trackable_assignments (
  trackable_id uuid not null,
  user_id uuid not null,
  assigned_by uuid,
  assigned_at timestamptz default now() not null,
  constraint isp_trackable_assignments_pkey primary key (trackable_id, user_id),
  constraint isp_trackable_assignments_trackable_id_fkey foreign key (trackable_id) references public.isp_trackables(id) on delete cascade
);

create table if not exists public.isp_shift_patterns (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  site_id uuid not null,
  name text not null,
  start_time time not null,
  end_time time not null,
  sort_order integer default 0 not null,
  active boolean default true not null,
  created_at timestamptz default now() not null,
  constraint isp_shift_patterns_pkey primary key (id),
  constraint isp_shift_patterns_id_agency_id_key unique (id, agency_id),
  constraint isp_shift_patterns_site_id_agency_id_fkey foreign key (site_id, agency_id) references public.sites(id, agency_id) on delete cascade
);

create table if not exists public.isp_shift_assignments (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  site_id uuid not null,
  shift_pattern_id uuid not null,
  work_date date not null,
  user_id uuid not null,
  role_at_shift text default 'DSP' not null,
  coverage_type text default 'scheduled' not null,
  note text default '' not null,
  created_by uuid,
  created_at timestamptz default now() not null,
  constraint isp_shift_assignments_pkey primary key (id),
  constraint isp_shift_assignments_id_agency_id_key unique (id, agency_id),
  constraint isp_shift_assignments_site_id_shift_pattern_id_work_date_us_key unique (site_id, shift_pattern_id, work_date, user_id),
  constraint isp_shift_assignments_coverage_type_check check (coverage_type in ('scheduled', 'swap', 'call_in', 'overtime')),
  constraint isp_shift_assignments_shift_pattern_id_agency_id_fkey foreign key (shift_pattern_id, agency_id) references public.isp_shift_patterns(id, agency_id) on delete cascade,
  constraint isp_shift_assignments_site_id_agency_id_fkey foreign key (site_id, agency_id) references public.sites(id, agency_id) on delete cascade
);

create table if not exists public.isp_note_expectations (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  site_id uuid not null,
  individual_id uuid not null,
  assignment_id uuid not null,
  work_date date not null,
  shift_pattern_id uuid not null,
  user_id uuid not null,
  due_at timestamptz not null,
  note_id uuid,
  excused boolean default false not null,
  excused_reason text,
  excused_by uuid,
  excused_at timestamptz,
  created_at timestamptz default now() not null,
  constraint isp_note_expectations_pkey primary key (id),
  constraint isp_note_expectations_assignment_id_individual_id_key unique (assignment_id, individual_id),
  constraint isp_note_expectations_id_agency_id_key unique (id, agency_id),
  constraint isp_note_expectations_assignment_id_agency_id_fkey foreign key (assignment_id, agency_id) references public.isp_shift_assignments(id, agency_id) on delete cascade,
  constraint isp_note_expectations_individual_id_agency_id_fkey foreign key (individual_id, agency_id) references public.individuals(id, agency_id) on delete cascade,
  constraint isp_note_expectations_site_id_agency_id_fkey foreign key (site_id, agency_id) references public.sites(id, agency_id) on delete cascade
);

create table if not exists public.isp_notes (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  individual_id uuid not null,
  site_id uuid not null,
  assignment_id uuid,
  expectation_id uuid,
  work_date date not null,
  shift_pattern_id uuid,
  service_title text default '' not null,
  setting text default '' not null,
  time_in time,
  time_out time,
  services_provided text default '' not null,
  individual_response text default '' not null,
  author_user_id uuid not null,
  author_name text default '' not null,
  author_title text default '' not null,
  signature_mark text,
  signature_event_id uuid,
  status text default 'submitted' not null,
  submitted_at timestamptz,
  created_at timestamptz default now() not null,
  constraint isp_notes_pkey primary key (id),
  constraint isp_notes_id_agency_id_key unique (id, agency_id),
  constraint isp_notes_status_check check (status in ('draft', 'submitted', 'late', 'amended')),
  constraint isp_notes_assignment_id_agency_id_fkey foreign key (assignment_id, agency_id) references public.isp_shift_assignments(id, agency_id) on delete set null,
  constraint isp_notes_expectation_id_agency_id_fkey foreign key (expectation_id, agency_id) references public.isp_note_expectations(id, agency_id) on delete set null,
  constraint isp_notes_individual_id_agency_id_fkey foreign key (individual_id, agency_id) references public.individuals(id, agency_id) on delete cascade,
  constraint isp_notes_site_id_agency_id_fkey foreign key (site_id, agency_id) references public.sites(id, agency_id) on delete cascade
);

create table if not exists public.isp_note_trackable_scores (
  id uuid default gen_random_uuid() not null,
  note_id uuid not null,
  trackable_id uuid not null,
  score_yes_no boolean,
  score_count integer,
  score_rating integer,
  score_percentage numeric,
  score_text text,
  comment text,
  constraint isp_note_trackable_scores_pkey primary key (id),
  constraint isp_note_trackable_scores_note_id_trackable_id_key unique (note_id, trackable_id),
  constraint isp_note_trackable_scores_note_id_fkey foreign key (note_id) references public.isp_notes(id) on delete cascade,
  constraint isp_note_trackable_scores_trackable_id_fkey foreign key (trackable_id) references public.isp_trackables(id) on delete cascade
);

create table if not exists public.isp_note_amendments (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  note_id uuid not null,
  author_user_id uuid not null,
  reason text not null,
  changes jsonb default '{}'::jsonb not null,
  created_at timestamptz default now() not null,
  constraint isp_note_amendments_pkey primary key (id),
  constraint isp_note_amendments_id_agency_id_key unique (id, agency_id),
  constraint isp_note_amendments_note_id_fkey foreign key (note_id) references public.isp_notes(id) on delete cascade
);

create table if not exists public.isp_escalations (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  expectation_id uuid,
  kind text not null,
  from_user_id uuid,
  to_user_id uuid not null,
  message text default '' not null,
  channel text default 'in_app' not null,
  sent_at timestamptz default now() not null,
  constraint isp_escalations_pkey primary key (id),
  constraint isp_escalations_id_agency_id_key unique (id, agency_id),
  constraint isp_escalations_kind_check check (kind in ('nudge', 'hm_alert', 'dpm_escalation', 'message')),
  constraint isp_escalations_expectation_id_agency_id_fkey foreign key (expectation_id, agency_id) references public.isp_note_expectations(id, agency_id) on delete cascade
);

create table if not exists public.isp_monthly_reports (
  id uuid default gen_random_uuid() not null,
  agency_id uuid not null,
  individual_id uuid not null,
  service_month date not null,
  status text default 'draft' not null,
  sections jsonb default '{}'::jsonb not null,
  tallies jsonb default '{}'::jsonb not null,
  prepared_by uuid,
  prepared_at timestamptz,
  due_on date not null,
  finalized_at timestamptz,
  created_at timestamptz default now() not null,
  constraint isp_monthly_reports_pkey primary key (id),
  constraint isp_monthly_reports_id_agency_id_key unique (id, agency_id),
  constraint isp_monthly_reports_individual_id_service_month_key unique (individual_id, service_month),
  constraint isp_monthly_reports_status_check check (status in ('draft', 'hm_review', 'dpm_review', 'sc_review', 'finalized')),
  constraint isp_monthly_reports_individual_id_agency_id_fkey foreign key (individual_id, agency_id) references public.individuals(id, agency_id) on delete cascade
);

create table if not exists public.isp_monthly_signatures (
  id uuid default gen_random_uuid() not null,
  report_id uuid not null,
  role text not null,
  user_id uuid,
  signer_name text not null,
  signature_mark text,
  signed_at timestamptz default now() not null,
  constraint isp_monthly_signatures_pkey primary key (id),
  constraint isp_monthly_signatures_report_id_role_user_id_key unique (report_id, role, user_id),
  constraint isp_monthly_signatures_role_check check (role in ('preparer', 'hm', 'pm', 'support_coordinator', 'individual')),
  constraint isp_monthly_signatures_report_id_fkey foreign key (report_id) references public.isp_monthly_reports(id) on delete cascade
);

create index if not exists isp_goals_individual_idx on public.isp_goals (agency_id, individual_id, sort_order);
create index if not exists isp_objectives_goal_idx on public.isp_objectives (agency_id, goal_id, sort_order);
create index if not exists isp_trackables_objective_idx on public.isp_trackables (agency_id, objective_id, sort_order);
create index if not exists isp_shift_patterns_site_idx on public.isp_shift_patterns (agency_id, site_id, sort_order);
create index if not exists isp_shift_assignments_site_date_idx on public.isp_shift_assignments (agency_id, site_id, work_date);
create index if not exists isp_shift_assignments_user_date_idx on public.isp_shift_assignments (agency_id, user_id, work_date);
create index if not exists isp_note_expectations_due_idx on public.isp_note_expectations (agency_id, due_at) where note_id is null and excused = false;
create index if not exists isp_note_expectations_individual_idx on public.isp_note_expectations (agency_id, individual_id, work_date);
create index if not exists isp_note_expectations_user_idx on public.isp_note_expectations (agency_id, user_id, work_date);
create index if not exists isp_notes_expectation_idx on public.isp_notes (agency_id, expectation_id) where expectation_id is not null;
create index if not exists isp_notes_individual_date_idx on public.isp_notes (agency_id, individual_id, work_date);
create index if not exists isp_note_trackable_scores_note_idx on public.isp_note_trackable_scores (note_id);
create index if not exists isp_note_amendments_note_idx on public.isp_note_amendments (agency_id, note_id, created_at);
create index if not exists isp_escalations_expectation_idx on public.isp_escalations (agency_id, expectation_id, kind);
create index if not exists isp_monthly_reports_individual_idx on public.isp_monthly_reports (agency_id, individual_id, service_month);
create index if not exists isp_monthly_signatures_report_idx on public.isp_monthly_signatures (report_id);

-- A filed note is never edited or erased; corrections go to isp_note_amendments.
create or replace function private.forbid_isp_note_mutation()
returns trigger
language plpgsql
as $function$
begin
  if TG_OP = 'DELETE' then
    raise exception 'isp_notes are append-only: delete is forbidden';
  end if;
  if OLD.status in ('submitted', 'late', 'amended') then
    raise exception 'isp_notes with status % cannot be edited directly; use isp_note_amendments',
      OLD.status;
  end if;
  return NEW;
end;
$function$;

create or replace function private.forbid_finalized_report_mutation()
returns trigger
language plpgsql
as $function$
begin
  if OLD.status = 'finalized' then
    raise exception 'isp_monthly_reports with status finalized cannot be changed';
  end if;
  return NEW;
end;
$function$;

do $$
declare
  t text;
  r record;
begin
  -- Row level security, forced for the table owner too, and grants.
  foreach t in array array[
    'isp_note_settings', 'isp_goals', 'isp_objectives', 'isp_trackables',
    'isp_trackable_assignments', 'isp_shift_patterns', 'isp_shift_assignments',
    'isp_note_expectations', 'isp_notes', 'isp_note_trackable_scores',
    'isp_note_amendments', 'isp_escalations', 'isp_monthly_reports',
    'isp_monthly_signatures'
  ] loop
    if not (select c.relrowsecurity and c.relforcerowsecurity
            from pg_class c where c.oid = format('public.%I', t)::regclass) then
      execute format('alter table public.%I enable row level security', t);
      execute format('alter table public.%I force row level security', t);
    end if;
    -- New tables get no grants by default on current Supabase, so say them.
    -- Hosted already has these; the row policies below decide who gets in.
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  for r in
    select * from (values
      ('isp_notes', 'isp_notes_no_delete', 'before delete', 'forbid_isp_note_mutation'),
      ('isp_notes', 'isp_notes_no_direct_update', 'before update', 'forbid_isp_note_mutation'),
      ('isp_monthly_reports', 'isp_monthly_reports_finalized_lock', 'before delete or update', 'forbid_finalized_report_mutation'),
      -- A discharged person's chart is read-only (see 20261219230000).
      ('isp_goals', 'zz_discharged_read_only', 'before insert or delete or update', 'guard_discharged_care_write'),
      ('isp_note_expectations', 'zz_discharged_read_only', 'before insert or delete or update', 'guard_discharged_care_write'),
      ('isp_notes', 'zz_discharged_read_only', 'before insert or delete or update', 'guard_discharged_care_write'),
      ('isp_monthly_reports', 'zz_discharged_read_only', 'before insert or delete or update', 'guard_discharged_care_write')
    ) v(tbl, trg, timing, fn)
  loop
    continue when exists (select 1 from pg_trigger g
      where g.tgrelid = format('public.%I', r.tbl)::regclass and g.tgname = r.trg);
    execute format('create trigger %I %s on public.%I for each row execute function private.%I()',
      r.trg, r.timing, r.tbl, r.fn);
  end loop;

  -- Policies. "read" and "write" are the permissive pair every table has;
  -- the restrictive ones narrow them.
  for r in
    with agency_tables(tbl, write_key) as (values
      ('isp_note_settings', 'isp.manage_plan'), ('isp_goals', 'isp.manage_plan'),
      ('isp_objectives', 'isp.manage_plan'), ('isp_trackables', 'isp.manage_plan'),
      ('isp_shift_patterns', 'isp.manage_plan'), ('isp_shift_assignments', null),
      ('isp_note_expectations', null), ('isp_notes', 'isp.record_notes'),
      ('isp_note_amendments', 'isp.record_notes'), ('isp_escalations', 'isp.message_staff'),
      ('isp_monthly_reports', 'isp.review_monthly')
    ),
    -- Child tables with no agency_id of their own: the parent decides.
    child_tables(tbl, parent, a, fk, write_key) as (values
      ('isp_trackable_assignments', 'isp_trackables', 't', 'trackable_id', 'isp.manage_plan'),
      ('isp_note_trackable_scores', 'isp_notes', 'n', 'note_id', 'isp.record_notes'),
      ('isp_monthly_signatures', 'isp_monthly_reports', 'r', 'report_id', 'isp.review_monthly')
    )
    select tbl, tbl || '_select' as pol, 'permissive' as kind, 'select' as cmd,
           format('(select private.has_agency(%I.agency_id))', tbl) as expr from agency_tables
    union all
    select tbl, tbl || '_write', 'permissive', 'all',
           format('(select private.has_permission(%I.agency_id, %L))', tbl, write_key)
      from agency_tables where write_key is not null
    union all
    select tbl, tbl || '_select', 'permissive', 'select',
           format('(select private.has_agency(%s.agency_id) from public.%I %s where %s.id = %I.%I)', a, parent, a, a, tbl, fk)
      from child_tables
    union all
    select tbl, tbl || '_write', 'permissive', 'all',
           format('(select private.has_permission(%s.agency_id, %L) from public.%I %s where %s.id = %I.%I)', a, write_key, parent, a, a, tbl, fk)
      from child_tables
    union all
    select 'isp_note_expectations', 'isp_note_expectations_write', 'permissive', 'all',
      $e$(select private.has_permission(isp_note_expectations.agency_id, 'isp.manage_plan')
           or private.has_permission(isp_note_expectations.agency_id, 'isp.review_monthly'))$e$
    union all
    -- A house manager schedules their own home; plan managers schedule any.
    select 'isp_shift_assignments', 'isp_shift_assignments_write', 'permissive', 'all',
      $e$(select private.has_permission(isp_shift_assignments.agency_id, 'isp.manage_plan'))
         or exists (select 1 from public.memberships m
           where m.user_id = auth.uid()
             and m.agency_id = isp_shift_assignments.agency_id
             and m.role_key = 'house_manager'
             and (m.expires_on is null or m.expires_on >= current_date)
             and (m.site_id = isp_shift_assignments.site_id or m.site_id is null))$e$
    union all
    select tbl, 'audit_active_membership', 'restrictive', 'all', 'private.has_agency(agency_id)'
      from agency_tables
    union all
    select tbl, 'audit_individual_scope', 'restrictive', 'all',
           'individual_id is null or private.can_read_individual(agency_id, individual_id)'
      from unnest(array['isp_goals', 'isp_note_expectations', 'isp_notes', 'isp_monthly_reports']) tbl
    union all
    select tbl, 'audit_site_scope', 'restrictive', 'all',
           'site_id is null or private.can_read_site(agency_id, site_id)'
      from unnest(array['isp_shift_patterns', 'isp_shift_assignments']) tbl
    union all
    select tbl, 'audit_site_scope', 'restrictive', 'all',
           'site_id is null or private.can_read_site(agency_id, site_id)
            or (individual_id is not null and private.holds_person_assignment(agency_id, individual_id))'
      from unnest(array['isp_note_expectations', 'isp_notes']) tbl
    union all
    -- Family accounts reach no staff table (see 20261206220000).
    select tbl, 'viewer_account_guard', 'restrictive', 'all', 'not (select private.viewer_account())'
      from (select tbl from agency_tables union all select tbl from child_tables) x
  loop
    continue when exists (select 1 from pg_policies p
      where p.schemaname = 'public' and p.tablename = r.tbl and p.policyname = r.pol);
    execute format('create policy %I on public.%I as %s for %s to authenticated using (%s)%s',
      r.pol, r.tbl, r.kind, r.cmd, r.expr,
      case when r.cmd = 'all' then format(' with check (%s)', r.expr) else '' end);
  end loop;
end $$;

-- ============================================================================
-- Part 2. Tightening, to match the other clinical records
-- ============================================================================

-- 2a. Never erased (rule: 20261224080000, which already covers isp_notes,
-- isp_note_amendments and isp_monthly_* where they exist). The rest of the
-- family is included because deleting a goal, a trackable or a shift pattern
-- cascades into note scores and note expectations.
-- 2b. Signed-out callers have no business here at all.
do $$
declare
  t text;
begin
  foreach t in array array[
    'isp_note_settings', 'isp_goals', 'isp_objectives', 'isp_trackables',
    'isp_trackable_assignments', 'isp_shift_patterns', 'isp_shift_assignments',
    'isp_note_expectations', 'isp_notes', 'isp_note_trackable_scores',
    'isp_note_amendments', 'isp_escalations', 'isp_monthly_reports',
    'isp_monthly_signatures'
  ] loop
    execute format('revoke delete, truncate on public.%I from public, authenticated', t);
    execute format('revoke all on public.%I from public, anon', t);
  end loop;
end $$;

-- 2c. Plan content and corrections follow the person's access (rule:
-- 20261201110000). These tables have no individual_id, so they only checked
-- agency membership: HR, or a DSP at another home, could read them.
drop policy if exists isp_objectives_individual_scope on public.isp_objectives;
create policy isp_objectives_individual_scope on public.isp_objectives
as restrictive for all to authenticated
using (exists (select 1 from public.isp_goals g
  where g.id = isp_objectives.goal_id and g.agency_id = isp_objectives.agency_id
    and (select private.can_read_individual(g.agency_id, g.individual_id))))
with check (exists (select 1 from public.isp_goals g
  where g.id = isp_objectives.goal_id and g.agency_id = isp_objectives.agency_id
    and (select private.can_read_individual(g.agency_id, g.individual_id))));

-- isp_trackable_assignments reads through isp_trackables, so it follows.
drop policy if exists isp_trackables_individual_scope on public.isp_trackables;
create policy isp_trackables_individual_scope on public.isp_trackables
as restrictive for all to authenticated
using (exists (select 1 from public.isp_objectives o
  join public.isp_goals g on g.id = o.goal_id and g.agency_id = o.agency_id
  where o.id = isp_trackables.objective_id and o.agency_id = isp_trackables.agency_id
    and (select private.can_read_individual(g.agency_id, g.individual_id))))
with check (exists (select 1 from public.isp_objectives o
  join public.isp_goals g on g.id = o.goal_id and g.agency_id = o.agency_id
  where o.id = isp_trackables.objective_id and o.agency_id = isp_trackables.agency_id
    and (select private.can_read_individual(g.agency_id, g.individual_id))));

-- note_id has no agency in its foreign key, so the agency match here also
-- stops an amendment being filed against another agency's note.
drop policy if exists isp_note_amendments_individual_scope on public.isp_note_amendments;
create policy isp_note_amendments_individual_scope on public.isp_note_amendments
as restrictive for all to authenticated
using (exists (select 1 from public.isp_notes n
  where n.id = isp_note_amendments.note_id and n.agency_id = isp_note_amendments.agency_id
    and (select private.can_read_individual(n.agency_id, n.individual_id))))
with check (exists (select 1 from public.isp_notes n
  where n.id = isp_note_amendments.note_id and n.agency_id = isp_note_amendments.agency_id
    and (select private.can_read_individual(n.agency_id, n.individual_id))));

drop policy if exists isp_escalations_individual_scope on public.isp_escalations;
create policy isp_escalations_individual_scope on public.isp_escalations
as restrictive for all to authenticated
using (expectation_id is null or exists (select 1 from public.isp_note_expectations e
  where e.id = isp_escalations.expectation_id
    and (select private.can_read_individual(e.agency_id, e.individual_id))))
with check (expectation_id is null or exists (select 1 from public.isp_note_expectations e
  where e.id = isp_escalations.expectation_id
    and (select private.can_read_individual(e.agency_id, e.individual_id))));

-- 2d. Nobody writes a note or a correction in another person's name (rule:
-- shift_notes_insert). Only drafts can be updated, and a draft is its author's.
drop policy if exists isp_notes_own_name_insert on public.isp_notes;
create policy isp_notes_own_name_insert on public.isp_notes
as restrictive for insert to authenticated
with check (author_user_id = (select auth.uid()));

drop policy if exists isp_notes_own_name_update on public.isp_notes;
create policy isp_notes_own_name_update on public.isp_notes
as restrictive for update to authenticated
using (author_user_id = (select auth.uid()))
with check (author_user_id = (select auth.uid()));

drop policy if exists isp_note_amendments_own_name_insert on public.isp_note_amendments;
create policy isp_note_amendments_own_name_insert on public.isp_note_amendments
as restrictive for insert to authenticated
with check (author_user_id = (select auth.uid()));

-- 2e. A correction is itself never rewritten (rule: shift_note_history).
revoke update on public.isp_note_amendments from authenticated;

-- 2f. Scores follow their note: only its author records them, and once the
-- note is filed they are as fixed as the note.
drop policy if exists isp_note_trackable_scores_author_insert on public.isp_note_trackable_scores;
create policy isp_note_trackable_scores_author_insert on public.isp_note_trackable_scores
as restrictive for insert to authenticated
with check (exists (select 1 from public.isp_notes n
  where n.id = isp_note_trackable_scores.note_id and n.author_user_id = (select auth.uid())));

drop policy if exists isp_note_trackable_scores_draft_update on public.isp_note_trackable_scores;
create policy isp_note_trackable_scores_draft_update on public.isp_note_trackable_scores
as restrictive for update to authenticated
using (exists (select 1 from public.isp_notes n
  where n.id = isp_note_trackable_scores.note_id
    and n.author_user_id = (select auth.uid()) and n.status = 'draft'))
with check (exists (select 1 from public.isp_notes n
  where n.id = isp_note_trackable_scores.note_id
    and n.author_user_id = (select auth.uid()) and n.status = 'draft'));

commit;
