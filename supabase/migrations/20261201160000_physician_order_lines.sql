-- Intake Phase 1: activated document items feed the chart.
--
-- Until now activate_trackable_item() only handed protocol items to the
-- delegation system. A physician order, a diet order or a PCSP goal became
-- 'activated' and fed nothing. This migration:
--
--   1. Adds individual_physician_orders: the standing list of what a
--      physician has ordered for an Individual (supplies, equipment, diet,
--      clinical). The annual cycle stays on clinical_renewals
--      ('physician_orders'); this table is the list behind it.
--   2. Widens document_trackable_items.item_type with 'isp_goal' and
--      'diet_order' (the extractor now proposes both).
--   3. activate_trackable_item():
--        physician_order -> order line; equipment also lands in
--                           adaptive_equipment (monthly equipment checks)
--        diet_order      -> order line (diet) + profile specializedDiet
--        isp_goal        -> DRAFT isp_programs row (PM finalizes it)
--   4. approve_extraction(): approving a signed annual physician order
--      advances the physician-orders renewal.
--   5. add_physician_order() / discontinue_physician_order() for managers
--      to add what the documents missed, or stop an order.
--
-- All writes go through SECURITY DEFINER RPCs gated on documents.review;
-- the table has a SELECT policy only. Dates use the agency's Central day.

begin;

-- 1. Order lines ----------------------------------------------------------

create table if not exists public.individual_physician_orders (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  category text not null default 'other'
    check (category in ('supply', 'equipment', 'diet', 'clinical', 'other')),
  description text not null check (length(btrim(description)) between 1 and 500),
  frequency text null check (frequency is null or length(frequency) <= 200),
  quantity text null check (quantity is null or length(quantity) <= 200),
  source text not null default 'manual'
    check (source in ('pcsp', 'annual_order', 'manual')),
  source_item_id uuid null references public.document_trackable_items (id) on delete set null,
  adaptive_equipment_id uuid null,
  status text not null default 'active'
    check (status in ('active', 'discontinued')),
  last_signed_on date null,
  discontinued_on date null,
  discontinued_reason text null,
  created_by uuid null references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, agency_id),
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade,
  foreign key (adaptive_equipment_id, agency_id)
    references public.adaptive_equipment (id, agency_id)
);

create index if not exists individual_physician_orders_individual_idx
  on public.individual_physician_orders (agency_id, individual_id, status);

-- One ACTIVE line per wording per Individual, so re-activating the same
-- order from next year's PCSP refreshes the line instead of duplicating it.
create unique index if not exists individual_physician_orders_active_uniq
  on public.individual_physician_orders (individual_id, lower(btrim(description)))
  where status = 'active';

create trigger individual_physician_orders_updated_at
  before update on public.individual_physician_orders
  for each row execute function private.set_updated_at();

alter table public.individual_physician_orders enable row level security;
alter table public.individual_physician_orders force row level security;

drop policy if exists individual_physician_orders_select on public.individual_physician_orders;
create policy individual_physician_orders_select on public.individual_physician_orders
for select to authenticated
using ((select private.can_read_individual(agency_id, individual_id)));

grant select on public.individual_physician_orders to authenticated;

-- 2. New item kinds ------------------------------------------------------

do $$
declare cname text;
begin
  select c.conname into cname
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  where t.relname = 'document_trackable_items'
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ilike '%item_type%';
  if cname is not null then
    execute format('alter table public.document_trackable_items drop constraint %I', cname);
  end if;
end $$;

alter table public.document_trackable_items
  add constraint document_trackable_items_item_type_check
  check (item_type in ('deadline', 'training_requirement',
                       'protocol_needs_delegation', 'physician_order',
                       'missing_signature', 'other',
                       'isp_goal', 'diet_order'));

-- 3. Shared helper: upsert one order line --------------------------------

create or replace function private.normalize_order_category(p_value text)
returns text
language sql
immutable
as $$
  select case lower(btrim(coalesce(p_value, '')))
    when 'supply' then 'supply'
    when 'supplies' then 'supply'
    when 'equipment' then 'equipment'
    when 'dme' then 'equipment'
    when 'diet' then 'diet'
    when 'clinical' then 'clinical'
    else 'other'
  end;
$$;

create or replace function private.upsert_physician_order(
  p_agency_id uuid,
  p_individual_id uuid,
  p_category text,
  p_description text,
  p_frequency text,
  p_quantity text,
  p_source text,
  p_source_item_id uuid,
  p_signed_on date
)
returns public.individual_physician_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.individual_physician_orders%rowtype;
  v_category text := private.normalize_order_category(p_category);
  v_description text := left(btrim(coalesce(p_description, '')), 500);
  v_equipment_id uuid;
