-- File-only uploads are complete at registration and have no extraction to review.
alter table public.document_uploads
  drop constraint document_uploads_status_check,
  add constraint document_uploads_status_check
    check (status in ('uploaded', 'filed', 'extracting', 'extracted', 'in_review',
                      'approved', 'activated', 'rejected'));

-- Match the formats accepted by the Document upload form.
update storage.buckets
set allowed_mime_types = array_append(
  allowed_mime_types, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
)
where id = 'pcsp-documents'
  and not ('application/vnd.openxmlformats-officedocument.wordprocessingml.document' = any(allowed_mime_types));

create function public.register_filed_document(
  p_agency_id uuid,
  p_individual_id uuid,
  p_document_type text,
  p_original_filename text,
  p_storage_path text,
  p_site_id uuid default null,
  p_mime_type text default 'application/pdf',
  p_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_upload jsonb;
begin
  -- Reuse registration's permission, scope, and audit checks in this transaction.
  v_upload := public.register_document_upload(
    p_agency_id, p_individual_id, p_document_type, p_original_filename,
    p_storage_path, p_site_id, p_mime_type, p_id
  );

  update public.document_uploads
  set status = 'filed'
  where id = (v_upload ->> 'id')::uuid;

  return v_upload || jsonb_build_object('status', 'filed');
end;
$$;

revoke all on function public.register_filed_document(uuid, uuid, text, text, text, uuid, text, uuid) from public;
grant execute on function public.register_filed_document(uuid, uuid, text, text, text, uuid, text, uuid) to authenticated;
