-- ============================================================================
-- T269 (safety-critical, proven on the daily-work path 2026-12-13): there was
-- no course catalog anywhere, so no staff member could earn training hours
-- outside an in-home sheet session — every DSP sat at 0.0 of 20 hours and the
-- medication-administration gate (private.med_admin_cleared) blocked every
-- MAR action.
--
-- This EXTENDS the existing hours machinery — it does not add a second one:
--
--   * public.training_courses: the agency's catalog (title, description,
--     category, credit hours, delivery type, draft / published / archived).
--   * public.training_course_assignments: a course assigned to a staff member.
--   * public.training_course_completions: one completion RECORD per staff
--     member per course (who, course, date, hours credited, delivery type,
--     who led it). Not a toggle: a second completion of the same course is
--     refused while one stands; a mistaken one is voided with a reason
--     (kept for audit, no longer counted). Hours and title are snapshotted.
--   * private.training_hours_of(): the ONE place the gate's hours come from
--     (20261211120000) now adds non-voided course completions. HM-led
--     completions land in the "with the House Manager" subtotal — and only an
--     HM can record one, for a session they led (attendance). So
--     private.med_admin_cleared() and public.waive_training_hours() (both
--     read training_hours_of) see completions with no change to either.
--     The gate itself is untouched: lines, overdue items and both
--     signatures still gate exactly as before.
--   * RPCs (the only write path; tables have no insert/update/delete grants):
--       save_training_course / set_training_course_status
--         — training.manage_courses (administrator + HR by default)
--       assign_training_course
--         — training.assign_courses (administrator, HM, PM, HR by default)
--       record_training_course_completion
--         — self-paced: the staff member, for themselves (attested);
--           in-person / HM-led: training.record_attendance (administrator,
--           HM, PM, RN by default) for a session the caller led; HM-led
--           additionally needs the caller to BE a House Manager.
--       void_training_course_completion
--         — the recorder, or training.manage_courses.
--     Every write lands in the Activity log (audit_events).
--   Keys are grantable through the matrix (seed: 20261214090100).
--
-- Idempotent: if-not-exists / create-or-replace / drop-if-exists.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table if not exists public.training_courses (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '' check (length(description) <= 4000),
  category text not null default 'General' check (length(btrim(category)) between 1 and 80),
  credit_hours numeric(5, 2) not null
    check (credit_hours > 0 and credit_hours <= 40 and mod(credit_hours * 4, 1) = 0),
  delivery_type text not null check (delivery_type in ('self_paced', 'in_person', 'hm_led')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  archived_at timestamptz,
  unique (id, agency_id)
);

-- One live course per title per agency (archived ones keep their history).
create unique index if not exists training_courses_title_live_idx
  on public.training_courses (agency_id, lower(btrim(title)))
  where status <> 'archived';

alter table public.training_courses enable row level security;
alter table public.training_courses force row level security;
select private.apply_viewer_guard('public.training_courses');

-- Staff read published and archived courses (their history names them);
-- drafts only reach whoever can edit the catalog.
drop policy if exists training_courses_select on public.training_courses;
create policy training_courses_select on public.training_courses
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (status <> 'draft' or (select private.has_permission(agency_id, 'training.manage_courses')))
);
revoke insert, update, delete on public.training_courses from anon, authenticated;
grant select on public.training_courses to authenticated;

-- ---------------------------------------------------------------------------
-- Assignments
-- ---------------------------------------------------------------------------
create table if not exists public.training_course_assignments (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  course_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  due_on date,
  assigned_by uuid not null references public.profiles (id),
  assigned_by_name text not null default '',
  assigned_at timestamptz not null default now(),
  foreign key (course_id, agency_id) references public.training_courses (id, agency_id) on delete cascade,
  unique (course_id, user_id)
);

create index if not exists training_course_assignments_user_idx
  on public.training_course_assignments (agency_id, user_id);

alter table public.training_course_assignments enable row level security;
alter table public.training_course_assignments force row level security;
select private.apply_viewer_guard('public.training_course_assignments');

