-- Audit nit from the #443 retest: an isp.program_task_edited entry named the
-- task by its NEW title only, so an Activity search for the task's OLD name
-- found no edit entry (metadata.title_before was recorded, but Activity search
-- reads action + detail).
--
-- Fix: when the title changed, the detail sentence now carries the previous
-- title — the SAME sentence from both editor paths:
--   X edited the task "NEW" (previously "OLD") in the draft ISP program "P" for Person.
-- When only instructions / configuration fields changed, the sentence is
-- unchanged. metadata keeps title_before / title as before.
--
-- Both functions are re-created VERBATIM from their latest definitions
-- (save_isp_program_tasks: 20261209170000; save_isp_configuration_tasks:
-- 20261209180000) with only that format() call changed. No table, policy or
-- tenant-data change; no change to which actions are logged.

begin;

-- 1. Issue #80 / #441 card editor -----------------------------------------------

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
          format('%s edited the task "%s"%s in the %s "%s" for %s.',
            v_actor, v_title,
            case when v_old.title is distinct from v_title
                 then format(' (previously "%s")', v_old.title) else '' end,
            v_kind, v_program.name, coalesce(v_person, 'an Individual')),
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


revoke all on function public.save_isp_program_tasks(uuid, jsonb) from public;
grant execute on function public.save_isp_program_tasks(uuid, jsonb) to authenticated;

-- 2. #443 ISP data configuration editor --------------------------------------------

