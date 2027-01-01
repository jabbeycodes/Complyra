/**
 * hr.ts — Employee Hub domain logic (pure functions).
 *
 * This module is the single home for the HR / Employee Hub's timekeeping,
 * exception, compliance roll-up, and payroll-export math. It is intentionally
 * pure: no imports from API layers (localApi/hostedApi), no I/O, no clock
 * reads — every function takes its inputs (including "now") as arguments so
 * the UI workstream, the API workstream, and tests all share one contract.
 *
 * Design choices (documented here so callers don't have to guess):
 *  - Timestamps are ISO-8601 strings. Date bucketing is on the AGENCY
 *    calendar (agencyDay.ts): zone-qualified instants ("…Z", what the
 *    stores write) are converted into the agency zone; zone-less wall-clock
 *    text is read as written. Callers may pass an IANA timeZone to force a
 *    specific zone.
 *  - A work segment is attributed to the calendar date its CLOCK-IN falls
 *    on (night-shift rule): a 22:00–06:00 shift counts toward the day it
 *    started, so daily totals never split one shift across two days.
 *  - Punch pairing follows the clock SESSION, the same state machine the
 *    kiosk reads from the server (kioskStateFromPunches in hrStore.ts): an
 *    "in" opens a session, an "out" closes the open session, and the pair is
 *    (the "in" that opened it, that "out"). An "in" recorded while a session
 *    is already open is a REPEAT clock-in: it opens nothing, earns no hours,
 *    is never an open/"Missing" punch, and is flagged as an overlapping_punch
 *    exception and returned as its own anomaly line (T278). An "out" with no
 *    open session is a stray clock-out, likewise its own line, no hours.
 *  - summarizeTimecard treats the supplied punches as ONE work week and
 *    computes overtime as minutes beyond 40h for that week. For a pay
 *    period use summarizePayPeriod (payPeriod.ts), which groups by week.
 *  - rollupCompliance never invents evidence: requirements with no matching
 *    evidence are missing_or_expired, expired evidence is missing_or_expired
 *    (never due_soon), and role-scoped requirements the staff member's role
 *    doesn't hold are filtered OUT of the results entirely.
 *  - The CSV exporter is a serializer, not a calculator: totals math lives
 *    in summarizeTimecard; the exporter only escapes and formats.
 */

import { agencyClockHHMM } from "./agencyTime";
import { agencyDay } from "./agencyDay";
import { evidenceNames, looselyNames } from "./evidenceMatch";
import { DEFAULT_OVERTIME_LINES, type OvertimeLines } from "./rules";

/* ------------------------------------------------------------------ */
/* Entity interfaces — the UI workstream codes against this contract.  */
/* Field names are frozen: do not rename without coordinating.         */
/* ------------------------------------------------------------------ */

export interface HrShift {
  id: string;
  agencyId: string;
  siteId: string | null;
  staffId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  status: "scheduled" | "published" | "cancelled";
  notes: string | null;
  createdBy: string;
  /**
   * D72: when the assigned staff member tapped "Got it" on this version of
   * the shift. Cleared whenever the time, house or person changes.
   */
  acknowledgedAt?: string | null;
  /** Why this shift was corrected after it ended. */
  correctionReason?: string | null;
  /** Why this person works it during their approved time off. */
  timeOffReason?: string | null;
}

/**
 * The longest single dated shift the product accepts — the same 16-hour
 * cap the shift-note schedule windows already enforce
 * (dueItems MAX_SHIFT_MINUTES). The Employee Hub form used to accept any
 * end after the start, so a 3:00 PM evening start typed into a 12-hour
 * time input as 3:00 AM saved a silent 20-hour shift (simulation
 * batch 24: Blake Ford, 3:00 AM–11:00 PM in production data). The span
 * check catches that AM/PM slip at entry; display conversion was never
 * the problem — the stored value really was 03:00.
 */
export const MAX_HR_SHIFT_MINUTES = 16 * 60;

export function hrShiftSpanProblem(
  startsAt: string,
  endsAt: string,
): string | null {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "Use a start and end time for the shift.";
  }
  if (end <= start) return "The end time must be after the start time.";
  if (end - start > MAX_HR_SHIFT_MINUTES * 60_000) {
    return "A shift can run at most 16 hours.";
  }
  return null;
}

export interface HrPunch {
  id: string;
  agencyId: string;
  siteId: string | null;
  staffId: string;
  kind: "in" | "out" | "break_in" | "break_out" | "transfer";
  punchedAt: string;
  source: string;
  note: string | null;
  shiftId: string | null;
  /* KIOSK (2026-09-16): optional — existing rows/queries omit them. */
  /** Individual-service context (ISD) when the punch served someone. */
  serviceType?: string | null;
  individualId?: string | null;
  /** DB check: web | mobile | kiosk_pin | qr | nfc. */
  verificationMethod?: string | null;
  /** Recorded while the device was offline; queued for manager review. */
  offline?: boolean;
  /** True when punched from a personal device under a hub.remote_punch grant. */
  remote?: boolean;
  roundedPunchedAt?: string | null;
  /**
   * jsonb attestation payload. Null on new punches (T277 removed the kiosk
   * meal-break question); historical kiosk out punches may carry
   * {"meal_break_taken": true|false, "asked_at": ...}. Display-only data:
   * nothing computes pay or deductions from it.
   */
  attestation?: unknown;
  /** Groups the out->in pair that is a transfer between sites/individuals. */
  transferGroup?: string | null;
  /** True when the app auto-closed this punch after the auto-clockout buffer. */
  autoClockout?: boolean | null;
  exceptionFlags?: string[];
  /*
   * D71 GPS clock-in: how far from the house a phone / web punch was taken.
   * The phone sends the fix with the punch, and the coordinates never come
   * back: the database keeps them private, computes distanceM (to
   * geofenceSiteId's pin) and stamps the location exception flags
   * (outside_geofence / no_location / mock_location). Null on kiosk and
   * manager punches.
   */
  accuracyM?: number | null;
  distanceM?: number | null;
  geofenceSiteId?: string | null;
  locationMock?: boolean;
  /** Who recorded the punch (hr_punches.created_by, NOT NULL in the database). */
  createdBy?: string;
  /** Who last changed the punch after it was recorded, and when. */
  editedBy?: string | null;
  editedAt?: string | null;
}

export interface HrPunchCorrection {
  id: string;
  punchId: string;
  staffId: string;
  requestedKind: "in" | "out" | null;
  requestedAt: string | null;
  reason: string;
  status: "pending" | "approved" | "denied";
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface HrPayPeriod {
  id: string;
  agencyId: string;
  startsOn: string;
  endsOn: string;
  status: "open" | "locked" | "exported";
  lockedBy: string | null;
  lockedAt: string | null;
  /** D64 / T443: why the period was last reopened (set on reopen, cleared on lock/export). */
  reopenReason?: string | null;
  reopenedBy?: string | null;
  reopenedAt?: string | null;
  /** T639: the day staff are paid for this period (optional). */
  payDate?: string | null;
}

/**
 * T638: a pay period was locked or exported past unfinished items: the
 * reason, who, when, and the items it covered. Kept apart from the period,
 * which every staff member can read, because the items name other people
 * (hr_pay_period_close_overrides; payroll readers only).
 */
export interface HrPayPeriodCloseOverride {
  id: string;
  payPeriodId: string;
  stage: "lock" | "export";
  reason: string;
  blockers: string[];
  decidedBy: string | null;
  decidedAt: string;
}

export interface HrTimecardApproval {
  id: string;
  payPeriodId: string;
  staffId: string;
  status: "pending" | "submitted" | "approved" | "changes_requested";
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  /**
   * T136: what an approval covers, frozen at approval. Paid minutes and
   * overtime minutes as the approver reviewed them, the exact punches
   * (verified by the server) and a server snapshot of those punches. A punch
   * recorded or changed later never alters these; it opens an amendment.
   * Null on a timecard that is not approved (and approvedMinutes on approvals
   * made before the freeze existed).
   */
  approvedMinutes?: number | null;
  approvedOvertimeMinutes?: number | null;
  approvedPunchIds?: string[] | null;
  approvedPunches?: HrApprovedPunch[] | null;
  /**
   * T136: null = exactly as approved. "open" = changed since approval,
   * waiting for the owner to re-submit; "submitted" = waiting for someone
   * else to re-approve (or return) the changes.
   */
  amendmentStatus?: "open" | "submitted" | null;
  amendmentOpenedAt?: string | null;
  amendmentSubmittedAt?: string | null;
  /** The reviewer's reason when they returned the changes. */
  amendmentNote?: string | null;
  /**
   * Time exception system: the approver's override note when the timecard
   * was approved while critical exceptions were still pending (null when
   * none was needed). Logged to Activity with the approver.
   */
  exceptionOverrideNote?: string | null;
}

/** One covered punch as it stood when the timecard was approved. */
export interface HrApprovedPunch {
  id: string;
  kind: HrPunch["kind"];
  punchedAt: string;
}

/** What a reviewer saw when approving: the punches and the hours. */
export interface TimecardReview {
  punchIds: string[];
  minutes: number;
  overtimeMinutes: number;
}

/**
 * PAYROLL-INTEGRITY (T108/T109): one entry in a timecard's append-only
 * decision history. Each entry belongs to exactly one timecard (pay period +
 * person) and carries who acted, when, and the note they wrote — the same
 * attributed shape as the time-off history (HrTimeOffEvent). Hosted, the
 * rows are written by a server trigger, never by the browser.
 */
export interface HrTimecardEvent {
  id: string;
  approvalId: string;
  payPeriodId: string;
  staffId: string;
  actorId: string | null;
  /**
   * T136 adds the amendment steps: "amended" (a punch recorded, changed or
   * removed after approval — `detail` says which), "resubmitted",
   * "amendment_returned" (with the reviewer's note) and "reapproved".
   */
  event:
    | "submitted"
    | "approved"
    | "changes_requested"
    | "amended"
    | "resubmitted"
    | "reapproved"
    | "amendment_returned";
  note: string | null;
  createdAt: string;
  /** Approved minutes recorded with an approval or re-approval. */
  minutes?: number | null;
  /** What changed, for an "amended" entry. */
  detail?: string | null;
}

/**
 * T111 / T459: which reviewer decisions a timecard still offers. An APPROVED
 * timecard is settled: neither "Approve" (which would overwrite the
 * approver, time and note) nor "Request changes" is offered. Reopening an
 * approved timecard is a separate, recorded flow — not a reviewer decision.
 * The stores and the database guard enforce the same rule.
 */
export function timecardDecisionActions(
  approval: Pick<HrTimecardApproval, "status" | "amendmentStatus"> | null,
): { canApprove: boolean; canRequestChanges: boolean } {
  // T136: changes made since approval and re-submitted by the owner are
  // decided like a submission — re-approve them, or return them.
  if (approval?.status === "approved") {
    const resubmitted = approval.amendmentStatus === "submitted";
    return { canApprove: resubmitted, canRequestChanges: resubmitted };
  }
  // T459: only a submitted timecard is decided. Not submitted (no row or
  // pending) and returned-for-changes cards wait for the owner. The hours
  // and period-start rules sit on top (timecardGate in payrollIntegrity.ts).
  const submitted = approval?.status === "submitted";
  return { canApprove: submitted, canRequestChanges: submitted };
}

export const TIMECARD_ALREADY_APPROVED =
  "This timecard is already approved. An approved timecard cannot be decided again.";
export const TIMECARD_CHANGED_SINCE_APPROVAL =
  "This timecard changed since it was approved. It must be re-submitted before it can be approved again.";
export const TIMECARD_CHANGED_WHILE_REVIEWING =
  "This timecard changed while you were reviewing it. Reload it and review the hours again.";
export const TIMECARD_RETURN_NEEDS_REASON =
  "Say what needs to change before returning the timecard.";

/**
 * T136: where a timecard stands, including changes since its approval.
 * "changed" = a punch was recorded, edited or removed after approval and
 * the owner has not re-submitted; "resubmitted" = waiting for re-approval.
 */
export type TimecardState =
  | "not_submitted"
  | "pending"
  | "submitted"
  | "changes_requested"
  | "approved"
  | "changed"
  | "resubmitted";

export function timecardState(
  approval: Pick<HrTimecardApproval, "status" | "amendmentStatus"> | null,
): TimecardState {
  if (!approval) return "not_submitted";
  if (approval.status === "approved") {
    if (approval.amendmentStatus === "open") return "changed";
    if (approval.amendmentStatus === "submitted") return "resubmitted";
  }
  return approval.status;
}

export const TIMECARD_STATE_LABEL: Record<TimecardState, string> = {
  not_submitted: "Not submitted",
  pending: "pending",
  submitted: "submitted",
  changes_requested: "changes requested",
  approved: "approved",
  changed: "Changed since approval",
  resubmitted: "Re-submitted since approval",
};

export interface HrDocument {
  id: string;
  agencyId: string;
  title: string;
  category: "handbook" | "policy" | "form" | "notice";
  body: string | null;
  fileUrl: string | null;
  requiresAck: boolean;
  active: boolean;
}

export interface HrDocumentAck {
  id: string;
  docId: string;
  staffId: string;
  ackedAt: string;
  signatureName: string;
}

export type TimeOffStatus = "pending" | "approved" | "denied" | "cancelled";

/** One day inside a time-off request, with the hours taken that day. */
export interface HrTimeOffRequestDay {
  /** YYYY-MM-DD, inside the request's [startsOn, endsOn] range. */
  date: string;
  hours: number;
}

/**
 * A time-off request (TIME-OFF, built on the HR-PHASE2 leave machinery).
 * `kind` is a LeaveType; `reason` is the employee's note to their
 * supervisor (optional, capped at TIME_OFF_NOTE_MAX). `totalHours` is the
 * sum of `days` — the stores and the database both derive it from the day
 * rows, never from a client-supplied total. Status flow: pending →
 * approved / denied / cancelled; an approved request may still be
 * cancelled by a manager before its start date (cancelledBy/At/Reason).
 */
export interface HrTimeOffRequest {
  id: string;
  agencyId: string;
  siteId: string | null;
  staffId: string;
  kind: LeaveType;
  startsOn: string;
  endsOn: string;
  status: TimeOffStatus;
  reason: string;
  days: HrTimeOffRequestDay[];
  totalHours: number;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One entry in a time-off request's status history (append-only). */
export interface HrTimeOffEvent {
  id: string;
  agencyId: string;
  requestId: string;
  actorId: string;
  event: "submitted" | "approved" | "denied" | "cancelled";
  note: string | null;
  createdAt: string;
}

export interface HrReadinessRequirement {
  id: string;
  agencyId: string;
  key: string;
  label: string;
  kind: "certificate" | "training" | "document" | "acknowledgment";
  dueEveryDays: number | null;
  requiredRoleKeys: string[];
  active: boolean;
  /** DMH check this is evidence for; null/absent = not mapped. */
  dmhRequirementId?: string | null;
  /** Record names that satisfy it; empty = the key. */
  dmhRecordKeys?: string[];
}

/* ------------------------------------------------------------------ */
/* Compliance roll-up evidence (read-only projections from elsewhere). */
/* ------------------------------------------------------------------ */

export interface CertEvidence {
  key: string;
  name: string;
  expiresOn: string;
  /** The requirement HR approved this certificate for, whatever its name. */
  requirementId?: string | null;
} // from staff_certificates (user_id, cert_name, expires_on)

export interface TrainingEvidence {
  key: string;
  label: string;
  completedOn: string;
  nextDueOn: string | null;
}

export interface DelegationEvidence {
  key: string;
  label: string;
  completedOn: string;
  nextDueOn: string | null;
}

export type ReadinessStatus = "complete" | "due_soon" | "missing_or_expired";

export interface ReadinessResult {
  requirement: HrReadinessRequirement;
  status: ReadinessStatus;
  evidenceNote: string | null;
  dueOn: string | null;
}

/* ------------------------------------------------------------------ */
/* Configurable constants — policy knobs in one place.                 */
/* ------------------------------------------------------------------ */

/** Weekly hours before overtime accrues (FLSA standard). */
export const OVERTIME_WEEKLY_HOURS = 40;
/**
 * Agency rule (2026-09-25): the work week runs Sunday through Saturday; staff
 * are only FLAGGED for overtime past 41 hours, so running up to an hour over
 * 40 (e.g. 30 minutes over) is ignored. Pay math still uses the configured
 * threshold; this is the flag/approval line.
 */
export const OVERTIME_TOLERANCE_HOURS = 1;
export const OVERTIME_FLAG_HOURS = OVERTIME_WEEKLY_HOURS + OVERTIME_TOLERANCE_HOURS;
/** Heads-up to the staff member and managers once the week reaches this. */
export const APPROACHING_OVERTIME_HOURS = 36;

export type WeeklyHoursStatus = "ok" | "approaching" | "overtime";

/**
 * Weekly status for a staff member: "overtime" past the flag line (limit +
 * tolerance, 41h by default), "approaching" from the approaching line (36h),
 * otherwise "ok". Lines come from the agency's rule settings
 * (overtimeLinesFrom in ./rules); defaults apply when not loaded.
 */
export function weeklyHoursStatus(
  hours: number,
  lines: Pick<OvertimeLines, "weeklyLimitHours" | "toleranceHours" | "approachingHours"> = DEFAULT_OVERTIME_LINES,
): WeeklyHoursStatus {
  if (hours > lines.weeklyLimitHours + lines.toleranceHours) return "overtime";
  if (hours >= lines.approachingHours) return "approaching";
  return "ok";
}

/** 00:00 local on the first day of the work week containing `d` (Sunday by default). */
export function workWeekStart(d: Date, startsOn: OvertimeLines["weekStartsOn"] = "sunday"): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const offset = startsOn === "monday" ? (x.getDay() + 6) % 7 : x.getDay();
  x.setDate(x.getDate() - offset);
  return x;
}
/** Days before a due date that a requirement flips to "due soon". */
export const DUE_SOON_DAYS = 30;
/** Clock-in may be this many minutes after shift start without flagging late. */
export const LATE_GRACE_MINUTES = 5;
/** Minutes after a published shift's end before an open clock-in is a miss. */
export const MISSED_PUNCH_GRACE_MINUTES = 15;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/* ------------------------------------------------------------------ */
/* Small date/time helpers (documented, no external deps).             */
/* ------------------------------------------------------------------ */

/** Whole minutes between two ISO timestamps, rounded, never negative. */
function minutesBetween(fromIso: string, toIso: string): number {
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime();
  return Math.max(0, Math.round(ms / MS_PER_MINUTE));
}

function addMinutesIso(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * MS_PER_MINUTE).toISOString();
}

