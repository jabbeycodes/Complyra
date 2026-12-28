/**
 * Open shifts: coverage postings staff pick up, bid on, or decline.
 *
 * Agency rules (2026-09-25):
 * - HMs/PMs post for their program site, any time in the future, as
 *   TEMPORARY (one dated shift) or PERMANENT (a recurring weekly slot).
 *   Staff trained at that site see it.
 * - HR (and administrators) post PERMANENT openings to the whole agency.
 * - Staff may work up to the agency's weekly limit (rule setting, 40 hours
 *   by default) in a work week that starts Sunday unless the agency set
 *   Monday. A pickup past the limit plus the overtime tolerance is never
 *   assigned automatically: it becomes a bid a manager approves.
 * - Permanent slots are always bids; an approved bid becomes the staff
 *   member's recurring pattern.
 *
 * The database (20260925150000_open_shifts.sql) is the authority; this module
 * mirrors its rules for labels, previews and the local demo store.
 *
 * Wording: "Individual/Individuals" only — never client/patient.
 */

import { computePatternWeeklyHours, STAFFING_DAY_LABELS, workWeekStart, type HrShift } from "./hr";
import { DEFAULT_OVERTIME_LINES, type OvertimeLines } from "./rules";
import { centralTodayIso } from "./menuRecords";
import { shiftHasEnded } from "./shiftSafeguards";

export type OpenShiftKind = "temporary" | "permanent";
export type OpenShiftAudience = "site" | "agency";
export type OpenShiftPickupMode = "first_come" | "approval";
export type OpenShiftStatus = "open" | "filled" | "cancelled";
export type OpenShiftResponseKind = "picked_up" | "requested" | "declined";

export interface HrOpenShift {
  id: string;
  agencyId: string;
  siteId: string;
  kind: OpenShiftKind;
  audience: OpenShiftAudience;
  title: string;
  /** Temporary only. */
  startsAt: string | null;
  endsAt: string | null;
  /** Permanent only: 0 = Sunday. */
  days: number[];
  windowStart: string | null;
  windowEnd: string | null;
  effectiveFrom: string | null;
  weeklyHours: number;
  notes: string;
  slots: number;
  filledCount: number;
  pickupMode: OpenShiftPickupMode;
  status: OpenShiftStatus;
  postedBy: string;
  postedByName: string;
  createdAt: string;
}

export interface HrOpenShiftResponse {
  id: string;
  openShiftId: string;
  staffId: string;
  staffName: string;
  response: OpenShiftResponseKind;
  decision: "approved" | "denied" | null;
  trainedAtSite: boolean;
  wouldBeOvertime: boolean;
  weekHoursBefore: number;
  respondedAt: string;
}

/** T650: one open posting and whether the signed-in person may take it. */
export interface OpenShiftEligibility {
  shift: HrOpenShift;
  siteName: string | null;
  /** The rule that stops them, in the database's words; null = they may. */
  blocker: string | null;
  wouldBeOvertime: boolean;
  weekHours: number;
}

/** T650: one staff member the posting's manager could expect to take it. */
export interface OpenShiftCandidate {
  staffId: string;
  staffName: string;
  blocker: string | null;
  wouldBeOvertime: boolean;
  weekHours: number;
}

/** What to do about a blocker, in plain words. */
export function blockerHelp(blocker: string): string {
  if (/^Not trained/i.test(blocker)) {
    return "You need the signed in-home training for this house first. Ask the house manager to set it up.";
  }
  if (/^Already scheduled/i.test(blocker)) return "You already work during this shift.";
  if (/^Approved time off/i.test(blocker)) return "You have approved time off during this shift.";
  if (/^Overlaps your/i.test(blocker)) return "It overlaps your regular weekly schedule.";
  return blocker;
}

