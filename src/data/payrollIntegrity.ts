/**
 * T457 / T459: payroll integrity rules shared by the stores and the UI.
 *
 * The database enforces every rule here
 * (20261219235000_t457_t459_payroll_integrity.sql). The local demo store
 * mirrors them, and the UI uses them to offer only the actions the data
 * layer will accept, with the same plain wording.
 *
 * T457  The same time is approved in one pay period only, and pay periods
 *       never overlap. Existing double approvals are reported, never
 *       rewritten.
 * T459  No decision before submission. No submission or decision in a pay
 *       period that has not started. No submission of a timecard with no
 *       punches, and no approval at 0.00 h, unless the person has approved
 *       paid leave in the period.
 */
import type { HrApprovedPunch, HrPayPeriod, HrTimecardApproval, HrTimeOffRequest } from "./hr";
import { dateKeyOf } from "./hr";

export const AGENCY_TIME_ZONE = "America/Chicago";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/** "Nov 1, 2026" — the database's to_char(…, 'FMMon FMDD, YYYY'). */
export function payrollDate(date: string): string {
  return `${monthDay(date)}, ${date.slice(0, 4)}`;
}

/** A range of days as people read it: "Nov 1 – Nov 14, 2026", or one date. */
export function payrollDateRange(range: { startsOn: string; endsOn: string }): string {
  if (range.startsOn === range.endsOn) return payrollDate(range.startsOn);
  const sameYear = range.startsOn.slice(0, 4) === range.endsOn.slice(0, 4);
  const start = sameYear ? monthDay(range.startsOn) : payrollDate(range.startsOn);
  return `${start} – ${payrollDate(range.endsOn)}`;
}

/**
 * A pay period as people read it: "Nov 1 – Nov 14, 2026 (open)". Same text
 * as private.describe_pay_period, so a refusal reads the same everywhere.
 */
export function describePayPeriod(
  period: Pick<HrPayPeriod, "startsOn" | "endsOn"> & { status?: string | null },
): string {
  const sameYear = period.startsOn.slice(0, 4) === period.endsOn.slice(0, 4);
  const start = sameYear ? monthDay(period.startsOn) : payrollDate(period.startsOn);
  return `${start} – ${payrollDate(period.endsOn)} (${period.status ?? "open"})`;
}

/** The agency's date today (YYYY-MM-DD). */
export function agencyToday(now: Date = new Date()): string {
  return dateKeyOf(now.toISOString(), AGENCY_TIME_ZONE);
}

/* ------------------------------ T457: periods ----------------------------- */

/** The first period (by start date) whose inclusive dates overlap the range. */
export function overlappingPayPeriod<P extends Pick<HrPayPeriod, "id" | "startsOn" | "endsOn">>(
  periods: readonly P[],
  startsOn: string,
  endsOn: string,
  excludeId?: string,
): P | null {
  return (
    periods
      .filter((p) => p.id !== excludeId && p.startsOn <= endsOn && p.endsOn >= startsOn)
      .sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : a.id < b.id ? -1 : 1))[0] ??
    null
  );
}

export function payPeriodOverlapMessage(other: Pick<HrPayPeriod, "startsOn" | "endsOn" | "status">): string {
  return `These dates overlap the pay period ${describePayPeriod(other)}. Pay periods can't overlap, so the same time is never approved or paid twice.`;
}

/* -------------------------- T457: approvals ------------------------------- */

export function doubleApprovalMessage(other: Pick<HrPayPeriod, "startsOn" | "endsOn" | "status">): string {
  return `Some of these hours are already approved in the pay period ${describePayPeriod(other)}. The same time can be approved in only one pay period.`;
}

/**
 * The approved timecard of the same person in another, overlapping pay
 * period that already covers one of `punchIds` on a day both periods share
 * (private.timecard_double_approval). Adjacent periods never conflict.
 */