create or replace function public.save_isp_configuration_tasks(
  p_program_id uuid,
  p_tasks jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_program public.isp_programs%rowtype;
  v_actor text;
  v_person text;
  v_kind constant text := 'draft ISP program';
  v_now timestamptz := now();
  v_keep uuid[] := '{}';
  v_task record;
  v_old public.isp_program_tasks%rowtype;
  v_pub public.isp_program_tasks%rowtype;
  v_id uuid;
  v_title text;
  v_instructions text;
  v_section text;
  v_group text;
  v_method uuid;
  v_frequency text;
  v_target text;
  v_check text;
  v_source uuid;
  v_changed text[];
  v_ord integer := 0;
  v_added integer := 0;
  v_edited integer := 0;
  v_removed integer := 0;
begin
  v_program := private.isp_config_for_edit(p_program_id);
  -- Serialize concurrent saves of the same draft (the diff reads then writes).
  perform 1 from public.isp_programs where id = p_program_id for update;
  if jsonb_typeof(coalesce(p_tasks, '[]'::jsonb)) <> 'array' then
    raise exception 'Tasks must be a list.';
  end if;
  if jsonb_array_length(coalesce(p_tasks, '[]'::jsonb)) > 150 then
    raise exception 'An ISP data configuration holds at most 150 tasks.';
  end if;

  select coalesce(nullif(full_name, ''), 'A staff member') into v_actor from public.profiles where id = auth.uid();
  v_actor := coalesce(v_actor, 'A staff member');
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  -- Kept / edited / added, in the order given.
  for v_task in
    select t from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb)) as x(t)
    where btrim(coalesce(t ->> 'title', '')) <> ''
  loop
    v_title := left(btrim(v_task.t ->> 'title'), 200);
    v_instructions := left(btrim(coalesce(v_task.t ->> 'instructions', '')), 500);
    v_section := case when v_task.t ->> 'section' in ('outcome', 'protocol', 'behavior', 'standing_order')
                      then v_task.t ->> 'section' else 'outcome' end;
    v_group := left(btrim(coalesce(v_task.t ->> 'group_title', '')), 200);
    v_method := private.isp_scale_method(v_program.agency_id, coalesce(v_task.t ->> 'scale_key', 'yes_no_refused'));
    v_frequency := case when v_task.t ->> 'frequency' in ('per_shift', 'daily', 'weekly')
                        then v_task.t ->> 'frequency' else 'per_shift' end;
    v_target := left(btrim(coalesce(v_task.t ->> 'measure_target', '')), 200);
    v_check := left(btrim(coalesce(v_task.t ->> 'check_schedule', '')), 200);
    v_source := (select i.id from public.document_trackable_items i
                 where i.id::text = v_task.t ->> 'source_item_id' and i.agency_id = v_program.agency_id);

    v_old := null;
    select * into v_old from public.isp_program_tasks
    where program_id = p_program_id and id::text = v_task.t ->> 'id' and not (id = any (v_keep));

    -- A revision's first save carries the published version's task ids:
    -- resolve each to its copy in this draft.
    if v_old.id is null and v_program.source_upload_id is not null
       and coalesce(v_task.t ->> 'id', '') <> '' then
      v_pub := null;
      select pt.* into v_pub
      from public.isp_program_tasks pt
      join public.isp_programs pp on pp.id = pt.program_id
      where pt.id::text = v_task.t ->> 'id'
        and pp.id <> p_program_id
        and pp.agency_id = v_program.agency_id
        and pp.source_upload_id = v_program.source_upload_id
        and pp.status = 'approved';
      if v_pub.id is not null then
        select * into v_old from public.isp_program_tasks d
        where d.program_id = p_program_id and not (d.id = any (v_keep))
          and d.sort_order = v_pub.sort_order and d.title = v_pub.title
          and d.section is not distinct from v_pub.section
          and d.group_title is not distinct from v_pub.group_title
        order by d.id
        limit 1;
      end if;
    end if;

    if v_old.id is not null then
      v_keep := v_keep || v_old.id;
      v_changed := array_remove(array[
        case when v_old.title is distinct from v_title then 'title' end,
        case when v_old.instructions is distinct from v_instructions then 'instructions' end,
        case when v_old.section is distinct from v_section then 'section' end,
        case when v_old.group_title is distinct from v_group then 'group_title' end,
        case when v_old.scoring_method_id is distinct from v_method then 'scale' end,
        case when v_old.frequency is distinct from v_frequency then 'frequency' end,
        case when v_old.measure_target is distinct from v_target then 'measure_target' end,
        case when v_old.check_schedule is distinct from v_check then 'check_schedule' end
      ], null);
      if cardinality(v_changed) > 0
         or v_old.sort_order is distinct from v_ord
         or v_old.source_item_id is distinct from v_source then
        update public.isp_program_tasks
        set title = v_title, instructions = v_instructions, sort_order = v_ord,
            section = v_section, group_title = v_group, scoring_method_id = v_method,
            frequency = v_frequency, measure_target = v_target, check_schedule = v_check,
            source_item_id = v_source
        where id = v_old.id;
      end if;
      if cardinality(v_changed) > 0 then
        v_edited := v_edited + 1;
        insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
        values (v_program.agency_id, auth.uid(), 'isp.program_task_edited', 'isp_program', p_program_id,
          format('%s edited the task "%s"%s in the %s "%s" for %s.',
            v_actor, v_title,
            case when v_old.title is distinct from v_title
                 then format(' (previously "%s")', v_old.title) else '' end,
            v_kind, v_program.name, coalesce(v_person, 'an Individual')),
          jsonb_build_object('task_id', v_old.id, 'program_id', p_program_id,
                             'title_before', v_old.title, 'title', v_title,
                             'instructions_before', v_old.instructions, 'instructions', v_instructions,
                             'changed', to_jsonb(v_changed), 'source', 'isp_configuration'),
          v_now);
      end if;
    else
      insert into public.isp_program_tasks
        (program_id, title, instructions, sort_order, section, group_title,
         scoring_method_id, frequency, measure_target, check_schedule, source_item_id)
      values (p_program_id, v_title, v_instructions, v_ord, v_section, v_group,
              v_method, v_frequency, v_target, v_check, v_source)
      returning id into v_id;
      v_keep := v_keep || v_id;
      v_added := v_added + 1;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
      values (v_program.agency_id, auth.uid(), 'isp.program_task_added', 'isp_program', p_program_id,
        format('%s added the task "%s" to the %s "%s" for %s.',
          v_actor, v_title, v_kind, v_program.name, coalesce(v_person, 'an Individual')),
        jsonb_build_object('task_id', v_id, 'program_id', p_program_id, 'title', v_title,
                           'source', 'isp_configuration'),
        v_now);
    end if;
    v_ord := v_ord + 1;
  end loop;

  -- Removed: every task of the draft not in the list, one Activity entry each.
  for v_old in
    select * from public.isp_program_tasks
    where program_id = p_program_id and not (id = any (v_keep))
    order by sort_order, id
  loop
    delete from public.isp_program_tasks where id = v_old.id;
    v_removed := v_removed + 1;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
    values (v_program.agency_id, auth.uid(), 'isp.program_task_removed', 'isp_program', p_program_id,
      format('%s removed the task "%s" from the %s "%s" for %s.',
        v_actor, v_old.title, v_kind, v_program.name, coalesce(v_person, 'an Individual')),
      jsonb_build_object('task_id', v_old.id, 'program_id', p_program_id, 'title', v_old.title,
                         'program_status', v_program.status, 'source', 'isp_configuration'),
      v_now);
  end loop;

  perform private.isp_refresh_goal_summary(p_program_id);

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata, created_at)
  values (v_program.agency_id, auth.uid(), 'isp.configuration_edited', 'isp_program', p_program_id,
    format('%s saved %s task(s) in the draft ISP data "%s".', v_actor, v_ord, v_program.name),
    jsonb_build_object('task_count', v_ord, 'added', v_added, 'edited', v_edited, 'removed', v_removed),
    v_now);
  return v_ord;
end;
$$;


revoke all on function public.save_isp_configuration_tasks(uuid, jsonb) from public;
grant execute on function public.save_isp_configuration_tasks(uuid, jsonb) to authenticated;

commit;