/** What cancelling a posting does, for the confirmation before it happens. */
export function cancelPostingQuestion(
  shift: HrOpenShift,
  siteName: string,
  waitingBids: number | null,
): { title: string; body: string; points: string[]; confirmLabel: string; cancelLabel: string } {
  const bids =
    waitingBids === null
      ? "Any bids still waiting will not be answered."
      : waitingBids > 0
        ? `${waitingBids} ${waitingBids === 1 ? "bid is" : "bids are"} waiting and will not be answered.`
        : "No bids are waiting.";
  return {
    title: "Cancel this posting?",
    body: `${shift.title}, ${siteName}, ${describeOpenShiftWhen(shift)}`,
    points: [
      "Staff can no longer pick it up or bid on it. They are not sent a notice.",
      bids,
      shift.filledCount > 0
        ? `${shift.filledCount} already assigned ${shift.filledCount === 1 ? "person keeps" : "people keep"} the shift.`
        : "Nobody is assigned, so these hours stay without cover.",
    ],
    confirmLabel: "Yes, cancel the posting",
    cancelLabel: "Keep it open",
  };
}

/** Said right after posting: who it actually reached, not who it was meant for. */
export function postedNotice(candidates: OpenShiftCandidate[] | null): string {
  if (!candidates) return "Posted. Staff with the signed in-home training for this house can take it from Open Shifts.";
  const able = candidates.filter((row) => !row.blocker).length;
  return able === 0
    ? "Posted, but nobody can take it yet. Open Shifts shows what each person still needs."
    : `Posted. ${able} ${able === 1 ? "person" : "people"} can take it or bid on it from Open Shifts.`;
}

/**
 * What the empty "Available to you" list says. Scheduling can show uncovered
 * hours, unfilled rows and this person's own postings; none of them are
 * theirs to take, so the empty list says which it is.
 */
export function nothingAvailableText(input: {
  /** Postings a rule keeps this person from taking, listed below with why. */
  blocked: number;
  /** This person's own postings still open, listed under "Your postings". */
  ownOpen: number;
  canPost: boolean;
}): { title: string; text: string } {
  const { blocked, ownOpen, canPost } = input;
  const title = blocked + ownOpen > 0 ? "Nothing you can take right now" : "No open shifts right now";
  const parts: string[] = [];
  if (ownOpen > 0) {
    parts.push(
      `You posted ${ownOpen} ${ownOpen === 1 ? "shift that is" : "shifts that are"} still open. Staff who can take ${ownOpen === 1 ? "it see it" : "them see them"} here; you see who answered under Your postings.`,
    );
  }
  if (blocked > 0) parts.push("The shifts below are open, with the reason you can't take each one.");
  if (parts.length === 0) {
    parts.push(
      canPost
        ? "Hours that read “Not covered” or “Open, not offered to staff” on Scheduling appear here only after someone offers them."
        : "When a manager posts coverage you can take, it shows here and you get a notification.",
    );
  }
  return { title, text: parts.join(" ") };
}

/**
 * Whether dated hours can still be offered: until they start. Staff can claim
 * a posting only until its start (`isOpenForResponses`, and the database's
 * post_open_shift and respond_open_shift), so nothing later is worth offering.
 */
export function canStillOffer(startsAt: string, now = new Date()): boolean {
  return Date.parse(startsAt) > now.getTime();
}

/** What a dated row with nobody on it is called, on the phone and the desktop board. */
export function unfilledRowLabel(row: { startsAt: string; endsAt: string }, now = new Date()): string {
  if (canStillOffer(row.startsAt, now)) return "Open, not offered to staff";
  return shiftHasEnded(row.endsAt, now) ? "Ended with nobody assigned" : "Open, already started";
}

/** What offering hours to staff does, for the confirmation before it happens. */
export function offerHoursQuestion(when: string, siteName: string): {
  title: string; body: string; points: string[]; confirmLabel: string; cancelLabel: string;
} {
  return {
    title: "Offer this shift to staff?",
    body: `${siteName}, ${when}`,
    points: [
      "Staff with the signed in-home training for this house are notified and can take it from Open Shifts.",
      "The first person to take it gets it. Anyone it would put into overtime sends a bid for a manager to approve.",
    ],
    confirmLabel: "Yes, offer it",
    cancelLabel: "Not now",
  };
}

/** The same blocker said about someone else, for the manager's list. */
export function candidateReason(row: Pick<OpenShiftCandidate, "blocker" | "wouldBeOvertime">): string {
  if (!row.blocker) return row.wouldBeOvertime ? "Can bid: would be overtime, so you approve it" : "Can take it";
  if (/^Not trained/i.test(row.blocker)) return "Needs the signed in-home training for this house";
  if (/^Already scheduled/i.test(row.blocker)) return "Already works during this shift";
  if (/^Approved time off/i.test(row.blocker)) return "On approved time off";
  if (/^Overlaps your/i.test(row.blocker)) return "Overlaps their regular weekly schedule";
  return row.blocker;
}

