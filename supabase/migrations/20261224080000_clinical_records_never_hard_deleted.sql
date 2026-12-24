-- Clinical, incident, time and plan records are corrected, voided or
-- discontinued. They are never erased.
--
-- Before this, signed-in roles held DELETE on these tables and a permissive
-- policy let it through. A DSP could erase PRN dose logs, drill records and
-- home safety reports. A manager or nurse could erase a medication, and the
-- foreign keys then erased every dose mark, exception and PRN log under it,
-- although med_dose_marks itself has refused DELETE since 20260925120000.
--
-- No screen in the app deletes from any of these tables, so this closes the
-- direct API route only. Unchanged:
--   * SECURITY DEFINER functions and foreign-key cascades, which run as the
--     table owner (for example discard_isp_configuration_draft)
--   * service_role maintenance
--   * menu_entries and behavior_entries, whose removal is an existing,
--     tested manager action
--
-- Idempotent. To roll back, grant delete on the table again.
do $$
declare
  t text;
begin
  foreach t in array array[
    -- medication administration record
    'medications', 'prn_dose_logs', 'med_dose_exceptions',
    'medication_deliveries', 'med_inventory',
    -- notes and plans
    'shift_notes', 'isp_programs', 'isp_notes', 'isp_note_amendments',
    'isp_monthly_reports', 'isp_monthly_signatures',
    -- health and safety
    'appointments', 'clinical_renewals', 'emergency_drills',
    'equipment_month_logs', 'home_safety_reports', 'hm_weekly_checklists',
    'site_reviews', 'qa_audits', 'qa_audit_items', 'corrective_actions',
    -- documents and signatures
    'documents', 'document_versions', 'hr_documents', 'obligations',
    'obligation_signatures', 'acknowledgment_packets', 'training_requirements',
    -- payroll source record
    'hr_punches',
    -- parents whose deletion cascades into all of the above
    'individuals', 'individual_profiles', 'sites', 'programs'
  ] loop
    -- isp_notes, isp_note_amendments and isp_monthly_* exist on the hosted
    -- project but no migration creates them, so a fresh database has none.
    continue when to_regclass('public.' || quote_ident(t)) is null;
    -- TRUNCATE skips row level security, so it goes with DELETE.
    execute format('revoke delete, truncate on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
