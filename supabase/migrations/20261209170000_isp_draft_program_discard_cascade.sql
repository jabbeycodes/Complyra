-- ============================================================================
-- T146 / F-ISP-1 (integrity, partner-verified live 2026-12-09) + T151 / F-ISP-6
--
-- PR #439 (20261209140000) let a configuration draft be discarded, but the
-- chart's Issue #80 "ISP / PCSP tasks" section kept the same draft program on
-- screen with its tasks and an Approve button. That card is a SECOND surface
-- over the same isp_programs row, and its writes went straight to the table:
--
--   * approveIspProgram() ran a plain UPDATE ... set status = 'approved'.
--     The only database rule was the role-only isp_programs_write policy, so
--     a discarded row could be approved (discarded -> approved). That would
--     publish tasks from a configuration that had been deliberately thrown
--     away.
--   * saveIspProgramTasks() deleted EVERY task row and re-inserted the list,
--     with no Activity entry. A task removed in that editor left no trace.
--     The live retest draft lost its one saved task that way.
--
-- This migration enforces the terminal state at the data layer and moves the
-- card's approve and task-save onto audited RPCs:
--
--   1. private.guard_isp_program_status (BEFORE UPDATE on isp_programs):
--      a discarded program is history. Only FK set-null housekeeping may touch
--      it. A program reaches 'approved' only from 'draft', and never while it
--      is an orphan of a discarded configuration (see 3). This covers every
--      writer, including an old browser bundle that still issues the direct
--      UPDATE.
--   2. private.guard_isp_program_task_write (BEFORE INSERT/UPDATE/DELETE on
--      isp_program_tasks): a discarded program's tasks are frozen.
--   3. private.isp_program_orphaned(): a draft that existed when its
--      configuration (same source_upload_id) was discarded. This is how the
--      guard covers orphans already in data, with no tenant-data cleanup.
--   4. discard_isp_configuration_draft() now cascades. The configuration
--      draft and every other draft program generated from the same PCSP are
--      discarded in one statement, with the SAME reason, actor and timestamp.
--      Each one gets an isp.program_discarded Activity entry, next to the
--      existing isp.configuration_discarded entry.
--   5. approve_isp_program(): the Issue #80 Approve. It checks role, scope,
--      draft-only, not an orphan, and at least one task, then supersedes the
--      prior approval and writes an isp.program_approved Activity entry. A
--      program generated from a PCSP keeps requires_acknowledgement, the same
--      as publish_isp_configuration().
--   6. save_isp_program_tasks(): the Issue #80 task editor. It diffs by task
--      id (keep, edit, add, remove) instead of wiping the list, so scores on
--      kept tasks survive. Every removed, added and edited task gets its own
--      Activity entry (actor, time, task, program).
--
-- Idempotent: create-or-replace functions, triggers dropped first.
-- ============================================================================

begin;

-- 3. Orphan test ---------------------------------------------------------------

-- True when this program came from a PCSP configuration that was discarded
-- while the program already existed. A configuration started again after the
-- discard is created later, so it is not an orphan.
create or replace function private.isp_program_orphaned(p_program public.isp_programs)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_program.source_upload_id is not null
     and exists (
       select 1 from public.isp_programs d
       where d.source_upload_id = p_program.source_upload_id
         and d.id <> p_program.id
         and d.status = 'discarded'
         and d.discarded_at > p_program.created_at
     );
$$;

revoke all on function private.isp_program_orphaned(public.isp_programs) from public;

-- 1. Terminal state on the program row ----------------------------------------

create or replace function private.guard_isp_program_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Columns an ON DELETE SET NULL foreign key may clear on a discarded row.
  v_fk_cols text[] := array['approved_by', 'created_by', 'discarded_by', 'source_upload_id', 'site_id', 'updated_at'];