export interface OpenShiftInput {
  siteId: string;
  kind: OpenShiftKind;
  audience: OpenShiftAudience;
  title: string;
  startsAt?: string | null;
  endsAt?: string | null;
  days?: number[];
  windowStart?: string | null;
  windowEnd?: string | null;
  effectiveFrom?: string | null;
  notes?: string;
  slots?: number;
  pickupMode?: OpenShiftPickupMode;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Plain-language problems with a posting before it is sent, or []. */
export function validateOpenShiftInput(input: OpenShiftInput, now = new Date()): string[] {
  const problems: string[] = [];
  if (!input.siteId) problems.push("Choose a program site.");
  if (!input.title.trim()) problems.push('Give the shift a name, e.g. "Evening 2:30–10:30".');
  const slots = input.slots ?? 1;
  if (!Number.isInteger(slots) || slots < 1 || slots > 10) problems.push("Slots must be between 1 and 10.");
  if (input.audience === "agency" && input.kind !== "permanent") {
    problems.push("Agency-wide postings are for permanent shifts.");
  }
  if (input.kind === "temporary") {
    const start = input.startsAt ? Date.parse(input.startsAt) : NaN;
    const end = input.endsAt ? Date.parse(input.endsAt) : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      problems.push("Set the shift's start and end.");
    } else {
      if (!canStillOffer(input.startsAt!, now)) problems.push("Temporary shifts must start in the future.");
      if (end <= start) problems.push("The shift must end after it starts.");
      if (end - start > 24 * 60 * 60 * 1000) problems.push("A shift can't be longer than 24 hours.");
    }
  } else {
    if (!input.days?.length) problems.push("Choose at least one day of the week.");
    if (!input.windowStart || !HHMM.test(input.windowStart) || !input.windowEnd || !HHMM.test(input.windowEnd)) {
      problems.push("Set the daily start and end times.");
    }
    if (!input.effectiveFrom) problems.push("Choose the date the permanent shift starts.");
    else if (input.effectiveFrom < centralTodayIso(now)) problems.push("Permanent shifts need a start date today or later.");
  }
  return problems;
}

/** Weekly hours a permanent posting adds (overnight windows count fully). */
export function permanentWeeklyHours(days: number[], windowStart: string, windowEnd: string): number {
  return computePatternWeeklyHours([...new Set(days)], [{ start: windowStart, end: windowEnd }]);
}

/** Hours of a dated shift. */
export function shiftHours(startsAt: string, endsAt: string): number {
  return Math.round(((Date.parse(endsAt) - Date.parse(startsAt)) / 3_600_000) * 100) / 100;
}

/** Open for responses right now (not filled, cancelled, or already started). */
export function isOpenForResponses(shift: HrOpenShift, now = new Date()): boolean {
  if (shift.status !== "open") return false;
  if (shift.kind === "temporary" && shift.startsAt) return canStillOffer(shift.startsAt, now);
  return true;
}

export function slotsLeft(shift: HrOpenShift): number {
  return Math.max(0, shift.slots - shift.filledCount);
}

