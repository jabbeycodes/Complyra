-- Indexes for foreign keys on busy tables.
--
-- PostgreSQL indexes the parent side of a foreign key but not the child side,
-- so "this home's shifts" or "this person's consent packets" reads the whole
-- table. That is fine today and gets slower with every row.
--
-- Rules used here:
--   * agency_id first when the app asks for "this agency's X", so one index
--     serves the agency key and the person, home or staff key together.
--   * The key alone when it is looked up by itself (a parent record).
--   * Nothing where an existing index already leads with the key.
--   * No index for "who did it" stamps, small settings tables, or history
--     rows only read through their parent. See the note in
--     supabase/tests/fk_covering_indexes.sql.
--   * hr_pay_periods (agency_id, starts_on) is left to PR #378.
--
-- Safe to run twice. Each build blocks writes to its table only while it
-- runs, which is milliseconds at current sizes, so CONCURRENTLY (which cannot
-- run inside a migration transaction) is not needed.

-- Consents and rights
create index if not exists consent_packets_agency_individual_idx on public.consent_packets (agency_id, individual_id);
create index if not exists consent_revocations_agency_individual_idx on public.consent_revocations (agency_id, individual_id);
create index if not exists consent_packet_audit_packet_idx on public.consent_packet_audit (packet_id);
create index if not exists individual_consents_packet_idx on public.individual_consents (packet_id);
create index if not exists rights_packets_agency_individual_idx on public.rights_packets (agency_id, individual_id);

-- Shift notes and plans
create index if not exists shift_notes_agency_staff_idx on public.shift_notes (agency_id, staff_user_id);
create index if not exists shift_notes_program_idx on public.shift_notes (program_id);
create index if not exists shift_note_task_scores_task_idx on public.shift_note_task_scores (task_id);
create index if not exists isp_programs_agency_site_idx on public.isp_programs (agency_id, site_id);
create index if not exists isp_program_acknowledgements_staff_idx on public.isp_program_acknowledgements (staff_user_id);

-- Medications, orders and health
create index if not exists medication_orders_medication_idx on public.medication_orders (medication_id);
create index if not exists medication_orders_source_item_idx on public.medication_orders (source_item_id);
create index if not exists medications_source_order_idx on public.medications (source_order_id);
create index if not exists individual_physician_orders_source_item_idx on public.individual_physician_orders (source_item_id);
create index if not exists individual_physician_orders_equipment_idx on public.individual_physician_orders (adaptive_equipment_id);
create index if not exists physician_order_requests_signed_file_idx on public.physician_order_requests (signed_file_id);
create index if not exists appointments_consultation_file_idx on public.appointments (consultation_file_id);
create index if not exists clinical_renewals_file_idx on public.clinical_renewals (file_id);
create index if not exists individual_health_screenings_agency_individual_idx on public.individual_health_screenings (agency_id, individual_id);

-- Nurse delegation
create index if not exists individual_delegation_assignments_agency_individual_idx on public.individual_delegation_assignments (agency_id, individual_id);
create index if not exists individual_delegation_assignments_agency_site_idx on public.individual_delegation_assignments (agency_id, site_id);
create index if not exists individual_delegation_assignments_activation_idx on public.individual_delegation_assignments (activation_id);
create index if not exists delegation_acknowledgments_agency_site_idx on public.delegation_acknowledgments (agency_id, site_id);
create index if not exists delegation_acknowledgments_staff_idx on public.delegation_acknowledgments (staff_id);
create index if not exists site_delegation_activations_agency_site_idx on public.site_delegation_activations (agency_id, site_id);

-- Documents and requirements
create index if not exists requirement_definitions_agency_individual_idx on public.requirement_definitions (agency_id, individual_id);
create index if not exists requirement_definitions_agency_site_idx on public.requirement_definitions (agency_id, site_id);
create index if not exists requirement_definitions_document_version_idx on public.requirement_definitions (document_version_id);
create index if not exists obligations_document_version_idx on public.obligations (document_version_id);
create index if not exists training_checklists_document_version_idx on public.training_checklists (document_version_id);
create index if not exists document_uploads_agency_site_idx on public.document_uploads (agency_id, site_id);

