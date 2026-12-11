-- ============================================================================
-- D49 (founder decision 2026-12-10): a manually created draft ISP program can
-- be discarded, with the same dialog and rules as the PCSP-built draft.
--
-- A manual draft is the same kind of row as a configuration draft: an
-- isp_programs row in status 'draft', created on the chart's Issue #80 card
-- (createIspProgram, a direct insert under isp_programs_write) with
-- source_upload_id NULL.
-- discard_isp_configuration_draft() already covers it at the data layer:
--   * private.isp_config_for_edit(): isp.configure (read live), the
--     Individual in the caller's scope, and status = 'draft' — an approved
--     (published) or superseded program is refused;
--   * the reason is required;
--   * the cascade is keyed on source_upload_id, so with NULL it touches only
--     the one row;
--   * private.guard_isp_program_status() keeps the discarded row terminal.
--
-- What was wrong for that origin is the Activity log. The RPC wrote:
--   * isp.program_discarded "... discarded the draft ISP program "X" for P
--     with its ISP data configuration: ..." — there is no configuration;
--   * a second isp.configuration_discarded "... discarded the draft
--     configuration of the ISP data for P" — no ISP data was discarded.
-- This replaces the function with the SAME body (20261209170000) plus one
-- branch: a draft with no source PCSP gets one isp.program_discarded entry
-- worded for a manual draft (metadata.manual = true) and no configuration
-- entry. The PCSP path is unchanged.
--
-- Idempotent: create-or-replace; grants restated.
-- ============================================================================

begin;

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
  v_manual boolean;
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
  -- D49: a draft created by hand on the chart, not built from a PCSP.
  v_manual := v_program.source_upload_id is null;
  v_published := exists (
    select 1 from public.isp_programs
    where source_upload_id = v_program.source_upload_id and status = 'approved');
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  v_actor := coalesce(nullif(v_actor_name, ''), 'A staff member');
  select full_name into v_person from public.individuals where id = v_program.individual_id;

  -- The configuration draft and every other draft program generated from the
  -- same PCSP: one discard record (same reason, actor, time) on each. A
  -- manual draft has no PCSP, so this is the one row.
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
      case when v_manual then
        format('%s discarded the draft ISP program "%s" for %s: %s. It was never approved and has left the approval queue.',
          v_actor, v_row.name, coalesce(v_person, 'an Individual'), v_reason)
      else
        format('%s discarded the draft ISP program "%s" for %s with its ISP data configuration: %s. It was never approved and has left the approval queue.',
          v_actor, v_row.name, coalesce(v_person, 'an Individual'), v_reason)
      end,
      jsonb_build_object('reason', v_reason, 'configuration_id', p_program_id,
                         'upload_id', v_row.source_upload_id, 'individual_id', v_row.individual_id,
                         'cascade', v_row.id <> p_program_id, 'manual', v_manual),
      v_now);
  end loop;

  select * into v_program from public.isp_programs where id = p_program_id;

  -- A manual draft has no ISP data configuration: its one entry is above.
  if not v_manual then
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
  end if;
  return to_jsonb(v_program);
end;
$$;

revoke all on function public.discard_isp_configuration_draft(uuid, text) from public;
grant execute on function public.discard_isp_configuration_draft(uuid, text) to authenticated;

commit;
