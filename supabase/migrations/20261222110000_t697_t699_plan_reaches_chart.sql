-- ============================================================================
-- T697 + T699 (2026-12-22): what a PCSP review adds really reaches the chart.
--
-- T697. Add on a diagnosis or an allergy marked the item "Added" and wrote
-- nothing: one hosted chart had 19 diagnoses and 2 allergies "Added" with an
-- empty diagnosis field and 1 allergy. The plan dates never reached the cover
-- page either. This migration:
--   1. private.place_plan_fact() puts a diagnosis in the chart's diagnosis
--      list, or an allergy in its allergy list, without duplicating what is
--      there. A resolved allergy is reported, never made active again.
--   2. activate_trackable_item() calls it (body otherwise unchanged from
--      20261208100000), and remove_placed_record() undoes it.
--   3. place_trackable_item_on_chart() does the same for items added before
--      today. NOTHING IS BACKFILLED: a reviewer puts them on the chart.
--   4. place_plan_dates() fills BLANK plan dates on the cover page. A date
--      already there is never changed, and a range that ends before it starts
--      is left for a person. (approve_extraction() is left alone.)
--   Every one of these checks the reviewer's access to the Individual.
--
-- T699. sync_packet_roster() looked only for person-level assignments. Since
-- D68 (20261218140000) staff also reach a person through a HOUSE-level
-- assignment, so house staff were missing from the PCSP signature sheet.
-- They are included now. Existing sheets change only when someone updates
-- the staff list, or when staff are assigned. No rows are removed. Updating it
-- needs acknowledgments.manage, access to the Individual and an OPEN sheet, and
-- is in the Activity log. Accounts that are off are never added.
--
-- Rules mirror src/data/planPlacement.ts. Idempotent (create or replace).
-- ============================================================================

begin;

create or replace function private.plan_diagnosis_key(p_entry text)
returns text
language sql
immutable
as $$
  select regexp_replace(lower(btrim(regexp_replace(coalesce(p_entry, ''), '\s+', ' ', 'g'))),
                        '\s*\([a-z][0-9][0-9a-z.]*\)$', '');
$$;