export function findDoubleApproval(input: {
  periods: readonly HrPayPeriod[];
  approvals: readonly HrTimecardApproval[];
  approvalId?: string | null;
  periodId: string;
  staffId: string;
  punchIds: readonly string[];
}): { approval: HrTimecardApproval; period: HrPayPeriod; sharedPunches: number } | null {
  const period = input.periods.find((p) => p.id === input.periodId);
  if (!period) return null;
  const wanted = new Set(input.punchIds);
  const candidates = input.approvals
    .filter((a) => a.staffId === input.staffId && a.status === "approved" && a.id !== input.approvalId)
    .map((a) => ({ approval: a, period: input.periods.find((p) => p.id === a.payPeriodId) }))
    .filter(
      (c): c is { approval: HrTimecardApproval; period: HrPayPeriod } =>
        !!c.period &&
        c.period.id !== period.id &&
        c.period.startsOn <= period.endsOn &&
        c.period.endsOn >= period.startsOn,
    )
    .sort((a, b) => (a.period.startsOn < b.period.startsOn ? -1 : a.period.startsOn > b.period.startsOn ? 1 : 0));
  for (const c of candidates) {
    const from = period.startsOn > c.period.startsOn ? period.startsOn : c.period.startsOn;
    const to = period.endsOn < c.period.endsOn ? period.endsOn : c.period.endsOn;
    const shared = (c.approval.approvedPunches ?? []).filter((p: HrApprovedPunch) => {
      if (!wanted.has(p.id)) return false;
      const day = dateKeyOf(p.punchedAt, AGENCY_TIME_ZONE);
      return day >= from && day <= to;
    }).length;
    if (shared > 0) return { ...c, sharedPunches: shared };
  }
  return null;
}

/** One existing double approval (public.list_timecard_double_approvals). */
export interface HrTimecardDoubleApproval {
  staffId: string;
  approvalId: string;
  payPeriodId: string;
  startsOn: string;
  endsOn: string;
  periodStatus: HrPayPeriod["status"];
  otherApprovalId: string;
  otherPayPeriodId: string;
  otherStartsOn: string;
  otherEndsOn: string;
  otherPeriodStatus: HrPayPeriod["status"];
  sharedPunches: number;
}

/** Every existing double approval among these rows, earlier period first. */
export function listDoubleApprovals(
  periods: readonly HrPayPeriod[],
  approvals: readonly HrTimecardApproval[],
): HrTimecardDoubleApproval[] {
  const out: HrTimecardDoubleApproval[] = [];
  for (const a of approvals) {
    if (a.status !== "approved") continue;
    const period = periods.find((p) => p.id === a.payPeriodId);
    if (!period) continue;
    for (const b of approvals) {
      if (b === a || b.status !== "approved" || b.staffId !== a.staffId) continue;
      const other = periods.find((p) => p.id === b.payPeriodId);
      if (!other || other.id === period.id) continue;
      // Each pair once: the earlier period first.
      if (other.startsOn < period.startsOn || (other.startsOn === period.startsOn && other.id <= period.id)) continue;
      if (other.startsOn > period.endsOn || other.endsOn < period.startsOn) continue;
      const hit = findDoubleApproval({
        periods: [period, other],
        approvals: [a],
        periodId: other.id,
        staffId: a.staffId,
        punchIds: b.approvedPunchIds ?? [],
      });
      if (!hit) continue;
      out.push({
        staffId: a.staffId,
        approvalId: a.id,
        payPeriodId: period.id,
        startsOn: period.startsOn,
        endsOn: period.endsOn,
        periodStatus: period.status,
        otherApprovalId: b.id,
        otherPayPeriodId: other.id,
        otherStartsOn: other.startsOn,
        otherEndsOn: other.endsOn,
        otherPeriodStatus: other.status,
        sharedPunches: hit.sharedPunches,
      });
    }
  }
  return out.sort((x, y) => (x.startsOn < y.startsOn ? -1 : x.startsOn > y.startsOn ? 1 : 0));
}

/* ------------------------- T459: timecard state --------------------------- */

export const TIMECARD_NOT_SUBMITTED =
  "This timecard hasn't been submitted yet. It can be approved or returned once it is submitted.";
export const TIMECARD_NOTHING_TO_SUBMIT = "There are no hours on this timecard to submit.";
export const TIMECARD_NOTHING_TO_APPROVE = "This timecard has 0.00 hours, so there is nothing to approve.";

export function periodNotStartedMessage(startsOn: string): string {
  return `This pay period hasn't started yet. It starts ${payrollDate(startsOn)}. Timecards can be submitted and decided once it starts.`;
}

