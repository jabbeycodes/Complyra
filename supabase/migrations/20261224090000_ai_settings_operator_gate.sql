-- Restore the platform-operator gate on AI settings.
--
-- 20260915010000 made these settings operator-only, and it is recorded as
-- applied on the hosted project. The function body running there is still the
-- earlier one, which lets any holder of roles.manage in an agency turn AI
-- processing of client documents on and choose the model. This re-applies the
-- same definition; on a database built from migrations it changes nothing.
--
-- Idempotent.
create or replace function public.set_agency_ai_settings(
  p_agency_id uuid,
  p_enabled boolean,
  p_model text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.agency_ai_settings%rowtype;
begin
  if not private.is_platform_admin() then
    raise exception 'Only the Complyrer operator can manage AI settings.';
  end if;
  if p_model is null or btrim(p_model) = '' then
    raise exception 'A model name is required.';
  end if;

  insert into public.agency_ai_settings
    (agency_id, ai_processing_enabled, model)
  values
    (p_agency_id, coalesce(p_enabled, false), btrim(p_model))
  on conflict (agency_id) do update
  set ai_processing_enabled = coalesce(p_enabled, false),
      model = btrim(p_model)
  returning * into v_row;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (
    p_agency_id, null, auth.uid(), 'ai_settings_changed',
    jsonb_build_object('enabled', coalesce(p_enabled, false),
                       'model', btrim(p_model))
  );

  return to_jsonb(v_row);
end;
$$;

comment on function public.set_agency_ai_settings(uuid, boolean, text) is
  'Upsert agency AI model/enabled flag. Platform operator only. Never stores credentials.';

revoke all on function public.set_agency_ai_settings(uuid, boolean, text) from public, anon;
grant execute on function public.set_agency_ai_settings(uuid, boolean, text) to authenticated;
