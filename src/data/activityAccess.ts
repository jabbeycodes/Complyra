/**
 * PAYROLL-INTEGRITY (T110): who reads which part of the Activity log.
 *
 * - "full": the agency's whole log — audit.read / individuals.view holders
 *   (unchanged; the hosted rows are still narrowed by audit_select).
 * - "workforce": only workforce events — timecards, the time clock, payroll,
 *   onboarding/hiring, staff binders. Opened by the activity.read capability
 *   (HR by default; grantable per person). Audit details can name care
 *   information, so a workforce reader never receives the rest of the log.
 * - "own": only entries the person wrote themselves (local mode's existing
 *   fallback for everyone else).
 *
 * D50 (founder decision, 2026-12-10): the HR ROLE's activity.read opens the
 * FULL feed — the same entries an administrator reads — consistent with D42
 * (HR keeps Admin-grade access). Only the HR role widens: a per-person
 * activity.read grant to anyone else still opens the workforce slice, and
 * HR without activity.read (an agency that turned it off) keeps "own".
 *
 * The hosted enforcement is the audit_events select policy
 * audit_select_workforce + private.is_workforce_audit_action() in
 * 20261208190000_payroll_approval_integrity.sql, plus audit_select_hr_full
 * (D50) in 20261210130000_hr_full_activity_feed.sql; the prefix list below
 * must match that function (activityAccess.test.ts pins the two together).
 */
import { hasPermission, type PermissionKey, type PermissionMap } from "./permissions";

export const WORKFORCE_AUDIT_PREFIXES = [
  "timecard",
  "timeclock",
  "payroll",
  "employee",
  "candidate",
  "binder",
] as const;

export function isWorkforceAuditAction(action: string): boolean {
  const prefix = action.split(".")[0];
  return (WORKFORCE_AUDIT_PREFIXES as readonly string[]).includes(prefix);
}

export type ActivityLogScope = "full" | "workforce" | "own";

/**
 * The scope a session's Activity log reads. `fullAccess` is the caller's
 * existing full-log rule (it differs between the hosted and local APIs and
 * is deliberately not changed here).
 */
export function activityLogScope(
  session: { permissions?: Partial<PermissionMap>; role?: string; roleKey?: string },
  fullAccess: boolean,
): ActivityLogScope {
  if (fullAccess) return "full";
  if (hasPermission(session, "activity.read")) return isHrRole(session) ? "full" : "workforce";
  return "own";
}

/**
 * D50: the role whose activity.read reads the whole feed. Keyed on the
 * membership's role key — the same key the hosted policy checks through
 * private.role_key_in(agency_id, array['hr']).
 */
function isHrRole(session: { role?: string; roleKey?: string }): boolean {
  return (session.roleKey ?? session.role) === "hr";
}

export function filterActivityRows<T extends { action: string; actorId?: string | null }>(
  rows: readonly T[],
  scope: ActivityLogScope,
  userId: string,
): T[] {
  if (scope === "full") return [...rows];
  if (scope === "workforce") return rows.filter((row) => isWorkforceAuditAction(row.action));
  return rows.filter((row) => row.actorId === userId);
}

/**
 * Capabilities an administrator may grant to ONE person through
 * hr_staff_permission_grants, which the session then carries. Kept to the
 * keys whose database checks also read the grant table.
 */
export const PERSON_GRANTABLE_KEYS = ["activity.read"] as const satisfies readonly PermissionKey[];

export function isPersonGrantableKey(key: string): key is (typeof PERSON_GRANTABLE_KEYS)[number] {
  return (PERSON_GRANTABLE_KEYS as readonly string[]).includes(key);
}
