-- In-home training & site readiness.
--
-- Extends the training engine (20260913145132) — it does not add a second
-- training system. The engine already stores each checklist line, its
-- sign-off and the sheet's staff + House Manager signatures. This adds:
--
--   * agency rules: in-ratio hour minimums, days to finish, days for the
--     House Manager to review (mirrors RULE_CATALOG; rules.test.ts syncs);
--   * training_requirements.title_snapshot / template_version: a line's
--     wording frozen at assignment, so a later template edit never rewrites
--     (or breaks the e-initials seal of) a line already assigned or signed;
--   * training_countersignatures.acknowledgment_text / template_version;
--   * training_template_versions: append-only agency checklist wording
--     (policy references, item wording, acknowledgment statement);
--   * training_sessions: dated training sessions (duration, trainer, type,
--     hours with the House Manager) that count toward the minimums;
--   * training_sheet_returns + public.return_training_sheet(): the House
--     Manager sends a submitted sheet back with a reason and flagged lines;
--   * training_sheet_records: append-only frozen copy of each approved
--     sheet (snapshot + SHA-256), the audit evidence;
--   * notifications when a sheet is submitted, returned or approved;
--   * reopening an approved sheet when new lines are assigned to it (a new
--     Individual at the home) — the frozen record of the approval stays;
--   * private.med_admin_cleared: counts session hours, staff-proposed N/A
--     lines, and reads the hour minimums from the agency's rules.

begin;

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('training.in_ratio_min_hours', 'training', 'Training hours before in-ratio work', 'Total in-home training hours (sessions plus line hours) a staff member needs before working in-ratio.', 'number', 'hours', '20', 1, 200, '{}', false, 'agency', 10),
  ('training.in_ratio_min_hm_hours', 'training', 'Of those, hours with the House Manager', 'Part of the total that must be delivered by the House Manager.', 'number', 'hours', '8', 0, 200, '{}', false, 'agency', 20),
  ('training.complete_within_days', 'training', 'Days to finish an assigned in-home checklist', 'Sets the due date when a checklist is assigned; reminders and escalation follow it.', 'number', 'days', '14', 1, 120, '{}', false, 'agency', 30),
  ('training.hm_review_days', 'training', 'Days for the House Manager to review a submission', 'A submitted checklist not countersigned within this many days escalates.', 'number', 'days', '2', 0, 30, '{}', false, 'agency', 40)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Frozen wording
-- ---------------------------------------------------------------------------
alter table public.training_requirements
  add column if not exists title_snapshot text,
  add column if not exists template_version integer;

alter table public.training_countersignatures
  add column if not exists acknowledgment_text text,
  add column if not exists template_version integer;

-- ---------------------------------------------------------------------------
-- Agency checklist template (append-only versions)
-- ---------------------------------------------------------------------------
create table if not exists public.training_template_versions (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  version integer not null check (version >= 1),
  policy_refs jsonb not null default '{}'::jsonb,
  item_wording jsonb not null default '{}'::jsonb,
  acknowledgment_text text not null check (length(btrim(acknowledgment_text)) >= 20),
  saved_by uuid not null default auth.uid(),
  saved_by_name text not null default '',
  saved_at timestamptz not null default now(),
  unique (agency_id, version)
);

alter table public.training_template_versions enable row level security;
alter table public.training_template_versions force row level security;

create policy training_template_versions_select on public.training_template_versions
for select to authenticated
using ((select private.has_agency(agency_id)));

create policy training_template_versions_insert on public.training_template_versions
for insert to authenticated
with check (
  (select private.role_key_in(agency_id, '{administrator,compliance_admin}'))
  and saved_by = (select auth.uid())
);
-- No update / delete policies: historical versions are never rewritten.

-- ---------------------------------------------------------------------------
-- Training sessions
-- ---------------------------------------------------------------------------
create table if not exists public.training_sessions (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid not null,
  session_date date not null,
  hours numeric not null check (hours > 0 and hours <= 12),
  hours_with_hm numeric not null default 0 check (hours_with_hm >= 0 and hours_with_hm <= hours),
  trainer_user_id uuid not null references public.profiles (id),
  trainer_name text not null,
  session_type text not null
    check (session_type in ('orientation', 'shadowing', 'hands-on', 'classroom', 'video', 'reading')),
  notes text,
  recorded_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text,
  check (voided_at is null or length(btrim(coalesce(void_reason, ''))) > 0),
  foreign key (site_id, agency_id) references public.sites (id, agency_id)
);

