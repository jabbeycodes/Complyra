-- ============================================================================
-- BINDER-CONTACT-AUDIT (2026-12-07): binder emergency-contact changes are
-- audited (PR #411 retest, step 5 gap).
--
-- #411 (20261207090000) audited binder DOCUMENT events and added an address
-- to the staff emergency contact, but writes to public.hr_emergency_contacts
-- left no audit trail: a contact could be added, edited (including the new
-- address) or removed with no actor, timestamp, or old → new values in the
-- Activity log.
--
-- Following 20261207090000's binder document trigger (itself 20261206180000's
-- pattern: security-definer trigger function, revoke from public, trigger
-- dropped before it is created), an after insert / update / delete trigger on
-- hr_emergency_contacts writes one audit event per change:
--
--   binder.emergency_contact_added    a contact is saved for the first time
--                                     (binder form, or copied from intake at
--                                     employee activation)
--   binder.emergency_contact_updated  any of name, relationship, phone,
--                                     alternate phone, address changed; the
--                                     detail and metadata carry old → new for
--                                     each changed field only
--   binder.emergency_contact_removed  the contact row is deleted directly
--
-- A save that changes none of those fields writes nothing (the same rule the
-- binder document trigger follows: no entry without a change). Blank and
-- missing values compare equal, so a form that turns '' into null is not a
-- change. A delete that cascades from the agency or the staff profile being
-- deleted writes nothing (the subject is gone, and writing an entry there
-- would block the parent delete on audit_events' foreign keys).
--
-- Idempotent: functions "create or replace", trigger dropped before it is
-- created. No schema change.
-- ============================================================================

create or replace function private.emergency_contact_line(
  p_name text, p_relationship text, p_phone text, p_alternate_phone text, p_address text
)
returns text
language sql
immutable
set search_path = public
as $$
  -- Mirrors src/data/newHireBinder.ts emergencyContactLine():
  -- Name (Relationship) · phone · alternate phone · address.
  select concat_ws(' · ',
    coalesce(nullif(btrim(p_name), ''), 'Unnamed contact')
      || coalesce(' (' || nullif(btrim(p_relationship), '') || ')', ''),
    nullif(btrim(p_phone), ''),
    nullif(btrim(p_alternate_phone), ''),
    nullif(btrim(p_address), ''))
$$;

revoke all on function private.emergency_contact_line(text, text, text, text, text) from public;

create or replace function private.audit_emergency_contact()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor uuid;
  actor_name text;
  staff_name text;
  v_agency uuid;
  v_staff uuid;
  v_id uuid;
  field record;
  old_value text;
  new_value text;
  changes jsonb := '{}'::jsonb;
  parts text[] := '{}';
  changed text[] := '{}';
  meta jsonb;
begin
  if tg_op = 'DELETE' then
    v_agency := old.agency_id;
    v_staff := old.staff_id;
    v_id := old.id;
    -- Cascade from the agency or the staff profile being deleted: nothing
    -- to attribute the entry to, and inserting would block the parent delete.
    if not exists (select 1 from public.agencies where id = v_agency)
       or not exists (select 1 from public.profiles where id = v_staff) then
      return null;
    end if;
    select id into v_actor from public.profiles where id = v_uid;
  else
    v_agency := new.agency_id;
    v_staff := new.staff_id;
    v_id := new.id;
    v_actor := coalesce(v_uid, new.updated_by);
  end if;

  select full_name into staff_name from public.profiles where id = v_staff;
  select full_name into actor_name from public.profiles where id = v_actor;

  if tg_op = 'INSERT' then
    meta := jsonb_build_object('staff_id', new.staff_id, 'contact_name', new.contact_name,
      'relationship', new.relationship, 'phone', new.phone,
      'alternate_phone', new.alternate_phone, 'address', new.address);
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency, v_actor, 'binder.emergency_contact_added', 'hr_emergency_contact', v_id,
      format('%s added the emergency contact in %s''s binder: %s.',
        coalesce(actor_name, 'A staff member'), coalesce(staff_name, 'a staff member'),
        private.emergency_contact_line(new.contact_name, new.relationship, new.phone,
          new.alternate_phone, new.address)),
      meta);
    return null;
  end if;

  if tg_op = 'DELETE' then
    meta := jsonb_build_object('staff_id', old.staff_id, 'contact_name', old.contact_name,
      'relationship', old.relationship, 'phone', old.phone,
      'alternate_phone', old.alternate_phone, 'address', old.address);
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency, v_actor, 'binder.emergency_contact_removed', 'hr_emergency_contact', v_id,
      format('%s removed the emergency contact from %s''s binder (was %s).',
        coalesce(actor_name, 'A staff member'), coalesce(staff_name, 'a staff member'),
        private.emergency_contact_line(old.contact_name, old.relationship, old.phone,
          old.alternate_phone, old.address)),
      meta);
    return null;
  end if;

  -- UPDATE: one entry naming every changed field with its old and new value.
  for field in
    select * from (values
      (1, 'contact_name', 'name', old.contact_name, new.contact_name),
      (2, 'relationship', 'relationship', old.relationship, new.relationship),
      (3, 'phone', 'phone', old.phone, new.phone),
      (4, 'alternate_phone', 'alternate phone', old.alternate_phone, new.alternate_phone),
      (5, 'address', 'address', old.address, new.address)
    ) as f(ord, col, label, before_value, after_value)
    order by ord
  loop
    old_value := nullif(btrim(field.before_value), '');
    new_value := nullif(btrim(field.after_value), '');
    if old_value is distinct from new_value then
      changes := changes || jsonb_build_object(field.col,
        jsonb_build_object('from', old_value, 'to', new_value));
      changed := changed || field.col::text;
      parts := parts || format('%s from %s to %s', field.label,
        coalesce('"' || old_value || '"', 'not set'),
        coalesce('"' || new_value || '"', 'not set'));
    end if;
  end loop;

  if cardinality(parts) = 0 then
    return null;
  end if;

  meta := jsonb_build_object('staff_id', new.staff_id, 'contact_name', new.contact_name,
    'relationship', new.relationship,
    'changed_fields', to_jsonb(changed),
    'changes', changes);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency, v_actor, 'binder.emergency_contact_updated', 'hr_emergency_contact', v_id,
    format('%s changed the emergency contact in %s''s binder: %s.',
      coalesce(actor_name, 'A staff member'), coalesce(staff_name, 'a staff member'),
      array_to_string(parts, '; ')),
    meta);
  return null;
end;
$$;

revoke all on function private.audit_emergency_contact() from public;

drop trigger if exists hr_emergency_contacts_audit on public.hr_emergency_contacts;
create trigger hr_emergency_contacts_audit after insert or update or delete on public.hr_emergency_contacts
for each row execute function private.audit_emergency_contact();
