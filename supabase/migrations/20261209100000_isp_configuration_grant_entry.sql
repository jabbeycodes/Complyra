-- ============================================================================
-- T134 (partner retest of PR #427): the per-person isp.configure grant was
-- recorded but inert. The database already honoured it inside
-- private.has_permission(), but the only ISP data configuration surface sat
-- behind documents.review, and no entry existed for a grant holder to START a
-- configuration or open a draft revision of a published one.
--
-- This migration adds the chart entry's two calls. Both are gated exactly
-- like the existing P1 edit RPCs (save_ / update_ / publish_isp_configuration):
-- isp.configure (role default or an active per-person grant, read live) AND
-- the Individual within the caller's scope (private.can_read_individual).
-- Neither widens what isp.configure could already change; they only expose
-- private.isp_draft_configuration(), which accept_trackable_item() already
-- runs for documents.review holders.
--
--   list_isp_configuration_sources(individual) — the chart's PCSPs a
--     configuration can be built from, with each one's state
--     (none / draft / published). Read through this definer function so a
--     grant holder without documents.review / documents.view still sees it.
--   open_isp_configuration_draft(upload) — start a configuration from a read
--     PCSP, or open a draft revision of a published one (staff keep the
--     published version until it is published again). An open draft is
--     returned as-is. Logged as isp.configuration_opened.
--
-- Idempotent: create-or-replace functions, grants re-runnable.
-- ============================================================================

begin;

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
        'state', case when d.id is not null then 'draft'
                      when p.id is not null then 'published'
                      else 'none' end,
        'program_id', coalesce(d.id, p.id),
        'program_name', coalesce(d.name, p.name))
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

create or replace function public.open_isp_configuration_draft(
  p_upload_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.document_uploads%rowtype;
  v_id uuid;
  v_published boolean;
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

  select id into v_id from public.isp_programs
  where source_upload_id = p_upload_id and status = 'draft'
  order by created_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;

  if v_upload.status = 'rejected' then
    raise exception 'This PCSP was rejected. Upload a corrected plan to set up ISP data.';
  end if;
  if v_upload.status not in ('extracted', 'in_review', 'approved', 'activated') then
    raise exception 'This PCSP is still being read. Try again when it is ready.';
  end if;

  v_published := exists (
    select 1 from public.isp_programs
    where source_upload_id = p_upload_id and status = 'approved');
  v_id := private.isp_draft_configuration(p_upload_id);

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_person from public.individuals where id = v_upload.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_upload.agency_id, auth.uid(), 'isp.configuration_opened', 'isp_program', v_id,
    case when v_published
      then format('%s opened a draft revision of the ISP data for %s. Staff keep the published version until it is published again.',
        coalesce(nullif(v_actor_name, ''), 'A staff member'), coalesce(v_person, 'an Individual'))
      else format('%s started ISP data for %s from "%s".',
        coalesce(nullif(v_actor_name, ''), 'A staff member'), coalesce(v_person, 'an Individual'),
        v_upload.original_filename)
    end,
    jsonb_build_object('upload_id', p_upload_id, 'individual_id', v_upload.individual_id,
                       'revision', v_published));
  return v_id;
end;
$$;

revoke all on function public.list_isp_configuration_sources(uuid) from public;
revoke all on function public.open_isp_configuration_draft(uuid) from public;
grant execute on function public.list_isp_configuration_sources(uuid) to authenticated;
grant execute on function public.open_isp_configuration_draft(uuid) to authenticated;

commit;
