/** How the Roles & access editor arranges permissions. Display only; grants nothing. */
import { PERMISSION_KEYS, PERMISSION_LABELS, type PermissionKey, type PermissionMap } from "../../data/permissions";

export interface PermissionGroup {
  title: string;
  keys: readonly PermissionKey[];
}

/**
 * Keys still in the catalog (the SQL role_permission_matrix seed and the
 * retained table's RLS reference them, and permissionTruth.test.ts binds the
 * catalog to the seed) but tied to a feature the app no longer has, so the
 * editor does not offer them.
 *
 * - behavior.record — D69 (2026-12-18) removed the behavior log; the key
 *   grants nothing in the app.
 */
export const RETIRED_PERMISSION_KEYS: readonly PermissionKey[] = ["behavior.record"];

export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  { title: "People and access", keys: ["members.invite", "members.assign_roles", "members.reset_password", "members.unlock_sign_in", "members.deactivate", "roles.manage", "hr.view_staff", "certificates.manage", "training.waive_hours", "training.manage_courses", "training.assign_courses", "training.record_attendance", "hr.reveal_cover_sheet_values", "members.manage_assignments", "sites.create"] },
  { title: "Individuals and documents", keys: ["individuals.view", "documents.view", "documents.upload", "documents.review", "isp.configure", "requirements.approve", "requirements.complete", "acknowledgments.manage", "acknowledgments.sign_own", "lifeEvents.record", "intake.save_draft", "intake.activate", "individuals.transfer", "individuals.discharge"] },
  { title: "Clinical and health", keys: ["clinical.view", "health.record", "behavior.plan"] },
  { title: "Delegations", keys: ["delegation.templates.view", "delegation.templates.manage", "delegation.activate", "delegation.assign", "delegation.training.review", "delegation.training.approve", "delegation.acknowledge"] },
  { title: "Event reports", keys: ["ger.create", "ger.review", "ger.resolve"] },
  { title: "Audits and corrective actions", keys: ["audit.read", "audit.export", "activity.read", "qa.audit", "qa.dispute", "qa.schedule", "correctiveActions.manage"] },
  { title: "Schedule, time and pay", keys: ["hub.access", "hub.view_team", "hub.manage_schedule", "hub.manage_staffing", "hub.review_timecards", "hub.approve_time_off", "hub.approve_payroll", "payroll.create_period", "payroll.lock_period", "payroll.reopen_period", "payroll.export", "hub.manage_pay_settings", "hub.manage_documents", "timeclock.manage_kiosk_credentials", "timeclock.manage_remote_punch", "timeclock.manage_exceptions", "hub.remote_punch"] },
  { title: "Recognition", keys: ["recognition.view_winners", "recognition.rate_hm", "recognition.review_dsp", "recognition.manage"] },
  { title: "Messages and mileage", keys: ["messages.use", "mileage.manage"] },
];

export function searchPermissionGroups(query: string): PermissionGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return PERMISSION_GROUPS.map((g) => ({
    ...g,
    keys: g.keys.filter((k) => {
      const text = `${PERMISSION_LABELS[k]} ${g.title}`.toLowerCase();
      return words.every((w) => text.includes(w));
    }),
  })).filter((g) => g.keys.length > 0);
}

const LIVE_PERMISSION_KEYS = PERMISSION_KEYS.filter(
  (k) => !RETIRED_PERMISSION_KEYS.includes(k),
);

export function permissionChanges(before: PermissionMap, after: PermissionMap) {
  return {
    added: LIVE_PERMISSION_KEYS.filter((k) => !before[k] && after[k]),
    removed: LIVE_PERMISSION_KEYS.filter((k) => before[k] && !after[k]),
  };
}

export function defaultEditorPermissions(
  current: PermissionMap,
  defaults: PermissionMap,
): PermissionMap {
  const next: PermissionMap = { ...defaults };
  for (const key of RETIRED_PERMISSION_KEYS) {
    if (key in current) next[key] = current[key];
  }
  return next;
}