-- Schedule, time clock and payroll
create index if not exists hr_shifts_agency_site_starts_idx on public.hr_shifts (agency_id, site_id, starts_at);
create index if not exists hr_punches_agency_site_punched_idx on public.hr_punches (agency_id, site_id, punched_at);
create index if not exists hr_punches_shift_idx on public.hr_punches (shift_id);
create index if not exists hr_punches_individual_idx on public.hr_punches (individual_id);
create index if not exists hr_staffing_patterns_individual_idx on public.hr_staffing_patterns (individual_id);
create index if not exists hr_open_shift_responses_created_shift_idx on public.hr_open_shift_responses (shift_id);
create index if not exists hr_shift_swaps_requester_idx on public.hr_shift_swaps (requester_id);
create index if not exists hr_shift_swaps_target_staff_idx on public.hr_shift_swaps (target_staff_id);
create index if not exists hr_shift_swaps_requested_shift_idx on public.hr_shift_swaps (requested_shift_id);
create index if not exists hr_time_off_requests_agency_site_idx on public.hr_time_off_requests (agency_id, site_id);
create index if not exists hr_missed_punch_reports_agency_site_idx on public.hr_missed_punch_reports (agency_id, site_id);
create index if not exists hr_time_exception_acks_agency_site_idx on public.hr_time_exception_acks (agency_id, site_id);
create index if not exists hr_accrual_ledger_pay_period_idx on public.hr_accrual_ledger (pay_period_id);

-- Staff records and training
create index if not exists memberships_agency_site_idx on public.memberships (agency_id, site_id);
create index if not exists staff_assignments_agency_site_idx on public.staff_assignments (agency_id, site_id);
create index if not exists staff_certificates_agency_user_idx on public.staff_certificates (agency_id, user_id);
create index if not exists hr_documents_agency_idx on public.hr_documents (agency_id);
create index if not exists hr_document_acks_staff_idx on public.hr_document_acks (staff_id);
create index if not exists training_sessions_agency_site_idx on public.training_sessions (agency_id, site_id);
create index if not exists training_sheet_records_agency_site_idx on public.training_sheet_records (agency_id, site_id);
create index if not exists training_sheet_returns_agency_site_idx on public.training_sheet_returns (agency_id, site_id);
create index if not exists lateness_events_agency_site_idx on public.lateness_events (agency_id, site_id);
create index if not exists lateness_events_writeup_idx on public.lateness_events (writeup_id);
create index if not exists lateness_writeups_agency_user_idx on public.lateness_writeups (agency_id, user_id);
create index if not exists recognition_winners_winner_idx on public.recognition_winners (winner_id);
create index if not exists candidate_intake_links_agency_idx on private.candidate_intake_links (agency_id);

-- Daily home records
create index if not exists menu_entries_agency_site_idx on public.menu_entries (agency_id, site_id);
create index if not exists personal_spending_entries_agency_site_idx on public.personal_spending_entries (agency_id, site_id);
create index if not exists personal_spending_entries_replaces_idx on public.personal_spending_entries (replaces_entry_id);
create index if not exists house_card_entries_individual_idx on public.house_card_entries (individual_id);
create index if not exists house_card_entries_replaces_idx on public.house_card_entries (replaces_entry_id);
create index if not exists life_events_agency_site_idx on public.life_events (agency_id, site_id);
create index if not exists corrective_actions_qa_audit_idx on public.corrective_actions (qa_audit_id);

-- Messages and notices
create index if not exists message_threads_agency_individual_idx on public.message_threads (agency_id, individual_id);
create index if not exists notification_reads_user_idx on public.notification_reads (user_id);