-- Internal: callers check the permission and the Individual's scope first.
create or replace function private.place_plan_fact(
  p_item public.document_trackable_items,
  p_upload public.document_uploads
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile jsonb;
  v_name text;
  v_code text;
  v_entry text;
  v_chart text;
  v_reaction text;
  v_severity text;
  v_status text;
  v_existing jsonb;
  v_actor text;
  v_person text;
  v_stamp jsonb;
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_today text := to_char((now() at time zone 'America/Chicago')::date, 'YYYY-MM-DD');
begin
  select coalesce(nullif(btrim(full_name), ''), 'a reviewer') into v_actor
  from public.profiles where id = auth.uid();
  v_actor := coalesce(v_actor, 'a reviewer');
  select full_name into v_person from public.individuals where id = p_upload.individual_id;

  insert into public.individual_profiles (agency_id, individual_id, profile)
  values (p_item.agency_id, p_upload.individual_id, '{}'::jsonb)
  on conflict (individual_id) do nothing;
  select coalesce(profile, '{}'::jsonb) into v_profile
  from public.individual_profiles
  where individual_id = p_upload.individual_id
  for update;

  if p_item.item_type = 'diagnosis' then
    v_name := btrim(regexp_replace(coalesce(
      nullif(private.isp_jtext(p_item.detail -> 'diagnosis'), ''),
      regexp_replace(p_item.title, '^\s*diagnosis\s*:\s*', '', 'i')), '\s+', ' ', 'g'));
    v_code := private.isp_jtext(p_item.detail -> 'icd_code');
    v_entry := case when coalesce(v_code, '') <> '' and position(lower(v_code) in lower(v_name)) = 0
                    then v_name || ' (' || v_code || ')' else v_name end;
    v_entry := left(regexp_replace(v_entry, '\s*;\s*', ', ', 'g'), 300);
    if v_entry = '' then
      raise exception 'Name the diagnosis before adding it.';
    end if;
    v_chart := btrim(coalesce(v_profile ->> 'diagnosis', ''));
    if exists (
      select 1 from regexp_split_to_table(v_chart, '[;\n]') d
      where btrim(d) <> '' and private.plan_diagnosis_key(d) = private.plan_diagnosis_key(v_entry)
    ) then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (p_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', p_upload.individual_id,
        format('%s is already on %s''s chart, so it was not added again. Checked by %s.', v_entry, v_person, v_actor),
        jsonb_build_object('item_id', p_item.id, 'upload_id', p_upload.id));
      return jsonb_build_object('already_on_chart', true);
    end if;
    update public.individual_profiles
    set profile = jsonb_set(v_profile, '{diagnosis}',
          to_jsonb(case when v_chart = '' then v_entry else v_chart || '; ' || v_entry end)),
        updated_at = now()
    where individual_id = p_upload.individual_id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (p_item.agency_id, auth.uid(), 'pcsp.diagnosis_added', 'individual', p_upload.individual_id,
      format('Diagnosis %s added to %s''s chart. From PCSP extraction, accepted by %s on %s.',
        v_entry, v_person, v_actor, v_today),
      jsonb_build_object('item_id', p_item.id, 'upload_id', p_upload.id));
    return jsonb_build_object('chart_entry', v_entry, 'placed_by_name', v_actor, 'placed_on', v_today);
  end if;

  if p_item.item_type <> 'allergy' then
    raise exception 'Only a diagnosis or an allergy is placed this way.';
  end if;

  v_entry := left(btrim(regexp_replace(coalesce(
    nullif(private.isp_jtext(p_item.detail -> 'allergen'), ''),
    split_part(regexp_replace(p_item.title, '^\s*allergy\s*:\s*', '', 'i'), ' — ', 1)), '\s+', ' ', 'g')), 200);
  if v_entry = '' or v_entry ~* '^(none|n/a|nka|nkda|nkfa|no|denies)\M' then
    raise exception 'This is not an allergy. Record "no known allergies" on the chart''s Health section.';
  end if;
  v_severity := private.isp_jtext(p_item.detail -> 'severity');
  v_reaction := coalesce(nullif(private.isp_jtext(p_item.detail -> 'reaction'), ''),
                         private.isp_jtext(p_item.detail -> 'text'), '');
  -- Severity has its own field; other words ("life threatening") stay with the reaction.
  if coalesce(v_severity, '') <> '' and lower(v_severity) not in ('mild', 'moderate', 'severe') then
    v_reaction := btrim(case when v_reaction = '' then v_severity
                             else v_reaction || ' (' || v_severity || ')' end);
  end if;
  v_reaction := left(v_reaction, 300);

  select a into v_existing
  from jsonb_array_elements(case when jsonb_typeof(v_profile -> 'allergies') = 'array'
                                 then v_profile -> 'allergies' else '[]'::jsonb end) a
  where lower(btrim(a ->> 'allergen')) = lower(v_entry)
  order by (a ->> 'status' = 'resolved')
  limit 1;
  if v_existing is not null then
    v_status := case when v_existing ->> 'status' = 'resolved' then 'resolved' else 'active' end;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (p_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', p_upload.individual_id,
      format('Allergy %s is already on %s''s chart (%s), so it was not added again. Checked by %s.',
        v_entry, v_person, v_status, v_actor),
      jsonb_build_object('item_id', p_item.id, 'upload_id', p_upload.id));
    return jsonb_build_object('already_on_chart', true, 'existing_status', v_status);
  end if;

  v_stamp := case when jsonb_typeof(v_profile -> 'allergiesStamp') = 'object'
                   and coalesce(v_profile -> 'allergiesStamp' ->> 'createdAt', '') <> ''
    then (v_profile -> 'allergiesStamp') || jsonb_build_object(
      'updatedBy', auth.uid(), 'updatedByName', v_actor, 'updatedAt', v_now)
    else jsonb_build_object('createdBy', auth.uid(), 'createdByName', v_actor, 'createdAt', v_now,
      'updatedBy', '', 'updatedByName', '', 'updatedAt', '') end;
  update public.individual_profiles
  set profile = v_profile || jsonb_build_object(
        'allergies', (case when jsonb_typeof(v_profile -> 'allergies') = 'array'
                           then v_profile -> 'allergies' else '[]'::jsonb end)
          || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
               'allergen', v_entry, 'reaction', v_reaction, 'status', 'active',
               'severity', case when lower(coalesce(v_severity, '')) in ('mild', 'moderate', 'severe')
                                then lower(v_severity) end))),
        'allergiesStamp', v_stamp),
      updated_at = now()
  where individual_id = p_upload.individual_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_item.agency_id, auth.uid(), 'pcsp.allergy_added', 'individual', p_upload.individual_id,
    format('Allergy %s added to %s''s chart. From PCSP extraction, accepted by %s on %s.',
      v_entry, v_person, v_actor, v_today),
    jsonb_build_object('item_id', p_item.id, 'upload_id', p_upload.id));
  return jsonb_build_object('chart_entry', v_entry, 'chart_reaction', v_reaction,
    'chart_severity', case when lower(coalesce(v_severity, '')) in ('mild', 'moderate', 'severe')
                           then lower(v_severity) else '' end,
    'placed_by_name', v_actor, 'placed_on', v_today);