begin
  if old.status = 'discarded' then
    if (to_jsonb(new) - v_fk_cols) is distinct from (to_jsonb(old) - v_fk_cols) then
      raise exception 'This ISP draft was discarded. It is kept as history and cannot be changed or approved.'
        using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.status = 'approved' and old.status is distinct from 'approved' then
    if old.status <> 'draft' then
      raise exception 'Only a draft ISP program can be approved.' using errcode = 'P0001';
    end if;
    if private.isp_program_orphaned(old) then
      raise exception 'This draft came from ISP data that was discarded. It cannot be approved.'
        using errcode = 'P0001';
    end if;
    -- A program generated from a PCSP always needs staff acknowledgement,
    -- however it gets approved (publish_isp_configuration sets the same).
    if new.source_upload_id is not null then
      new.requires_acknowledgement := true;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists isp_programs_status_guard on public.isp_programs;
create trigger isp_programs_status_guard
before update on public.isp_programs
for each row execute function private.guard_isp_program_status();

-- 2. A discarded program's tasks are frozen ------------------------------------

create or replace function private.guard_isp_program_task_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fk_cols text[] := array['scoring_method_id', 'source_item_id'];
begin
  -- A cascade from a deleted program / agency is not an edit.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - v_fk_cols) is not distinct from (to_jsonb(old) - v_fk_cols) then
    return new;
  end if;
  if exists (
    select 1 from public.isp_programs p
    where p.status = 'discarded'
      and p.id in (
        case when tg_op = 'DELETE' then old.program_id else new.program_id end,
        case when tg_op = 'INSERT' then new.program_id else old.program_id end)
  ) then
    raise exception 'This ISP draft was discarded. Its tasks are kept as history and cannot be changed.'
      using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists isp_program_tasks_discard_guard on public.isp_program_tasks;
create trigger isp_program_tasks_discard_guard
before insert or update or delete on public.isp_program_tasks
for each row execute function private.guard_isp_program_task_write();

-- 4. Discard cascades to every draft program from the configuration ------------