/** "Mon Oct 6, 2:30 p.m.–10:30 p.m." or "Mon–Fri · 2:30 p.m.–10:30 p.m. · from Oct 6". */
export function describeOpenShiftWhen(shift: Pick<HrOpenShift, "kind" | "startsAt" | "endsAt" | "days" | "windowStart" | "windowEnd" | "effectiveFrom">): string {
  if (shift.kind === "temporary" && shift.startsAt && shift.endsAt) {
    const start = new Date(shift.startsAt);
    const end = new Date(shift.endsAt);
    const day = start.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    return `${day}, ${clock(start)}–${clock(end)}`;
  }
  const days = describeDays(shift.days);
  const from = shift.effectiveFrom
    ? new Date(`${shift.effectiveFrom}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : "";
  return `${days} · ${hhmmLabel(shift.windowStart)}–${hhmmLabel(shift.windowEnd)}${from ? ` · from ${from}` : ""}`;
}

/** "Mon–Fri", "Sat, Sun", "Every day". */
export function describeDays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return "Every day";
  if (sorted.join() === "1,2,3,4,5") return "Mon–Fri";
  if (sorted.join() === "0,6") return "Sat, Sun";
  return sorted.map((d) => STAFFING_DAY_LABELS[d]).join(", ");
}

export interface PickupEvaluation {
  /** Why the staff member can't take it, or null. */
  blocker: string | null;
  weekHours: number;
  wouldBeOvertime: boolean;
  /** True when the pickup is assigned immediately; false = it becomes a bid. */
  direct: boolean;
}

/**
 * The pickup rule for one staff member (mirrors private.open_shift_blocker
 * and respond_open_shift). `existingShifts` are the staff member's dated
 * shifts; `recurringHours` is their weekly recurring-pattern total.
 */
export function evaluatePickup(input: {
  shift: HrOpenShift;
  trainedAtSite: boolean;
  existingShifts: Pick<HrShift, "startsAt" | "endsAt" | "status">[];
  recurringHours?: number;
  /** Kept so older callers can override only the weekly limit. */
  weeklyLimitHours?: number;
  /** Agency rule settings. Defaults are the platform catalog (40 + 1, Sunday). */
  lines?: OvertimeLines;
}): PickupEvaluation {
  const { shift } = input;
  const lines: OvertimeLines = input.lines ?? {
    ...DEFAULT_OVERTIME_LINES,
    weeklyLimitHours: input.weeklyLimitHours ?? DEFAULT_OVERTIME_LINES.weeklyLimitHours,
  };
  // Flag line: weekly limit plus tolerance (41h when the defaults are 40 + 1).
  const limit = lines.weeklyLimitHours + lines.toleranceHours;
  if (shift.audience === "site" && !input.trainedAtSite) {
    return { blocker: "Not trained at this program site yet.", weekHours: 0, wouldBeOvertime: false, direct: false };
  }
  let weekHours = 0;
  let newHours = shift.weeklyHours;
  if (shift.kind === "temporary" && shift.startsAt && shift.endsAt) {
    const s = Date.parse(shift.startsAt);
    const e = Date.parse(shift.endsAt);
    const live = input.existingShifts.filter((x) => x.status !== "cancelled");
    if (live.some((x) => Date.parse(x.startsAt) < e && Date.parse(x.endsAt) > s)) {
      return { blocker: "Already scheduled during this time.", weekHours: 0, wouldBeOvertime: false, direct: false };
    }
    const weekStart = workWeekStart(new Date(s), lines.weekStartsOn).getTime();
    const weekEnd = weekStart + 7 * 86_400_000;
    for (const x of live) {
      const a = Math.max(Date.parse(x.startsAt), weekStart);
      const b = Math.min(Date.parse(x.endsAt), weekEnd);
      if (b > a) weekHours += (b - a) / 3_600_000;
    }
    weekHours = Math.round(weekHours * 100) / 100;
    newHours = shiftHours(shift.startsAt, shift.endsAt);
  } else {
    weekHours = input.recurringHours ?? 0;
  }
  const wouldBeOvertime = weekHours + newHours > limit;
  const direct = shift.kind === "temporary" && shift.pickupMode === "first_come" && !wouldBeOvertime;
  return { blocker: null, weekHours, wouldBeOvertime, direct };
}

/** Label for the pick-up button, so the outcome is clear before tapping. */
export function pickupActionLabel(
  shift: HrOpenShift,
  evaluation?: PickupEvaluation | null,
  flagHours = DEFAULT_OVERTIME_LINES.weeklyLimitHours + DEFAULT_OVERTIME_LINES.toleranceHours,
): string {
  if (shift.kind === "permanent") return "Bid on this shift";
  if (shift.pickupMode === "approval") return "Bid on this shift";
  if (evaluation?.wouldBeOvertime) return `Request (past ${flagHours} hours)`;
  return "Pick up";
}

/* ------------------------------- helpers ------------------------------- */

function clock(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const mer = h < 12 ? "a.m." : "p.m.";
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${mer}`;
}

function hhmmLabel(value: string | null): string {
  if (!value || !HHMM.test(value)) return "?";
  const [h, m] = value.split(":").map(Number);
  const mer = h < 12 ? "a.m." : "p.m.";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${mer}`;
}
