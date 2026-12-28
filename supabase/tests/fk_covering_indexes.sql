begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

-- Foreign keys on busy tables must have an index the planner can use.
-- PostgreSQL indexes the parent side of a foreign key, never the child side.
--
-- Listed: keys to an agency, person, home, staff member or parent record on
-- tables that grow with daily work. Not listed: "who did it" stamps
-- (created_by, voided_by ...), small settings tables, and history rows that
-- are only read through their parent. Those would cost every write and
-- serve no read.
--
-- key_column is the foreign key's own column; the agency_id half of a
-- two-column key is implied.
create temp table busy_fk (table_name text, key_column text, primary key (table_name, key_column)) on commit drop;
insert into busy_fk values
  -- agency
  ('public.consent_packets', 'agency_id'),
  ('public.consent_revocations', 'agency_id'),
  ('public.rights_packets', 'agency_id'),
  ('public.shift_notes', 'agency_id'),
  ('public.menu_entries', 'agency_id'),
  ('public.lateness_writeups', 'agency_id'),
  ('public.hr_documents', 'agency_id'),
  ('public.hr_pay_periods', 'agency_id'),
  ('public.individual_delegation_assignments', 'agency_id'),
  ('public.individual_health_screenings', 'agency_id'),
  ('public.delegation_acknowledgments', 'agency_id'),
  ('public.site_delegation_activations', 'agency_id'),
  ('private.candidate_intake_links', 'agency_id'),
  -- person
  ('public.consent_packets', 'individual_id'),
  ('public.consent_revocations', 'individual_id'),
  ('public.rights_packets', 'individual_id'),
  ('public.requirement_definitions', 'individual_id'),
  ('public.individual_delegation_assignments', 'individual_id'),
  ('public.individual_health_screenings', 'individual_id'),
  ('public.message_threads', 'individual_id'),
  ('public.house_card_entries', 'individual_id'),
  ('public.hr_punches', 'individual_id'),
  ('public.hr_staffing_patterns', 'individual_id'),
  -- home
  ('public.hr_shifts', 'site_id'),
  ('public.hr_punches', 'site_id'),
  ('public.hr_time_off_requests', 'site_id'),
  ('public.hr_missed_punch_reports', 'site_id'),
  ('public.hr_time_exception_acks', 'site_id'),
  ('public.memberships', 'site_id'),
  ('public.staff_assignments', 'site_id'),
  ('public.requirement_definitions', 'site_id'),
  ('public.document_uploads', 'site_id'),
  ('public.isp_programs', 'site_id'),
  ('public.life_events', 'site_id'),
  ('public.lateness_events', 'site_id'),
  ('public.menu_entries', 'site_id'),
  ('public.personal_spending_entries', 'site_id'),
  ('public.individual_delegation_assignments', 'site_id'),
  ('public.delegation_acknowledgments', 'site_id'),
  ('public.site_delegation_activations', 'site_id'),
  ('public.training_sessions', 'site_id'),
  ('public.training_sheet_records', 'site_id'),
  ('public.training_sheet_returns', 'site_id'),
  -- staff member the row is about
  ('public.shift_notes', 'staff_user_id'),
  ('public.staff_certificates', 'user_id'),
  ('public.lateness_writeups', 'user_id'),
  ('public.hr_document_acks', 'staff_id'),
  ('public.notification_reads', 'user_id'),
  ('public.hr_shift_swaps', 'requester_id'),
  ('public.hr_shift_swaps', 'target_staff_id'),
  ('public.delegation_acknowledgments', 'staff_id'),
  ('public.isp_program_acknowledgements', 'staff_user_id'),
  ('public.recognition_winners', 'winner_id'),
  -- parent record
  ('public.shift_notes', 'program_id'),
  ('public.shift_note_task_scores', 'task_id'),
  ('public.medication_orders', 'medication_id'),
  ('public.medication_orders', 'source_item_id'),
  ('public.medications', 'source_order_id'),
  ('public.individual_physician_orders', 'source_item_id'),
  ('public.individual_physician_orders', 'adaptive_equipment_id'),
  ('public.clinical_renewals', 'file_id'),
  ('public.appointments', 'consultation_file_id'),
  ('public.physician_order_requests', 'signed_file_id'),
  ('public.requirement_definitions', 'document_version_id'),
  ('public.obligations', 'document_version_id'),
  ('public.training_checklists', 'document_version_id'),
  ('public.consent_packet_audit', 'packet_id'),
  ('public.individual_consents', 'packet_id'),
  ('public.individual_delegation_assignments', 'activation_id'),
  ('public.corrective_actions', 'qa_audit_id'),
  ('public.house_card_entries', 'replaces_entry_id'),
  ('public.personal_spending_entries', 'replaces_entry_id'),
  ('public.hr_punches', 'shift_id'),
  ('public.hr_shift_swaps', 'requested_shift_id'),
  ('public.hr_open_shift_responses', 'shift_id'),
  ('public.hr_accrual_ledger', 'pay_period_id'),
  ('public.lateness_events', 'writeup_id');

-- Real foreign keys, each reduced to its own column.
create temp view fk_key as
select n.nspname || '.' || c.relname as table_name, con.conrelid,
       a.attname::text as key_column
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
where con.contype = 'f' and n.nspname in ('public', 'private')
  and (a.attname <> 'agency_id' or cardinality(con.conkey) = 1);

-- Leading columns of every whole-table, valid B-tree index. Partial indexes
-- are left out: they only serve queries that repeat their condition.
create temp view usable_index as
select i.indrelid,
       pg_get_indexdef(i.indexrelid, 1, true) as first_column,
       case when i.indnkeyatts > 1 then pg_get_indexdef(i.indexrelid, 2, true) end as second_column
from pg_index i
join pg_class ic on ic.oid = i.indexrelid
join pg_am am on am.oid = ic.relam
where i.indisvalid and i.indpred is null and am.amname = 'btree';

create temp view uncovered_fk as
select distinct f.table_name, f.key_column
from fk_key f
where not exists (
  select 1 from usable_index u
  where u.indrelid = f.conrelid
    and (u.first_column = f.key_column
      or (u.first_column = 'agency_id' and u.second_column = f.key_column)));

select is(
  (select coalesce(string_agg(b.table_name || '.' || b.key_column, ', ' order by b.table_name, b.key_column), '')
   from busy_fk b
   where not exists (select 1 from fk_key f where f.table_name = b.table_name and f.key_column = b.key_column)),
  '',
  'Every listed column is still a real foreign key');

select is(
  (select coalesce(string_agg(b.table_name || '.' || b.key_column, ', ' order by b.table_name, b.key_column), '')
   from busy_fk b join uncovered_fk u using (table_name, key_column)),
  '',
  'Every listed foreign key leads a usable index, alone or right after agency_id');

-- Guards the check itself: a key left out on purpose must still read as
-- uncovered, or the assertion above could pass for the wrong reason.
create temp table fk_probe (
  id uuid primary key,
  agency_id uuid references pg_temp.fk_probe (id),
  site_id uuid references pg_temp.fk_probe (id)
) on commit drop;
create index on fk_probe (agency_id) where site_id is not null;
create index on fk_probe (id, site_id);
select is(
  (select count(*)::int from usable_index u
   where u.indrelid = 'pg_temp.fk_probe'::regclass
     and (u.first_column in ('agency_id', 'site_id'))),
  0,
  'Partial indexes and trailing columns do not count as coverage');

select * from finish();
rollback;