create index if not exists training_sessions_user_idx
  on public.training_sessions (agency_id, user_id, site_id);

alter table public.training_sessions enable row level security;
alter table public.training_sessions force row level security;

-- Same read scope as the other training tables (20261031320000): your own
-- rows, or the training roster readers.
create policy training_sessions_select on public.training_sessions
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);

-- Staff log their own sessions (the House Manager verifies them before
-- countersigning); managers log for anyone at their agency.
create policy training_sessions_insert on public.training_sessions
for insert to authenticated
with check (
  (select private.has_agency(agency_id))
  and recorded_by = (select auth.uid())
  and (
    user_id = (select auth.uid())
    or (select private.role_key_in(agency_id, '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,hr}'))
  )
);

-- Voiding only (the trigger below keeps every other column frozen).
create policy training_sessions_void on public.training_sessions
for update to authenticated
using (
  recorded_by = (select auth.uid())
  or (select private.role_key_in(agency_id, '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager}'))
)
with check (
  recorded_by = (select auth.uid())
  or (select private.role_key_in(agency_id, '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager}'))
);

create or replace function private.training_sheet_approved(p_agency_id uuid, p_user_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.training_countersignatures c
    where c.agency_id = p_agency_id and c.user_id = p_user_id and c.site_id = p_site_id
      and c.hm_signed_at is not null
  );
$$;
revoke all on function private.training_sheet_approved(uuid, uuid, uuid) from public, anon;

create or replace function private.training_sessions_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.agency_id <> old.agency_id or new.user_id <> old.user_id
       or new.site_id <> old.site_id or new.session_date <> old.session_date
       or new.hours <> old.hours or new.hours_with_hm <> old.hours_with_hm
       or new.trainer_user_id <> old.trainer_user_id or new.trainer_name <> old.trainer_name
       or new.session_type <> old.session_type or coalesce(new.notes, '') <> coalesce(old.notes, '')
       or new.recorded_by <> old.recorded_by or new.created_at <> old.created_at then
      raise exception 'A training session cannot be edited — void it and log it again.';
    end if;
    if old.voided_at is not null then
      raise exception 'This training session is already voided.';
    end if;
  end if;
  if private.training_sheet_approved(new.agency_id, new.user_id, new.site_id) then
    raise exception 'This training sheet is approved and locked — request a correction to change it.';
  end if;
  if tg_op = 'INSERT' then
    new.trainer_name := coalesce(
      (select p.full_name from public.profiles p where p.id = new.trainer_user_id),
      new.trainer_name
    );
  end if;
  return new;
end;
$$;

drop trigger if exists training_sessions_guard on public.training_sessions;
create trigger training_sessions_guard
before insert or update on public.training_sessions
for each row execute function private.training_sessions_guard();

-- ---------------------------------------------------------------------------
-- Returns for correction
-- ---------------------------------------------------------------------------
create table if not exists public.training_sheet_returns (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid not null,
  reason text not null check (length(btrim(reason)) > 0),
  requirement_ids uuid[] not null default '{}',
  returned_by uuid not null,
  returned_by_name text not null,
  returned_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (site_id, agency_id) references public.sites (id, agency_id)
);

create index if not exists training_sheet_returns_user_idx
  on public.training_sheet_returns (agency_id, user_id, site_id);

alter table public.training_sheet_returns enable row level security;
alter table public.training_sheet_returns force row level security;

-- Same read scope as the other training tables (20261031320000): your own
-- rows, or the training roster readers.
create policy training_sheet_returns_select on public.training_sheet_returns
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);
-- Written only by public.return_training_sheet() and the resolve trigger.

