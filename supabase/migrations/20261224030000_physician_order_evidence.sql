-- Fix-forward for PR #319 (reviewer blockers, merged past the verdict on
-- 2026-12-02; fix ordered by Joshua 2026-12-04):
--
-- 1. approve_extraction() treated a MISSING signature fact as a signed
--    order: coalesce(... signature_present ..., true) advanced the annual
--    physician-orders renewal whenever an extractor omitted
--    physician.signature_present. Unknown now fails closed — only an
--    explicit true advances the renewal.
--
-- 2. record_physician_order_signed() closed a printed letter against
--    whatever clinical_renewals.file_id happened to hold — including
--    NULL — without verifying any signed evidence. The transition now
--    requires a verified signed chart file: it must exist, belong to the
--    same agency AND the same Individual, be attached to that
--    Individual's physician_orders renewal (its renewal_id link or the
--    renewal's current file pointer), be filed as physician_orders
--    evidence, and have been filed after this
--    letter was printed (a prior cycle's scan cannot close a new
--    letter). Callers may pass the exact file via p_signed_file_id; the
--    old 3-argument overload is dropped so no unverified path remains.
--
-- 3. Closing the letter now also moves the renewal's dates, in the same
--    transaction. The app used to move them while filing the scan, before
--    the letter closed, so a refused or failed close left the renewal
--    reading as renewed. The app now files the scan as evidence only, so
--    this migration must be live before that app version. The older app is
--    unaffected: it has already set the same dates, and nothing changes.

begin;

-- 1. approve_extraction: signature status fails closed -------------------

