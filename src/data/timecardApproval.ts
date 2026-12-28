/**
 * T136: an approval covers exactly the hours that were reviewed.
 *
 * Approving a timecard freezes what it covers (hr_timecard_approvals:
 * approved_minutes, approved_overtime_minutes, approved_punch_ids and the
 * server's approved_punches snapshot). Every APPROVED total shown on a
 * timecard or in Payroll — and the payroll export — reads that frozen record,
 * never the live punches. A punch recorded, edited or removed after approval
 * opens an amendment ("changed since approval") that counts only once the
 * owner re-submits it and someone else re-approves it.
 *
 * The database enforces the rule (20261209150000_timecard_approval_freeze);
 * these helpers are the shared read side for the stores and the UI.
 */
import type {
  HrApprovedPunch,
  HrPunch,
  HrTimecardApproval,
  TimecardReview,
  TimecardSummary,
} from "./hr";
import { dateKeyOf } from "./hr";
import {
  punchesInPayPeriod,
  summarizePayPeriod,
  type PayPeriodOptions,
  type PayPeriodRange,
} from "./payPeriod";

/**
 * The punches a reviewer reviews on a timecard: the whole shifts shown on it
 * plus every punch whose agency day falls in the period (the set the server
 * checks an approval against, private.timecard_period_punch_ids).
 */
export function timecardReviewPunches(
  windowPunches: readonly HrPunch[],
  period: PayPeriodRange,
  options: Pick<PayPeriodOptions, "weekStartsOn" | "timeZone"> = {},
): HrPunch[] {
  const timeZone = options.timeZone ?? "America/Chicago";
  const shown = new Set(punchesInPayPeriod([...windowPunches], period, options).map((p) => p.id));
  return windowPunches.filter((p) => {
    if (shown.has(p.id)) return true;
    const day = dateKeyOf(p.punchedAt, timeZone);
    return day >= period.startsOn && day <= period.endsOn;
  });
}

/**
 * What the reviewer is approving: the punches shown on the timecard and the
 * totals computed from them. Sent with the approval; the server checks the
 * punch set against the period and refuses a stale review.
 */
export function timecardReview(shownPunches: readonly HrPunch[], summary: TimecardSummary): TimecardReview {
  return {
    punchIds: [...new Set(shownPunches.map((p) => p.id))].sort(),
    minutes: Math.max(0, Math.round(summary.totalMinutes)),
    overtimeMinutes: Math.max(0, Math.round(summary.overtimeMinutes)),
  };
}

function snapshotPunches(approval: HrTimecardApproval): HrPunch[] {
  return (approval.approvedPunches ?? []).map((p) => ({
    id: p.id,
    agencyId: "",
    siteId: null,
    staffId: approval.staffId,
    kind: p.kind,
    punchedAt: p.punchedAt,
    source: "approved",
    note: null,
    shiftId: null,
  }));
}

/**
 * The APPROVED totals of a timecard: the frozen minutes, or — for approvals
 * recorded before minutes were frozen — the totals of the frozen punch
 * snapshot. Null when the timecard is not approved.
 */
export function approvedTimecardSummary(
  approval: HrTimecardApproval | null,
  period: PayPeriodRange,
  options: PayPeriodOptions = {},
): TimecardSummary | null {
  if (!approval || approval.status !== "approved") return null;
  if (approval.approvedMinutes != null) {
    const overtime = Math.min(approval.approvedMinutes, approval.approvedOvertimeMinutes ?? 0);
    return {
      totalMinutes: approval.approvedMinutes,
      overtimeMinutes: overtime,
      regularMinutes: approval.approvedMinutes - overtime,
    };
  }
  if (approval.approvedPunches) {
    return summarizePayPeriod(snapshotPunches(approval), period, options);
  }
  return null;
}

export interface TimecardChangesSinceApproval {
  added: HrPunch[];
  changed: { before: HrApprovedPunch; after: HrPunch }[];
  removed: HrApprovedPunch[];
}

/**
 * The difference between the punches an approval covers and the punches
 * on the timecard now. Empty when nothing changed (or nothing was frozen).
 */
export function changesSinceApproval(
  approval: HrTimecardApproval | null,
  currentPunches: readonly HrPunch[],
): TimecardChangesSinceApproval {
  const out: TimecardChangesSinceApproval = { added: [], changed: [], removed: [] };
  if (!approval || approval.status !== "approved" || !approval.approvedPunchIds) return out;
  const covered = new Set(approval.approvedPunchIds);
  const before = new Map((approval.approvedPunches ?? []).map((p) => [p.id, p]));
  const current = new Map(currentPunches.map((p) => [p.id, p]));
  for (const punch of currentPunches) {
    if (!covered.has(punch.id)) {
      out.added.push(punch);
      continue;
    }
    const was = before.get(punch.id);
    if (was && (was.kind !== punch.kind || Date.parse(was.punchedAt) !== Date.parse(punch.punchedAt))) {
      out.changed.push({ before: was, after: punch });
    }
  }
  for (const id of approval.approvedPunchIds) {
    if (!current.has(id)) {
      const was = before.get(id);
      if (was) out.removed.push(was);
    }
  }
  return out;
}

/** A frozen snapshot of punches, taken the way the server takes it. */
export function approvedPunchSnapshot(punches: readonly HrPunch[], ids: readonly string[]): HrApprovedPunch[] {
  const wanted = new Set(ids);
  return punches
    .filter((p) => wanted.has(p.id))
    .map((p) => ({ id: p.id, kind: p.kind, punchedAt: p.punchedAt }))
    .sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : a.punchedAt > b.punchedAt ? 1 : a.id < b.id ? -1 : 1));
}