create or replace function public.return_training_sheet(
  p_user_id uuid,
  p_site_id uuid,
  p_reason text,
  p_requirement_ids uuid[] default '{}'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_counter public.training_countersignatures;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_name text;
  v_site text;
  v_id uuid;
  v_doc text := 'staff:' || p_user_id::text || ':' || p_site_id::text;
  v_flagged uuid[];
begin
  select c.* into v_counter
  from public.training_countersignatures c
  where c.user_id = p_user_id and c.site_id = p_site_id
    and (select private.has_agency(c.agency_id));
  if v_counter.id is null then
    raise exception 'This training sheet has not been submitted.';
  end if;
  v_agency := v_counter.agency_id;
  if not private.role_key_in(v_agency, '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager}') then
    raise exception 'Only a House Manager, PM or administrator can return a training sheet.';
  end if;
  if auth.uid() = p_user_id then
    raise exception 'You can''t review your own training sheet.';
  end if;
  if v_counter.hm_signed_at is not null then
    raise exception 'This sheet is already approved — request a correction instead.';
  end if;
  if v_counter.staff_signed_at is null and not exists (
    select 1 from public.signature_events e
    where e.agency_id = v_agency and e.document_type = 'training_checklist'
      and e.document_id = v_doc and e.field_name = 'staff_sign'
  ) then
    raise exception 'This training sheet has not been submitted.';
  end if;
  if v_reason = '' then
    raise exception 'Write what needs to be corrected.';
  end if;

  -- Only lines on this sheet can be flagged.
  select coalesce(array_agg(r.id), '{}') into v_flagged
  from public.training_requirements r
  where r.agency_id = v_agency and r.user_id = p_user_id and r.site_id = p_site_id
    and r.id = any (coalesce(p_requirement_ids, '{}'));

  -- Clear the staff signature so the sheet can be corrected and re-signed.
  delete from public.signature_events e
  where e.agency_id = v_agency and e.document_type = 'training_checklist'
    and e.document_id = v_doc and e.field_name in ('staff_sign', 'hm_countersign');
  update public.training_countersignatures
     set staff_signature_name = null, staff_signature_mark = null, staff_signed_at = null,
         acknowledgment_text = null, template_version = null
   where id = v_counter.id;

  -- Flagged lines go back to open: their sign-off is cleared (its stamp
  -- events stay as history) and the staff member must redo them.
  delete from public.training_signoffs s where s.requirement_id = any (v_flagged);
  update public.training_requirements r set status = 'pending' where r.id = any (v_flagged);

  select p.full_name into v_name from public.profiles p where p.id = auth.uid();
  select s.name into v_site from public.sites s where s.id = p_site_id;
  insert into public.training_sheet_returns
    (agency_id, user_id, site_id, reason, requirement_ids, returned_by, returned_by_name)
  values (v_agency, p_user_id, p_site_id, v_reason, v_flagged, auth.uid(), coalesce(v_name, 'House Manager'))
  returning id into v_id;

  insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (
    v_agency, p_user_id, null, 'training.returned',
    'Training checklist returned for correction',
    coalesce(v_name, 'Your House Manager') || ' returned your ' || coalesce(v_site, 'in-home') || ' checklist: ' || left(v_reason, 200),
    '/training', 'training_sheet', v_id, 'training.returned:' || v_id::text
  );

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_agency, auth.uid(), 'training.sheet_returned', 'training_sheet', v_id,
          'Training sheet returned for correction (' || coalesce(array_length(v_flagged, 1), 0) || ' lines flagged): ' || left(v_reason, 300));
  return v_id;
end;
$$;

revoke all on function public.return_training_sheet(uuid, uuid, text, uuid[]) from public, anon;
grant execute on function public.return_training_sheet(uuid, uuid, text, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Frozen approved records (append-only)
-- ---------------------------------------------------------------------------
create table if not exists public.training_sheet_records (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid not null,
  version integer not null check (version >= 1),
  snapshot jsonb not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  approved_by uuid not null default auth.uid(),
  approved_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (agency_id, user_id, site_id, version),
  unique (agency_id, user_id, site_id, approved_at),
  foreign key (site_id, agency_id) references public.sites (id, agency_id)
);

alter table public.training_sheet_records enable row level security;
alter table public.training_sheet_records force row level security;

-- Same read scope as the other training tables (20261031320000): your own
-- rows, or the training roster readers.
create policy training_sheet_records_select on public.training_sheet_records
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);

-- Written once, right after the House Manager countersigns, and only for an
-- approval that actually exists.
create policy training_sheet_records_insert on public.training_sheet_records
for insert to authenticated
with check (
  (select private.role_key_in(agency_id, '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager}'))
  and exists (
    select 1 from public.training_countersignatures c
    where c.agency_id = training_sheet_records.agency_id
      and c.user_id = training_sheet_records.user_id
      and c.site_id = training_sheet_records.site_id
      and c.hm_signed_at = training_sheet_records.approved_at
  )
);

create or replace function private.training_sheet_records_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Approved training records cannot be changed or deleted.';
end;
$$;

drop trigger if exists training_sheet_records_immutable on public.training_sheet_records;
create trigger training_sheet_records_immutable
before update or delete on public.training_sheet_records
for each row execute function private.training_sheet_records_immutable();

