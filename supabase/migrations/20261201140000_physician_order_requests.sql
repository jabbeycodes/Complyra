-- Intake Phase 3: the physician order letter.
--
-- A manager prepares the annual order letter from the Individual's standing
-- order list (individual_physician_orders), edits it, prints it for the
-- physician, and later uploads the signed copy. Each letter is one row:
--
--   draft -> awaiting_signature (printed) -> signed
--                 \-> draft (edited again after printing)
--   draft | awaiting_signature -> void
--
-- The signed copy itself is uploaded through the existing renewal evidence
-- flow (chart_files + clinical_renewals, mode 'renewal'), which moves the
-- annual due date. record_physician_order_signed() then closes the letter:
-- every printed line becomes (or refreshes) an active order with
-- last_signed_on, so items added only in the letter join the chart too.
--
-- items is a snapshot of what was printed; physician and letter hold the
-- editable address block and wording. A new letter pre-fills its wording
-- from the agency's most recent letter, so each agency keeps its own text
-- without a separate settings screen.
--
-- Writes go through SECURITY DEFINER RPCs gated on documents.review plus
-- the Individual's access; the table has a SELECT policy only.

begin;

create table if not exists public.physician_order_requests (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  status text not null default 'draft'
    check (status in ('draft', 'awaiting_signature', 'signed', 'void')),
  physician jsonb not null default '{}'::jsonb,
  letter jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(items) = 'array'),
  printed_at timestamptz null,
  printed_by uuid null references public.profiles (id) on delete set null,
  signed_on date null,
  signed_file_id uuid null,
  signed_by_physician text null,
  created_by uuid null references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, agency_id),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade,
  foreign key (signed_file_id, agency_id)
    references public.chart_files (id, agency_id)
);

create index if not exists physician_order_requests_individual_idx
  on public.physician_order_requests (agency_id, individual_id, created_at desc);

-- At most one open letter (draft or awaiting signature) per Individual.
create unique index if not exists physician_order_requests_one_open
  on public.physician_order_requests (individual_id)
  where status in ('draft', 'awaiting_signature');

create trigger physician_order_requests_updated_at
  before update on public.physician_order_requests
  for each row execute function private.set_updated_at();

alter table public.physician_order_requests enable row level security;
alter table public.physician_order_requests force row level security;

drop policy if exists physician_order_requests_select on public.physician_order_requests;
create policy physician_order_requests_select on public.physician_order_requests
for select to authenticated
using ((select private.can_read_individual(agency_id, individual_id)));

grant select on public.physician_order_requests to authenticated;

-- Shared gate -------------------------------------------------------------

create or replace function private.assert_order_request_access(p_agency_id uuid, p_individual_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not private.has_permission(p_agency_id, 'documents.review')
     or not private.can_read_individual(p_agency_id, p_individual_id) then
    raise exception 'You do not have permission to do that.';
  end if;
end;
$$;

-- Items must be an array of { category, description, quantity?, frequency? }.
create or replace function private.clean_order_request_items(p_items jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_description text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Order items must be a list.';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'A letter can list at most 200 orders.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_description := left(btrim(coalesce(v_item ->> 'description', '')), 500);
    continue when v_description = '';
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'category', private.normalize_order_category(v_item ->> 'category'),
      'description', v_description,
      'quantity', nullif(left(btrim(coalesce(v_item ->> 'quantity', '')), 200), ''),
      'frequency', nullif(left(btrim(coalesce(v_item ->> 'frequency', '')), 200), ''),
      'order_id', nullif(v_item ->> 'order_id', '')
    )));
  end loop;
  return v_out;
end;
$$;

-- Save (create or update) a draft --------------------------------------