-- Same read scope as the other training tables (20261031320000) plus the
-- assigners.
drop policy if exists training_course_assignments_select on public.training_course_assignments;
create policy training_course_assignments_select on public.training_course_assignments
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.has_permission(agency_id, 'training.assign_courses'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);
revoke insert, update, delete on public.training_course_assignments from anon, authenticated;
grant select on public.training_course_assignments to authenticated;

-- ---------------------------------------------------------------------------
-- Completions (records, never toggles)
-- ---------------------------------------------------------------------------
create table if not exists public.training_course_completions (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  course_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  completed_on date not null,
  course_title text not null,
  delivery_type text not null check (delivery_type in ('self_paced', 'in_person', 'hm_led')),
  hours_credited numeric(5, 2) not null check (hours_credited > 0 and hours_credited <= 40),
  hours_with_hm numeric(5, 2) not null default 0
    check (hours_with_hm >= 0 and hours_with_hm <= hours_credited),
  trainer_user_id uuid references public.profiles (id),
  trainer_name text,
  attestation text,
  recorded_by uuid not null references public.profiles (id),
  recorded_by_name text not null default '',
  recorded_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text,
  foreign key (course_id, agency_id) references public.training_courses (id, agency_id) on delete cascade,
  -- Only an HM-led completion carries hours with the House Manager.
  check (delivery_type = 'hm_led' or hours_with_hm = 0),
  check (delivery_type = 'self_paced' or trainer_user_id is not null),
  check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null
        and length(btrim(coalesce(void_reason, ''))) > 0)
  )
);

-- No double-counting: one standing completion per staff member per course.
create unique index if not exists training_course_completions_live_idx
  on public.training_course_completions (agency_id, course_id, user_id)
  where voided_at is null;
create index if not exists training_course_completions_user_idx
  on public.training_course_completions (agency_id, user_id);

alter table public.training_course_completions enable row level security;
alter table public.training_course_completions force row level security;
select private.apply_viewer_guard('public.training_course_completions');