end;
$$;

create or replace function private.remove_plan_fact(
  p_item public.document_trackable_items,
  p_upload public.document_uploads
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile jsonb;
  v_entry text := p_item.detail ->> 'chart_entry';
  v_at bigint;
  v_actor text;
begin
  select profile into v_profile from public.individual_profiles
  where individual_id = p_upload.individual_id
  for update;

  if p_item.item_type = 'diagnosis' then
    select max(ord) into v_at
    from regexp_split_to_table(coalesce(v_profile ->> 'diagnosis', ''), '[;\n]') with ordinality d(row_text, ord)
    where btrim(row_text) = v_entry;
    if v_at is null then
      raise exception 'This was changed on the chart since it was added. Edit it on the chart.';
    end if;
    update public.individual_profiles
    set profile = jsonb_set(v_profile, '{diagnosis}', to_jsonb(coalesce((
          select string_agg(btrim(row_text), '; ' order by ord)
          from regexp_split_to_table(v_profile ->> 'diagnosis', '[;\n]') with ordinality d(row_text, ord)
          where btrim(row_text) <> '' and ord <> v_at), ''))),
        updated_at = now()
    where individual_id = p_upload.individual_id;
    return;
  end if;

  select max(ord) into v_at
  from jsonb_array_elements(case when jsonb_typeof(v_profile -> 'allergies') = 'array'
                                 then v_profile -> 'allergies' else '[]'::jsonb end) with ordinality a(row_data, ord)
  where row_data ->> 'allergen' = v_entry
    and row_data ->> 'status' = 'active'
    and coalesce(row_data ->> 'reaction', '') = coalesce(p_item.detail ->> 'chart_reaction', '')
    and coalesce(row_data ->> 'severity', '') = coalesce(p_item.detail ->> 'chart_severity', '');
  if v_at is null then
    raise exception 'This was changed on the chart since it was added. Edit it on the chart.';
  end if;
  select coalesce(full_name, '') into v_actor from public.profiles where id = auth.uid();
  update public.individual_profiles
  set profile = v_profile || jsonb_build_object(
        'allergies', coalesce((
          select jsonb_agg(row_data order by ord)
          from jsonb_array_elements(v_profile -> 'allergies') with ordinality a(row_data, ord)
          where ord <> v_at), '[]'::jsonb),
        'allergiesStamp', case when jsonb_typeof(v_profile -> 'allergiesStamp') = 'object'
          then (v_profile -> 'allergiesStamp') || jsonb_build_object(
            'updatedBy', auth.uid(), 'updatedByName', v_actor,
            'updatedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          else null end),
      updated_at = now()
  where individual_id = p_upload.individual_id;
end;
$$;

revoke all on function private.place_plan_fact(public.document_trackable_items, public.document_uploads) from public, anon, authenticated;
revoke all on function private.remove_plan_fact(public.document_trackable_items, public.document_uploads) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Add and undo
-- ----------------------------------------------------------------------------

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
  -- ISP workflow P1: distribution.
  v_task_count integer := 0;
  v_already boolean := false;
  v_existing_id text;
  v_contact_id text;
  v_med_order_id uuid;
  v_name text;
  v_role text;
  v_org text;
  v_phone text;
  v_profile jsonb;
  v_note text;
  v_freq_text text;
  v_times text[];
  -- T697: a diagnosis or allergy on the chart.
  v_fact jsonb;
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
  from public.document_uploads
  where id = v_extraction.upload_id and agency_id = v_item.agency_id;
  -- Same scope as Add, undo and "Put on the chart": a reviewer for one house
  -- writes nothing to a person in another. (No upload in this agency = no person.)
  if not coalesce(private.can_read_individual(v_item.agency_id, v_upload.individual_id), false) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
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

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  v_note := format('From PCSP extraction, accepted by %s on %s.',
    coalesce(nullif(v_actor_name, ''), 'a reviewer'), to_char(v_today, 'YYYY-MM-DD'));

  -- ISP workflow P1 (Stage 3): outcomes, protocols, behavior supports and
  -- RECURRING diet / physician orders distribute into the Individual's DRAFT
  -- ISP Data configuration. Informational orders stay chart orders only.
  if v_upload.document_type = 'pcsp' and private.isp_item_feeds_isp(v_item) then
    v_program_id := private.isp_draft_configuration(v_upload.id);
    v_task_count := private.isp_append_item_tasks(v_program_id, v_item);
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_item.agency_id, auth.uid(), 'pcsp.isp_tasks_added', 'isp_program', v_program_id,
      format('%s ISP data task(s) for %s added to the draft configuration from "%s". %s',
        v_task_count, v_individual.full_name, v_item.title, v_note),
      jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'task_count', v_task_count));
  end if;

  -- ISP workflow P1 (Stage 2b): a provider joins the profile care team,
  -- unless the chart already lists them.
  if v_item.item_type = 'provider' then
    v_name := coalesce(nullif(private.isp_jtext(v_item.detail -> 'name'), ''),
                       btrim(split_part(regexp_replace(v_item.title, '^provider\s*:\s*', '', 'i'), ' — ', 1)));
    v_role := private.isp_jtext(v_item.detail -> 'role');
    v_org := private.isp_jtext(v_item.detail -> 'organization');
    v_phone := private.isp_jtext(v_item.detail -> 'phone');
    insert into public.individual_profiles (agency_id, individual_id, profile)
    values (v_item.agency_id, v_individual.id, '{}'::jsonb)
    on conflict (individual_id) do nothing;
    select profile into v_profile from public.individual_profiles where individual_id = v_individual.id;
    select c ->> 'id' into v_existing_id
    from jsonb_array_elements(coalesce(v_profile -> 'providerContacts', '[]'::jsonb)) c
    where private.provider_match_key(c ->> 'name') = private.provider_match_key(v_name)
      and private.provider_match_key(v_name) <> ''
    limit 1;
    if v_existing_id is not null then
      v_already := true;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', v_individual.id,
        format('%s is already on %s''s care team — not duplicated. Checked by %s.',
          v_name, v_individual.full_name, coalesce(nullif(v_actor_name, ''), 'a reviewer')),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'existing_id', v_existing_id));
    else
      v_contact_id := gen_random_uuid()::text;
      update public.individual_profiles
      set profile = jsonb_set(
            coalesce(profile, '{}'::jsonb), '{providerContacts}',
            coalesce(profile -> 'providerContacts', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'id', v_contact_id,
              'name', left(v_name, 200),
              'role', left(v_role, 200),
              'phone', left(v_phone, 60),
              'email', '',
              'address', '',
              'organization', left(v_org, 200),
              'notes', left(btrim(case when v_org <> '' then 'Organization: ' || v_org || '. ' else '' end || v_note), 1000),
              'source', 'pcsp',
              'sourceItemId', v_item.id::text))),
          updated_at = now()
      where individual_id = v_individual.id;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.provider_added', 'individual', v_individual.id,
        format('%s added to %s''s care team. %s', v_name, v_individual.full_name, v_note),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'contact_id', v_contact_id));
    end if;
  end if;

  -- ISP workflow P1 (Stage 2b): a medication becomes a DRAFT order (never
  -- active) unless the chart already has it as an order or a MAR medication.
  if v_item.item_type = 'medication' then
    v_name := coalesce(nullif(private.isp_jtext(v_item.detail -> 'medication'), ''),
                       btrim(regexp_replace(v_item.title, '^medication\s*:\s*', '', 'i')));
    select mo.id::text into v_existing_id
    from public.medication_orders mo
    where mo.agency_id = v_item.agency_id
      and mo.individual_id = v_individual.id
      and mo.status in ('draft', 'active')
      and private.medications_match(mo.medication_name, v_name)
    limit 1;
    if v_existing_id is null then
      select m.id::text into v_existing_id
      from public.medications m
      where m.agency_id = v_item.agency_id
        and m.individual_id = v_individual.id
        and private.medications_match(m.name, v_name)
      limit 1;
    end if;
    if v_existing_id is not null then
      v_already := true;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.duplicate_skipped', 'individual', v_individual.id,
        format('%s is already on %s''s chart — not duplicated. Checked by %s.',
          v_name, v_individual.full_name, coalesce(nullif(v_actor_name, ''), 'a reviewer')),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'existing_id', v_existing_id));
    else
      v_freq_text := private.isp_jtext(v_item.detail -> 'frequency');
      select coalesce(array_agg(t order by t), '{}'::text[]) into v_times
      from (
        select distinct btrim(x) as t
        from unnest(private.isp_text_list(v_item.detail -> 'times')) x
        where btrim(x) ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      ) s;
      insert into public.medication_orders
        (agency_id, individual_id, medication_name, dose, route, schedule,
         schedule_times, is_prn, start_date, prescriber_name, reason, status,
         created_by, created_by_name, source, source_item_id)
      values
        (v_item.agency_id, v_individual.id, left(v_name, 200),
         left(private.isp_jtext(v_item.detail -> 'dose'), 200),
         left(private.isp_jtext(v_item.detail -> 'route'), 120),
         left(v_freq_text, 200),
         case when v_freq_text ~* '(\mprn\M|as needed)' then '{}'::text[] else v_times end,
         v_freq_text ~* '(\mprn\M|as needed)',
         v_today,
         left(private.isp_jtext(v_item.detail -> 'prescriber'), 200),
         left(private.isp_jtext(v_item.detail -> 'purpose'), 500),
         'draft', auth.uid(), coalesce(v_actor_name, ''), 'pcsp', v_item.id)
      returning id into v_med_order_id;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_item.agency_id, auth.uid(), 'pcsp.medication_draft_created', 'medication_order', v_med_order_id,
        format('Draft medication order for %s created for %s. A nurse or PM completes and activates it. %s',
          v_name, v_individual.full_name, v_note),
        jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'individual_id', v_individual.id));
    end if;
  end if;

  -- T697: a diagnosis or allergy goes on the chart, unless it is there already.
  if v_item.item_type in ('diagnosis', 'allergy') then
    v_fact := private.place_plan_fact(v_item, v_upload);
    v_already := coalesce((v_fact ->> 'already_on_chart')::boolean, false);
  end if;

  update public.document_trackable_items
  set status = 'activated',
      updated_at = now(),
      detail = detail || jsonb_strip_nulls(jsonb_build_object(
        'physician_order_id', v_order.id,
        'isp_program_id', v_program_id,
        'isp_task_count', nullif(v_task_count, 0),
        'provider_contact_id', v_contact_id,
        'medication_order_id', v_med_order_id,
        'already_on_chart', case when v_already then true else null end,
        'existing_record_id', v_existing_id,
        'placed_by_name', case when v_item.item_type in ('provider', 'medication')
                               then coalesce(v_actor_name, '') else null end,
        'placed_on', case when v_item.item_type in ('provider', 'medication')
                          then to_char(v_today, 'YYYY-MM-DD') else null end,
        'delegation_assignment_id', v_assignment.id)) || coalesce(v_fact, '{}'::jsonb)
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
    'isp_program_id', v_program_id,
    'medication_order_id', v_med_order_id,
    'provider_contact_id', v_contact_id,
    'already_on_chart', v_already
  );