/** Approved paid leave (anything but unpaid) on any day of the period. */
export function hasPaidLeaveInPeriod(
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  period: Pick<HrPayPeriod, "startsOn" | "endsOn">,
): boolean {
  return requests.some(
    (r) =>
      r.staffId === staffId &&
      r.status === "approved" &&
      (r.kind ?? "pto") !== "unpaid" &&
      r.startsOn <= period.endsOn &&
      r.endsOn >= period.startsOn,
  );
}

export interface TimecardGateInput {
  approval: Pick<HrTimecardApproval, "status" | "amendmentStatus"> | null;
  period: Pick<HrPayPeriod, "startsOn" | "endsOn" | "status">;
  /** The agency's date today (YYYY-MM-DD). */
  today: string;
  /** Punches whose agency day falls in the period. */
  punchCount: number;
  /** Worked minutes on the timecard now. */
  workedMinutes: number;
  /** Approved paid leave in the period. */
  hasPaidLeave: boolean;
}

export interface TimecardGate {
  canSubmit: boolean;
  /** Why Submit is not offered, when the reason is worth saying. */
  submitBlockedReason: string | null;
  canApprove: boolean;
  canRequestChanges: boolean;
  /** Why the reviewer has no decision to make, when there is a reason to say. */
  decisionBlockedReason: string | null;
}

/**
 * What each side of a timecard may do right now — the client mirror of
 * private.gate_hr_timecard_state plus the settled/amendment rules
 * (T111 / T136). Locked, exported and own-timecard cases are handled by the
 * caller, as before.
 */
export function timecardGate(input: TimecardGateInput): TimecardGate {
  const { approval, period, today } = input;
  const notStarted = period.startsOn > today;
  const empty = input.punchCount === 0 && !input.hasPaidLeave;
  const zeroHours = Math.round(input.workedMinutes) <= 0 && !input.hasPaidLeave;
  const status = approval?.status ?? null;
  const amendment = approval?.amendmentStatus ?? null;

  // Owner side.
  let canSubmit = false;
  let submitBlockedReason: string | null = null;
  if (status === "approved") {
    canSubmit = amendment === "open" && period.status === "open";
  } else if (status !== "submitted") {
    if (notStarted) submitBlockedReason = periodNotStartedMessage(period.startsOn);
    else if (empty || zeroHours) submitBlockedReason = TIMECARD_NOTHING_TO_SUBMIT;
    canSubmit = period.status === "open" && submitBlockedReason === null;
  }

  // Reviewer side.
  let canApprove = false;
  let canRequestChanges = false;
  let decisionBlockedReason: string | null = null;
  if (status === "approved") {
    // T136: re-submitted changes are re-approved or returned.
    canApprove = amendment === "submitted";
    canRequestChanges = amendment === "submitted";
  } else if (notStarted) {
    decisionBlockedReason = periodNotStartedMessage(period.startsOn);
  } else if (status !== "submitted") {
    decisionBlockedReason =
      status === "changes_requested"
        ? "Returned for changes. It can be approved once it is submitted again."
        : TIMECARD_NOT_SUBMITTED;
  } else {
    canRequestChanges = true;
    canApprove = !zeroHours;
    if (zeroHours) decisionBlockedReason = TIMECARD_NOTHING_TO_APPROVE;
  }

  return { canSubmit, submitBlockedReason, canApprove, canRequestChanges, decisionBlockedReason };
}

/* ------------------------------ T531: copy -------------------------------- */

/**
 * T531: the Payroll intro promises only what this viewer can do. After D64 a
 * Program Manager approves timecards but does not create, lock or export
 * pay periods unless granted.
 */
export function payrollIntro(powers: {
  canCreatePeriod: boolean;
  canLockPeriod: boolean;
  canExportPayroll: boolean;
}): string {
  const tail = "No payroll is processed inside Complyrer.";
  if (powers.canLockPeriod && powers.canExportPayroll) {
    return `Export-first payroll: lock a period, then export approved timecards as CSV for Paycor/ADP/Gusto import. ${tail}`;
  }
  if (powers.canExportPayroll) {
    return `Export approved timecards from a locked period as CSV for Paycor/ADP/Gusto import. HR or an administrator locks periods. ${tail}`;
  }
  if (powers.canLockPeriod) {
    return `Lock a period when its timecards are final. HR or an administrator exports it to payroll. ${tail}`;
  }
  return `Pay periods and the approved hours in each. HR or an administrator ${
    powers.canCreatePeriod ? "locks and exports" : "sets up, locks and exports"
  } pay periods. ${tail}`;
}