create or replace function public.save_physician_order_request(
  p_request_id uuid,
  p_individual_id uuid,
  p_physician jsonb,
  p_letter jsonb,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_individual public.individuals%rowtype;
  v_row public.physician_order_requests%rowtype;
  v_items jsonb := private.clean_order_request_items(p_items);
begin
  select * into v_individual from public.individuals where id = p_individual_id;
  if v_individual.id is null then
    raise exception 'Individual not found.';
  end if;
  perform private.assert_order_request_access(v_individual.agency_id, v_individual.id);
  if jsonb_array_length(v_items) = 0 then
    raise exception 'Add at least one order to the letter.';
  end if;
  if p_physician is not null and jsonb_typeof(p_physician) <> 'object' then
    raise exception 'Physician details must be an object.';
  end if;
  if p_letter is not null and jsonb_typeof(p_letter) <> 'object' then
    raise exception 'Letter details must be an object.';
  end if;

  if p_request_id is null then
    insert into public.physician_order_requests
      (agency_id, individual_id, status, physician, letter, items, created_by)
    values
      (v_individual.agency_id, v_individual.id, 'draft',
       coalesce(p_physician, '{}'::jsonb), coalesce(p_letter, '{}'::jsonb),
       v_items, auth.uid())
    returning * into v_row;
  else
    select * into v_row from public.physician_order_requests
    where id = p_request_id and individual_id = v_individual.id;
    if v_row.id is null then
      raise exception 'Letter not found.';
    end if;
    if v_row.status not in ('draft', 'awaiting_signature') then
      raise exception 'A signed or voided letter cannot be edited. Start a new one.';
    end if;
    -- Editing after printing puts the letter back to draft: the copy at
    -- the physician's office no longer matches.
    update public.physician_order_requests
    set physician = coalesce(p_physician, physician),
        letter = coalesce(p_letter, letter),
        items = v_items,
        status = 'draft',
        printed_at = null,
        printed_by = null
    where id = v_row.id
    returning * into v_row;
  end if;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_letter_saved',
          jsonb_build_object('request_id', v_row.id, 'individual_id', v_row.individual_id,
                             'item_count', jsonb_array_length(v_items)));

  return to_jsonb(v_row);
end;
$$;

-- Printed -> awaiting signature ------------------------------------------

create or replace function public.mark_physician_order_request_printed(
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.physician_order_requests%rowtype;
begin
  select * into v_row from public.physician_order_requests where id = p_request_id;
  if v_row.id is null then
    raise exception 'Letter not found.';
  end if;
  perform private.assert_order_request_access(v_row.agency_id, v_row.individual_id);
  if v_row.status not in ('draft', 'awaiting_signature') then
    raise exception 'Only an open letter can be printed for signature.';
  end if;

  update public.physician_order_requests
  set status = 'awaiting_signature',
      printed_at = coalesce(printed_at, now()),
      printed_by = coalesce(printed_by, auth.uid())
  where id = v_row.id
  returning * into v_row;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_letter_printed',
          jsonb_build_object('request_id', v_row.id, 'individual_id', v_row.individual_id));

  return to_jsonb(v_row);
end;
$$;

-- Signed copy received -> close the letter, refresh the order list ------

create or replace function public.record_physician_order_signed(
  p_request_id uuid,
  p_signed_on date,
  p_signed_by_physician text default null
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
  v_file_id uuid;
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

  -- The signed copy was filed on the renewal just before this call.
  select r.file_id into v_file_id
  from public.clinical_renewals r
  where r.individual_id = v_row.individual_id
    and r.agency_id = v_row.agency_id
    and r.kind = 'physician_orders';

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

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_letter_signed',
          jsonb_build_object('request_id', v_row.id, 'individual_id', v_row.individual_id,
                             'signed_on', p_signed_on, 'file_id', v_file_id));

  return to_jsonb(v_row);
end;
$$;

-- Void an open letter -----------------------------------------------------

create or replace function public.void_physician_order_request(
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.physician_order_requests%rowtype;
begin
  select * into v_row from public.physician_order_requests where id = p_request_id;
  if v_row.id is null then
    raise exception 'Letter not found.';
  end if;
  perform private.assert_order_request_access(v_row.agency_id, v_row.individual_id);
  if v_row.status not in ('draft', 'awaiting_signature') then
    raise exception 'Only an open letter can be voided.';
  end if;

  update public.physician_order_requests set status = 'void'
  where id = v_row.id
  returning * into v_row;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_letter_voided',
          jsonb_build_object('request_id', v_row.id, 'individual_id', v_row.individual_id));

  return to_jsonb(v_row);
end;
$$;

revoke all on function private.assert_order_request_access(uuid, uuid) from public;
grant execute on function public.save_physician_order_request(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.mark_physician_order_request_printed(uuid) to authenticated;
grant execute on function public.record_physician_order_signed(uuid, date, text) to authenticated;
grant execute on function public.void_physician_order_request(uuid) to authenticated;

commit;
