-- PCSP extraction: clinical item kinds.
--
-- The extractor never asked the model for diagnoses, allergies, medications
-- or care-team providers, and kept behavioral supports as one free-text
-- field with no proposal. extract-pcsp now proposes each of them as its own
-- reviewable item, so document_trackable_items.item_type (and the manual
-- add_trackable_item RPC) must accept the new kinds:
--
--   diagnosis, allergy, medication, provider, behavior_support
--
-- mark_extraction_complete() inserts items with the edge function's
-- item_type as-is, so this migration MUST be applied before the new
-- extract-pcsp is deployed — otherwise the check constraint rejects the
-- whole extraction.
--
-- Activation of these kinds records the reviewer's confirmation only (the
-- item becomes 'activated'); nothing is written to the chart automatically.
-- Idempotent: the constraint is dropped by lookup and re-added, and the RPC
-- is create-or-replace.

-- 1. Item kinds ------------------------------------------------------------

do $$
declare cname text;
begin
  for cname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'document_trackable_items'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%item_type%'
  loop
    execute format('alter table public.document_trackable_items drop constraint %I', cname);
  end loop;
end $$;

alter table public.document_trackable_items
  add constraint document_trackable_items_item_type_check
  check (item_type in ('deadline', 'training_requirement',
                       'protocol_needs_delegation', 'physician_order',
                       'missing_signature', 'other',
                       'isp_goal', 'diet_order',
                       'diagnosis', 'allergy', 'medication', 'provider',
                       'behavior_support'));

-- 2. Item kinds accepted by add_trackable_item -----------------------------

create or replace function public.add_trackable_item(
  p_extraction_id uuid,
  p_item_type text,
  p_title text,
  p_detail jsonb,
  p_due_date date,
  p_needs_human_check boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_extraction public.document_extractions%rowtype;
  v_row public.document_trackable_items%rowtype;
begin
  select * into v_extraction from public.document_extractions where id = p_extraction_id;
  if v_extraction.id is null then
    raise exception 'Extraction not found.';
  end if;
  if not private.has_permission(v_extraction.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if p_item_type not in ('deadline', 'training_requirement',
                        'protocol_needs_delegation', 'physician_order',
                        'missing_signature', 'other',
                        'isp_goal', 'diet_order',
                        'diagnosis', 'allergy', 'medication', 'provider',
                        'behavior_support') then
    raise exception 'Unknown item type.';
  end if;
  if p_title is null or btrim(p_title) = '' then
    raise exception 'A title is required.';
  end if;

  insert into public.document_trackable_items
    (agency_id, extraction_id, item_type, title, detail, due_date,
     needs_human_check, status)
  values
    (v_extraction.agency_id, p_extraction_id, p_item_type, btrim(p_title),
     coalesce(p_detail, '{}'::jsonb), p_due_date,
     coalesce(p_needs_human_check, false), 'proposed')
  returning * into v_row;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (
    v_extraction.agency_id, v_extraction.upload_id, auth.uid(), 'item_added',
    jsonb_build_object('item_id', v_row.id, 'title', btrim(p_title))
  );

  return to_jsonb(v_row);
end;
$$;