function addDaysIso(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * MS_PER_DAY).toISOString();
}

/**
 * Calendar-date key ("YYYY-MM-DD") for a timestamp, on the AGENCY calendar.
 * Default (no timeZone): agencyDay — a zone-qualified instant ("…Z" /
 * "…+00:00", which is what both stores actually write) is converted into the
 * agency zone; zone-less wall-clock text is read as written. The old default
 * sliced the UTC date off every instant, so an evening punch (after 6 PM
 * Central the UTC date has rolled over) landed on the NEXT day in Hours by
 * day / exceptions / missed-punch checks while the timecard (which passed
 * the zone) put it on the right day (T1). With timeZone (IANA name): always
 * converts the instant into that zone.
 */
export function dateKeyOf(iso: string, timeZone?: string): string {
  if (!timeZone) return agencyDay(iso);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/** Furthest a punch may sit past the last pay period and still roll it. */
export const PAY_PERIOD_ROLL_MAX_DAYS = 366;

function stampPlusDays(stamp: string, days: number): string {
  const d = new Date(`${stamp}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function stampDiffDays(later: string, earlier: string): number {
  return Math.round(
    (Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Pay-period roll-forward (H-C1), the same rule as the database's
 * private.roll_hr_pay_period_forward. When `day` (a Central "YYYY-MM-DD")
 * falls after the last period, returns the open periods to add — each the
 * same length as the last one, back to back — until `day` is covered.
 * Returns [] when the agency has no periods (payroll not set up), when the
 * day is already on or before the last period's end (earlier gaps are a
 * reviewer's call), or when the day is more than a year out (a bad clock).
 */
export function rollPayPeriodsForward(
  periods: ReadonlyArray<Pick<HrPayPeriod, "startsOn" | "endsOn">>,
  day: string,
): Array<Pick<HrPayPeriod, "startsOn" | "endsOn" | "status" | "lockedBy" | "lockedAt">> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || periods.length === 0) return [];
  const last = [...periods].sort((a, b) =>
    a.endsOn === b.endsOn ? (a.startsOn < b.startsOn ? 1 : -1) : a.endsOn < b.endsOn ? 1 : -1,
  )[0];
  if (day <= last.endsOn) return [];
  if (stampDiffDays(day, last.endsOn) > PAY_PERIOD_ROLL_MAX_DAYS) return [];
  const length = stampDiffDays(last.endsOn, last.startsOn) + 1;
  const added: Array<Pick<HrPayPeriod, "startsOn" | "endsOn" | "status" | "lockedBy" | "lockedAt">> = [];
  let start = stampPlusDays(last.endsOn, 1);
  while (start <= day) {
    const endsOn = stampPlusDays(start, length - 1);
    added.push({ startsOn: start, endsOn, status: "open", lockedBy: null, lockedAt: null });
    start = stampPlusDays(endsOn, 1);
  }
  return added;
}

/** Parses an ISO date/datetime to epoch ms; NaN when unparseable. */
function parseTime(iso: string): number {
  return new Date(iso).getTime();
}

/* ------------------------------------------------------------------ */
/* Punch pairing                                                        */
/* ------------------------------------------------------------------ */

export interface WorkSegment {
  staffId: string;
  clockIn: string;
  clockOut: string | null;
  minutes: number;
}

interface PairedPunch {
  in: HrPunch;
  out: HrPunch | null;
}

/**
 * Core punch analysis shared by pairPunches, detectExceptions, the pay-period
 * summary, the payroll export and the approval snapshot.
 *
 * T278: pairing follows the clock SESSION, not sequence position. hr_punches
 * carries no column linking an "out" to the "in" it closed (shift_id points at
 * a scheduled shift, transfer_group at transfer legs), so the recorded linkage
 * is the punch state machine itself — the one the kiosk reads from the server
 * (kioskStateFromPunches / kioskSessionOpen in hrStore.ts): an "in" opens a
 * session, an "out" closes WHATEVER session is open. So:
 *  - "in" with no open session  -> opens a session (the shift's clock-in).
 *  - "in" while a session is open -> a repeat clock-in. It opens nothing and
 *    is returned in `overlaps` (overlapping_punch exception, its own timecard
 *    line). It never becomes an open segment, so it can never render as a
 *    "Missing" clock-out the kiosk would call closed.
 *  - "out" with an open session  -> closes it: the pair is (opening "in", out).
 *  - "out" with no open session  -> stray clock-out, returned in `strayOuts`.
 * The old FIFO walk paired the Nth "in" with the Nth "out", so one pre-A2
 * double clock-in shifted every later pair by one: wrong pairs, hours counted
 * twice over the overlap, and a phantom open punch on a closed shift.
 * Sessions never overlap, so total minutes never exceed clocked-in time.
 * Non-pairable kinds ("break_in", "break_out", "transfer") are timeline
 * events, never segment boundaries: they neither open nor close segments,
 * so a transfer logged between an "in" and an "out" never breaks pairing.
 */
function analyzePunches(punches: HrPunch[]): {
  segments: PairedPunch[];
  overlaps: HrPunch[];
  strayOuts: HrPunch[];
} {
  const byStaff = new Map<string, HrPunch[]>();
  for (const punch of punches) {
    const list = byStaff.get(punch.staffId);
    if (list) list.push(punch);
    else byStaff.set(punch.staffId, [punch]);
  }
  const segments: PairedPunch[] = [];
  const overlaps: HrPunch[] = [];
  const strayOuts: HrPunch[] = [];
  for (const list of byStaff.values()) {
    for (const step of walkSessions(list)) {
      if (step.type === "session") segments.push({ in: step.in, out: step.out });
      else if (step.type === "repeat_in") overlaps.push(step.punch);
      else strayOuts.push(step.punch);
    }
  }
  segments.sort((a, b) =>
    a.in.punchedAt < b.in.punchedAt
      ? -1
      : a.in.punchedAt > b.in.punchedAt
        ? 1
        : a.in.staffId < b.in.staffId
          ? -1
          : 1,
  );
  return { segments, overlaps, strayOuts };
}

type SessionStep<P extends Pick<HrPunch, "kind" | "punchedAt">> =
  | { type: "session"; in: P; out: P | null }
  | { type: "repeat_in"; punch: P; openSince: P }
  | { type: "stray_out"; punch: P };

/**
 * One person's punches as clock sessions, in time order. Times compare as
 * instants (the server writes "+00:00", the browser "Z"); equal instants keep
 * their input order. Callers pass ONE staff member's punches.
 */
function walkSessions<P extends Pick<HrPunch, "kind" | "punchedAt">>(
  punches: P[],
): SessionStep<P>[] {
  const sorted = punches
    .map((punch, index) => ({ punch, index, ms: parseTime(punch.punchedAt) }))
    .sort((a, b) => {
      const byTime =
        Number.isNaN(a.ms) || Number.isNaN(b.ms)
          ? a.punch.punchedAt < b.punch.punchedAt
            ? -1
            : a.punch.punchedAt > b.punch.punchedAt
              ? 1
              : 0
          : a.ms - b.ms;
      return byTime || a.index - b.index;
    })
    .map((entry) => entry.punch);
  const steps: SessionStep<P>[] = [];
  let open: { type: "session"; in: P; out: P | null } | null = null;
  for (const punch of sorted) {
    if (punch.kind === "in") {
      if (open) {
        steps.push({ type: "repeat_in", punch, openSince: open.in });
      } else {
        open = { type: "session", in: punch, out: null };
        steps.push(open);
      }
    } else if (punch.kind === "out") {
      if (open) {
        open.out = punch;
        open = null;
      } else {
        steps.push({ type: "stray_out", punch });
      }
    }
    // break_in / break_out / transfer: timeline events, not pairable.
  }
  return steps;
}

/**
 * One line of a person's timecard, in time order (T278). A "shift" is a true
 * clock session (out === null only when the session is genuinely still open);
 * "repeat_in" is a clock-in recorded while already clocked in (no hours);
 * "stray_out" is a clock-out with no open clock-in (no hours).
 */
export type TimecardLine =
  | { type: "shift"; in: HrPunch; out: HrPunch | null; minutes: number }
  | { type: "repeat_in"; punch: HrPunch; openSince: HrPunch }
  | { type: "stray_out"; punch: HrPunch };

export function timecardLines(punches: HrPunch[]): TimecardLine[] {
  const byStaff = new Map<string, HrPunch[]>();
  for (const punch of punches) {
    const list = byStaff.get(punch.staffId);
    if (list) list.push(punch);
    else byStaff.set(punch.staffId, [punch]);
  }
  const lines: Array<{ at: number; line: TimecardLine }> = [];
  for (const list of byStaff.values()) {
    for (const step of walkSessions(list)) {
      if (step.type === "session") {
        lines.push({
          at: parseTime(step.in.punchedAt),
          line: {
            type: "shift",
            in: step.in,
            out: step.out,
            minutes: step.out ? minutesBetween(step.in.punchedAt, step.out.punchedAt) : 0,
          },
        });
      } else {
        lines.push({ at: parseTime(step.punch.punchedAt), line: step });
      }
    }
  }
  return lines
    .sort((a, b) => (Number.isNaN(a.at) || Number.isNaN(b.at) ? 0 : a.at - b.at))
    .map((entry) => entry.line);
}

/**
 * Pairs each "in" with the next "out" into work segments.
 * Open segments (no "out" yet) carry clockOut: null and minutes: 0 — the
 * duration is unknown until the shift closes, and detectExceptions decides
 * whether the open punch is a problem.
 */
/**
 * The punch records behind each work segment (same session pairing as
 * pairPunches, in clock-in order). D53: the payroll export reads the site
 * off the paired punches to attribute each segment's hours to a site.
 */
export function pairPunchRecords(
  punches: HrPunch[],
): Array<{ in: HrPunch; out: HrPunch | null }> {
  return analyzePunches(punches).segments.map((segment) => ({ ...segment }));
}

export function pairPunches(punches: HrPunch[]): WorkSegment[] {
  return analyzePunches(punches).segments.map((segment) => ({
    staffId: segment.in.staffId,
    clockIn: segment.in.punchedAt,
    clockOut: segment.out ? segment.out.punchedAt : null,
    minutes: segment.out
      ? minutesBetween(segment.in.punchedAt, segment.out.punchedAt)
      : 0,
  }));
}

/* ------------------------------------------------------------------ */
/* Totals                                                               */
/* ------------------------------------------------------------------ */

/**
 * Minutes per calendar day ("YYYY-MM-DD" -> minutes).
 * Night-shift rule: a segment is attributed to the date its clock-in falls
 * on, so a 22:00–06:00 shift counts wholly toward the day it started.
 * Open segments contribute 0 minutes (unknown duration).
 */
export function dailyTotals(
  punches: HrPunch[],
  timeZone?: string,
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const segment of pairPunches(punches)) {
    const day = dateKeyOf(segment.clockIn, timeZone);
    totals[day] = (totals[day] ?? 0) + segment.minutes;
  }
  return totals;
}

/**
 * Total minutes for the 7-day week starting on weekStart ("YYYY-MM-DD",
 * inclusive). Segments are attributed by clock-in date (night-shift rule).
 * weekStart is a plain date string, so the plain date-key path is used —
 * pass pre-converted wall-clock punches, as with dailyTotals.
 */
export function weeklyTotals(punches: HrPunch[], weekStart: string): number {
  const windowEnd = addDaysIso(`${weekStart}T00:00:00.000Z`, 7).slice(0, 10);
  let total = 0;
  for (const segment of pairPunches(punches)) {
    const day = dateKeyOf(segment.clockIn);
    if (day >= weekStart && day < windowEnd) total += segment.minutes;
  }
  return total;
}

export interface TimecardSummary {
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
}

/**
 * Summarizes ONE work week's punches into regular/overtime minutes.
 * Unpaid breaks are deducted per distinct day worked (floored at 0 per day).
 *
 * Without `overtimeRules` the legacy behavior applies: overtime is the weekly
 * net beyond OVERTIME_WEEKLY_HOURS (40h). With rules, overtime is layered so
 * the same minute is never counted twice:
 *  - daily OT: minutes beyond dailyThresholdHours, summed per day;
 *  - seventh-consecutive-day OT: for maximal runs of consecutive calendar
 *    days with net > 0 minutes, the 7th, 14th, ... day contributes
 *    max(0, net - seventhDayThresholdHours*60);
 *  - weekly OT: remaining minutes beyond weeklyThresholdHours.
 *
 * Conventions (documented so callers don't guess):
 *  - Overnight segments attribute to the CLOCK-IN day (night-shift rule),
 *    so daily thresholds always see the whole shift on the day it started.
 *  - The 7th-day detector only sees the punch set passed in: the store/UI
 *    passes one week at a time, so a streak that crosses the week boundary
 *    restarts here. Cross-week streaks are a documented limitation — the
 *    API layer must pass a wider window if California-style 7th-day pay
 *    needs to span pay periods.
 */
export function summarizeTimecard(
  punches: HrPunch[],
  options: {
    unpaidBreakMinutesPerDay: number;
    overtimeRules?: HrOvertimeRules;
  },
): TimecardSummary {
  const byDay: Record<string, number> = {};
  for (const segment of pairPunches(punches)) {
    const day = dateKeyOf(segment.clockIn);
    byDay[day] = (byDay[day] ?? 0) + segment.minutes;
  }
  const netByDay: Record<string, number> = {};
  for (const [day, dayMinutes] of Object.entries(byDay)) {
    const net = Math.max(0, dayMinutes - options.unpaidBreakMinutesPerDay);
    netByDay[day] = net;
  }
  return summarizeWeekMinutes(netByDay, options.overtimeRules);
}

/**
 * The overtime layers of summarizeTimecard, for ONE work week already
 * reduced to paid minutes per day ("YYYY-MM-DD" -> minutes).
 */
export function summarizeWeekMinutes(
  netByDay: Record<string, number>,
  rules?: HrOvertimeRules,
): TimecardSummary {
  const totalNetMinutes = Object.values(netByDay).reduce((sum, net) => sum + net, 0);

  // Daily overtime: minutes beyond the daily threshold, summed per day.
  let dailyOtMinutes = 0;
  if (rules?.dailyThresholdHours != null && rules.dailyThresholdHours > 0) {
    const threshold = rules.dailyThresholdHours * 60;
    for (const net of Object.values(netByDay)) {
      dailyOtMinutes += Math.max(0, net - threshold);
    }
  }

  // Seventh-consecutive-day overtime: maximal runs of consecutive calendar
  // days with net > 0; the 7th, 14th, ... day of each run contributes
  // minutes beyond the 7th-day threshold.
  let seventhDayOtMinutes = 0;
  if (rules?.seventhConsecutiveDay) {
    const seventhThreshold = rules.seventhDayThresholdHours * 60;
    const runs: string[][] = [];
    let run: string[] = [];
    let prevDay: string | null = null;
    for (const day of Object.keys(netByDay).sort()) {
      const consecutive =
        prevDay !== null &&
        day === addDaysIso(`${prevDay}T00:00:00.000Z`, 1).slice(0, 10);
      if (netByDay[day] > 0 && (run.length === 0 || consecutive)) {
        run.push(day);
      } else {
        if (run.length > 0) runs.push(run);
        run = netByDay[day] > 0 ? [day] : [];
      }
      prevDay = day;
    }
    if (run.length > 0) runs.push(run);
    for (const runDays of runs) {
      for (let i = 6; i < runDays.length; i += 7) {
        seventhDayOtMinutes += Math.max(0, netByDay[runDays[i]] - seventhThreshold);
      }
    }
  }

  // Weekly overtime applies only to what's left after daily + 7th-day OT.
  const weeklyThreshold = (rules?.weeklyThresholdHours ?? OVERTIME_WEEKLY_HOURS) * 60;
  const weeklyOtMinutes = Math.max(
    0,
    totalNetMinutes - weeklyThreshold - dailyOtMinutes - seventhDayOtMinutes,
  );
  const overtimeMinutes = dailyOtMinutes + seventhDayOtMinutes + weeklyOtMinutes;
  return {
    regularMinutes: totalNetMinutes - overtimeMinutes,
    overtimeMinutes,
    totalMinutes: totalNetMinutes,
  };
}

/* ------------------------------------------------------------------ */
/* Punch guards                                                         */
/* ------------------------------------------------------------------ */

/**
 * The currently open "in" punch, if any. Only punches at or before nowIso
 * count — a future-dated "in" is out-of-band data, not an open session.
 * Callers pass ONE staff member's punches; the helpers don't filter by staff.
 */
function openInPunch(punches: HrPunch[], nowIso?: string): HrPunch | null {
  const cutoff = nowIso === undefined ? null : parseTime(nowIso);
  const relevant =
    cutoff === null
      ? punches
      : punches.filter((p) => parseTime(p.punchedAt) <= cutoff);
  // T278: the same session walk as the timecard and the kiosk — an "out"
  // closes the open session even after a repeat clock-in (the old LIFO stack
  // left the first "in" open there, disagreeing with the kiosk).
  const steps = walkSessions(relevant);
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step.type === "session") return step.out === null ? step.in : null;
  }
  return null;
}

/**
 * Throws when the staff member already has an open clock-in.
 * Message is user-facing (shown on the kiosk "already clocked in" state).
 */
export function validateClockIn(punches: HrPunch[], nowIso: string): void {
  if (openInPunch(punches, nowIso) !== null) {
    throw new Error("Already clocked in — clock out first.");
  }
}

/**
 * Throws when there is no open clock-in to close.
 * Message is user-facing (shown on the kiosk "nothing to close" state).
 */
export function validateClockOut(punches: HrPunch[]): void {
  if (openInPunch(punches) === null) {
    throw new Error("No open clock-in to close.");
  }
}

/* ------------------------------------------------------------------ */
/* Exception detection                                                  */
/* ------------------------------------------------------------------ */

export type ExceptionKind =
  | "missed_punch"
  | "late_clock_in"
  | "early_clock_out"
  | "overlapping_punch"
  | "timecard_unapproved_at_lock";

export interface Exception {
  kind: ExceptionKind;
  staffId: string;
  detail: string;
  /** ISO timestamp the exception is anchored to (shift end, punch time…). */
  at: string;
}

export interface DetectExceptionsInput {
  punches: HrPunch[];
  shifts: HrShift[];
  timecardApprovals: HrTimecardApproval[];
  payPeriods: HrPayPeriod[];
  nowIso: string;
  /** Minutes after shift start before a clock-in is late. Defaults to LATE_GRACE_MINUTES. */
  lateClockInMinutes?: number;
}

/** A clock-in matches the person's own shift from this long before its start. */
export const SHIFT_MATCH_LEAD_MINUTES = 240;
/** A published shift still matches a clock-in up to this long after its end. */
export const SHIFT_MATCH_TAIL_MINUTES = 60;

/**
 * The published shift a clock-in belongs to: the one whose start is nearest.
 * Only published shifts count; draft ("scheduled") and cancelled shifts are
 * not commitments the system enforces.
 *  - The person's own shift matches from SHIFT_MATCH_LEAD_MINUTES before its
 *    start, the reach private.hr_punches_lateness already gives an early
 *    clock-in, to SHIFT_MATCH_TAIL_MINUTES after its end.
 *  - An unassigned shift at the punch's house (or with no house) matches only
 *    once it has started: an unfilled shift is nobody's to be early for.
 *  - Time clocked out by the shift's start was never for that shift.
 * A tie keeps the shift already started, then the lowest id.
 * SQL mirror: private.match_published_shift.
 */
export function findPublishedShiftForPunch(
  punch: HrPunch,
  shifts: readonly HrShift[],
  clockOut: HrPunch | null = null,
): HrShift | null {
  const punchTime = parseTime(punch.punchedAt);
  let best: { shift: HrShift; start: number; distance: number } | null = null;
  for (const shift of shifts) {
    if (shift.status !== "published") continue;
    const own = shift.staffId === punch.staffId;
    const unassignedHere =
      shift.staffId === null &&
      (shift.siteId === punch.siteId || shift.siteId === null);
    if (!own && !unassignedHere) continue;
    const start = parseTime(shift.startsAt);
    const lead = own ? SHIFT_MATCH_LEAD_MINUTES * MS_PER_MINUTE : 0;
    const windowEnd = parseTime(shift.endsAt) + SHIFT_MATCH_TAIL_MINUTES * MS_PER_MINUTE;
    if (punchTime < start - lead || punchTime > windowEnd) continue;
    if (punchTime < start && clockOut !== null && parseTime(clockOut.punchedAt) <= start) continue;
    const distance = Math.abs(start - punchTime);
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance &&
        (start < best.start || (start === best.start && shift.id < best.shift.id)))
    ) {
      best = { shift, start, distance };
    }
  }
  return best?.shift ?? null;
}

/** "HH:MM" on the agency clock — never the UTC hour of a stored instant. */
function fmtTime(iso: string): string {
  return agencyClockHHMM(iso);
}

/**
 * Scans punches, shifts, and timecard approvals for the five exception
 * kinds. Rules:
 *  - missed_punch: an "in" with no "out" whose published shift ended more
 *    than MISSED_PUNCH_GRACE_MINUTES (15) ago. Needs a published shift —
 *    an open punch with no matching shift is left for manual review.
 *  - late_clock_in: clock-in later than shift start + LATE_GRACE_MINUTES (5).
 *  - early_clock_out: clock-out earlier than shift end − LATE_GRACE_MINUTES.
 *  - overlapping_punch: an "in" recorded while a previous "in" is open.
 *  - timecard_unapproved_at_lock: pay period is locked/exported but the
 *    staff member's approval is anything other than "approved".
 * One punch can raise more than one kind (e.g. late AND missed) — kinds are
 * independent signals, not exclusive states.
 */
export function detectExceptions(input: DetectExceptionsInput): Exception[] {
  const { punches, shifts, timecardApprovals, payPeriods, nowIso } = input;
  const lateAfterMinutes = input.lateClockInMinutes ?? LATE_GRACE_MINUTES;
  const exceptions: Exception[] = [];
  const { segments, overlaps } = analyzePunches(punches);
  const now = parseTime(nowIso);

  for (const segment of segments) {
    const shift = findPublishedShiftForPunch(segment.in, shifts, segment.out);
    const staffId = segment.in.staffId;
    const clockedInLate =
      shift !== null &&
      parseTime(segment.in.punchedAt) >
        parseTime(shift.startsAt) + lateAfterMinutes * MS_PER_MINUTE;
    if (clockedInLate && shift !== null) {
      exceptions.push({
        kind: "late_clock_in",
        staffId,
        detail: `Clocked in at ${fmtTime(segment.in.punchedAt)}, ${lateAfterMinutes} minutes after the ${fmtTime(shift.startsAt)} shift start.`,
        at: segment.in.punchedAt,
      });
    }
    if (segment.out === null) {
      // Open punch: the missed-punch check needs a published shift whose end
      // plus the 15-minute grace has already passed.
      if (
        shift !== null &&
        now > parseTime(shift.endsAt) + MISSED_PUNCH_GRACE_MINUTES * MS_PER_MINUTE
      ) {
        exceptions.push({
          kind: "missed_punch",
          staffId,
          detail: `Clocked in at ${fmtTime(segment.in.punchedAt)} for the shift ending ${fmtTime(shift.endsAt)} but never clocked out.`,
          at: shift.endsAt,
        });
      }
    } else if (
      shift !== null &&
      parseTime(segment.out.punchedAt) <
        parseTime(shift.endsAt) - LATE_GRACE_MINUTES * MS_PER_MINUTE
    ) {
      exceptions.push({
        kind: "early_clock_out",
        staffId,
        detail: `Clocked out at ${fmtTime(segment.out.punchedAt)}, before the ${fmtTime(shift.endsAt)} shift end.`,
        at: segment.out.punchedAt,
      });
    }
  }

  for (const punch of overlaps) {
    exceptions.push({
      kind: "overlapping_punch",
      staffId: punch.staffId,
      detail: `Clocked in at ${fmtTime(punch.punchedAt)} while a previous clock-in was still open.`,
      at: punch.punchedAt,
    });
  }

  for (const period of payPeriods) {
    if (period.status !== "locked" && period.status !== "exported") continue;
    for (const approval of timecardApprovals) {
      if (approval.payPeriodId !== period.id) continue;
      if (approval.status === "approved") continue;
      exceptions.push({
        kind: "timecard_unapproved_at_lock",
        staffId: approval.staffId,
        detail: `Pay period ${period.startsOn} to ${period.endsOn} is ${period.status} but the timecard is "${approval.status.replace("_", " ")}".`,
        at: period.lockedAt ?? period.endsOn,
      });
    }
  }

  exceptions.sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1 : a.kind < b.kind ? -1 : 1,
  );
  return exceptions;
}

/* ------------------------------------------------------------------ */
/* Compliance roll-up                                                   */
/* ------------------------------------------------------------------ */

export interface ComplianceEvidence {
  certs: CertEvidence[];
  trainings: TrainingEvidence[];
  delegations: DelegationEvidence[];
  docAcks: { docKey: string; ackedAt: string }[];
  /**
   * HR-VERIFIED New Hire Binder wallet documents (H-18, 2026-12-05): the
   * binder item key + label of each wallet file HR has verified. A
   * "document" requirement is satisfied by a verified binder document
   * whose key or label it names, so verification on the Binder Board
   * reaches every readiness surface. Optional: bundles assembled without
   * the binder simply carry none. Files that are only uploaded (awaiting
   * verification) or returned never appear here.
   */
  binderDocuments?: { itemKey: string; label: string; verifiedAt: string }[];
}

interface CandidateEvidence {
  label: string;
  dueOn: string | null;
  note: string;
}

/**
 * Collects the evidence candidates for one requirement, routed by kind:
 *  - certificate  -> staff certificate records (expiry = expiresOn)
 *  - training     -> training completions AND delegation training completions
 *                    (a delegation course satisfies a training requirement),
 *                    and certificates HR approved for that requirement
 *  - document / acknowledgment -> document acknowledgments
 * dueEveryDays backfills a missing next-due date from the completion date
 * (completedOn + dueEveryDays); for document acks the completion is ackedAt.
 * An unparseable due date is treated as "no due date" rather than failing
 * the whole roll-up.
 */
function candidatesForRequirement(
  requirement: HrReadinessRequirement,
  evidence: ComplianceEvidence,
): CandidateEvidence[] {
  const out: CandidateEvidence[] = [];
  const key = requirement.key;
  if (requirement.kind === "certificate") {
    for (const cert of evidence.certs) {
      if (cert.requirementId !== requirement.id && !evidenceNames(key, cert.key) && !evidenceNames(key, cert.name)) continue;
      const dueOn = Number.isNaN(parseTime(cert.expiresOn)) ? null : cert.expiresOn;
      out.push({ label: cert.name, dueOn, note: cert.name });
    }
  } else if (requirement.kind === "training") {
    const dated = [...evidence.trainings, ...evidence.delegations];
    for (const training of dated) {
      if (!evidenceNames(key, training.key) && !evidenceNames(key, training.label)) continue;
      let dueOn = training.nextDueOn;
      if (!dueOn && requirement.dueEveryDays !== null) {
        dueOn = addDaysIso(training.completedOn, requirement.dueEveryDays);
      }
      if (dueOn !== null && Number.isNaN(parseTime(dueOn))) dueOn = null;
      out.push({ label: training.label, dueOn, note: training.label });
    }
    // A course certificate counts only when HR approved it for this very
    // requirement; its name alone never does. In-home checklist lines and
    // their signatures are separate records and are not touched by it.
    for (const cert of evidence.certs) {
      if (cert.requirementId !== requirement.id) continue;
      const dueOn = Number.isNaN(parseTime(cert.expiresOn)) ? null : cert.expiresOn;
      out.push({ label: cert.name, dueOn, note: cert.name });
    }
  } else {
    // "document" and "acknowledgment": satisfied by a document acknowledgment.
    for (const ack of evidence.docAcks) {
      if (!evidenceNames(key, ack.docKey)) continue;
      let dueOn: string | null = null;
      if (requirement.dueEveryDays !== null) {
        dueOn = addDaysIso(ack.ackedAt, requirement.dueEveryDays);
      }
      out.push({ label: ack.docKey, dueOn, note: ack.docKey });
    }
    if (requirement.kind === "document") {
      // A wallet document HR verified in the New Hire Binder is the
      // agency's own record of that document (H-18).
      for (const doc of evidence.binderDocuments ?? []) {
        if (!evidenceNames(key, doc.itemKey) && !evidenceNames(key, doc.label)) continue;
        let dueOn: string | null = null;
        if (requirement.dueEveryDays !== null) {
          dueOn = addDaysIso(doc.verifiedAt, requirement.dueEveryDays);
        }
        out.push({ label: doc.label, dueOn, note: `${doc.label} (verified by HR)` });
      }
    }
  }
  return out;
}

/** A record the older partial match would have counted, for review. */
function nearMissFor(
  requirement: HrReadinessRequirement,
  evidence: ComplianceEvidence,
): string | null {
  const names =
    requirement.kind === "certificate"
      ? evidence.certs.map((c) => [c.key, c.name])
      : requirement.kind === "training"
        ? [...evidence.trainings, ...evidence.delegations].map((t) => [t.key, t.label])
        : evidence.docAcks.map((a) => [a.docKey]);
  const hit = names.find((row) => row.some((name) => looselyNames(requirement.key, name)));
  return hit ? hit[hit.length - 1] : null;
}

/**
 * Rolls a staff member's readiness requirements up to per-requirement status.
 * staffId identifies the person whose (pre-filtered) evidence was passed in;
 * the function itself doesn't re-filter by staff — the API layer scopes the
 * evidence query.
 *
 *  - Requirements whose requiredRoleKeys is non-empty and doesn't include
 *    staffRoleKey are FILTERED OUT (not returned at all).
 *  - Status: complete when evidence exists and there is no due date, or the
 *    due date is more than DUE_SOON_DAYS (30) out. due_soon when the due
 *    date is within (now, now+30d]. missing_or_expired when there is no
 *    evidence, or the due date is at or before now. Boundaries: due exactly
 *    at now+30d counts as due_soon; due exactly at now counts as expired.
 *  - When several evidence rows match, the one with the latest due date wins
 *    (evidence with no due date outranks any dated evidence).
 */
export function rollupCompliance(
  staffId: string,
  staffRoleKey: string,
  requirements: HrReadinessRequirement[],
  evidence: ComplianceEvidence,
  nowIso: string,
): ReadinessResult[] {
  void staffId; // identity only — evidence is pre-filtered per staff by the caller
  const now = parseTime(nowIso);
  const soonCutoff = now + DUE_SOON_DAYS * MS_PER_DAY;
  const results: ReadinessResult[] = [];

  for (const requirement of requirements) {
    if (
      requirement.requiredRoleKeys.length > 0 &&
      !requirement.requiredRoleKeys.includes(staffRoleKey)
    ) {
      continue; // not applicable to this role — excluded, not "missing"
    }
    const candidates = candidatesForRequirement(requirement, evidence);
    if (candidates.length === 0) {
      const nearMiss = nearMissFor(requirement, evidence);
      results.push({
        requirement,
        status: "missing_or_expired",
        evidenceNote: nearMiss
          ? `No matching evidence. Review "${nearMiss}" — its name does not cover this requirement.`
          : "No evidence on file",
        dueOn: null,
      });
      continue;
    }
    // Latest due date wins; no-due-date evidence outranks dated evidence.
    let best = candidates[0];
    for (const candidate of candidates.slice(1)) {
      const bestDue = best.dueOn === null ? Infinity : parseTime(best.dueOn);
      const candDue = candidate.dueOn === null ? Infinity : parseTime(candidate.dueOn);
      if (candDue > bestDue) best = candidate;
    }
    if (best.dueOn === null) {
      results.push({
        requirement,
        status: "complete",
        evidenceNote: `${best.note} — on file`,
        dueOn: null,
      });
      continue;
    }
    const due = parseTime(best.dueOn);
    if (due <= now) {
      results.push({
        requirement,
        status: "missing_or_expired",
        evidenceNote: `${best.note} — expired ${best.dueOn.slice(0, 10)}`,
        dueOn: best.dueOn,
      });
    } else if (due <= soonCutoff) {
      results.push({
        requirement,
        status: "due_soon",
        evidenceNote: `${best.note} — due ${best.dueOn.slice(0, 10)}`,
        dueOn: best.dueOn,
      });
    } else {
      results.push({
        requirement,
        status: "complete",
        evidenceNote: `${best.note} — current through ${best.dueOn.slice(0, 10)}`,
        dueOn: best.dueOn,
      });
    }
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Payroll CSV export                                                   */
/* ------------------------------------------------------------------ */

export interface PayrollRow {
  /** The staff member's internal id (profile UUID). Never written to the CSV. */
  employeeId: string;
  /**
   * T261: the staff member's payroll EMPLOYEE NUMBER (a whole number, 100
   * and up, unique within the agency — hr_staff_employee_numbers). This is
   * what the CSV's employee_id column carries: Paycor / ADP / Gusto key on
   * a simple employee number, never on an internal UUID.
   */
  employeeNumber: number;
  employeeEmail: string;
  employeeName: string;
  periodStart: string;
  periodEnd: string;
  regularHours: number;
  overtimeHours: number;
  ptoHours: number;
  sickHours: number;
  vacationHours: number;
  bereavementHours: number;
  totalHours: number;
  /** D53: the site these hours were worked at (null = no site on the punches, or leave). */
  siteId?: string | null;
  siteName?: string | null;
  /**
   * D53: the staff member's hourly pay rate AT THIS SITE, as an exact
   * decimal string (normalizePayRate). Null = no rate on file for that
   * person at that site — the cell is written EMPTY, never 0, so the
   * payroll processor falls back to the employee's default rate instead of
   * paying $0. An input for the processor only: Complyrer computes no pay.
   */
  payRate?: string | null;
}

/* ------------------------------------------------------------------ */
/* D53: per-site pay rates (inputs for the payroll processor only)      */
/* ------------------------------------------------------------------ */

/**
 * One staff member's hourly pay rate at one site (hr_staff_site_pay_rates).
 * The staff-per-site assignment is the unit: one person can hold a
 * different rate at each home. The rate is money, so it travels as an
 * exact decimal STRING end to end (numeric(12,4) in the database, read
 * back as text) — never a JS float. There is no effective dating: the
 * export applies the current rate (see D53 report).
 */
export interface HrStaffSitePayRate {
  id: string;
  agencyId: string;
  staffId: string;
  siteId: string;
  /** Exact decimal string, e.g. "17.50" or "15.375". */
  hourlyRate: string;
  updatedBy: string | null;
  updatedAt: string;
}

/** Same bound as the database check (hr_staff_site_pay_rates_rate_range). */
export const MAX_HOURLY_PAY_RATE = 10_000;

/**
 * Validates a typed hourly rate and returns its canonical exact decimal
 * string (up to 4 decimal places, trailing zeros after the cents trimmed:
 * "$17.5" -> "17.50", "15.3750" -> "15.375"). Throws a plain-language
 * error for anything that is not a positive amount. Pure string handling:
 * the amount never passes through a float, so nothing is rounded.
 */
export function normalizePayRate(input: string): string {
  const raw = input.trim().replace(/^\$\s*/, "").replace(/,/g, "");
  const match = /^(\d{1,8})(?:\.(\d{0,4}))?$/.exec(raw);
  if (!match) {
    throw new Error("Enter the hourly rate as an amount, like 17.50 (up to 4 decimal places).");
  }
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = (match[2] ?? "").replace(/0+$/, "").padEnd(2, "0");
  const canonical = `${whole}.${fraction}`;
  if (/^0\.0+$/.test(canonical)) throw new Error("The hourly rate must be more than $0.");
  if (Number(whole) >= MAX_HOURLY_PAY_RATE) {
    throw new Error(`The hourly rate must be less than $${MAX_HOURLY_PAY_RATE.toLocaleString("en-US")}.`);
  }
  return canonical;
}

/**
 * Display/CSV form of a stored rate: at least two decimals, and every
 * stored digit kept — money never truncates ("15.3750" -> "15.375",
 * "17.5" -> "17.50"). Input that is not a decimal string is returned as-is
 * rather than reformatted through a float.
 */
export function formatPayRate(rate: string): string {
  const match = /^(-?\d+)(?:\.(\d*))?$/.exec(rate.trim());
  if (!match) return rate.trim();
  const fraction = (match[2] ?? "").replace(/0+$/, "").padEnd(2, "0");
  return `${match[1]}.${fraction}`;
}

/** The rate on file for a staff member at a site, or null. */
export function payRateFor(
  rates: readonly Pick<HrStaffSitePayRate, "staffId" | "siteId" | "hourlyRate">[],
  staffId: string,
  siteId: string | null | undefined,
): string | null {
  if (!siteId) return null;
  return rates.find((r) => r.staffId === staffId && r.siteId === siteId)?.hourlyRate ?? null;
}

/* ------------------------------------------------------------------ */
/* T261: payroll employee numbers                                       */
/* ------------------------------------------------------------------ */

/**
 * One staff member's payroll employee number (hr_staff_employee_numbers).
 * Assigned by the database when the membership is created (existing staff
 * were backfilled from 100 in creation order); unique within the agency
 * and never reused. Editable in Payroll → Pay settings.
 */
export interface HrStaffEmployeeNumber {
  agencyId: string;
  staffId: string;
  employeeNumber: number;
  updatedBy: string | null;
  updatedAt: string;
}

/** Same bounds as the database check (hr_staff_employee_numbers_range). */
export const MIN_EMPLOYEE_NUMBER = 100;
export const MAX_EMPLOYEE_NUMBER = 999_999_999;

export const EMPLOYEE_NUMBER_RANGE_MESSAGE = "Employee numbers are whole numbers from 100 up.";

/** True for a whole number inside the allowed range. */
export function isValidEmployeeNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_EMPLOYEE_NUMBER &&
    value <= MAX_EMPLOYEE_NUMBER
  );
}

/**
 * Validates a typed employee number ("  104 " -> 104). Throws a plain
 * message for anything that is not a whole number from 100 up.
 */
export function normalizeEmployeeNumber(input: string | number): number {
  const raw = String(input).trim();
  if (!/^\d{1,9}$/.test(raw)) throw new Error(EMPLOYEE_NUMBER_RANGE_MESSAGE);
  const value = Number(raw);
  if (!isValidEmployeeNumber(value)) throw new Error(EMPLOYEE_NUMBER_RANGE_MESSAGE);
  return value;
}

/** The message shown when a number is already held (or was held) by someone else. */
export function employeeNumberTakenMessage(employeeNumber: number): string {
  return `Employee number ${employeeNumber} is already taken in this agency. Numbers are never reused — choose a different number.`;
}

/**
 * Maps a failed employee-number write to a human message. Never returns
 * backend text: every database error code the write can raise has its own
 * sentence, and anything else is a plain retry message.
 */
export function employeeNumberWriteMessage(
  error: { code?: string | null } | null | undefined,
  employeeNumber: number,
): string {
  switch (error?.code) {
    case "23505":
      return employeeNumberTakenMessage(employeeNumber);
    case "23514":
    case "22003":
      return EMPLOYEE_NUMBER_RANGE_MESSAGE;
    case "42501":
      return "You don't have permission to change employee numbers.";
    case "22023":
      return "That person is not a member of this agency.";
    default:
      return "Could not save the employee number. Please try again.";
  }
}

/**
 * The employee numbers for the people being exported. Reads the numbers on
 * file; anyone without one is given the next number by the server
 * (ensureEmployeeNumbers — a permission-checked write that persists the
 * number and logs it to Activity), never invented here. Throws rather than
 * return a person without a valid number: the export must never write a
 * blank or a UUID in employee_id.
 */
export async function resolvePayrollEmployeeNumbers(
  store: {
    listEmployeeNumbers(): Promise<HrStaffEmployeeNumber[]>;
    ensureEmployeeNumbers(
      staffIds: string[],
    ): Promise<Pick<HrStaffEmployeeNumber, "staffId" | "employeeNumber">[]>;
  },
  staffIds: readonly string[],
): Promise<Map<string, number>> {
  const wanted = [...new Set(staffIds)];
  const numbers = new Map<string, number>();
  if (wanted.length === 0) return numbers;
  const want = new Set(wanted);
  for (const row of await store.listEmployeeNumbers()) {
    if (!want.has(row.staffId)) continue;
    if (isValidEmployeeNumber(row.employeeNumber)) numbers.set(row.staffId, row.employeeNumber);
  }
  const missing = wanted.filter((id) => !numbers.has(id));
  if (missing.length > 0) {
    for (const row of await store.ensureEmployeeNumbers(missing)) {
      if (isValidEmployeeNumber(row.employeeNumber)) numbers.set(row.staffId, row.employeeNumber);
    }
  }
  if (wanted.some((id) => !numbers.has(id))) {
    throw new Error(
      "Some staff in this export have no employee number and one could not be assigned. Nothing was exported — check Payroll → Pay settings and try again.",
    );
  }
  return numbers;
}

const PAYROLL_CSV_HEADERS = [
  "employee_id",
  "employee_email",
  "employee_name",
  "period_start",
  "period_end",
  "regular_hours",
  "overtime_hours",
  "pto_hours",
  "sick_hours",
  "vacation_hours",
  "bereavement_hours",
  "total_hours",
  // D53: appended (not inserted) so positional import templates built on
  // the original twelve columns keep working.
  "site_id",
  "site_name",
  "pay_rate",
] as const;

/**
 * Serializes payroll rows to CSV. The hours are passed in as already-computed
 * decimals (regular/overtime from summarizeTimecard minutes ÷ 60, PTO/sick
 * from approved time-off requests) — this function only escapes and formats.
 * Hours print trimmed ("40", "37.5") rather than forced to two decimals so
 * imports don't choke on "40.00" vs "40" mismatches.
 */
function csvEscapeCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function formatHours(hours: number): string {
  return String(Math.round(hours * 100) / 100);
}

/**
 * Builds the payroll export CSV.
 *
 * Vendor mapping (why these columns): Paycor, ADP, and Gusto all offer a
 * generic "hours import" shaped as one row per employee per pay period with
 * an employee identifier plus hour buckets — that shape is the common
 * denominator captured here, so the same file works as the starting point
 * for any of the three:
 *  - employee_id / employee_email: the stable employee identifier. Paycor
 *    matches on employee ID (email as fallback); ADP's batch import keys on
 *    the employee/company code; Gusto matches on email. T261: employee_id
 *    is the staff member's EMPLOYEE NUMBER (100+, unique per agency,
 *    editable in Pay settings so it can match the processor's own ID) —
 *    never the internal UUID; email is the human fallback.
 *  - period_start / period_end: the pay period the hours belong to (maps to
 *    the pay-period selector in each vendor's import; all three reject rows
 *    outside an open period).
 *  - regular_hours / overtime_hours: map to the vendor's REG and OT earnings
 *    codes. Overtime here is weekly-FLSA overtime from summarizePayPeriod.
 *  - pto / sick / vacation / bereavement_hours: map to the vendor's leave
 *    earnings codes; source is approved time-off requests (paidLeaveHours in
 *    payPeriod.ts), not punches.
 *  - total_hours: informational checksum (the sum of every hour bucket on
 *    the row); vendors recompute from the buckets, but the column lets
 *    payroll spot a bad row before importing.
 *  - site_id / site_name / pay_rate (D53): one row per employee per SITE
 *    worked in the period (payrollRowsForStaff, payrollSites.ts), carrying
 *    the employee's hourly rate at that site — the vendors' "rate override"
 *    / per-line rate on an hours import, so a multi-site week blends from
 *    correct inputs. Overtime is attributed to the site where the hours
 *    past the threshold were worked (chronological). Leave hours ride the
 *    row with no site and no rate (paid at the employee's default rate).
 *    A missing rate is an EMPTY cell, never 0. Complyrer computes no gross
 *    and no premium: the processor does (including the FLSA weighted
 *    regular rate for overtime across two rates).
 * Verify the column mapping against the vendor's import template on first
 * use — earnings-code names differ per tenant.
 */
export function buildPayrollCsvExport(rows: PayrollRow[]): string {
  const lines = [PAYROLL_CSV_HEADERS.join(",")];
  for (const row of rows) {
    // T261: employee_id is always a real employee number — a row without
    // one stops the export rather than write a blank or a UUID.
    if (!isValidEmployeeNumber(row.employeeNumber)) {
      throw new Error(
        `${row.employeeName || "A staff member"} has no employee number, so the payroll file was not created. Set one in Payroll → Pay settings and export again.`,
      );
    }
    lines.push(
      [
        String(row.employeeNumber),
        csvEscapeCell(row.employeeEmail),
        csvEscapeCell(row.employeeName),
        csvEscapeCell(row.periodStart),
        csvEscapeCell(row.periodEnd),
        formatHours(row.regularHours),
        formatHours(row.overtimeHours),
        formatHours(row.ptoHours),
        formatHours(row.sickHours),
        formatHours(row.vacationHours),
        formatHours(row.bereavementHours),
        formatHours(row.totalHours),
        csvEscapeCell(row.siteId ?? ""),
        csvEscapeCell(row.siteName ?? ""),
        row.payRate ? csvEscapeCell(formatPayRate(row.payRate)) : "",
      ].join(","),
    );
  }
  return lines.join("\n");
}

/**
 * ============================================================================
 * HR-STAFFING (2026-09-16): recurring staffing patterns.
 * ============================================================================
 *
 * Replaces the free-text staffing spreadsheet. One pattern = one staff
 * member's recurring weekly assignment: a set of weekdays plus one or more
 * time windows per day ("HH:MM" 24-hour), an optional house (site) or served
 * individual, service tags (e.g. "In-Home Respite"), and flags.
 *
 * Overnight attribution decision: a window whose end is earlier than (or
 * equal to) its start spans midnight (e.g. 23:00-07:00 = 8 hours). Hours are
 * counted in full on the day the window STARTS, matching how the spreadsheet
 * records overnight shifts ("Thu OVN 10:30p-6:30a" counts Thursday's row).
 * Dated hr_shifts remain the source of truth for actual coverage; patterns
 * describe the recurring plan.
 */

/** One daily time window, 24-hour "HH:MM". end <= start means overnight. */
export interface StaffingWindow {
  start: string;
  end: string;
}

export interface HrStaffingPattern {
  id: string;
  agencyId: string;
  siteId: string | null;
  staffId: string;
  /** Display hint populated by the store (join to profiles); not a column. */
  staffName?: string | null;
  individualId: string | null;
  /** Display hint for the served individual or program; not a column. */
  individualName?: string | null;
  /** Display hint for the house/site name; not a column. */
  siteName?: string | null;
  shiftLabel: string | null;
  /** 0 = Sunday .. 6 = Saturday. */
  days: number[];
  windows: StaffingWindow[];
  weeklyHours: number;
  serviceTags: string[];
  requiresIsdTraining: boolean;
  onCall: boolean;
  notes: string | null;
  /** YYYY-MM-DD */
  effectiveFrom: string;
  /** YYYY-MM-DD, null = open-ended */
  effectiveTo: string | null;
  active: boolean;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOfDay(hhmm: string): number {
  const m = TIME_RE.exec(hhmm);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Duration of one window in minutes. Overnight (end <= start) spans midnight. */
export function staffingWindowMinutes(window: StaffingWindow): number {
  const start = minutesOfDay(window.start);
  const end = minutesOfDay(window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return NaN;
  if (end === start) return 0;
  return end > start ? end - start : end - start + 24 * 60;
}

/** Weekly hours implied by days x windows. Rounds to 2 decimals. */
export function computePatternWeeklyHours(
  days: number[],
  windows: StaffingWindow[],
): number {
  const perDay = windows.reduce((sum, w) => {
    const mins = staffingWindowMinutes(w);
    return sum + (Number.isFinite(mins) ? mins : 0);
  }, 0);
  return Math.round(((perDay / 60) * days.length + Number.EPSILON) * 100) / 100;
}

function windowsOverlap(a: StaffingWindow, b: StaffingWindow): boolean {
  // Expand each window into [start, end) minute ranges on a 48h line so
  // overnight windows compare correctly; overlap if ranges intersect.
  const ranges = (w: StaffingWindow): Array<[number, number]> => {
    const s = minutesOfDay(w.start);
    const e = minutesOfDay(w.end);
    if (e > s) return [[s, e]];
    return [
      [s, s + (e - s + 24 * 60)],
      [s - 24 * 60, e],
    ];
  };
  for (const [s1, e1] of ranges(a)) {
    for (const [s2, e2] of ranges(b)) {
      if (s1 < e2 && s2 < e1) return true;
    }
  }
  return false;
}

export interface StaffingPatternInput {
  staffId: string;
  days: number[];
  windows: StaffingWindow[];
  weeklyHours: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/**
 * Validate a staffing pattern form. Returns error messages; empty = valid.
 * Checks: staff chosen, >=1 day, >=1 well-formed window, no zero-length or
 * overlapping windows, stored weekly_hours matches days x windows (within
 * 0.01), effective dates sane.
 */
export function validateStaffingPattern(input: StaffingPatternInput): string[] {
  const errors: string[] = [];
  if (!input.staffId) errors.push("Choose a staff member.");
  if (input.days.length === 0) {
    errors.push("Choose at least one day of the week.");
  } else if (input.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    errors.push("Days must be 0 (Sunday) through 6 (Saturday).");
  }
  if (input.windows.length === 0) {
    errors.push("Add at least one time window.");
  }
  input.windows.forEach((w, i) => {
    const label = `Window ${i + 1}`;
    if (!TIME_RE.test(w.start) || !TIME_RE.test(w.end)) {
      errors.push(`${label}: use 24-hour HH:MM times.`);
      return;
    }
    if (staffingWindowMinutes(w) === 0) {
      errors.push(`${label}: start and end cannot be the same time.`);
    }
  });
  for (let i = 0; i < input.windows.length; i++) {
    for (let j = i + 1; j < input.windows.length; j++) {
      if (windowsOverlap(input.windows[i], input.windows[j])) {
        errors.push(`Windows ${i + 1} and ${j + 1} overlap.`);
      }
    }
  }
  const expected = computePatternWeeklyHours(input.days, input.windows);
  if (Math.abs(expected - input.weeklyHours) > 0.011) {
    errors.push(
      `Weekly hours should be ${expected} for the days and windows chosen.`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) {
    errors.push("Choose a valid effective-from date.");
  }
  if (
    input.effectiveTo !== null &&
    input.effectiveTo !== "" &&
    input.effectiveTo < input.effectiveFrom
  ) {
    errors.push("The end date cannot be before the start date.");
  }
  return errors;
}

/** Is the pattern in effect on the given YYYY-MM-DD date? */
export function patternCoversDate(
  pattern: Pick<HrStaffingPattern, "effectiveFrom" | "effectiveTo" | "active">,
  dateIso: string,
): boolean {
  if (!pattern.active) return false;
  if (dateIso < pattern.effectiveFrom) return false;
  if (pattern.effectiveTo && dateIso > pattern.effectiveTo) return false;
  return true;
}

/**
 * Expand a pattern into concrete per-day occurrences for a date range.
 * Each occurrence: { date, dayOfWeek, windows }. Useful for rendering the
 * schedule board and for comparing recurring coverage against dated shifts.
 */
export interface PatternOccurrence {
  date: string;
  dayOfWeek: number;
  windows: StaffingWindow[];
}

export function expandStaffingPattern(
  pattern: Pick<
    HrStaffingPattern,
    "days" | "windows" | "effectiveFrom" | "effectiveTo" | "active"
  >,
  fromIso: string,
  toIso: string,
): PatternOccurrence[] {
  const out: PatternOccurrence[] = [];
  const start = new Date(`${fromIso}T00:00:00`);
  const end = new Date(`${toIso}T00:00:00`);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!patternCoversDate(pattern, iso)) continue;
    if (!pattern.days.includes(d.getDay())) continue;
    out.push({ date: iso, dayOfWeek: d.getDay(), windows: pattern.windows });
  }
  return out;
}

/** Format "HH:MM" 24h as a friendly pill label, e.g. "7:30a" / "4:30p". */
export function formatWindowLabel(window: StaffingWindow): string {
  const fmt = (hhmm: string): string => {
    const m = TIME_RE.exec(hhmm);
    if (!m) return hhmm;
    let h = Number(m[1]);
    const min = m[2];
    const suffix = h < 12 ? "a" : "p";
    h = h % 12 === 0 ? 12 : h % 12;
    return `${h}:${min}${suffix}`;
  };
  return `${fmt(window.start)}\u2013${fmt(window.end)}`;
}

export const STAFFING_DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/* ------------------------------------------------------------------ */
/* HR-PHASE2 (2026-09-16): PTO accruals, overtime rules, shift swaps.  */
/*                                                                      */
/* Accruals: an HrAccrualPolicy grants hoursPerPeriod per pay period to  */
/* staff whose tenure falls in a band; the hr_accrual_ledger records     */
/* accruals/usage/adjustments as running-balance entries, so the         */
/* current balance is always the latest entry — no recomputation from   */
/* history is ever needed. Time-off requests for pto/sick debit the     */
/* ledger on approval and post a restoring adjustment when an approval   */
/* is later reversed.                                                   */
/*                                                                      */
/* Overtime rules are per-agency (one row). summarizeTimecard layers     */
/* daily, 7th-day, and weekly OT without double-counting; see its docs.  */
/*                                                                      */
/* Shift swaps: a requester posts an offered shift, optionally aimed at  */
/* one staffer (targetStaffId) or open; a claimer claims it, optionally  */
/* counter-offering one of their own shifts. Approving reassigns the     */
/* shifts through the store's shift-update path.                         */
/* ------------------------------------------------------------------ */

/**
 * Leave types (HR-PHASE2, extended by TIME-OFF): the accrual policies and
 * the ledger are keyed by these values, and a time-off request's `kind` is
 * one of them. "pto" is the Earned Time Off bank; "unpaid" never touches
 * the ledger. Legacy request rows used kind "other" — normalizeLeaveKind
 * maps it onto "unpaid" (it carried no balance either).
 */
export type LeaveType = "vacation" | "pto" | "sick" | "bereavement" | "unpaid";

export const LEAVE_TYPES: readonly LeaveType[] = [
  "vacation",
  "pto",
  "sick",
  "bereavement",
  "unpaid",
];

export function isLeaveType(value: unknown): value is LeaveType {
  return typeof value === "string" && (LEAVE_TYPES as readonly string[]).includes(value);
}

/** Map a stored request kind onto a LeaveType (legacy "other" → "unpaid"). */
export function normalizeLeaveKind(value: unknown): LeaveType {
  if (isLeaveType(value)) return value;
  return "unpaid";
}

/** True when approvals debit (and cancellations restore) the leave ledger. */
export function leaveTypeDebitsBalance(leaveType: LeaveType): boolean {
  return leaveType !== "unpaid";
}

export interface AccrualTenureBand {
  minYears: number;
  /** null = no upper bound. */
  maxYears: number | null;
  hoursPerPeriod: number;
}

export interface HrAccrualPolicy {
  id: string;
  agencyId: string;
  leaveType: LeaveType;
  tenureBands: AccrualTenureBand[];
  carryoverCapHours: number;
  carryoverBasis: "calendar_year" | "anniversary";
  effectiveFrom: string;
  /** null = open-ended. */
  effectiveTo: string | null;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type AccrualPolicyInput = Pick<
  HrAccrualPolicy,
  | "leaveType"
  | "tenureBands"
  | "carryoverCapHours"
  | "carryoverBasis"
  | "effectiveFrom"
  | "effectiveTo"
>;

export interface HrAccrualLedgerEntry {
  id: string;
  agencyId: string;
  staffId: string;
  payPeriodId: string | null;
  /** YYYY-MM-DD the entry belongs to. */
  periodStart: string;
  leaveType: LeaveType;
  accrued: number;
  used: number;
  adjustment: number;
  /**
   * Running balance stored when the entry was posted. INFORMATIONAL only
   * (H-04, 2026-12-05): balances are computed from the full entry chain
   * (currentLeaveBalance sums every entry's movements), so a reversal
   * posted later corrects the balance everywhere.
   */
  balance: number;
  /** The reason / description ("time-off <id>", an adjustment reason, …). */
  note: string | null;
  createdAt: string;
  /**
   * H-04: set on a REVERSING entry — the id of the original it undoes.
   * The ledger is append-only: a mistaken entry is never edited or
   * deleted; a reversal referencing it is posted instead. Absent/null on
   * every ordinary entry (and on rows written before reversals existed).
   */
  reversesEntryId?: string | null;
  /** Who posted the entry (null on system rows and legacy rows). */
  createdBy?: string | null;
  /**
   * Duplicate-submission key, unique per agency when present: one form
   * submission, one time-off debit/restore, one carryover, one reversal
   * per original. A retried or double-clicked submission reuses its key
   * and is rejected; a correction is a NEW submission (a reversal keyed on
   * its original), so it is never mistaken for a duplicate.
   */
  submissionKey?: string | null;
}

export type LedgerEntryInput = Pick<HrAccrualLedgerEntry, "staffId" | "leaveType"> &
  Partial<
    Pick<
      HrAccrualLedgerEntry,
      | "payPeriodId"
      | "periodStart"
      | "accrued"
      | "used"
      | "adjustment"
      | "note"
      | "reversesEntryId"
      | "submissionKey"
    >
  >;

export interface HrOvertimeRules {
  agencyId: string;
  weeklyThresholdHours: number;
  /** null = no daily overtime rule. */
  dailyThresholdHours: number | null;
  seventhConsecutiveDay: boolean;
  seventhDayThresholdHours: number;
  updatedBy: string | null;
  updatedAt: string;
}

export type OvertimeRulesInput = Pick<
  HrOvertimeRules,
  | "weeklyThresholdHours"
  | "dailyThresholdHours"
  | "seventhConsecutiveDay"
  | "seventhDayThresholdHours"
>;

/** Agency default when no overtime-rules row exists (FLSA weekly standard). */
export const DEFAULT_OVERTIME_RULES: Omit<
  HrOvertimeRules,
  "agencyId" | "updatedBy" | "updatedAt"
> = {
  weeklyThresholdHours: 40,
  dailyThresholdHours: null,
  seventhConsecutiveDay: false,
  seventhDayThresholdHours: 8,
};

export type ShiftSwapStatus = "pending" | "approved" | "denied" | "cancelled";

export interface HrShiftSwap {
  id: string;
  agencyId: string;
  requesterId: string;
  offeredShiftId: string;
  /** Counter-offered shift, or null for an open claim. */
  requestedShiftId: string | null;
  /** The claimer once claimed, or the direct target when created. */
  targetStaffId: string | null;
  status: ShiftSwapStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
  /** T651: who posted it, when a manager did so for the requester. */
  postedBy?: string | null;
  /** When the person in targetStaffId said yes. Null = no yes on record. */
  acceptedAt?: string | null;
}

export type ShiftSwapInput = Pick<HrShiftSwap, "offeredShiftId"> &
  Partial<Pick<HrShiftSwap, "requestedShiftId" | "targetStaffId">> & {
    /** T651: a schedule manager posts this person's shift for them. */
    onBehalfOfStaffId?: string | null;
  };

/**
 * Completed full years of service as of a YYYY-MM-DD date. Floors to whole
 * years (anniversary not yet reached doesn't count); never negative.
 * Unparseable dates yield 0 rather than NaN.
 */
export function yearsOfService(hireDate: string, asOf: string): number {
  const hire = hireDate.slice(0, 10).split("-").map(Number);
  const ref = asOf.slice(0, 10).split("-").map(Number);
  if (
    hire.length !== 3 ||
    ref.length !== 3 ||
    hire.some((n) => !Number.isFinite(n)) ||
    ref.some((n) => !Number.isFinite(n))
  ) {
    return 0;
  }
  let years = ref[0] - hire[0];
  if (ref[1] < hire[1] || (ref[1] === hire[1] && ref[2] < hire[2])) {
    years -= 1;
  }
  return Math.max(0, years);
}

/**
 * Validate an accrual-policy form. Returns error messages; empty = valid.
 * Bands must be sorted by minYears, non-overlapping (a band's interval is
 * [minYears, maxYears), null max = infinity), minYears >= 0,
 * hoursPerPeriod >= 0.
 */
export function validateAccrualPolicy(input: AccrualPolicyInput): string[] {
  const errors: string[] = [];
  if (!isLeaveType(input.leaveType)) {
    errors.push("Choose a leave type.");
  }
  if (input.tenureBands.length === 0) {
    errors.push("Add at least one tenure band.");
  }
  input.tenureBands.forEach((band, i) => {
    const label = `Band ${i + 1}`;
    if (!Number.isFinite(band.minYears) || band.minYears < 0) {
      errors.push(`${label}: minimum years must be 0 or more.`);
    }
    if (!Number.isFinite(band.hoursPerPeriod) || band.hoursPerPeriod < 0) {
      errors.push(`${label}: hours per period must be 0 or more.`);
    }
    if (
      band.maxYears !== null &&
      (!Number.isFinite(band.maxYears) || band.maxYears <= band.minYears)
    ) {
      errors.push(`${label}: maximum years must be above minimum years.`);
    }
  });
  for (let i = 1; i < input.tenureBands.length; i++) {
    if (input.tenureBands[i].minYears < input.tenureBands[i - 1].minYears) {
      errors.push("Tenure bands must be sorted by minimum years.");
      break;
    }
  }
  for (let i = 1; i < input.tenureBands.length; i++) {
    const prev = input.tenureBands[i - 1];
    if (prev.maxYears === null || prev.maxYears > input.tenureBands[i].minYears) {
      errors.push(`Band ${i} overlaps band ${i + 1}.`);
    }
  }
  if (!Number.isFinite(input.carryoverCapHours) || input.carryoverCapHours < 0) {
    errors.push("Carryover cap must be 0 hours or more.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) {
    errors.push("Choose a valid effective-from date.");
  }
  if (
    input.effectiveTo !== null &&
    input.effectiveTo !== "" &&
    input.effectiveTo < input.effectiveFrom
  ) {
    errors.push("The end date cannot be before the start date.");
  }
  return errors;
}

/**
 * Hours-per-period for a staff member with the given completed years of
 * service. First band whose [minYears, maxYears) contains the tenure wins;
 * 0 when no band matches.
 */
export function accrualRateForTenure(
  policy: Pick<HrAccrualPolicy, "tenureBands">,
  years: number,
): number {
  for (const band of policy.tenureBands) {
    if (years >= band.minYears && (band.maxYears === null || years < band.maxYears)) {
      return band.hoursPerPeriod;
    }
  }
  return 0;
}

/**
 * Hours accrued for one pay period under a policy. One rate per pay period:
 * the rate for the staff member's tenure band, earned in full each period.
 */
export function accruedHoursForPeriod(
  policy: Pick<HrAccrualPolicy, "tenureBands">,
  years: number,
): number {
  return accrualRateForTenure(policy, years);
}

/**
 * Split a year-end balance into carried and forfeited hours under a
 * carryover cap. Negative balances carry nothing and forfeit nothing.
 */
export function applyCarryover(
  balance: number,
  capHours: number,
): { carried: number; forfeited: number } {
  const positive = Math.max(0, balance);
  const carried = Math.min(positive, Math.max(0, capHours));
  return { carried, forfeited: positive - carried };
}

/** An entry's movement: accrued − used + adjustment. */
export function ledgerEntryNet(
  entry: Pick<HrAccrualLedgerEntry, "accrued" | "used" | "adjustment">,
): number {
  return entry.accrued - entry.used + entry.adjustment;
}

/**
 * Current leave balance, computed from the FULL entry chain (H-04,
 * 2026-12-05): the sum of every entry's movement for that leave type —
 * originals and reversals alike — so a reversed mistake nets to zero
 * wherever a balance is shown, whatever order entries were posted in.
 * 0 when no entries. (It used to read the stored running balance of the
 * latest row, which a correction posted later could never fix.)
 */
export function currentLeaveBalance(
  entries: HrAccrualLedgerEntry[],
  leaveType: LeaveType,
): number {
  let total = 0;
  for (const entry of entries) {
    if (entry.leaveType !== leaveType) continue;
    total += ledgerEntryNet(entry);
  }
  // Round away binary noise from fractional hours (0.1 + 0.2 …).
  return Math.round(total * 1000) / 1000;
}

/* -------------------- Ledger history + reversals (H-04) -------------------- */

/** Chain order: period, then posting time. */
export function compareLedgerEntries(a: HrAccrualLedgerEntry, b: HrAccrualLedgerEntry): number {
  if (a.periodStart !== b.periodStart) return a.periodStart < b.periodStart ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return 0;
}

export interface LedgerHistoryRow {
  entry: HrAccrualLedgerEntry;
  /** Movement of this entry (accrued − used + adjustment). */
  net: number;
  /** Chain balance after this entry, for its leave type. */
  runningBalance: number;
  /** The original this entry reverses (reversal rows only). */
  reverses: HrAccrualLedgerEntry | null;
  /** The reversal that undid this entry, when one exists. */
  reversedBy: HrAccrualLedgerEntry | null;
}

/**
 * The ledger as history: every entry in chain order with its running
 * balance, each original linked to its reversal and each reversal to its
 * original. Nothing is hidden — a reversed entry stays in the history.
 */
export function ledgerHistory(
  entries: HrAccrualLedgerEntry[],
  leaveType?: LeaveType,
): LedgerHistoryRow[] {
  const scoped = entries
    .filter((e) => !leaveType || e.leaveType === leaveType)
    .slice()
    .sort(compareLedgerEntries);
  const byId = new Map(scoped.map((e) => [e.id, e]));
  const reversalOf = new Map<string, HrAccrualLedgerEntry>();
  for (const entry of scoped) {
    if (entry.reversesEntryId) reversalOf.set(entry.reversesEntryId, entry);
  }
  const running = new Map<LeaveType, number>();
  return scoped.map((entry) => {
    const net = ledgerEntryNet(entry);
    const next = Math.round(((running.get(entry.leaveType) ?? 0) + net) * 1000) / 1000;
    running.set(entry.leaveType, next);
    return {
      entry,
      net,
      runningBalance: next,
      reverses: entry.reversesEntryId ? byId.get(entry.reversesEntryId) ?? null : null,
      reversedBy: reversalOf.get(entry.id) ?? null,
    };
  });
}

export const LEDGER_DUPLICATE_ERROR =
  "This entry was already posted — the duplicate submission was not added.";
export const LEDGER_ALREADY_REVERSED_ERROR =
  "This entry has already been reversed. Each entry can be reversed once.";
export const LEDGER_REVERSAL_OF_REVERSAL_ERROR =
  "A reversing entry cannot itself be reversed — post a new entry instead.";
export const LEDGER_REVERSAL_REASON_ERROR =
  "Say why this entry is being reversed — the reason is recorded on the ledger.";
export const LEDGER_ENTRY_NOT_FOUND_ERROR = "That ledger entry was not found.";

/**
 * Why a reversal of `original` would be refused (empty = allowed):
 * a reversal must name its original, carry a reason, never reverse a
 * reversal, and never reverse the same entry twice.
 */
export function validateLedgerReversal(
  entries: HrAccrualLedgerEntry[],
  original: HrAccrualLedgerEntry | null | undefined,
  reason: string,
): string[] {
  if (!original) return [LEDGER_ENTRY_NOT_FOUND_ERROR];
  const errors: string[] = [];
  if (original.reversesEntryId) errors.push(LEDGER_REVERSAL_OF_REVERSAL_ERROR);
  if (entries.some((e) => e.reversesEntryId === original.id)) {
    errors.push(LEDGER_ALREADY_REVERSED_ERROR);
  }
  if (!reason.trim()) errors.push(LEDGER_REVERSAL_REASON_ERROR);
  return errors;
}

/**
 * The reversing entry for `original`: the exact opposite movement, booked
 * to the original's period (so period sums correct too), linked by id,
 * with the reason as its note and a submission key that makes a second
 * reversal of the same entry a duplicate.
 */
export function buildLedgerReversal(
  original: HrAccrualLedgerEntry,
  reason: string,
): LedgerEntryInput {
  return {
    staffId: original.staffId,
    leaveType: original.leaveType,
    payPeriodId: original.payPeriodId,
    periodStart: original.periodStart,
    accrued: 0,
    used: 0,
    adjustment: -ledgerEntryNet(original),
    note: reason.trim(),
    reversesEntryId: original.id,
    submissionKey: `reversal:${original.id}`,
  };
}

/**
 * The duplicate guard the stores apply before posting (the database
 * enforces the same rules with unique indexes): a submission key already
 * on the ledger, or a second reversal of the same original, is refused.
 */
export function ledgerDuplicateError(
  entries: HrAccrualLedgerEntry[],
  input: LedgerEntryInput,
): string | null {
  if (input.submissionKey && entries.some((e) => e.submissionKey === input.submissionKey)) {
    return input.reversesEntryId ? LEDGER_ALREADY_REVERSED_ERROR : LEDGER_DUPLICATE_ERROR;
  }
  if (input.reversesEntryId && entries.some((e) => e.reversesEntryId === input.reversesEntryId)) {
    return LEDGER_ALREADY_REVERSED_ERROR;
  }
  return null;
}

/**
 * Hours a time-off request consumes: inclusive calendar days × hoursPerDay
 * (default 8). Throws on an unparseable or inverted date range.
 */
export function timeOffRequestHours(
  startsOn: string,
  endsOn: string,
  hoursPerDay = 8,
): number {
  const start = new Date(`${startsOn}T00:00:00`);
  const end = new Date(`${endsOn}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("Invalid time-off date range.");
  }
  const days = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1;
  if (days < 1) {
    throw new Error("The end date cannot be before the start date.");
  }
  return days * hoursPerDay;
}

/**
 * Check a time-off request against the leave balance. Blocks (ok: false)
 * when the request exceeds the balance; warns when the request would leave
 * fewer than 8 hours. Messages are user-facing.
 */
export function validateTimeOffBalance(
  requestHours: number,
  balance: number,
  leaveType: LeaveType,
): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (requestHours - balance > 1e-9) {
    errors.push(
      `Not enough ${leaveType} balance: this request needs ${requestHours}h but only ${balance}h is available.`,
    );
  } else {
    const remaining = Math.round((balance - requestHours) * 100) / 100;
    if (remaining < 8) {
      warnings.push(
        `Only ${remaining}h of ${leaveType} will remain after this request.`,
      );
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/* --------------------- time-off request lifecycle --------------------- */
/* TIME-OFF: the full request workflow on top of the PHASE2 leave banks.  */
/* Requests carry per-day hours; balances come from the accrual ledger    */
/* (currentLeaveBalance) minus the hours already pending, so what the     */
/* employee sees before submitting is what approval will debit.           */
/* ---------------------------------------------------------------------- */

/** The employee's note to their supervisor is capped at this length. */
export const TIME_OFF_NOTE_MAX = 500;
/** Default hours for one day off (the form pre-fills each day with this). */
export const TIME_OFF_DEFAULT_DAY_HOURS = 8;

const DATE_STAMP = /^\d{4}-\d{2}-\d{2}$/;

function roundHours(hours: number): number {
  return Math.round(hours * 100) / 100;
}

/** Every YYYY-MM-DD in the inclusive range; [] when invalid or inverted. */
export function datesInRange(startsOn: string, endsOn: string): string[] {
  if (!DATE_STAMP.test(startsOn) || !DATE_STAMP.test(endsOn)) return [];
  const start = new Date(`${startsOn}T00:00:00Z`);
  const end = new Date(`${endsOn}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const out: string[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += MS_PER_DAY) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Day rows for a request form: every date in the range at `hoursPerDay`,
 * with per-date overrides applied. Dates outside the range are ignored.
 */
export function buildRequestDays(
  startsOn: string,
  endsOn: string,
  hoursPerDay: number = TIME_OFF_DEFAULT_DAY_HOURS,
  overrides?: Readonly<Record<string, number>>,
): HrTimeOffRequestDay[] {
  return datesInRange(startsOn, endsOn).map((date) => ({
    date,
    hours: overrides?.[date] ?? hoursPerDay,
  }));
}

/** Total hours of a request — always the sum of its day rows. */
export function sumRequestDayHours(days: readonly HrTimeOffRequestDay[]): number {
  return roundHours(days.reduce((sum, d) => sum + (Number.isFinite(d.hours) ? d.hours : 0), 0));
}

export interface TimeOffRequestDraft {
  kind: LeaveType;
  startsOn: string;
  endsOn: string;
  /** The employee's note to their supervisor (optional). */
  reason: string;
  days: HrTimeOffRequestDay[];
}

/**
 * Validate a time-off request draft. Day rows must sit inside the range,
 * appear at most once per date, and carry 0 < hours <= 24; at least one
 * day is required. Returns user-facing problems; empty = valid.
 */
export function validateTimeOffRequest(draft: TimeOffRequestDraft): string[] {
  const errors: string[] = [];
  if (!isLeaveType(draft.kind)) errors.push("Choose a time-off type.");
  const range = datesInRange(draft.startsOn, draft.endsOn);
  if (range.length === 0) {
    errors.push("Choose a start and end date, with the end on or after the start.");
    return errors;
  }
  if ((draft.reason ?? "").length > TIME_OFF_NOTE_MAX) {
    errors.push(`The note to your supervisor is limited to ${TIME_OFF_NOTE_MAX} characters.`);
  }
  const inRange = new Set(range);
  const seen = new Set<string>();
  for (const day of draft.days ?? []) {
    if (!inRange.has(day.date)) {
      errors.push(`The day ${day.date} is outside the requested dates.`);
      continue;
    }
    if (seen.has(day.date)) {
      errors.push(`The day ${day.date} is listed twice.`);
      continue;
    }
    seen.add(day.date);
    if (!Number.isFinite(day.hours) || day.hours <= 0 || day.hours > 24) {
      errors.push(`Hours for ${day.date} must be more than 0 and no more than 24.`);
    }
  }
  if ((draft.days ?? []).length === 0) {
    errors.push("Add at least one day of time off.");
  }
  return errors;
}

/** Hours already pending approval for one staff member + leave type. */
export function pendingTimeOffHours(
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  leaveType: LeaveType,
  excludeRequestId?: string,
): number {
  return roundHours(
    requests
      .filter(
        (r) =>
          r.staffId === staffId &&
          r.kind === leaveType &&
          r.status === "pending" &&
          r.id !== excludeRequestId,
      )
      .reduce((sum, r) => sum + r.totalHours, 0),
  );
}

/** Hours already approved (and not cancelled) for one staff member + type. */
export function approvedTimeOffHours(
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  leaveType: LeaveType,
): number {
  return roundHours(
    requests
      .filter((r) => r.staffId === staffId && r.kind === leaveType && r.status === "approved")
      .reduce((sum, r) => sum + r.totalHours, 0),
  );
}

export interface TimeOffBalanceView {
  /** Ledger balance (accrued − used + adjustments) for the leave type. */
  balance: number;
  /** Hours in requests still pending a decision. */
  pendingHours: number;
  /** balance − pendingHours: what a new request can draw on right now. */
  availableHours: number;
  /** availableHours − this request's hours (the preview line). */
  projectedHours: number;
}

/**
 * The balance preview an employee sees before submitting: the ledger is
 * the source of truth; pending requests reserve hours against it.
 */
export function timeOffBalanceView(
  ledgerEntries: readonly HrAccrualLedgerEntry[],
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  leaveType: LeaveType,
  thisRequestHours = 0,
): TimeOffBalanceView {
  const balance = currentLeaveBalance([...ledgerEntries], leaveType);
  const pendingHours = pendingTimeOffHours(requests, staffId, leaveType);
  const availableHours = roundHours(balance - pendingHours);
  return {
    balance,
    pendingHours,
    availableHours,
    projectedHours: roundHours(availableHours - thisRequestHours),
  };
}

/**
 * Why the request form will not send hours past what is available (T813), or
 * null when they fit. Only ever asked of a balance that was read: an unread
 * one is not 0 hours, so the form then sends and the store, which holds the
 * balance of record, decides.
 */
export function overBalanceWarning(
  view: Pick<TimeOffBalanceView, "projectedHours"> | null,
  leaveLabel: string,
): string | null {
  if (!view || view.projectedHours >= 0) return null;
  return `This is more than your available ${leaveLabel}, so it can't be sent. Lower the hours, choose another type, or ask a manager to adjust your balance first.`;
}

/** T805: the requests this viewer can decide now. Their own waits on someone else. */
export function timeOffNeedingDecision<T extends Pick<HrTimeOffRequest, "status" | "staffId">>(
  requests: readonly T[],
  viewerId: string,
): T[] {
  return requests.filter((request) => request.status === "pending" && request.staffId !== viewerId);
}

/** Only a pending request can be decided; decisions are final. */
export function assertCanDecideTimeOff(request: Pick<HrTimeOffRequest, "status">): void {
  if (request.status !== "pending") {
    throw new Error(
      request.status === "cancelled"
        ? "This request was cancelled and can no longer be decided."
        : "This request has already been decided. Decisions are final — ask for a new request if plans change.",
    );
  }
}

/**
 * Cancellation rules: the owner may cancel their own PENDING request; a
 * manager may cancel a pending request, or an APPROVED one that has not
 * started yet — with a reason, which lands on the request and in its
 * history. Denied and cancelled requests can never change again.
 */
export function assertCanCancelTimeOff(
  request: Pick<HrTimeOffRequest, "status" | "startsOn">,
  opts: { byManager: boolean; today: string; reason?: string },
): void {
  if (request.status === "denied" || request.status === "cancelled") {
    throw new Error("This request is already closed and cannot be cancelled.");
  }
  if (request.status === "pending") return;
  // Approved from here on.
  if (!opts.byManager) {
    throw new Error("This request is approved — only a manager can cancel it.");
  }
  if (request.startsOn <= opts.today) {
    throw new Error("This time off has already started, so it can no longer be cancelled.");
  }
  if (!opts.reason?.trim()) {
    throw new Error("Add a short reason for cancelling this approved time off.");
  }
}

/* ------------------------------ shift swaps ----------------------------- */

export function shiftsOverlap(a: HrShift, b: HrShift): boolean {
  return (
    parseTime(a.startsAt) < parseTime(b.endsAt) &&
    parseTime(b.startsAt) < parseTime(a.endsAt)
  );
}

export interface ValidateShiftSwapInput {
  offeredShift: HrShift;
  requesterId: string;
  /** The requester's other shifts (the offered shift is skipped by id). */
  requesterShifts: HrShift[];
  claimerId: string;
  claimerShifts: HrShift[];
  /** The shift the claimer counter-offers, when this is a two-shift swap. */
  claimedShift?: HrShift | null;
  nowIso: string;
}

/**
 * Guard a shift swap. Returns error messages; empty = the swap may proceed.
 * Errors when the offered shift has already started, the claimer is the
 * requester themselves, the offered shift overlaps any of the claimer's
 * shifts, or the counter-offered shift overlaps any of the requester's other
 * shifts. Messages are user-facing.
 */
export function validateShiftSwap(input: ValidateShiftSwapInput): string[] {
  const errors: string[] = [];
  if (parseTime(input.offeredShift.startsAt) <= parseTime(input.nowIso)) {
    errors.push("This shift has already started and can no longer be swapped.");
  }
  if (input.claimerId === input.requesterId) {
    errors.push("You can't claim your own shift-swap posting.");
  }
  for (const shift of input.claimerShifts) {
    // The shift they give up in exchange is no clash; nor is a cancelled one.
    if (shift.id === input.claimedShift?.id || shift.status === "cancelled") continue;
    if (shift.id !== input.offeredShift.id && shiftsOverlap(input.offeredShift, shift)) {
      errors.push("The offered shift overlaps a shift the other person is already working.");
      break;
    }
  }
  if (input.claimedShift) {
    for (const shift of input.requesterShifts) {
      if (shift.id === input.claimedShift.id || shift.id === input.offeredShift.id || shift.status === "cancelled") {
        continue;
      }
      if (shiftsOverlap(input.claimedShift, shift)) {
        errors.push("The counter-offered shift overlaps a shift you're already working.");
        break;
      }
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* HR-KIOSK (2026-09-16): kiosk time clock.                            */
/*                                                                      */
/* Entities map 1:1 to the 20260916140000_hr_kiosk_timeclock migration. */
/* Interface contracts mirror the DB columns minus secrets: kiosk       */
/* tokens carry neither the raw token nor its hash; credentials carry   */
/* no PIN hash (PINs are verified server-side through                   */
/* public.verify_kiosk_pin only).                                       */
/*                                                                      */
/* Pairing note: "break_in", "break_out", and "transfer" punches are    */
/* timeline events. analyzePunches (above) skips them entirely, so a    */
/* transfer logged between an "in" and an "out" never breaks pairing.   */
/* ------------------------------------------------------------------ */

export interface HrKioskToken {
  id: string;
  agencyId: string;
  siteId: string;
  label: string | null;
  active: boolean;
  createdBy: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface HrClockCredential {
  staffId: string;
  agencyId: string;
  employeeIdNumber: string;
  failedAttempts: number;
  lockedUntil: string | null;
  pinUpdatedAt: string | null;
  updatedBy: string | null;
}

export interface HrPunchRules {
  agencyId: string;
  /** 0 = rounding off. */
  roundingMinutes: number;
  roundingApplies: "payroll" | "display_and_payroll";
  graceMinutes: number;
  autoClockoutBufferMinutes: number;
  autoApprovalScoreThreshold: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface HrMissedPunchReport {
  id: string;
  agencyId: string;
  staffId: string;
  siteId: string | null;
  workDate: string;
  claimedInAt: string | null;
  claimedOutAt: string | null;
  reason: string;
  status: "pending" | "approved" | "denied";
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

/** Mirrors the jsonb returned by public.verify_kiosk_pin. */
/**
 * T262: the verify_kiosk_credential answer (employee number + SSN last 4).
 * `bad_credential` is the ONE refusal for an unknown number and a wrong
 * last 4 alike; `credential_missing` means the staff record has no last 4
 * yet (HR must add it). The last 4 itself is never part of any answer.
 */
export type KioskCredentialFailure =
  | "bad_token"
  | "bad_credential"
  | "credential_missing"
  | "locked";

export interface KioskVerifyResult {
  ok: boolean;
  reason?: KioskCredentialFailure;
  staffId?: string;
  displayName?: string | null;
  /** The staff photo shown on the kiosk after a correct entry (null when none). */
  photoUrl?: string | null;
  /** Short-lived clock pass every kiosk punch for this sign-in must carry. */
  pass?: string | null;
  passExpiresAt?: string | null;
  attemptsLeft?: number | null;
  lockedUntil?: string | null;
}

/**
 * T262: one staff member's kiosk sign-in status, as HR sees it. Never
 * carries the digits: only where the last 4 comes from (the signed cover
 * sheet, an HR entry) or null when it is missing.
 */
export interface ClockSignInStatus {
  staffId: string;
  fullName: string;
  employeeNumber: number | null;
  last4Source: "cover_sheet" | "hr" | null;
  lockedUntil: string | null;
}

/** Agency defaults when no hr_punch_rules row exists. */
export const DEFAULT_PUNCH_RULES: Omit<
  HrPunchRules,
  "agencyId" | "updatedBy" | "updatedAt"
> = {
  roundingMinutes: 0,
  roundingApplies: "payroll",
  graceMinutes: 5,
  autoClockoutBufferMinutes: 30,
  autoApprovalScoreThreshold: 90,
};

/**
 * Round a punch timestamp to the nearest rounding_minutes bucket.
 * A rounding_minutes of 0 (or missing/invalid) means rounding is OFF: the
 * input is returned unchanged. Ties round up (half-up on the minute grid).
 * Returns an ISO instant; invalid input is returned unchanged rather than
 * throwing, so a bad row can't break a timecard summary.
 */
export function applyPunchRounding(
  punchedAt: string,
  rules: Pick<HrPunchRules, "roundingMinutes">,
): string {
  const minutes = rules?.roundingMinutes ?? 0;
  if (!Number.isFinite(minutes) || minutes <= 0) return punchedAt;
  const ms = parseTime(punchedAt);
  if (Number.isNaN(ms)) return punchedAt;
  const roundedMs = Math.round(ms / (minutes * MS_PER_MINUTE)) * minutes * MS_PER_MINUTE;
  return new Date(roundedMs).toISOString();
}

/**
 * True when a punch falls within +/- graceMinutes of the scheduled instant.
 * Boundary: exactly at the grace edge counts as within grace (grace is a
 * tolerance, not a cliff). NaN inputs yield false.
 */
export function isWithinGrace(
  punchedAt: string,
  scheduledAt: string,
  graceMinutes: number,
): boolean {
  if (!Number.isFinite(graceMinutes) || graceMinutes < 0) return false;
  const delta = parseTime(punchedAt) - parseTime(scheduledAt);
  return Number.isFinite(delta) && Math.abs(delta) <= graceMinutes * MS_PER_MINUTE;
}

/* ------------------------- kiosk exception detection ------------------------ */

export type KioskExceptionFlag =
  | "late"
  | "early"
  | "missed_punch"
  | "offline"
  | "overtime_trending"
  | "auto_clockout";

export interface KioskPunchException {
  staffId: string;
  /** The flagged punch; null for day-level flags (overtime_trending). */
  punchId: string | null;
  /** YYYY-MM-DD work date (clock-in date, or the shift's date for day rows). */
  date: string;
  flags: KioskExceptionFlag[];
  detail: string;
}

/**
 * Schedule vs actual minutes per staff-day, attributing each segment to the
 * published shift findPublishedShiftForPunch matched to its clock-in (the
 * same attribution detectPunchExceptions uses for late/early flags).
 * Only CLOSED segments participate: open punches have no known duration,
 * so they contribute no actual minutes and no variance signal.
 * Unmatched shifts/segments are skipped.
 */
function staffDayScheduleVsActual(
  punches: HrPunch[],
  shifts: HrShift[],
): Map<string, { scheduled: number; actual: number }> {
  const byStaffDay = new Map<string, { scheduled: number; actual: number }>();
  const cell = (key: string): { scheduled: number; actual: number } => {
    let row = byStaffDay.get(key);
    if (!row) {
      row = { scheduled: 0, actual: 0 };
      byStaffDay.set(key, row);
    }
    return row;
  };
  for (const segment of analyzePunches(punches).segments) {
    // Open segments carry no actual minutes AND no variance signal: with the
    // clock-out unknown, |actual - scheduled| would punish every missed
    // punch twice (the missed_punch / auto_clockout flags already cover it).
    if (segment.out === null) continue;
    const shift = findPublishedShiftForPunch(segment.in, shifts, segment.out);
    if (shift !== null) {
      const minutes = Math.max(
        0,
        Math.round(
          (parseTime(shift.endsAt) - parseTime(shift.startsAt)) / MS_PER_MINUTE,
        ),
      );
      cell(`${segment.in.staffId}|${dateKeyOf(segment.in.punchedAt)}`).scheduled += minutes;
    }
    cell(`${segment.in.staffId}|${dateKeyOf(segment.in.punchedAt)}`).actual +=
      minutesBetween(segment.in.punchedAt, segment.out.punchedAt);
  }
  return byStaffDay;
}

/**
 * Kiosk-era exception scan. Rows are keyed per punch (punchId set) or per
 * staff-day (punchId null); one punch can carry several flags — flags are
 * independent signals, not exclusive states.
 *
 * Rules (all pure/deterministic on the inputs):
 *  - offline: punch.offline is true (any kind) — recorded off-network,
 *    queued for manager review.
 *  - late: clock-in after shift start + rules.graceMinutes, anchored to the
 *    published shift that findPublishedShiftForPunch attributes the punch
 *    to. Draft/cancelled shifts never anchor (same rule as
 *    detectExceptions).
 *  - early: clock-out before shift end - rules.graceMinutes.
 *  - missed_punch: open "in" whose published shift ended more than
 *    MISSED_PUNCH_GRACE_MINUTES (15) ago — needs the published shift; an
 *    open punch with no matching shift is left for manual review.
 *  - auto_clockout: open "in" still open past shift end +
 *    rules.autoClockoutBufferMinutes — the app would auto-close it there.
 *    (A punch past the buffer also carries missed_punch: one is the
 *    policy signal, the other the pending automation.)
 *  - overtime_trending: day-level. Actual paired minutes for the staff-day
 *    exceed the published scheduled minutes for that staff-day — the shift
 *    is running into overtime territory. Open segments contribute 0.
 *
 * patterns is accepted for API parity with the kiosk workstream and is
 * reserved for future pattern-vs-actual detection; it is not read here.
 */
export function detectPunchExceptions(
  punches: HrPunch[],
  shifts: HrShift[],
  patterns: HrStaffingPattern[],
  rules: HrPunchRules,
  nowIso: string,
): KioskPunchException[] {
  void patterns; // reserved: expected-time windows come from patterns in v2
  const graceMs = Math.max(0, rules.graceMinutes ?? 0) * MS_PER_MINUTE;
  const now = parseTime(nowIso);
  const rows = new Map<string, KioskPunchException>();

  const flag = (
    staffId: string,
    punchId: string | null,
    date: string,
    kind: KioskExceptionFlag,
    detail: string,
  ): void => {
    const key = punchId ?? `day:${staffId}:${date}`;
    const existing = rows.get(key);
    if (existing) {
      if (!existing.flags.includes(kind)) existing.flags.push(kind);
      return;
    }
    rows.set(key, { staffId, punchId, date, flags: [kind], detail });
  };

  // Per-punch flags (independent of pairing).
  for (const punch of punches) {
    const date = dateKeyOf(punch.punchedAt);
    if (punch.offline === true) {
      flag(
        punch.staffId,
        punch.id,
        date,
        "offline",
        `Punch at ${fmtTime(punch.punchedAt)} was recorded offline — queued for manager review.`,
      );
    }
  }

  const { segments } = analyzePunches(punches);

  for (const segment of segments) {
    const staffId = segment.in.staffId;
    const shift = findPublishedShiftForPunch(segment.in, shifts, segment.out);
    if (shift !== null) {
      const startMs = parseTime(shift.startsAt);
      const endMs = parseTime(shift.endsAt);
      const inMs = parseTime(segment.in.punchedAt);
      if (inMs > startMs + graceMs) {
        const lateMin = Math.round((inMs - startMs) / MS_PER_MINUTE);
        flag(
          staffId,
          segment.in.id,
          dateKeyOf(segment.in.punchedAt),
          "late",
          `Clocked in ${lateMin} minute${lateMin === 1 ? "" : "s"} after the ${fmtTime(shift.startsAt)} shift start (grace ${rules.graceMinutes}).`,
        );
      }
      if (segment.out !== null) {
        const outMs = parseTime(segment.out.punchedAt);
        if (outMs < endMs - graceMs) {
          const earlyMin = Math.round((endMs - outMs) / MS_PER_MINUTE);
          flag(
            staffId,
            segment.out.id,
            dateKeyOf(segment.out.punchedAt),
            "early",
            `Clocked out ${earlyMin} minute${earlyMin === 1 ? "" : "s"} before the ${fmtTime(shift.endsAt)} shift end (grace ${rules.graceMinutes}).`,
          );
        }
      } else {
        if (now > endMs + MISSED_PUNCH_GRACE_MINUTES * MS_PER_MINUTE) {
          flag(
            staffId,
            segment.in.id,
            dateKeyOf(segment.in.punchedAt),
            "missed_punch",
            `Clocked in at ${fmtTime(segment.in.punchedAt)} for the shift ending ${fmtTime(shift.endsAt)} but never clocked out.`,
          );
        }
        const bufferMs =
          Math.max(0, rules.autoClockoutBufferMinutes ?? 0) * MS_PER_MINUTE;
        if (now > endMs + bufferMs) {
          flag(
            staffId,
            segment.in.id,
            dateKeyOf(segment.in.punchedAt),
            "auto_clockout",
            `Still clocked in past the ${fmtTime(shift.endsAt)} shift end plus the ${rules.autoClockoutBufferMinutes}-minute limit. Add the clock-out on the timecard.`,
          );
        }
      }
    }
  }

  // Day-level: overtime trending — worked more than scheduled. Same
  // attribution helper as scoreTimecard's variance so both agree.
  for (const [key, row] of staffDayScheduleVsActual(punches, shifts)) {
    if (row.actual > row.scheduled) {
      const [overtimeStaffId, overtimeDate] = key.split("|");
      flag(
        overtimeStaffId,
        null,
        overtimeDate,
        "overtime_trending",
        `Worked ${row.actual} minutes on ${overtimeDate} against ${row.scheduled} scheduled — into overtime territory.`,
      );
    }
  }

  return [...rows.values()].sort((a, b) =>
    a.date < b.date
      ? -1
      : a.date > b.date
        ? 1
        : (a.punchId ?? "") < (b.punchId ?? "")
          ? -1
          : 1,
  );
}

/* ------------------------------ timecard score ----------------------------- */

/** Penalty per kiosk exception flag; missed punches cost the most. */
const KIOSK_FLAG_PENALTIES: Record<KioskExceptionFlag, number> = {
  missed_punch: 15,
  auto_clockout: 10,
  late: 5,
  early: 5,
  overtime_trending: 8,
  offline: 3,
};

const KIOSK_VARIANCE_CAP_PER_DAY = 15;

/**
 * 0–100 timecard score. Formula:
 *   score = clamp(100 - flag penalties - variance penalty, 0, 100)
 * where flag penalties are the KIOSK_FLAG_PENALTIES above (summed over every
 * flag row from detectPunchExceptions — a punch with two flags pays twice),
 * and the variance penalty is per staff-day: |actual - scheduled| minutes
 * beyond rules.graceMinutes cost 1 point per full 10 minutes, capped at
 * KIOSK_VARIANCE_CAP_PER_DAY (15) per staff-day.
 *
 * A score >= rules.autoApprovalScoreThreshold is eligible for auto-approval
 * (the app decides; this function only scores). Without nowIso, "now" is
 * the latest punch time — open-punch checks (missed/auto-clockout) only
 * fire relative to data the caller actually passed in.
 */
export function scoreTimecard(
  punches: HrPunch[],
  shifts: HrShift[],
  rules: HrPunchRules,
  nowIso?: string,
): number {
  const effectiveNow =
    nowIso ??
    (punches.length === 0
      ? "1970-01-01T00:00:00.000Z"
      : punches.reduce((a, b) => (a.punchedAt > b.punchedAt ? a : b)).punchedAt);
  let penalty = 0;

  for (const row of detectPunchExceptions(punches, shifts, [], rules, effectiveNow)) {
    for (const kind of row.flags) penalty += KIOSK_FLAG_PENALTIES[kind];
  }

  // Schedule variance per staff-day (published shifts only; paired minutes
  // by clock-in date — the night-shift rule). Same attribution as the
  // overtime_trending flag so the score and the exception feed agree.
  for (const [, row] of staffDayScheduleVsActual(punches, shifts)) {
    const overage = Math.max(
      0,
      Math.abs(row.actual - row.scheduled) - (rules.graceMinutes ?? 0),
    );
    penalty += Math.min(KIOSK_VARIANCE_CAP_PER_DAY, Math.floor(overage / 10));
  }

  return Math.max(0, Math.min(100, 100 - penalty));
}

/* --------------------------- scheduled vs actual --------------------------- */

export interface ScheduledVsActualDay {
  /** YYYY-MM-DD. */
  date: string;
  scheduledMinutes: number;
  actualMinutes: number;
  /** actual - scheduled (negative = under-scheduled hours worked). */
  varianceMinutes: number;
}

/**
 * Per-day scheduled vs worked minutes. Scheduled counts published shifts
 * only (draft/cancelled shifts are not commitments); worked counts paired
 * in/out minutes attributed to the clock-in date (night-shift rule). Open
 * segments contribute 0. Dates are the union of shift-start dates and
 * clock-in dates, sorted ascending.
 */
export function scheduledVsActual(
  shifts: HrShift[],
  punches: HrPunch[],
): ScheduledVsActualDay[] {
  const byDate = new Map<string, { scheduled: number; actual: number }>();
  const cell = (date: string): { scheduled: number; actual: number } => {
    let row = byDate.get(date);
    if (!row) {
      row = { scheduled: 0, actual: 0 };
      byDate.set(date, row);
    }
    return row;
  };

  for (const shift of shifts) {
    if (shift.status !== "published") continue;
    cell(agencyDay(shift.startsAt)).scheduled += Math.max(
      0,
      Math.round((parseTime(shift.endsAt) - parseTime(shift.startsAt)) / MS_PER_MINUTE),
    );
  }
  for (const segment of pairPunches(punches)) {
    cell(agencyDay(segment.clockIn)).actual += segment.minutes;
  }

  return [...byDate.entries()]
    .map(([date, row]) => ({
      date,
      scheduledMinutes: row.scheduled,
      actualMinutes: row.actual,
      varianceMinutes: row.actual - row.scheduled,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/* --------------------------- auto clock-out -------------------------------- */

export interface AutoClockoutCandidate {
  punch: HrPunch;
  shift: HrShift;
  /** The time the app would auto-clock the staff out (the shift end). */
  clockOutAt: string;
}

/**
 * Open "in" punches the app should auto-clock out: the punch's published
 * shift ended more than rules.autoClockoutBufferMinutes ago. The caller
 * passes only the still-open "in" punches (via openInPunch-style filtering).
 * Punches with no matching published shift are skipped — the app leaves
 * them for manual review rather than guessing the shift.
 */
export function findAutoClockoutCandidates(
  openPunches: HrPunch[],
  shifts: HrShift[],
  rules: Pick<HrPunchRules, "autoClockoutBufferMinutes">,
  nowIso: string,
): AutoClockoutCandidate[] {
  const now = parseTime(nowIso);
  const bufferMs =
    Math.max(0, rules.autoClockoutBufferMinutes ?? 0) * MS_PER_MINUTE;
  const candidates: AutoClockoutCandidate[] = [];
  for (const punch of openPunches) {
    if (punch.kind !== "in") continue;
    const shift = findPublishedShiftForPunch(punch, shifts);
    if (shift === null) continue;
    if (now > parseTime(shift.endsAt) + bufferMs) {
      candidates.push({ punch, shift, clockOutAt: shift.endsAt });
    }
  }
  candidates.sort((a, b) =>
    a.punch.punchedAt < b.punch.punchedAt
      ? -1
      : a.punch.punchedAt > b.punch.punchedAt
        ? 1
        : 0,
  );
  return candidates;
}

/* ------------------------- missed-punch validation ------------------------- */

export interface MissedPunchReportInput {
  /** YYYY-MM-DD the missed punch belongs to. */
  workDate: string;
  claimedInAt: string | null;
  claimedOutAt: string | null;
  reason: string;
  nowIso: string;
}

/**
 * Validate a staff-submitted missed-punch report. Returns error messages;
 * empty = the report may be filed. Rules:
 *  - a clock-in time, a clock-out time, or both must be present;
 *  - the reason must not be empty;
 *  - claimed times must parse, must not be in the future, and must fall on
 *    the work date (the clock-out may roll to the next day for night
 *    shifts);
 *  - when both are present, the clock-out must be after the clock-in.
 * Messages are user-facing.
 */
export function validateMissedPunchReport(
  input: MissedPunchReportInput,
): string[] {
  const errors: string[] = [];
  if (input.claimedInAt === null && input.claimedOutAt === null) {
    errors.push("Enter a clock-in time, a clock-out time, or both.");
  }
  if (input.reason.trim().length === 0) {
    errors.push("Tell us what happened so the manager can review it.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.workDate)) {
    errors.push("Choose a valid work date.");
    return errors; // without a valid work date the day checks can't run
  }
  const now = parseTime(input.nowIso);
  const nextDay = addDaysIso(`${input.workDate}T00:00:00`, 1).slice(0, 10);

  const checkClaimed = (
    label: string,
    iso: string | null,
    allowNextDay: boolean,
  ): void => {
    if (iso === null) return;
    const ms = parseTime(iso);
    if (Number.isNaN(ms)) {
      errors.push(`${label} is not a valid time.`);
      return;
    }
    if (ms > now) {
      errors.push(`${label} is in the future — claim the time you actually worked.`);
      return;
    }
    const day = dateKeyOf(iso);
    const onWorkDate = day === input.workDate;
    const onNextDay = allowNextDay && day === nextDay;
    if (!onWorkDate && !onNextDay) {
      errors.push(`${label} must fall on ${input.workDate}${allowNextDay ? " (or the following day for a night shift)" : ""}.`);
    }
  };

  checkClaimed("The clock-in", input.claimedInAt, false);
  checkClaimed("The clock-out", input.claimedOutAt, true);

  if (input.claimedInAt !== null && input.claimedOutAt !== null) {
    const inMs = parseTime(input.claimedInAt);
    const outMs = parseTime(input.claimedOutAt);
    if (Number.isFinite(inMs) && Number.isFinite(outMs) && outMs <= inMs) {
      errors.push("The clock-out must be after the clock-in.");
    }
  }
  return errors;
}
