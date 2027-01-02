-- Auditors read staff training records (read only).
--
-- Auditors read everything, read only, except Internal Messaging and Time Off
-- (canReadAsAuditor in src/data/permissions.ts). The app has opened the
-- training roster and staff training profiles to them since 2026-11-02, and
-- 20261117090000 opened the signature events behind a training sheet. The
-- SELECT policies on the records themselves still follow 20260913191500, which
-- left auditors out because "the app never serves them training data". Row
-- security filters without an error, so an auditor saw staff as having no
-- in-home checklist, sign-offs, sessions, waivers or courses.
--
-- One policy per table behind a staff training profile, added beside the
-- existing ones, which are unchanged. private.reads_as_auditor
-- (20270102180000) needs a current membership in that agency, the auditor role
-- AND its audit.read key; audit.read alone opens nothing here.
--
-- Not opened, because the app does not show them to auditors either: draft
-- courses, draft delegation training material and the delegation sign-off
-- roster. No write policy changes.
--
-- Idempotent. Needs 20270102180000 first.

begin;

drop policy if exists training_requirements_select_auditor on public.training_requirements;
create policy training_requirements_select_auditor on public.training_requirements
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_signoffs_select_auditor on public.training_signoffs;
create policy training_signoffs_select_auditor on public.training_signoffs
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_countersignatures_select_auditor on public.training_countersignatures;
create policy training_countersignatures_select_auditor on public.training_countersignatures
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_sessions_select_auditor on public.training_sessions;
create policy training_sessions_select_auditor on public.training_sessions
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_sheet_returns_select_auditor on public.training_sheet_returns;
create policy training_sheet_returns_select_auditor on public.training_sheet_returns
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_sheet_records_select_auditor on public.training_sheet_records;
create policy training_sheet_records_select_auditor on public.training_sheet_records
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_hours_waivers_select_auditor on public.training_hours_waivers;
create policy training_hours_waivers_select_auditor on public.training_hours_waivers
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_course_assignments_select_auditor on public.training_course_assignments;
create policy training_course_assignments_select_auditor on public.training_course_assignments
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists training_course_completions_select_auditor on public.training_course_completions;
create policy training_course_completions_select_auditor on public.training_course_completions
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

commit;