-- ---------------------------------------------------------------------------
-- Notifications on submit / approve; returns resolved on re-submit
-- ---------------------------------------------------------------------------
create or replace function private.training_sheet_signed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff text;
  v_site text;
  v_sent integer := 0;
begin
  select p.full_name into v_staff from public.profiles p where p.id = new.user_id;
  select s.name into v_site from public.sites s where s.id = new.site_id;

  if new.staff_signed_at is not null
     and (tg_op = 'INSERT' or old.staff_signed_at is null) then
    update public.training_sheet_returns
       set resolved_at = now()
     where agency_id = new.agency_id and user_id = new.user_id and site_id = new.site_id
       and resolved_at is null;
    -- The home's House Manager(s) review it; with none on file, the PMs do.
    insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select new.agency_id, m.user_id, null, 'training.submitted',
           'Training checklist ready for your review',
           coalesce(v_staff, 'A staff member') || ' signed and submitted the in-home checklist for ' || coalesce(v_site, 'their home') || '. Verify hours, then countersign or return it.',
           '/training', 'training_sheet', new.id,
           'training.submitted:' || new.id::text || ':' || m.user_id::text || ':' || extract(epoch from new.staff_signed_at)::bigint::text
    from public.memberships m
    where m.agency_id = new.agency_id and m.site_id = new.site_id
      and m.role_key = 'house_manager' and m.user_id <> new.user_id
    on conflict do nothing;
    get diagnostics v_sent = row_count;
    if v_sent = 0 then
      insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
      values (new.agency_id, null, 'program_manager', 'training.submitted',
              'Training checklist ready for review',
              coalesce(v_staff, 'A staff member') || ' submitted the in-home checklist for ' || coalesce(v_site, 'their home') || '. No House Manager is assigned there.',
              '/training', 'training_sheet', new.id,
              'training.submitted:' || new.id::text || ':pm:' || extract(epoch from new.staff_signed_at)::bigint::text)
      on conflict do nothing;
    end if;
  end if;

  if new.hm_signed_at is not null
     and (tg_op = 'INSERT' or old.hm_signed_at is null) then
    insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (new.agency_id, new.user_id, null, 'training.approved',
            'In-home training approved',
            'Your ' || coalesce(v_site, 'in-home') || ' training checklist was countersigned by ' || coalesce(new.hm_signature_name, 'the House Manager') || '.',
            '/training', 'training_sheet', new.id,
            'training.approved:' || new.id::text || ':' || extract(epoch from new.hm_signed_at)::bigint::text)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists training_sheet_signed on public.training_countersignatures;
create trigger training_sheet_signed
after insert or update of staff_signed_at, hm_signed_at on public.training_countersignatures
for each row execute function private.training_sheet_signed();

