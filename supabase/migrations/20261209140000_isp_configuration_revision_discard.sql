-- ============================================================================
-- T135 (partner retest of PRs #427 / #438): the ISP data configuration editor
-- had revision side effects and no way back.
--
--   1. Opening "Edit ISP data" on a PUBLISHED configuration ran
--      open_isp_configuration_draft(), which created a draft revision (and an
--      isp.configuration_opened Activity entry) before anything was edited.
--      The chart entry no longer calls it for a published configuration: the
--      editor opens on the published version and the draft revision begins
--      at the first save, through start_isp_configuration_revision() below —
--      one transaction that creates the revision AND applies the edit, so an
--      open-and-leave never leaves a revision behind.
--   2. list_isp_configuration_sources() reported state 'draft' whenever a
--      draft existed, so the chart badge flipped from Published to Draft while
--      the published version was still the live one for staff. The state now
--      reads 'published' whenever a published version exists; an open
--      revision is reported separately (revision_in_progress + the draft and
--      published program ids).
--   3. There was no way to remove a draft. discard_isp_configuration_draft()
--      mirrors the T94 medication-draft discard (20261208120000): the row is
--      never deleted — it moves to a new terminal status 'discarded' with a
--      discard record (discarded_by / _by_name / _at, discard_reason) and an
--      isp.configuration_discarded audit event. The published version is
--      untouched. A reason is required.
--
-- Discarded rows are history only: they are hidden from staff exactly like
-- drafts (restrictive RLS below), never offered for notes (the shift-note
-- gate already requires status 'approved'), and every lookup that picks "the
-- draft" or "the published" configuration already filters on those statuses.
--
-- Idempotent: add-column-if-not-exists, constraint re-created by lookup,
-- policies dropped first, create-or-replace functions.
-- ============================================================================

begin;

-- 1. Terminal state + discard record ------------------------------------------

alter table public.isp_programs
  add column if not exists discarded_by uuid references public.profiles (id) on delete set null,
  add column if not exists discarded_by_name text not null default '',
  add column if not exists discarded_at timestamptz,
  add column if not exists discard_reason text not null default '';

do $$
declare cname text;
begin
  for cname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'isp_programs'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table public.isp_programs drop constraint %I', cname);
  end loop;
end $$;

alter table public.isp_programs
  add constraint isp_programs_status_check
  check (status in ('draft', 'approved', 'superseded', 'discarded'));

-- 2. Discarded configurations stay with whoever configures ISP data -----------

drop policy if exists isp_programs_draft_visibility on public.isp_programs;
create policy isp_programs_draft_visibility on public.isp_programs
as restrictive for select to authenticated
using (
  status not in ('draft', 'discarded')
  or (select private.has_permission(agency_id, 'isp.configure'))
  or (select private.role_key_in(agency_id, '{administrator,program_manager,degreed_professional_manager}'))
);

drop policy if exists isp_program_tasks_draft_visibility on public.isp_program_tasks;
create policy isp_program_tasks_draft_visibility on public.isp_program_tasks
as restrictive for select to authenticated
using (
  exists (
    select 1 from public.isp_programs p
    where p.id = isp_program_tasks.program_id
      and (
        p.status not in ('draft', 'discarded')
        or (select private.has_permission(p.agency_id, 'isp.configure'))
        or (select private.role_key_in(p.agency_id, '{administrator,program_manager,degreed_professional_manager}'))
      )
  )
);

-- 3. The chart's source list: Published stays Published -----------------------

create or replace function public.list_isp_configuration_sources(
  p_individual_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency uuid;
begin
  select agency_id into v_agency from public.individuals where id = p_individual_id;
  if v_agency is null then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if not private.has_permission(v_agency, 'isp.configure') then
    raise exception 'You do not have permission to edit ISP data.';
  end if;
  if not private.can_read_individual(v_agency, p_individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'upload_id', u.id,
        'file_name', u.original_filename,
        'uploaded_at', u.uploaded_at,
        -- T135: a published version keeps the badge at Published; an open
        -- revision is a secondary state, never a replacement.
        'state', case when p.id is not null then 'published'
                      when d.id is not null then 'draft'
                      else 'none' end,
        'program_id', coalesce(d.id, p.id),
        'program_name', coalesce(d.name, p.name),
        'published_program_id', p.id,
        'draft_program_id', d.id,
        'revision_in_progress', (p.id is not null and d.id is not null))
      order by u.uploaded_at desc)
    from public.document_uploads u
    left join lateral (
      select id, name from public.isp_programs
      where source_upload_id = u.id and status = 'draft'
      order by created_at desc limit 1
    ) d on true
    left join lateral (
      select id, name from public.isp_programs
      where source_upload_id = u.id and status = 'approved'
      order by approved_at desc nulls last limit 1
    ) p on true
    where u.agency_id = v_agency
      and u.individual_id = p_individual_id
      and u.document_type = 'pcsp'
      and (u.status in ('extracted', 'in_review', 'approved', 'activated')
           or d.id is not null or p.id is not null)
  ), '[]'::jsonb);