create or replace function public.discard_isp_configuration_draft(
  p_program_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_actor_name text;
  v_actor text;
  v_person text;
  v_published boolean;
  v_now timestamptz := now();
  v_row public.isp_programs%rowtype;
begin
  -- Serialize with approve_isp_program() on the same row.
  perform 1 from public.isp_programs where id = p_program_id for update;
  -- isp.configure (live) + the Individual in scope + still a draft.
  v_program := private.isp_config_for_edit(p_program_id);
  if v_reason = '' then
    raise exception 'Give a reason for discarding this draft.';
  end if;
  v_published := exists (
    select 1 from public.isp_programs
    where source_upload_id = v_program.source_upload_id and status = 'approved');
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  v_actor := coalesce(nullif(v_actor_name, ''), 'A staff member');
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  -- The configuration draft and every other draft program generated from the
  -- same PCSP: one discard record (same reason, actor, time) on each.
  for v_row in
    update public.isp_programs
    set status = 'discarded',
        discarded_by = auth.uid(),
        discarded_by_name = coalesce(v_actor_name, ''),
        discarded_at = v_now,
        discard_reason = v_reason,
        updated_at = v_now
    where status = 'draft'
      and agency_id = v_program.agency_id
      and (id = p_program_id
           or (v_program.source_upload_id is not null
               and source_upload_id = v_program.source_upload_id))
    returning *
  loop
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
    values (v_row.agency_id, auth.uid(), 'isp.program_discarded', 'isp_program', v_row.id,
      format('%s discarded the draft ISP program "%s" for %s with its ISP data configuration: %s. It was never approved and has left the approval queue.',
        v_actor, v_row.name, coalesce(v_person, 'an Individual'), v_reason),
      jsonb_build_object('reason', v_reason, 'configuration_id', p_program_id,
                         'upload_id', v_row.source_upload_id, 'individual_id', v_row.individual_id,
                         'cascade', v_row.id <> p_program_id),
      v_now);
  end loop;

  select * into v_program from public.isp_programs where id = p_program_id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
  values (v_program.agency_id, auth.uid(), 'isp.configuration_discarded', 'isp_program', p_program_id,
    format('%s discarded the draft %s of the ISP data for %s: %s.%s',
      v_actor,
      case when v_published then 'revision' else 'configuration' end,
      coalesce(v_person, 'an Individual'), v_reason,
      case when v_published then ' Staff keep the published version.' else '' end),
    jsonb_build_object('reason', v_reason, 'upload_id', v_program.source_upload_id,
                       'individual_id', v_program.individual_id, 'revision', v_published),
    v_now);
  return to_jsonb(v_program);
end;
$$;

-- 5. Issue #80 Approve, at the data layer ---------------------------------------

create or replace function public.approve_isp_program(p_program_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_tasks integer;
  v_actor_name text;
  v_person text;
  v_now timestamptz := now();
begin
  select * into v_program from public.isp_programs where id = p_program_id for update;
  if v_program.id is null
     or not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'ISP program not found.';
  end if;
  if not private.role_key_in(v_program.agency_id, '{administrator,program_manager,degreed_professional_manager}') then
    raise exception 'Only a PM or administrator can approve ISP programs.';
  end if;
  if v_program.status = 'discarded' then
    raise exception 'This draft was discarded (%). A discarded draft cannot be approved.',
      coalesce(nullif(v_program.discard_reason, ''), 'no reason recorded');
  end if;
  if v_program.status = 'approved' then
    raise exception 'This program is already approved.';
  end if;
  if v_program.status <> 'draft' then
    raise exception 'Only a draft ISP program can be approved.';
  end if;
  if private.isp_program_orphaned(v_program) then
    raise exception 'This draft came from ISP data that was discarded. It cannot be approved.';
  end if;
  select count(*) into v_tasks from public.isp_program_tasks where program_id = p_program_id;
  if v_tasks = 0 then
    raise exception 'Add at least one task before approving the program.';
  end if;
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  update public.isp_programs
  set status = 'superseded', updated_at = v_now
  where agency_id = v_program.agency_id
    and individual_id = v_program.individual_id
    and plan_year = v_program.plan_year
    and status = 'approved'
    and id <> p_program_id;

  update public.isp_programs
  set status = 'approved',
      approved_by = auth.uid(),
      approved_by_name = coalesce(v_actor_name, ''),
      approved_at = v_now,
      updated_at = v_now
  where id = p_program_id
  returning * into v_program;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
  values (v_program.agency_id, auth.uid(), 'isp.program_approved', 'isp_program', p_program_id,
    format('%s approved the ISP program "%s" for %s (%s tasks). Staff can enter shift notes against it.',
      coalesce(nullif(v_actor_name, ''), 'A staff member'), v_program.name,
      coalesce(v_person, 'an Individual'), v_tasks),
    jsonb_build_object('task_count', v_tasks, 'individual_id', v_program.individual_id,
                       'plan_year', v_program.plan_year, 'upload_id', v_program.source_upload_id),
    v_now);
  return to_jsonb(v_program);
end;
$$;

-- 6. Issue #80 task editor: diff by id, log every change ------------------------

create or replace function public.save_isp_program_tasks(p_program_id uuid, p_tasks jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_actor text;
  v_person text;
  v_kind text;
  v_now timestamptz := now();
  v_keep uuid[] := '{}';
  v_task record;
  v_old public.isp_program_tasks%rowtype;
  v_id uuid;
  v_title text;
  v_instructions text;
  v_ord integer := 0;
begin
  select * into v_program from public.isp_programs where id = p_program_id for update;
  if v_program.id is null
     or not private.can_read_individual(v_program.agency_id, v_program.individual_id) then
    raise exception 'ISP program not found.';
  end if;
  if not private.role_key_in(v_program.agency_id, '{administrator,program_manager,degreed_professional_manager}') then
    raise exception 'Only a PM or administrator can configure ISP programs.';
  end if;
  if v_program.status = 'discarded' then
    raise exception 'This ISP draft was discarded. Its tasks are kept as history and cannot be changed.';
  end if;
  if jsonb_typeof(coalesce(p_tasks, '[]'::jsonb)) <> 'array' then
    raise exception 'Tasks must be a list.';
  end if;
  if (select count(*) from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb)) t
      where btrim(coalesce(t ->> 'title', '')) <> '') > 60 then
    raise exception 'An ISP program holds at most 60 tasks.';
  end if;

  select coalesce(nullif(full_name, ''), 'A staff member') into v_actor from public.profiles where id = auth.uid();
  v_actor := coalesce(v_actor, 'A staff member');
  select full_name into v_person from public.individuals where id = v_program.individual_id;
  v_kind := case v_program.status when 'draft' then 'draft ISP program'
                                  when 'approved' then 'approved ISP program'
                                  else 'ISP program' end;

  -- Kept / edited / added, in the order given.
  for v_task in
    select t from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb)) as x(t)
    where btrim(coalesce(t ->> 'title', '')) <> ''
  loop
    v_title := left(btrim(v_task.t ->> 'title'), 200);
    v_instructions := left(btrim(coalesce(v_task.t ->> 'instructions', '')), 500);
    v_old := null;
    select * into v_old from public.isp_program_tasks
    where program_id = p_program_id and id::text = v_task.t ->> 'id' and not (id = any (v_keep));
    if v_old.id is not null then
      v_keep := v_keep || v_old.id;
      if v_old.title is distinct from v_title
         or v_old.instructions is distinct from v_instructions
         or v_old.sort_order is distinct from v_ord then
        update public.isp_program_tasks
        set title = v_title, instructions = v_instructions, sort_order = v_ord
        where id = v_old.id;
      end if;
      if v_old.title is distinct from v_title or v_old.instructions is distinct from v_instructions then
        insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
        values (v_program.agency_id, auth.uid(), 'isp.program_task_edited', 'isp_program', p_program_id,
          format('%s edited the task "%s" in the %s "%s" for %s.',
            v_actor, v_title, v_kind, v_program.name, coalesce(v_person, 'an Individual')),
          jsonb_build_object('task_id', v_old.id, 'program_id', p_program_id,
                             'title_before', v_old.title, 'title', v_title,
                             'instructions_before', v_old.instructions, 'instructions', v_instructions),
          v_now);
      end if;
    else
      insert into public.isp_program_tasks (program_id, title, instructions, sort_order)
      values (p_program_id, v_title, v_instructions, v_ord)
      returning id into v_id;
      v_keep := v_keep || v_id;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
      values (v_program.agency_id, auth.uid(), 'isp.program_task_added', 'isp_program', p_program_id,
        format('%s added the task "%s" to the %s "%s" for %s.',
          v_actor, v_title, v_kind, v_program.name, coalesce(v_person, 'an Individual')),
        jsonb_build_object('task_id', v_id, 'program_id', p_program_id, 'title', v_title),
        v_now);
    end if;
    v_ord := v_ord + 1;
  end loop;

  -- Removed: every task not in the list, one Activity entry each.
  for v_old in
    select * from public.isp_program_tasks
    where program_id = p_program_id and not (id = any (v_keep))
    order by sort_order
  loop
    delete from public.isp_program_tasks where id = v_old.id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
    values (v_program.agency_id, auth.uid(), 'isp.program_task_removed', 'isp_program', p_program_id,
      format('%s removed the task "%s" from the %s "%s" for %s.',
        v_actor, v_old.title, v_kind, v_program.name, coalesce(v_person, 'an Individual')),
      jsonb_build_object('task_id', v_old.id, 'program_id', p_program_id, 'title', v_old.title,
                         'program_status', v_program.status),
      v_now);
  end loop;

  update public.isp_programs set updated_at = v_now where id = p_program_id;
  return v_ord;
end;
$$;

revoke all on function public.approve_isp_program(uuid) from public;
revoke all on function public.save_isp_program_tasks(uuid, jsonb) from public;
revoke all on function public.discard_isp_configuration_draft(uuid, text) from public;
grant execute on function public.approve_isp_program(uuid) to authenticated;
grant execute on function public.save_isp_program_tasks(uuid, jsonb) to authenticated;
grant execute on function public.discard_isp_configuration_draft(uuid, text) to authenticated;
grant execute on function private.isp_program_orphaned(public.isp_programs) to authenticated;

commit;