-- ---------------------------------------------------------------------------
-- The statement the employee signed is kept with the signature: when the
-- staff signature lands, record the agency's current acknowledgment text
-- and template version (Complyrer's default when no template is saved).
-- ---------------------------------------------------------------------------
create or replace function private.training_sheet_stamp_acknowledgment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_text text;
  v_version integer;
begin
  if new.staff_signed_at is not null
     and new.acknowledgment_text is null
     and (tg_op = 'INSERT' or old.staff_signed_at is null) then
    select t.acknowledgment_text, t.version into v_text, v_version
      from public.training_template_versions t
     where t.agency_id = new.agency_id
     order by t.version desc
     limit 1;
    new.acknowledgment_text := coalesce(
      v_text,
      'By signing, I confirm I was trained on every item above, I understand it, and I was given the chance to ask questions and get answers.'
    );
    new.template_version := coalesce(new.template_version, v_version, 0);
  end if;
  return new;
end;
$$;

drop trigger if exists training_sheet_stamp_acknowledgment on public.training_countersignatures;
create trigger training_sheet_stamp_acknowledgment
before insert or update of staff_signed_at on public.training_countersignatures
for each row execute function private.training_sheet_stamp_acknowledgment();

-- ---------------------------------------------------------------------------
-- New lines on an approved sheet reopen it (the approval's frozen record
-- stays). The staff member acknowledges the new lines and both sign again.
-- ---------------------------------------------------------------------------
create or replace function private.training_lines_reopen_sheet()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_counter public.training_countersignatures;
begin
  if new.site_id is null then
    return new;
  end if;
  select c.* into v_counter from public.training_countersignatures c
  where c.agency_id = new.agency_id and c.user_id = new.user_id and c.site_id = new.site_id;
  if v_counter.id is null then
    return new;
  end if;
  delete from public.signature_events e
  where e.agency_id = new.agency_id and e.document_type = 'training_checklist'
    and e.document_id = 'staff:' || new.user_id::text || ':' || new.site_id::text
    and e.field_name in ('staff_sign', 'hm_countersign');
  delete from public.training_countersignatures c where c.id = v_counter.id;
  if v_counter.hm_signed_at is not null then
    insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    values (new.agency_id, new.user_id, null, 'training.reopened',
            'New in-home training assigned',
            'New training items were added to your approved checklist. Acknowledge them and sign again.',
            '/training', 'training_sheet', v_counter.id,
            'training.reopened:' || v_counter.id::text)
    on conflict do nothing;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (new.agency_id, auth.uid(), 'training.sheet_reopened', 'training_sheet', v_counter.id,
            'Approved training sheet reopened for newly assigned lines; the approved record is kept.');
  end if;
  return new;
end;
$$;

drop trigger if exists training_lines_reopen_sheet on public.training_requirements;
create trigger training_lines_reopen_sheet
after insert on public.training_requirements
for each row execute function private.training_lines_reopen_sheet();

-- ---------------------------------------------------------------------------
-- A staff member's own N/A (with a reason) resolves the line as N/A; the
-- House Manager reviews it before countersigning. 20261105120000's trigger
-- plus the N/A branch.
-- ---------------------------------------------------------------------------
create or replace function private.training_signoff_completes_line()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.na is false then
    update public.training_requirements
       set status = 'complete'
     where id = new.requirement_id
       and status not in ('complete', 'waived_na');
  else
    update public.training_requirements
       set status = 'waived_na'
     where id = new.requirement_id
       and status <> 'waived_na';
  end if;
  return new;
end;
$$;

revoke all on function private.training_signoff_completes_line() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Medication-administration clearance: 20261120120000's computation plus
-- session hours, staff-proposed N/A lines, and the agency's hour minimums.
-- ---------------------------------------------------------------------------
create or replace function private.med_admin_cleared(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with reqs as (
    select r.id, r.site_id,
      case
        when r.status = 'waived_na' then 'waived_na'
        when exists (select 1 from public.training_signoffs s where s.requirement_id = r.id and s.na) then 'waived_na'
        when private.training_line_initialed(r.id) then 'complete'
        when r.status = 'overdue' or r.due_on < (now() at time zone 'America/Chicago')::date then 'overdue'
        else 'pending'
      end as resolved_status
    from public.training_requirements r
    where r.agency_id = p_agency_id and r.user_id = p_user_id
  ),
  line_hours as (
    select coalesce(sum(greatest(s.hours_total, 0)), 0) as total,
           coalesce(sum(greatest(s.hours_with_hm, 0)), 0) as with_hm
    from reqs q
    join public.training_signoffs s on s.requirement_id = q.id
    where not s.na
      and q.resolved_status = 'complete'
  ),
  session_hours as (
    select coalesce(sum(greatest(t.hours, 0)), 0) as total,
           coalesce(sum(greatest(least(t.hours_with_hm, t.hours), 0)), 0) as with_hm
    from public.training_sessions t
    where t.agency_id = p_agency_id and t.user_id = p_user_id and t.voided_at is null
  ),
  minimums as (
    select coalesce(private.rule_number(p_agency_id, null, 'training.in_ratio_min_hours'), 20) as total,
           coalesce(private.rule_number(p_agency_id, null, 'training.in_ratio_min_hm_hours'), 8) as with_hm
  ),
  sites as (select distinct site_id from reqs where site_id is not null)
  select
    (select count(*) from reqs) > 0
    and (select total from line_hours) + (select total from session_hours) >= (select total from minimums)
    and (select with_hm from line_hours) + (select with_hm from session_hours)
        >= least((select with_hm from minimums), (select total from minimums))
    and not exists (select 1 from reqs where resolved_status = 'overdue')
    and not exists (
      select 1 from reqs
      where resolved_status not in ('complete', 'waived_na', 'overdue')
    )
    and exists (select 1 from sites)
    and not exists (
      select 1 from sites st
      where not exists (
        select 1 from public.training_countersignatures c
        where c.agency_id = p_agency_id
          and c.user_id = p_user_id
          and c.site_id = st.site_id
          and c.staff_signed_at is not null
          and c.hm_signed_at is not null
      )
    );
$$;

grant execute on function private.med_admin_cleared(uuid, uuid) to authenticated;

commit;