end;
$$;

create or replace function public.remove_placed_record(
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
  v_actor_name text;
  v_removed integer := 0;
  v_status text;
  v_row public.document_trackable_items%rowtype;
begin
  select * into v_item from public.document_trackable_items where id = p_item_id;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_item.status <> 'activated' or coalesce((v_item.detail ->> 'already_on_chart')::boolean, false) then
    raise exception 'Nothing was placed from this item.';
  end if;
  if v_item.detail ? 'placement_removed_at' then
    raise exception 'This placement was already removed.';
  end if;
  select u.* into v_upload
  from public.document_uploads u
  join public.document_extractions e on e.upload_id = u.id
  where e.id = v_item.extraction_id;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;

  if v_item.detail ? 'medication_order_id' then
    select status into v_status from public.medication_orders
    where id = (v_item.detail ->> 'medication_order_id')::uuid;
    if v_status is not null and v_status <> 'draft' then
      raise exception 'This order is no longer a draft. Discontinue it through medication orders.';
    end if;
    delete from public.medication_orders
    where id = (v_item.detail ->> 'medication_order_id')::uuid
      and status = 'draft'
      and source_item_id = v_item.id;
    get diagnostics v_removed = row_count;
  end if;

  if v_item.detail ? 'provider_contact_id' then
    update public.individual_profiles
    set profile = jsonb_set(profile, '{providerContacts}', coalesce((
          select jsonb_agg(c)
          from jsonb_array_elements(coalesce(profile -> 'providerContacts', '[]'::jsonb)) c
          where c ->> 'id' is distinct from (v_item.detail ->> 'provider_contact_id')
        ), '[]'::jsonb)),
        updated_at = now()
    where individual_id = v_upload.individual_id;
    v_removed := v_removed + 1;
  end if;

  -- T697: a diagnosis or allergy leaves the chart only while it still reads
  -- as it was added. Once someone has edited it there, it is theirs to change.
  if v_item.detail ? 'chart_entry' then
    perform private.remove_plan_fact(v_item, v_upload);
    v_removed := v_removed + 1;
  end if;

  if exists (
    select 1 from public.isp_program_tasks t
    join public.isp_programs p on p.id = t.program_id
    where t.source_item_id = v_item.id and p.status = 'approved'
      and not exists (select 1 from public.isp_programs d
                      where d.source_upload_id = p.source_upload_id and d.status = 'draft')
  ) then
    raise exception 'These tasks are already published. Edit the configuration to change them.';
  end if;
  delete from public.isp_program_tasks t
  using public.isp_programs p
  where p.id = t.program_id and p.status = 'draft' and t.source_item_id = v_item.id;
  if found then
    v_removed := v_removed + 1;
    perform private.isp_refresh_goal_summary(p.id)
    from public.isp_programs p
    where p.source_upload_id = v_upload.id and p.status = 'draft';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  update public.document_trackable_items
  set detail = detail || jsonb_build_object(
        'placement_removed_at', now(),
        'placement_removed_by', auth.uid(),
        'placement_removed_by_name', coalesce(v_actor_name, '')),
      updated_at = now()
  where id = p_item_id
  returning * into v_row;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_item.agency_id, auth.uid(), 'pcsp.placement_removed', 'individual', v_upload.individual_id,
    format('%s removed what "%s" placed from the PCSP extraction.',
      coalesce(nullif(v_actor_name, ''), 'A reviewer'), v_item.title),
    jsonb_build_object('item_id', v_item.id, 'upload_id', v_upload.id, 'records', v_removed));

  return to_jsonb(v_row);
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Items added before this migration
-- ----------------------------------------------------------------------------

