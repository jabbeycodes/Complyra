/**
 * Scheduling entries in the Activity log (X7 d).
 *
 * Shift rows live in the HR store, which writes no audit rows of its
 * own, so a scheduling save used to leave nothing in the Activity log.
 * The hosted hr_shifts_audit trigger (D72, T588) now writes cancelled,
 * deleted and corrected shifts; adds, changes, open postings, fills,
 * copies and publishes still wrote nothing, and the local store writes
 * none of them.
 * Every scheduling surface (the Scheduling board, the Employee Hub's Team
 * Schedule, the phone board) now records what it changed through
 * api.recordScheduleActivity, which writes the same audit row every
 * other module writes: the local store's `log` and the hosted
 * `audit_events` insert. No new table, no parallel store.
 */
import { hasPermission } from "./permissions";
import { canEditSiteReview } from "./siteReview";
import type { SessionUser } from "./types";

export type ScheduleActivityAction =
  | "shift.created"
  | "shift.updated"
  | "shift.cancelled"
  | "shift.deleted"
  | "shift.corrected"
  | "open_shift.posted"
  | "schedule.filled"
  | "schedule.copied"
  | "schedule.published";

export const SCHEDULE_ACTIVITY_ACTIONS: readonly ScheduleActivityAction[] = [
  "shift.created",
  "shift.updated",
  "shift.cancelled",
  "shift.deleted",
  "shift.corrected",
  "open_shift.posted",
  "schedule.filled",
  "schedule.copied",
  "schedule.published",
];

/**
 * Written on the hosted database by the hr_shifts_audit trigger itself
 * (migration 20261224110000), from the shift row. The hosted api skips
 * them so the Activity log never shows the same change twice; the local
 * store has no trigger and writes them here.
 */
export const SERVER_AUDITED_SCHEDULE_ACTIONS: readonly ScheduleActivityAction[] = [
  "shift.cancelled",
  "shift.deleted",
  "shift.corrected",
];

export function scheduleActivityWrittenByServer(action: ScheduleActivityAction): boolean {
  return SERVER_AUDITED_SCHEDULE_ACTIONS.includes(action);
}

export interface ScheduleActivityInput {
  action: ScheduleActivityAction;
  /** One readable line: who, where, when. */
  detail: string;
  /** The shift the entry is about; omitted for week-level entries. */
  shiftId?: string | null;
}

/** Who may write a scheduling entry: the people who may change the schedule. */
export function canRecordScheduleActivity(
  session: Pick<SessionUser, "roleKey" | "role" | "permissions">,
): boolean {
  if (session.roleKey === "auditor") return false;
  return canEditSiteReview(session.roleKey) || hasPermission(session, "hub.manage_schedule");
}

/** Validates an entry before either store writes it; returns the trimmed detail. */
export function scheduleActivityProblem(input: ScheduleActivityInput): string | null {
  if (!SCHEDULE_ACTIVITY_ACTIONS.includes(input.action)) return "Unknown scheduling activity.";
  if (!input.detail.trim()) return "Describe the scheduling change.";
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** audit_events.target_id is a uuid column: anything else is left off the row. */
export function scheduleActivityTargetId(shiftId: string | null | undefined): string | null {
  return shiftId && UUID.test(shiftId) ? shiftId : null;
}