begin
  if v_description = '' then
    raise exception 'An order needs a description.';
  end if;

  select * into v_row
  from public.individual_physician_orders o
  where o.individual_id = p_individual_id
    and o.agency_id = p_agency_id
    and o.status = 'active'
    and lower(btrim(o.description)) = lower(v_description)
  limit 1;

  if v_row.id is not null then
    update public.individual_physician_orders
    set category = case when v_category = 'other' then category else v_category end,
        frequency = coalesce(nullif(btrim(p_frequency), ''), frequency),
        quantity = coalesce(nullif(btrim(p_quantity), ''), quantity),
        source_item_id = coalesce(p_source_item_id, source_item_id),
        last_signed_on = greatest(last_signed_on, p_signed_on)
    where id = v_row.id
    returning * into v_row;
  else
    insert into public.individual_physician_orders
      (agency_id, individual_id, category, description, frequency, quantity,
       source, source_item_id, last_signed_on, created_by)
    values
      (p_agency_id, p_individual_id, v_category, v_description,
       nullif(btrim(p_frequency), ''), nullif(btrim(p_quantity), ''),
       p_source, p_source_item_id, p_signed_on, auth.uid())
    returning * into v_row;
  end if;

  -- Equipment orders also land on the monthly equipment checks.
  if v_row.category = 'equipment' and v_row.adaptive_equipment_id is null then
    select e.id into v_equipment_id
    from public.adaptive_equipment e
    where e.individual_id = p_individual_id
      and e.agency_id = p_agency_id
      and lower(btrim(e.name)) = lower(v_row.description)
    limit 1;
    if v_equipment_id is null then
      insert into public.adaptive_equipment (agency_id, individual_id, name, source, active)
      values (p_agency_id, p_individual_id, v_row.description,
              case when p_source = 'manual' then 'manual' else 'pcsp' end, true)
      returning id into v_equipment_id;
    else
      update public.adaptive_equipment set active = true where id = v_equipment_id;
    end if;
    update public.individual_physician_orders
    set adaptive_equipment_id = v_equipment_id
    where id = v_row.id
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

revoke all on function private.upsert_physician_order(uuid, uuid, text, text, text, text, text, uuid, date) from public;

-- 4. Manager RPCs ---------------------------------------------------------

create or replace function public.add_physician_order(
  p_individual_id uuid,
  p_category text,
  p_description text,
  p_frequency text default null,
  p_quantity text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_individual public.individuals%rowtype;
  v_row public.individual_physician_orders%rowtype;
begin
  select * into v_individual from public.individuals where id = p_individual_id;
  if v_individual.id is null then
    raise exception 'Individual not found.';
  end if;
  if not private.has_permission(v_individual.agency_id, 'documents.review')
     or not private.can_read_individual(v_individual.agency_id, v_individual.id) then
    raise exception 'You do not have permission to do that.';
  end if;
  if p_category is null or private.normalize_order_category(p_category) <> lower(btrim(p_category)) then
    raise exception 'Choose supply, equipment, diet, clinical, or other.';
  end if;

  v_row := private.upsert_physician_order(
    v_individual.agency_id, v_individual.id, p_category, p_description,
    p_frequency, p_quantity, 'manual', null, null);

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_individual.agency_id, null, auth.uid(), 'physician_order_added',
          jsonb_build_object('order_id', v_row.id, 'individual_id', v_individual.id,
                             'category', v_row.category, 'description', v_row.description));

  return to_jsonb(v_row);
end;
$$;

create or replace function public.discontinue_physician_order(
  p_order_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.individual_physician_orders%rowtype;
begin
  select * into v_row from public.individual_physician_orders where id = p_order_id;
  if v_row.id is null then
    raise exception 'Order not found.';
  end if;
  if not private.has_permission(v_row.agency_id, 'documents.review')
     or not private.can_read_individual(v_row.agency_id, v_row.individual_id) then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_row.status <> 'active' then
    raise exception 'This order is already discontinued.';
  end if;

  update public.individual_physician_orders
  set status = 'discontinued',
      discontinued_on = (now() at time zone 'America/Chicago')::date,
      discontinued_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), '')
  where id = p_order_id
  returning * into v_row;

  -- Stop the monthly check only when no other active order still needs it.
  if v_row.adaptive_equipment_id is not null and not exists (
    select 1 from public.individual_physician_orders o
    where o.adaptive_equipment_id = v_row.adaptive_equipment_id
      and o.status = 'active'
  ) then
    update public.adaptive_equipment set active = false
    where id = v_row.adaptive_equipment_id;
  end if;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (v_row.agency_id, null, auth.uid(), 'physician_order_discontinued',
          jsonb_build_object('order_id', v_row.id, 'individual_id', v_row.individual_id,
                             'reason', v_row.discontinued_reason));

  return to_jsonb(v_row);