create or replace function public.approve_extraction(
  p_upload_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.document_uploads%rowtype;
  v_extraction public.document_extractions%rowtype;
  v_count int;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_order_on date;
  v_expires_on date;
  v_renewal_id uuid;
  v_signed boolean;
begin
  select * into v_upload from public.document_uploads where id = p_upload_id;
  if v_upload.id is null then
    raise exception 'Upload not found.';
  end if;
  if not private.has_permission(v_upload.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_upload.status not in ('extracted', 'in_review') then
    raise exception 'Only extracted or in-review uploads can be approved.';
  end if;

  select * into v_extraction
  from public.document_extractions
  where upload_id = v_upload.id;
  if v_extraction.id is null then
    raise exception 'No extraction recorded for this upload.';
  end if;

  update public.document_trackable_items
  set status = 'approved', updated_at = now()
  where extraction_id = v_extraction.id
    and status in ('proposed', 'edited');
  get diagnostics v_count = row_count;

  update public.document_uploads
  set status = 'approved'
  where id = v_upload.id;

  -- A reviewed, SIGNED annual physician order restarts the 12-month cycle.
  -- Signature status fails CLOSED: only an explicit true counts as signed.
  -- An absent or null signature_present (an older or failing extractor),
  -- an explicit false, or an unreadable value all leave the renewal alone;
  -- the missing-signature item stays on the review screen instead.
  if v_upload.document_type = 'annual_physician_order' then
    v_signed := coalesce(v_extraction.extracted_data -> 'physician' ->> 'signature_present', '') = 'true';
    begin
      v_order_on := nullif(v_extraction.extracted_data ->> 'order_date', '')::date;
    exception when others then v_order_on := null;
    end;
    begin
      v_expires_on := nullif(v_extraction.extracted_data ->> 'expiry_date', '')::date;
    exception when others then v_expires_on := null;
    end;
    v_order_on := least(coalesce(v_order_on, v_today), v_today);

    if v_signed then
      update public.clinical_renewals r
      set last_uploaded_on = v_order_on,
          next_due_on = coalesce(v_expires_on, (v_order_on + make_interval(months => r.interval_months))::date),
          last_document_title = left(v_upload.original_filename, 200),
          last_evidence_kind = 'physician_orders'
      where r.individual_id = v_upload.individual_id
        and r.agency_id = v_upload.agency_id
        and r.kind = 'physician_orders'
      returning r.id into v_renewal_id;

      if v_renewal_id is null then
        insert into public.clinical_renewals
          (agency_id, individual_id, kind, title, interval_months,
           last_uploaded_on, next_due_on, last_document_title, last_evidence_kind)
        values
          (v_upload.agency_id, v_upload.individual_id, 'physician_orders',
           'Physician orders / equipment', 12, v_order_on,
           coalesce(v_expires_on, (v_order_on + interval '12 months')::date),
           left(v_upload.original_filename, 200), 'physician_orders')
        returning id into v_renewal_id;
      end if;
    end if;
  end if;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (
    v_upload.agency_id, v_upload.id, auth.uid(), 'extraction_approved',
    jsonb_build_object('item_count', v_count, 'renewal_id', v_renewal_id)
  );

  perform private.notify_permission_holders(
    v_upload.agency_id, v_upload.site_id, 'documents.review',
    'document.extraction_approved',
    'Extraction approved',
    v_count || ' item(s) from ' || v_upload.original_filename ||
      ' are ready to activate.',
    '/documents/extractions/' || v_upload.id::text,
    'document_upload', v_upload.id::text,
    'document.extraction_approved:' || v_upload.id::text
  );

  return jsonb_build_object(
    'upload_id', v_upload.id,
    'status', 'approved',
    'item_count', v_count,
    'renewal_id', v_renewal_id
  );
end;
$$;

-- 2. record_physician_order_signed: verified signed evidence -------------

drop function if exists public.record_physician_order_signed(uuid, date, text);

create or replace function public.record_physician_order_signed(
  p_request_id uuid,
  p_signed_on date,
  p_signed_by_physician text default null,
  p_signed_file_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.physician_order_requests%rowtype;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_item jsonb;
  v_renewal public.clinical_renewals%rowtype;
  v_file public.chart_files%rowtype;
  v_file_id uuid;
  v_next_due date;
begin
  select * into v_row from public.physician_order_requests where id = p_request_id;
  if v_row.id is null then
    raise exception 'Letter not found.';
  end if;
  perform private.assert_order_request_access(v_row.agency_id, v_row.individual_id);
  if v_row.status <> 'awaiting_signature' then
    raise exception 'Print the letter before recording the signed copy.';
  end if;
  if p_signed_on is null or p_signed_on > v_today then
    raise exception 'Use the date the physician signed, not a future date.';
  end if;

  -- The signed copy must already be filed as evidence on this
  -- Individual's physician-orders renewal, and it must check out as
  -- THIS letter's evidence. Anything less would let a printed letter
  -- be recorded as signed with no signature behind it.
  select * into v_renewal
  from public.clinical_renewals r
  where r.individual_id = v_row.individual_id
    and r.agency_id = v_row.agency_id
    and r.kind = 'physician_orders';

  v_file_id := coalesce(p_signed_file_id, v_renewal.file_id);
  if v_file_id is null then
    raise exception 'File the signed copy on the physician orders renewal before recording the letter as signed.';
  end if;

  select * into v_file from public.chart_files f where f.id = v_file_id;
  if v_file.id is null
     or v_file.agency_id <> v_row.agency_id
     or v_file.individual_id <> v_row.individual_id then
    raise exception 'The signed copy on file does not belong to this Individual.';
  end if;
  if v_renewal.id is null
     or (v_file.renewal_id is distinct from v_renewal.id
         and v_renewal.file_id is distinct from v_file.id) then
    raise exception 'The signed copy is not filed on this Individual''s physician orders renewal.';
  end if;
  if v_file.evidence_kind is distinct from 'physician_orders' then
    raise exception 'The signed copy is not filed as physician order evidence.';
  end if;
  if v_row.printed_at is not null and v_file.created_at < v_row.printed_at then
    raise exception 'The signed copy on file predates this letter. File the copy the physician signed for this letter.';
  end if;

  for v_item in select * from jsonb_array_elements(v_row.items) loop
    perform private.upsert_physician_order(
      v_row.agency_id, v_row.individual_id,
      v_item ->> 'category', v_item ->> 'description',
      v_item ->> 'frequency', v_item ->> 'quantity',
      'annual_order', null, p_signed_on);
  end loop;

  update public.physician_order_requests
  set status = 'signed',
      signed_on = p_signed_on,
      signed_file_id = v_file_id,
      signed_by_physician = nullif(left(btrim(coalesce(p_signed_by_physician, physician ->> 'name', '')), 200), '')
  where id = v_row.id
  returning * into v_row;

  -- The signed letter is what renews the annual orders.
  v_next_due := (p_signed_on + make_interval(months => v_renewal.interval_months))::date;
  update public.clinical_renewals
  set last_uploaded_on = p_signed_on,
      next_due_on = v_next_due,
      last_document_title = coalesce(v_file.title, v_file.name),
      last_evidence_kind = 'physician_orders',
      file_id = v_file_id
  where id = v_renewal.id;
  if (v_renewal.last_uploaded_on, v_renewal.next_due_on) is distinct from (p_signed_on, v_next_due) then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (v_row.agency_id, auth.uid(), 'renewal.renewed', 'clinical_renewal', v_renewal.id,
            format('%s renewed %s (completed %s) with %s',
                   coalesce((select nullif(btrim(full_name), '') from public.profiles where id = auth.uid()), 'A staff member'),
                   v_renewal.title, p_signed_on, coalesce(v_file.title, v_file.name)));
  end if;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_letter_signed',
          jsonb_build_object('request_id', v_row.id, 'individual_id', v_row.individual_id,
                             'signed_on', p_signed_on, 'file_id', v_file_id));

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.record_physician_order_signed(uuid, date, text, uuid) from public, anon;
grant execute on function public.record_physician_order_signed(uuid, date, text, uuid) to authenticated;

commit;