create or replace function public.place_trackable_item_on_chart(p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.document_trackable_items%rowtype;
  v_upload public.document_uploads%rowtype;
begin
  select * into v_item from public.document_trackable_items where id = p_item_id for update;
  if v_item.id is null then
    raise exception 'Trackable item not found.';
  end if;
  if not private.has_permission(v_item.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  select u.* into v_upload
  from public.document_uploads u
  join public.document_extractions e on e.upload_id = u.id
  where e.id = v_item.extraction_id;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if v_upload.status = 'rejected' then
    raise exception 'This upload was rejected. Nothing from it can be added.';
  end if;
  if v_item.item_type not in ('diagnosis', 'allergy') or v_item.status <> 'activated'
     or v_item.detail ? 'chart_entry' or v_item.detail ? 'placement_removed_at'
     or coalesce((v_item.detail ->> 'already_on_chart')::boolean, false) then
    raise exception 'There is nothing left to put on the chart from this item.';
  end if;

  update public.document_trackable_items
  set detail = detail || private.place_plan_fact(v_item, v_upload), updated_at = now()
  where id = p_item_id
  returning * into v_item;
  return to_jsonb(v_item);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Plan dates on the cover page
-- ----------------------------------------------------------------------------

-- A full calendar date, or null. "2026-02-31", "today" and "12/01/2026" are null.
create or replace function private.plan_iso_day(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_day text := left(btrim(coalesce(p_value, '')), 10);
begin
  if v_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return null;
  end if;
  perform make_date(left(v_day, 4)::int, substr(v_day, 6, 2)::int, right(v_day, 2)::int);
  return v_day;
exception when others then
  return null;
end;
$$;
revoke all on function private.plan_iso_day(text) from public, anon, authenticated;

create or replace function public.place_plan_dates(p_upload_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upload public.document_uploads%rowtype;
  v_plan jsonb;
  v_profile jsonb;
  v_start text;
  v_end text;
  v_patch jsonb := '{}'::jsonb;
  v_actor text;
  v_person text;
begin
  select * into v_upload from public.document_uploads where id = p_upload_id;
  if v_upload.id is null then
    raise exception 'Upload not found.';
  end if;
  if not private.has_permission(v_upload.agency_id, 'documents.review') then
    raise exception 'You do not have permission to do that.';
  end if;
  if not private.can_read_individual(v_upload.agency_id, v_upload.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if v_upload.document_type <> 'pcsp' or v_upload.status not in ('approved', 'activated') then
    raise exception 'Approve the PCSP before using its dates.';
  end if;
  select extracted_data -> 'plan' into v_plan from public.document_extractions where upload_id = v_upload.id;
  v_start := private.plan_iso_day(v_plan ->> 'effective_date');
  v_end := private.plan_iso_day(v_plan ->> 'expiry_date');

  insert into public.individual_profiles (agency_id, individual_id, profile)
  values (v_upload.agency_id, v_upload.individual_id, '{}'::jsonb)
  on conflict (individual_id) do nothing;
  select coalesce(profile, '{}'::jsonb) into v_profile from public.individual_profiles
  where individual_id = v_upload.individual_id
  for update;
  if v_start is not null and btrim(coalesce(v_profile ->> 'implementationStart', '')) = '' then
    v_patch := v_patch || jsonb_build_object('implementationStart', v_start);
  end if;
  if v_end is not null and btrim(coalesce(v_profile ->> 'implementationEnd', '')) = '' then
    v_patch := v_patch || jsonb_build_object('implementationEnd', v_end);
  end if;
  -- The cover page must read as a real range afterwards. If it would not, or
  -- the date already there cannot be compared, nothing is filled: a person checks.
  v_start := btrim(coalesce((v_profile || v_patch) ->> 'implementationStart', ''));
  v_end := btrim(coalesce((v_profile || v_patch) ->> 'implementationEnd', ''));
  if v_start <> '' and v_end <> ''
     and not coalesce(private.plan_iso_day(v_start) <= private.plan_iso_day(v_end), false) then
    return '{}'::jsonb;
  end if;
  if v_patch <> '{}'::jsonb then
    update public.individual_profiles
    set profile = v_profile || v_patch, updated_at = now()
    where individual_id = v_upload.individual_id;
    select full_name into v_actor from public.profiles where id = auth.uid();
    select full_name into v_person from public.individuals where id = v_upload.individual_id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_upload.agency_id, auth.uid(), 'pcsp.plan_dates_added', 'individual', v_upload.individual_id,
      format('Plan dates from the PCSP added to %s''s cover page by %s.', v_person,
        coalesce(nullif(v_actor, ''), 'a reviewer')),
      jsonb_build_object('upload_id', v_upload.id, 'dates', v_patch));
  end if;
  return v_patch;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. T699: house staff belong on the signature sheet
-- ----------------------------------------------------------------------------

-- Internal: the caller checks the permission and the Individual's scope first.
-- A closed sheet is a signed record, so this never adds to one.
create or replace function private.fill_packet_roster(p_packet_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  pkt public.acknowledgment_packets%rowtype;
  person public.individuals%rowtype;
  v_added integer;
  v_managers integer;
begin
  select * into pkt
  from public.acknowledgment_packets
  where id = p_packet_id
  for update;
  if not found or pkt.status <> 'open' then
    return 0;
  end if;
  select * into person from public.individuals where id = pkt.individual_id;

  insert into public.acknowledgment_rows (
    agency_id, packet_id, user_id, staff_name
  )
  select
    pkt.agency_id,
    pkt.id,
    a.user_id,
    p.full_name
  from public.staff_assignments a
  join public.profiles p on p.id = a.user_id
  where a.agency_id = pkt.agency_id
    and p.active
    and (a.individual_id = pkt.individual_id
         or (a.individual_id is null and a.site_id = person.site_id))
    and a.starts_on <= (now() at time zone 'America/Chicago')::date
    and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
  on conflict (packet_id, user_id) do nothing;
  get diagnostics v_added = row_count;

  insert into public.acknowledgment_rows (
    agency_id, packet_id, user_id, staff_name
  )
  select
    pkt.agency_id,
    pkt.id,
    m.user_id,
    p.full_name
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  where m.agency_id = pkt.agency_id
    and p.active
    and coalesce(m.role_key, m.role::text) in (
      'house_manager',
      'degreed_professional_manager',
      'program_manager'
    )
    and (m.site_id is null or m.site_id = person.site_id)
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  on conflict (packet_id, user_id) do nothing;
  get diagnostics v_managers = row_count;
  return v_added + v_managers;
end;
$$;

revoke all on function private.fill_packet_roster(uuid) from public, anon, authenticated;

create or replace function public.sync_packet_roster(p_packet_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  pkt public.acknowledgment_packets%rowtype;
  v_added integer;
begin
  -- Locked, so the sheet cannot close between this check and the insert.
  select * into pkt from public.acknowledgment_packets where id = p_packet_id for update;
  if not found then
    raise exception 'Acknowledgment packet not found.';
  end if;
  if not private.has_permission(pkt.agency_id, 'acknowledgments.manage') then
    raise exception 'You do not have permission to do that.';
  end if;
  if not private.can_read_individual(pkt.agency_id, pkt.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;
  if pkt.status <> 'open' then
    raise exception 'This acknowledgment sheet is locked.';
  end if;
  v_added := private.fill_packet_roster(pkt.id);
  if v_added > 0 then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (pkt.agency_id, auth.uid(), 'acknowledgment.roster_updated', 'acknowledgment_packet', pkt.id,
      format('%s staff added to the acknowledgment sheet for %s.', v_added, pkt.what_acknowledging),
      jsonb_build_object('added', v_added));
  end if;
end;
$$;
revoke all on function public.sync_packet_roster(uuid) from public, anon;
grant execute on function public.sync_packet_roster(uuid) to authenticated;

-- Making a document current builds its sheet through the internal step. Nurses
-- approve documents but do not manage signature sheets, so calling the RPC
-- above would refuse them. Body otherwise unchanged from 20260911233000, plus
-- the Individual's scope check the document list already applies.
create or replace function public.activate_document_version(p_version_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.document_versions%rowtype;
  d public.documents%rowtype;
  pkt public.acknowledgment_packets%rowtype;
  next_label text;
begin
  select * into v from public.document_versions where id = p_version_id;
  if not found then
    raise exception 'Document version not found.';
  end if;
  if not private.can_approve(v.agency_id) then
    raise exception 'You do not have permission to do that.';
  end if;
  select * into d from public.documents where id = v.document_id;
  if not private.can_read_individual(d.agency_id, d.individual_id) then
    raise exception 'Individual not found or outside your assigned access.';
  end if;

  update public.document_versions
    set status = 'archived'
    where document_id = v.document_id
      and status = 'active'
      and id <> v.id;

  next_label := regexp_replace(v.version_label, ' draft$', '');
  update public.document_versions
    set status = 'active',
        version_label = next_label
    where id = v.id;

  update public.acknowledgment_packets
    set status = 'archived'
    where individual_id = d.individual_id
      and status = 'open'
      and document_version_id <> v.id;

  select * into pkt
  from public.acknowledgment_packets
  where document_version_id = v.id;

  if not found then
    insert into public.acknowledgment_packets (
      agency_id, individual_id, document_version_id,
      what_acknowledging, starts_on, ends_on, status
    )
    values (
      v.agency_id,
      d.individual_id,
      v.id,
      d.title || ' · ' || next_label,
      v.effective_on,
      v.expires_on,
      'open'
    )
    returning * into pkt;
  end if;

  perform private.fill_packet_roster(pkt.id);

  insert into public.audit_events (
    agency_id, actor_id, action, target_type, target_id, detail
  )
  values (
    v.agency_id,
    auth.uid(),
    'document.activated',
    'document_version',
    v.id,
    d.title || ' · ' || next_label || ' activated. Earlier versions retained.'
  );
end;
$$;
revoke all on function public.activate_document_version(uuid) from public, anon;
grant execute on function public.activate_document_version(uuid) to authenticated;

revoke all on function public.place_trackable_item_on_chart(uuid) from public, anon;
revoke all on function public.place_plan_dates(uuid) from public, anon;
grant execute on function public.place_trackable_item_on_chart(uuid) to authenticated;
grant execute on function public.place_plan_dates(uuid) to authenticated;

commit;