end;
$$;

grant execute on function public.add_physician_order(uuid, text, text, text, text) to authenticated;
grant execute on function public.discontinue_physician_order(uuid, text) to authenticated;

-- 5. Item kinds accepted by add_trackable_item ---------------------------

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
                        'isp_goal', 'diet_order') then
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

-- 6. Approving a signed annual order advances the renewal ---------------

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
  -- An order the AI read as unsigned does not: its missing-signature item
  -- stays on the review screen instead.
  if v_upload.document_type = 'annual_physician_order' then
    v_signed := coalesce((v_extraction.extracted_data -> 'physician' ->> 'signature_present')::boolean, true);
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

-- 7. Activation hands every kind to the system that owns it -------------

create or replace function public.activate_trackable_item(
  p_item_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.document_trackable_items%rowtype;
  v_upload public.document_uploads%rowtype;
  v_extraction public.document_extractions%rowtype;
  v_individual public.individuals%rowtype;
  v_site public.sites%rowtype;
  v_protocol_name text;
  v_template public.delegation_templates%rowtype;
  v_activation public.site_delegation_activations%rowtype;
  v_assignment public.individual_delegation_assignments%rowtype;
  v_material public.delegation_training_materials%rowtype;
  v_draft jsonb;
  v_mark text := 'Digital record generated by Complyrer.';
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_order public.individual_physician_orders%rowtype;
  v_signed_on date;
  v_diet text;
  v_existing_diet text;
  v_program_id uuid;
  v_effective date;
  v_expires date;
  v_frequency text;
  v_schedule text;
  v_method_id uuid;
  v_actor_name text;
begin
  select * into v_item from public.document_trackable_items where id = p_item_id;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_item.status <> 'approved' then
    raise exception 'Only approved items can be activated.';
  end if;

  select * into v_extraction
  from public.document_extractions where id = v_item.extraction_id;
  select * into v_upload
  from public.document_uploads where id = v_extraction.upload_id;
  select * into v_individual
  from public.individuals
  where id = v_upload.individual_id and agency_id = v_upload.agency_id;
  select * into v_site
  from public.sites
  where id = v_upload.site_id and agency_id = v_upload.agency_id;

  -- Protocol handoff into the delegation system.
  if v_item.item_type = 'protocol_needs_delegation' then
    v_protocol_name := coalesce(
      nullif(btrim(v_item.detail ->> 'protocol_name'), ''),
      nullif(btrim(v_item.title), ''),
      'PCSP protocol'
    );

    select * into v_template
    from public.delegation_templates t
    where t.agency_id = v_item.agency_id
      and t.active
      and lower(btrim(t.name)) = lower(btrim(v_protocol_name))
    limit 1;

    if v_template.id is null then
      insert into public.delegation_templates
        (agency_id, name, category, sections, individualization_note, active)
      values (
        v_item.agency_id,
        v_protocol_name,
        coalesce(nullif(btrim(v_item.detail ->> 'category'), ''), 'PCSP'),
        jsonb_build_object(
          'purpose', coalesce(v_item.detail ->> 'description',
                              v_item.detail ->> 'support_strategies', ''),
          'steps', coalesce(v_item.detail -> 'support_strategies', '[]'::jsonb),
          'safetyWarnings', coalesce(v_item.detail -> 'safety_warnings', '[]'::jsonb),
          'documentation', coalesce(v_item.detail -> 'documentation', '[]'::jsonb)
        ),
        'Seeded from PCSP extraction on ' || to_char(now(), 'YYYY-MM-DD') ||
          '. Individualize before publication. ' || v_mark,
        true
      )
      returning * into v_template;
    end if;

    update public.site_delegation_activations
    set status = 'active', activated_at = now(), activated_by = auth.uid()
    where template_id = v_template.id
      and site_id = v_site.id
      and status = 'deactivated'
    returning * into v_activation;

    if not found then
      insert into public.site_delegation_activations
        (agency_id, template_id, site_id, status, activated_by)
      values (v_item.agency_id, v_template.id, v_site.id, 'active', auth.uid())
      on conflict do nothing;
      select * into v_activation
      from public.site_delegation_activations
      where template_id = v_template.id
        and site_id = v_site.id
        and status = 'active'
      limit 1;
    end if;

    select * into v_assignment
    from public.individual_delegation_assignments
    where activation_id = v_activation.id
      and individual_id = v_individual.id
      and status = 'assigned'
    limit 1;

    if v_assignment.id is null then
      insert into public.individual_delegation_assignments
        (agency_id, activation_id, template_id, individual_id, site_id,
         status, assigned_by)
      values
        (v_item.agency_id, v_activation.id, v_template.id, v_individual.id,
         v_site.id, 'assigned', auth.uid())
      returning * into v_assignment;
    end if;

    select * into v_material
    from public.delegation_training_materials
    where assignment_id = v_assignment.id
    limit 1;

    if v_material.id is null then
      v_draft := jsonb_build_object(
        'templateId', v_template.id,
        'templateName', v_template.name,
        'individualId', v_individual.id,
        'individualName', v_individual.full_name,
        'siteId', v_site.id,
        'siteName', v_site.name,
        'purpose', v_template.sections ->> 'purpose',
        'steps', coalesce(v_template.sections -> 'steps', '[]'::jsonb),
        'safetyWarnings', coalesce(v_template.sections -> 'safetyWarnings', '[]'::jsonb),
        'documentation', coalesce(v_template.sections -> 'documentation', '[]'::jsonb),
        'individualNotes', '',
        'individualizationNote', v_template.individualization_note,
        'sourceTrackableItemId', v_item.id,
        'generatedMark', v_mark
      );

      insert into public.delegation_training_materials
        (agency_id, assignment_id, site_id, status, draft_content)
      values
        (v_item.agency_id, v_assignment.id, v_site.id, 'draft', v_draft)
      returning * into v_material;

      insert into public.notifications
        (agency_id, user_id, type, title, body, deep_link,
         entity_type, entity_id, dedupe_key)
      select distinct
        v_item.agency_id,
        m.user_id,
        'delegation.review_ready',
        'Delegation ready for review',
        v_template.name || ' was assigned to ' || v_individual.full_name ||
          ' at ' || v_site.name ||
          ' (from PCSP extraction). Review and individualize the training draft.',
        '/delegations/templates',
        'delegation_assignment',
        v_assignment.id::text,
        'pcsp.delegation:' || v_assignment.id::text || ':' || m.user_id::text
      from public.memberships m
      join public.agency_roles ar
        on ar.agency_id = m.agency_id
       and ar.template_key = coalesce(m.role_key, m.role::text)
      where m.agency_id = v_item.agency_id
        and (m.site_id = v_site.id or m.site_id is null)
        and (m.expires_on is null or m.expires_on >= v_today)
        and coalesce((ar.permissions ->> 'delegation.training.review')::boolean, false)
      on conflict (agency_id, dedupe_key) do nothing;
    end if;
  end if;

  -- Physician order -> standing order list (+ equipment checks).
  if v_item.item_type = 'physician_order' then
    if v_upload.document_type = 'annual_physician_order' then
      begin
        v_signed_on := nullif(v_extraction.extracted_data ->> 'order_date', '')::date;
      exception when others then v_signed_on := null;
      end;
      v_signed_on := least(coalesce(v_signed_on, v_today), v_today);
    end if;
    v_order := private.upsert_physician_order(
      v_item.agency_id, v_individual.id,
      v_item.detail ->> 'category',
      coalesce(nullif(btrim(v_item.detail ->> 'description'), ''), v_item.title),
      v_item.detail ->> 'frequency',
      v_item.detail ->> 'quantity',
      case when v_upload.document_type = 'annual_physician_order'
           then 'annual_order' else 'pcsp' end,
      v_item.id,
      v_signed_on);
  end if;

  -- Diet / texture order -> order line + the profile's diet field.
  if v_item.item_type = 'diet_order' then
    v_diet := left(coalesce(nullif(btrim(v_item.detail ->> 'description'), ''),
                            btrim(v_item.title)), 500);
    v_order := private.upsert_physician_order(
      v_item.agency_id, v_individual.id, 'diet', v_diet, null, null,
      case when v_upload.document_type = 'annual_physician_order'
           then 'annual_order' else 'pcsp' end,
      v_item.id, null);

    insert into public.individual_profiles (agency_id, individual_id, profile)
    values (v_item.agency_id, v_individual.id, '{}'::jsonb)
    on conflict (individual_id) do nothing;

    select coalesce(profile ->> 'specializedDiet', '') into v_existing_diet
    from public.individual_profiles
    where individual_id = v_individual.id;

    if position(lower(v_diet) in lower(v_existing_diet)) = 0 then
      update public.individual_profiles
      set profile = jsonb_set(
        profile, '{specializedDiet}',
        to_jsonb(case when btrim(v_existing_diet) = '' then v_diet
                      else btrim(v_existing_diet) || '; ' || v_diet end))
      where individual_id = v_individual.id;
    end if;
  end if;

  -- PCSP goal -> DRAFT ISP program. The PM still sets scoring, tasks and
  -- approves it in ISP setup; staff see nothing until then.
  if v_item.item_type = 'isp_goal' then
    begin
      v_effective := nullif(v_extraction.extracted_data -> 'plan' ->> 'effective_date', '')::date;
    exception when others then v_effective := null;
    end;
    begin
      v_expires := nullif(v_extraction.extracted_data -> 'plan' ->> 'expiry_date', '')::date;
    exception when others then v_expires := null;
    end;
    v_effective := coalesce(v_effective, v_today);
    if v_expires is null or v_expires < v_effective then
      v_expires := (v_effective + interval '12 months' - interval '1 day')::date;
    end if;
    v_frequency := left(btrim(coalesce(v_item.detail ->> 'tracking_frequency', '')), 4000);
    v_schedule := case
      when v_frequency ~* '(per|each|every) shift' then 'per_shift'
      when v_frequency ~* '(daily|per day|each day|every day)' then 'per_day'
      when v_frequency = '' then 'per_shift'
      else 'custom'
    end;

    select id into v_program_id
    from public.isp_programs p
    where p.individual_id = v_individual.id
      and p.agency_id = v_item.agency_id
      and p.status <> 'superseded'
      and p.plan_year = to_char(v_effective, 'YYYY')
      and lower(btrim(p.name)) = lower(btrim(v_item.title))
    limit 1;

    if v_program_id is null then
      select id into v_method_id
      from public.isp_scoring_methods
      where agency_id = v_item.agency_id
      order by created_at
      limit 1;
      select full_name into v_actor_name from public.profiles where id = auth.uid();

      insert into public.isp_programs
        (agency_id, individual_id, plan_year, name, effective_on, expires_on,
         schedule, max_entries_per_day, scoring_method_id, status,
         goal_service, completion_criteria, schedule_comment,
         created_by, created_by_name)
      values
        (v_item.agency_id, v_individual.id, to_char(v_effective, 'YYYY'),
         left(btrim(v_item.title), 200), v_effective, v_expires,
         v_schedule, 1, v_method_id, 'draft',
         left(coalesce(v_item.detail ->> 'description', ''), 4000),
         left(coalesce(v_item.detail ->> 'measurement', ''), 4000),
         v_frequency,
         auth.uid(), coalesce(v_actor_name, ''))
      returning id into v_program_id;
    end if;
  end if;

  update public.document_trackable_items
  set status = 'activated',
      updated_at = now(),
      detail = detail || jsonb_strip_nulls(jsonb_build_object(
        'physician_order_id', v_order.id,
        'isp_program_id', v_program_id,
        'delegation_assignment_id', v_assignment.id))
  where id = p_item_id
  returning * into v_item;

  insert into public.document_audit_log (agency_id, upload_id, actor, action, detail)
  values (
    v_item.agency_id, v_upload.id, auth.uid(), 'item_activated',
    jsonb_build_object(
      'item_id', p_item_id,
      'item_type', v_item.item_type,
      'delegation_assignment_id',
        case when v_item.item_type = 'protocol_needs_delegation'
             then v_assignment.id else null end,
      'physician_order_id', v_order.id,
      'isp_program_id', v_program_id
    )
  );

  perform private.notify_permission_holders(
    v_item.agency_id, v_upload.site_id, 'documents.review',
    'document.item_activated',
    'Trackable item activated',
    v_item.title || ' is now tracked.',
    '/documents/extractions/' || v_upload.id::text,
    'document_trackable_item', v_item.id::text,
    'document.item_activated:' || v_item.id::text
  );

  return jsonb_build_object(
    'item', to_jsonb(v_item),
    'delegation_assignment_id',
      case when v_item.item_type = 'protocol_needs_delegation'
           then v_assignment.id else null end,
    'physician_order_id', v_order.id,
    'isp_program_id', v_program_id
  );
end;
$$;

commit;