end;
$$;

-- 4. A draft revision begins at the first edit --------------------------------

-- Creates the draft revision of the upload's PUBLISHED configuration and
-- applies the editor's first save to it, in one transaction. Refuses when a
-- revision is already open (someone else's work is never overwritten).
create or replace function public.start_isp_configuration_revision(
  p_upload_id uuid,
  p_name text,
  p_effective_on date,
  p_expires_on date,
  p_tasks jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.document_uploads%rowtype;
  v_id uuid;
  v_actor_name text;
  v_person text;
begin
  select * into v_upload from public.document_uploads where id = p_upload_id;
  if v_upload.id is null or v_upload.document_type <> 'pcsp' then
    raise exception 'PCSP not found.';
  end if;
  if not private.has_permission(v_upload.agency_id, 'isp.configure') then
    raise exception 'You do not have permission to edit ISP data.';
  end if;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if exists (select 1 from public.isp_programs
             where source_upload_id = p_upload_id and status = 'draft') then
    raise exception 'A draft revision is already in progress. Reload to continue it.';
  end if;
  if not exists (select 1 from public.isp_programs
                 where source_upload_id = p_upload_id and status = 'approved') then
    raise exception 'There is no published ISP data to revise.';
  end if;

  v_id := private.isp_draft_configuration(p_upload_id);

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_upload.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_upload.agency_id, auth.uid(), 'isp.configuration_revision_started', 'isp_program', v_id,
    format('%s started a draft revision of the ISP data for %s. Staff keep the published version until it is published again.',
      coalesce(nullif(v_actor_name, ''), 'A staff member'), coalesce(v_person, 'an Individual')),
    jsonb_build_object('upload_id', p_upload_id, 'individual_id', v_upload.individual_id));

  perform public.update_isp_configuration(v_id, p_name, p_effective_on, p_expires_on);
  perform public.save_isp_configuration_tasks(v_id, p_tasks);
  return v_id;
end;
$$;

-- 5. Discard a draft (mirrors the T94 medication-draft discard) ---------------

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
  v_person text;
  v_published boolean;
begin
  -- isp.configure (live) + the Individual in scope + still a draft.
  v_program := private.isp_config_for_edit(p_program_id);
  if v_reason = '' then
    raise exception 'Give a reason for discarding this draft.';
  end if;
  v_published := exists (
    select 1 from public.isp_programs
    where source_upload_id = v_program.source_upload_id and status = 'approved');
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  update public.isp_programs
  set status = 'discarded',
      discarded_by = auth.uid(),
      discarded_by_name = coalesce(v_actor_name, ''),
      discarded_at = now(),
      discard_reason = v_reason,
      updated_at = now()
  where id = p_program_id
  returning * into v_program;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_program.agency_id, auth.uid(), 'isp.configuration_discarded', 'isp_program', p_program_id,
    format('%s discarded the draft %s of the ISP data for %s: %s.%s',
      coalesce(nullif(v_actor_name, ''), 'A staff member'),
      case when v_published then 'revision' else 'configuration' end,
      coalesce(v_person, 'an Individual'), v_reason,
      case when v_published then ' Staff keep the published version.' else '' end),
    jsonb_build_object('reason', v_reason, 'upload_id', v_program.source_upload_id,
                       'individual_id', v_program.individual_id, 'revision', v_published));
  return to_jsonb(v_program);
end;
$$;

revoke all on function public.start_isp_configuration_revision(uuid, text, date, date, jsonb) from public;
revoke all on function public.discard_isp_configuration_draft(uuid, text) from public;
grant execute on function public.start_isp_configuration_revision(uuid, text, date, date, jsonb) to authenticated;
grant execute on function public.discard_isp_configuration_draft(uuid, text) to authenticated;

commit;