drop policy if exists training_course_completions_select on public.training_course_completions;
create policy training_course_completions_select on public.training_course_completions
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.has_permission(agency_id, 'training.waive_hours'))
  or (select private.has_permission(agency_id, 'training.assign_courses'))
  or (select private.has_permission(agency_id, 'training.record_attendance'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);
revoke insert, update, delete on public.training_course_completions from anon, authenticated;
grant select on public.training_course_completions to authenticated;

-- Frozen rows: only the one-way void stamp may change.
create or replace function private.training_course_completions_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A course completion cannot be deleted — void it with a reason.';
  end if;
  if new.id <> old.id or new.agency_id <> old.agency_id or new.course_id <> old.course_id
     or new.user_id <> old.user_id or new.completed_on <> old.completed_on
     or new.course_title <> old.course_title or new.delivery_type <> old.delivery_type
     or new.hours_credited <> old.hours_credited or new.hours_with_hm <> old.hours_with_hm
     or new.trainer_user_id is distinct from old.trainer_user_id
     or new.trainer_name is distinct from old.trainer_name
     or new.attestation is distinct from old.attestation
     or new.recorded_by <> old.recorded_by or new.recorded_by_name <> old.recorded_by_name
     or new.recorded_at <> old.recorded_at then
    raise exception 'A course completion cannot be edited — void it and record it again.';
  end if;
  if old.voided_at is not null then
    raise exception 'This course completion is already voided.';
  end if;
  return new;
end;
$$;
revoke all on function private.training_course_completions_guard() from public, anon, authenticated;

drop trigger if exists training_course_completions_guard on public.training_course_completions;
create trigger training_course_completions_guard
before update or delete on public.training_course_completions
for each row execute function private.training_course_completions_guard();

-- ---------------------------------------------------------------------------
-- The hours the gate counts: 20261211120000's lines + sessions, plus
-- non-voided course completions (HM hours capped at the credited hours).
-- ---------------------------------------------------------------------------
create or replace function private.training_hours_of(p_agency_id uuid, p_user_id uuid)
returns table (total numeric, with_hm numeric)
language sql
stable
security definer
set search_path = public
as $$
  with reqs as (
    select r.id,
      case
        when r.status = 'waived_na' then 'waived_na'
        when exists (select 1 from public.training_signoffs s where s.requirement_id = r.id and s.na) then 'waived_na'
        when private.training_line_initialed(r.id) then 'complete'
        else 'open'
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
  course_hours as (
    select coalesce(sum(greatest(c.hours_credited, 0)), 0) as total,
           coalesce(sum(greatest(least(c.hours_with_hm, c.hours_credited), 0)), 0) as with_hm
    from public.training_course_completions c
    where c.agency_id = p_agency_id and c.user_id = p_user_id and c.voided_at is null
  )
  select (select total from line_hours) + (select total from session_hours) + (select total from course_hours),
         (select with_hm from line_hours) + (select with_hm from session_hours) + (select with_hm from course_hours);
$$;
revoke all on function private.training_hours_of(uuid, uuid) from public, anon;
grant execute on function private.training_hours_of(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Catalog writes
-- ---------------------------------------------------------------------------
create or replace function public.save_training_course(
  p_agency_id uuid,
  p_course_id uuid,
  p_title text,
  p_description text,
  p_category text,
  p_credit_hours numeric,
  p_delivery_type text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_description text := btrim(coalesce(p_description, ''));
  v_category text := coalesce(nullif(btrim(coalesce(p_category, '')), ''), 'General');
  v_row public.training_courses;
  v_old public.training_courses;
begin
  if p_course_id is not null then
    select c.* into v_old from public.training_courses c
    where c.id = p_course_id and private.has_agency(c.agency_id)
    for update;
    if v_old.id is null then
      raise exception 'Course not found.';
    end if;
    p_agency_id := v_old.agency_id;
  end if;
  if p_agency_id is null or not private.has_agency(p_agency_id) then
    raise exception 'Course not found.';
  end if;
  if not private.has_permission(p_agency_id, 'training.manage_courses') then
    raise exception 'You don''t have permission to manage the course catalog.';
  end if;
  if v_title = '' then
    raise exception 'Give the course a title.';
  end if;
  if length(v_title) > 160 then
    raise exception 'Keep the course title under 160 characters.';
  end if;
  if length(v_description) > 4000 then
    raise exception 'Keep the course description under 4,000 characters.';
  end if;
  if p_credit_hours is null or p_credit_hours <= 0 or p_credit_hours > 40
     or mod(p_credit_hours * 4, 1) <> 0 then
    raise exception 'Credit hours must be between 0.25 and 40, in quarter hours.';
  end if;
  if p_delivery_type is null or p_delivery_type not in ('self_paced', 'in_person', 'hm_led') then
    raise exception 'Choose how the course is delivered.';
  end if;
  if exists (
    select 1 from public.training_courses c
    where c.agency_id = p_agency_id and c.status <> 'archived'
      and lower(btrim(c.title)) = lower(v_title)
      and c.id is distinct from p_course_id
  ) then
    raise exception 'A course with this title is already in the catalog.';
  end if;

  if v_old.id is null then
    insert into public.training_courses
      (agency_id, title, description, category, credit_hours, delivery_type, status, created_by)
    values
      (p_agency_id, v_title, v_description, left(v_category, 80), p_credit_hours, p_delivery_type, 'draft', auth.uid())
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (p_agency_id, auth.uid(), 'training.course_created', 'training_course', v_row.id,
            format('Course "%s" added to the catalog as a draft (%s hours, %s)',
                   v_row.title, to_char(v_row.credit_hours, 'FM990.00'), replace(v_row.delivery_type, '_', '-')),
            jsonb_build_object('title', v_row.title, 'credit_hours', v_row.credit_hours,
                               'delivery_type', v_row.delivery_type, 'category', v_row.category));
  else
    if v_old.status = 'archived' then
      raise exception 'This course is archived — archived courses cannot be edited.';
    end if;
    update public.training_courses
       set title = v_title,
           description = v_description,
           category = left(v_category, 80),
           credit_hours = p_credit_hours,
           delivery_type = p_delivery_type,
           updated_at = now()
     where id = v_old.id
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_row.agency_id, auth.uid(), 'training.course_updated', 'training_course', v_row.id,
            format('Course "%s" edited (%s hours, %s); completions already recorded keep their hours',
                   v_row.title, to_char(v_row.credit_hours, 'FM990.00'), replace(v_row.delivery_type, '_', '-')),
            jsonb_build_object('title', v_row.title, 'credit_hours', v_row.credit_hours,
                               'delivery_type', v_row.delivery_type, 'category', v_row.category,
                               'previous', jsonb_build_object('title', v_old.title, 'credit_hours', v_old.credit_hours,
                                                              'delivery_type', v_old.delivery_type)));
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.save_training_course(uuid, uuid, text, text, text, numeric, text) from public, anon;
grant execute on function public.save_training_course(uuid, uuid, text, text, text, numeric, text) to authenticated;

create or replace function public.set_training_course_status(
  p_course_id uuid,
  p_status text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.training_courses;
  v_row public.training_courses;
begin
  select c.* into v_old from public.training_courses c
  where c.id = p_course_id and private.has_agency(c.agency_id)
  for update;
  if v_old.id is null then
    raise exception 'Course not found.';
  end if;
  if not private.has_permission(v_old.agency_id, 'training.manage_courses') then
    raise exception 'You don''t have permission to manage the course catalog.';
  end if;
  if p_status = 'published' then
    if v_old.status <> 'draft' then
      raise exception 'Only a draft course can be published.';
    end if;
    update public.training_courses
       set status = 'published', published_at = now(), updated_at = now()
     where id = v_old.id
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_row.agency_id, auth.uid(), 'training.course_published', 'training_course', v_row.id,
            format('Course "%s" published to the catalog (%s hours)', v_row.title, to_char(v_row.credit_hours, 'FM990.00')),
            jsonb_build_object('title', v_row.title, 'credit_hours', v_row.credit_hours));
  elsif p_status = 'archived' then
    if v_old.status = 'archived' then
      raise exception 'This course is already archived.';
    end if;
    update public.training_courses
       set status = 'archived', archived_at = now(), updated_at = now()
     where id = v_old.id
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_row.agency_id, auth.uid(), 'training.course_archived', 'training_course', v_row.id,
            format('Course "%s" archived: no new completions; recorded completions keep their hours', v_row.title),
            jsonb_build_object('title', v_row.title));
  else
    raise exception 'A course can be published or archived.';
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.set_training_course_status(uuid, text) from public, anon;
grant execute on function public.set_training_course_status(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Assignment
-- ---------------------------------------------------------------------------
create or replace function public.assign_training_course(
  p_course_id uuid,
  p_user_id uuid,
  p_due_on date default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course public.training_courses;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_actor text;
  v_staff text;
  v_row public.training_course_assignments;
begin
  select c.* into v_course from public.training_courses c
  where c.id = p_course_id and private.has_agency(c.agency_id);
  if v_course.id is null then
    raise exception 'Course not found.';
  end if;
  if not private.has_permission(v_course.agency_id, 'training.assign_courses') then
    raise exception 'You don''t have permission to assign courses.';
  end if;
  if v_course.status <> 'published' then
    raise exception 'Only a published course can be assigned.';
  end if;
  if not exists (
    select 1 from public.memberships m
    where m.agency_id = v_course.agency_id and m.user_id = p_user_id
      and (m.expires_on is null or m.expires_on >= v_today)
  ) then
    raise exception 'Staff member not found.';
  end if;
  if not private.training_waiver_in_scope(v_course.agency_id, p_user_id) then
    raise exception 'This staff member is not in your scope.';
  end if;
  if p_due_on is not null and p_due_on < v_today then
    raise exception 'The due date cannot be in the past.';
  end if;
  if exists (
    select 1 from public.training_course_assignments a
    where a.course_id = v_course.id and a.user_id = p_user_id
  ) then
    raise exception 'This course is already assigned to this staff member.';
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_staff from public.profiles where id = p_user_id;
  insert into public.training_course_assignments
    (agency_id, course_id, user_id, due_on, assigned_by, assigned_by_name)
  values
    (v_course.agency_id, v_course.id, p_user_id, p_due_on, auth.uid(), coalesce(v_actor, ''))
  returning * into v_row;

  insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  values (v_course.agency_id, p_user_id, null, 'training.course_assigned',
          'Training course assigned',
          coalesce(v_actor, 'Your manager') || ' assigned you "' || v_course.title || '" ('
            || to_char(v_course.credit_hours, 'FM990.00') || ' hours)'
            || coalesce(', due ' || to_char(p_due_on, 'YYYY-MM-DD'), '') || '.',
          '/training', 'training_course_assignment', v_row.id,
          'training.course_assigned:' || v_row.id::text)
  on conflict do nothing;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_course.agency_id, auth.uid(), 'training.course_assigned', 'training_course_assignment', v_row.id,
          format('Course "%s" assigned to %s%s', v_course.title, coalesce(v_staff, 'a staff member'),
                 coalesce(', due ' || to_char(p_due_on, 'YYYY-MM-DD'), '')),
          jsonb_build_object('course_id', v_course.id, 'user_id', p_user_id, 'due_on', p_due_on));
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.assign_training_course(uuid, uuid, date) from public, anon;
grant execute on function public.assign_training_course(uuid, uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Completion
-- ---------------------------------------------------------------------------
create or replace function public.record_training_course_completion(
  p_course_id uuid,
  p_user_id uuid,
  p_completed_on date,
  p_attestation text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course public.training_courses;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_attestation text := nullif(left(btrim(coalesce(p_attestation, '')), 500), '');
  v_actor text;
  v_staff text;
  v_trainer uuid;
  v_with_hm numeric := 0;
  v_row public.training_course_completions;
begin
  select c.* into v_course from public.training_courses c
  where c.id = p_course_id and private.has_agency(c.agency_id);
  if v_course.id is null then
    raise exception 'Course not found.';
  end if;
  if v_course.status = 'archived' then
    raise exception 'This course is archived — it no longer takes new completions.';
  end if;
  if v_course.status <> 'published' then
    raise exception 'This course is not published yet.';
  end if;
  if p_completed_on is null then
    raise exception 'Choose the day the course was completed.';
  end if;
  if p_completed_on > v_today then
    raise exception 'The completion date cannot be in the future.';
  end if;
  if p_completed_on < v_today - 366 then
    raise exception 'The completion date must be within the last year.';
  end if;
  if not exists (
    select 1 from public.memberships m
    where m.agency_id = v_course.agency_id and m.user_id = p_user_id
      and (m.expires_on is null or m.expires_on >= v_today)
  ) then
    raise exception 'Staff member not found.';
  end if;

  if v_course.delivery_type = 'self_paced' then
    -- The staff member completes it and attests to it themselves.
    if auth.uid() <> p_user_id then
      raise exception 'A self-paced course is completed by the staff member themselves.';
    end if;
    if v_attestation is null then
      raise exception 'Confirm you completed the whole course.';
    end if;
    v_trainer := null;
  else
    -- In-person and HM-led: the person who led the session records attendance.
    if not private.has_permission(v_course.agency_id, 'training.record_attendance') then
      raise exception 'Only the person who led the session can record attendance for this course.';
    end if;
    if auth.uid() = p_user_id then
      raise exception 'You can''t record your own attendance at a session — the person who led it does.';
    end if;
    if not private.training_waiver_in_scope(v_course.agency_id, p_user_id) then
      raise exception 'This staff member is not in your scope.';
    end if;
    if v_course.delivery_type = 'hm_led'
       and not private.role_key_in(v_course.agency_id, '{house_manager}') then
      raise exception 'Only a House Manager can record an HM-led course — the hours count as hours with the House Manager.';
    end if;
    v_trainer := auth.uid();
    if v_course.delivery_type = 'hm_led' then
      v_with_hm := v_course.credit_hours;
    end if;
  end if;

  -- Serialize completions per staff member + course so the one-record rule holds.
  perform pg_advisory_xact_lock(hashtextextended(
    'training_course_completion:' || v_course.id::text || ':' || p_user_id::text, 0));
  if exists (
    select 1 from public.training_course_completions x
    where x.agency_id = v_course.agency_id and x.course_id = v_course.id
      and x.user_id = p_user_id and x.voided_at is null
  ) then
    raise exception 'This course is already recorded as completed for this staff member.';
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_staff from public.profiles where id = p_user_id;
  insert into public.training_course_completions (
    agency_id, course_id, user_id, completed_on, course_title, delivery_type,
    hours_credited, hours_with_hm, trainer_user_id, trainer_name, attestation,
    recorded_by, recorded_by_name
  ) values (
    v_course.agency_id, v_course.id, p_user_id, p_completed_on, v_course.title, v_course.delivery_type,
    v_course.credit_hours, v_with_hm, v_trainer,
    case when v_trainer is null then null else coalesce(v_actor, '') end,
    v_attestation, auth.uid(), coalesce(v_actor, '')
  )
  returning * into v_row;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_course.agency_id, auth.uid(), 'training.course_completed', 'training_course_completion', v_row.id,
          format('%s completed "%s" on %s: %s training hours credited%s',
                 coalesce(v_staff, 'A staff member'), v_course.title, p_completed_on,
                 to_char(v_row.hours_credited, 'FM990.00'),
                 case when v_row.hours_with_hm > 0
                      then format(' (%s with the House Manager, led by %s)', to_char(v_row.hours_with_hm, 'FM990.00'), coalesce(v_actor, 'the House Manager'))
                      when v_trainer is not null then format(' (attendance recorded by %s)', coalesce(v_actor, 'the trainer'))
                      else ' (self-paced, attested)' end),
          jsonb_build_object('course_id', v_course.id, 'user_id', p_user_id,
                             'completed_on', p_completed_on, 'delivery_type', v_row.delivery_type,
                             'hours_credited', v_row.hours_credited, 'hours_with_hm', v_row.hours_with_hm));
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.record_training_course_completion(uuid, uuid, date, text) from public, anon;
grant execute on function public.record_training_course_completion(uuid, uuid, date, text) to authenticated;

create or replace function public.void_training_course_completion(
  p_completion_id uuid,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.training_course_completions;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_staff text;
begin
  select x.* into v_row from public.training_course_completions x
  where x.id = p_completion_id and private.has_agency(x.agency_id)
  for update;
  if v_row.id is null then
    raise exception 'Course completion not found.';
  end if;
  if v_row.recorded_by <> auth.uid()
     and not private.has_permission(v_row.agency_id, 'training.manage_courses') then
    raise exception 'Only the person who recorded this completion or a catalog manager can void it.';
  end if;
  if v_row.voided_at is not null then
    raise exception 'This course completion is already voided.';
  end if;
  if v_reason = '' then
    raise exception 'Write why this completion is being voided.';
  end if;
  update public.training_course_completions
     set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where id = v_row.id;
  select full_name into v_staff from public.profiles where id = v_row.user_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'training.course_completion_voided', 'training_course_completion', v_row.id,
          format('Completion of "%s" on %s voided for %s (%s hours no longer counted): %s',
                 v_row.course_title, v_row.completed_on, coalesce(v_staff, 'a staff member'),
                 to_char(v_row.hours_credited, 'FM990.00'), v_reason),
          jsonb_build_object('course_id', v_row.course_id, 'user_id', v_row.user_id, 'reason', v_reason));
end;
$$;
revoke all on function public.void_training_course_completion(uuid, text) from public, anon;
grant execute on function public.void_training_course_completion(uuid, text) to authenticated;

commit;
