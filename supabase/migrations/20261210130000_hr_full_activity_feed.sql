-- D50 (founder decision, 2026-12-10): the HR role reads the FULL agency
-- Activity feed — the same audit_events rows an administrator reads —
-- consistent with D42 (HR keeps Admin-grade access).
--
-- Before: HR read only the workforce slice (audit_select_workforce:
-- private.is_workforce_audit_action(action) + can_read_activity_log).
--
-- This adds ONE permissive select policy for the HR role only. It reuses the
-- existing capability (activity.read, through private.can_read_activity_log)
-- and the existing role check (private.role_key_in, the same check
-- password_reset_history uses for administrator/hr), so no new permission
-- key and no seed refresh are needed:
--   * HR whose role holds activity.read (the canonical default) -> full feed;
--   * HR whose agency turned activity.read off -> unchanged (own rows only);
--   * a non-HR person granted activity.read -> unchanged (workforce slice);
--   * every other role -> unchanged (audit_select / audit_select_workforce).
-- Restrictive policies still apply on top (audit_active_membership,
-- viewer_account_guard, password_reset_history_scope — which already admits
-- hr), so HR's rows equal the administrator's rows for the same agency.
--
-- The client mirror is activityLogScope() in src/data/activityAccess.ts.
-- Idempotent: drop-if-exists then create.

drop policy if exists audit_select_hr_full on public.audit_events;
create policy audit_select_hr_full on public.audit_events
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (select private.role_key_in(agency_id, array['hr']))
  and (select private.can_read_activity_log(agency_id))
);
