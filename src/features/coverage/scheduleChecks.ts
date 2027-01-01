/**
 * The scheduling rules a coverage board must apply before it puts someone
 * on a shift. Every limit comes from the agency's own settings
 * (Operator console · Rules · Hours & overtime), never a fixed number:
 *
 *  - No double-booking: one person is never on two overlapping shifts, at
 *    this house or any other (agency-wide shifts are read for this).
 *  - Weekly hours: counted per the agency's work week (Sunday or Monday
 *    start) across every house. Reaching the approaching line warns.
 *    Passing the overtime line (limit + tolerance) requires a reason on
 *    the coverage board. Recording the reason does not approve overtime.
 *  - Approved time off: scheduling someone on a day they have approved
 *    leave needs a reason (the request itself is not changed here).
 *  - Not cleared for in-ratio work: a DSP not yet training-cleared may
 *    only be scheduled with a manager's written reason (logged with the
 *    shift).
 *
 *  - A check whose data could not be read refuses the save
 *    (unreadChecksMessage). A written reason does not cover it: nobody
 *    knows yet what the reason would be for.
 *
 * The bulk actions ("Fill open hours", "Use last week") never create
 * overtime, a double-booking, a not-cleared assignment, or a shift on
 * approved leave: those rows are left open and named instead.
 */
import { addIsoDays, chicagoWallClock, sundayOnOrBefore } from "./coverageWeek";
import { weeklyHoursStatus } from "../../data/hr";
import type { OvertimeLines } from "../../data/rules";
import {
  CORRECTION_NOTE_LABEL,
  NOT_READY_NOTE_LABEL,
  OUTSIDE_NOTE_LABEL,
  TIME_OFF_NOTE_LABEL,
  UNCHECKED_NOTE_LABEL,
  shiftDaySpan,
  shiftHasEnded,
} from "../../data/shiftSafeguards";

export interface CheckShift {
  id: string;
  staffId: string | null;
  startsAt: string;
  endsAt: string;
  /** Where it is, for the double-booking message. */
  siteName?: string;
}

export interface ApprovedLeave {
  staffId: string;
  /** Leave days, YYYY-MM-DD. */
  dates: string[];
}

export type CheckReasonKind = "overtime" | "uncleared" | "time_off" | "not_ready" | "unchecked" | "outside" | "correction";

export interface AssignmentCheck {
  /** Hard stops: the shift cannot be saved as is. */
  blockers: string[];
  /** Saving needs a written reason from the scheduler. */
  needsReason: { kind: CheckReasonKind; text: string }[];
  /** Worth knowing, nothing to do. */
  warnings: string[];
  /** Hours in the work week once this shift is saved. */
  weekHours: number;
}

/** Which of the reads behind the checks failed. */
export interface UnreadChecks {
  shifts: boolean;
  timeOff: boolean;
  clearance: boolean;
  /**
   * The shift has ended: only a double booking is checked on a correction
   * (checkAssignment), so only the other shifts have to be read.
   */
  correction?: boolean;
}

/** The refusal when a check could not be read; null when all of them were. */
export function unreadChecksMessage(
  unread: UnreadChecks,
  refused = "This shift cannot be saved",
): string | null {
  const names = [
    unread.shifts && "other shifts",
    !unread.correction && unread.timeOff && "approved time off",
    !unread.correction && unread.clearance && "training clearance",
  ].filter((name): name is string => Boolean(name));
  if (names.length === 0) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const they = unread.shifts || names.length > 1 ? "they" : "it";
  return `${list[0].toUpperCase()}${list.slice(1)} could not be read. ${refused} until ${they} can be checked.`;
}

export function shiftHours(startsAt: string, endsAt: string): number {
  const ms = Date.parse(endsAt) - Date.parse(startsAt);
  return Number.isFinite(ms) && ms > 0 ? ms / 3_600_000 : 0;
}

/** The first day of the agency work week containing `isoDate`. */
export function workWeekStart(isoDate: string, startsOn: OvertimeLines["weekStartsOn"]): string {
  const sunday = sundayOnOrBefore(isoDate);
  if (startsOn === "sunday") return sunday;
  // Monday weeks: a Sunday belongs to the week that began the Monday before.
  return isoDate.slice(0, 10) === sunday ? addIsoDays(sunday, -6) : addIsoDays(sunday, 1);
}

/** A shift belongs to the work week its Central start date falls in. */
function inWeek(shift: CheckShift, weekStart: string): boolean {
  const date = chicagoWallClock(shift.startsAt).date;
  return date >= weekStart && date < addIsoDays(weekStart, 7);
}

/** Scheduled hours for one person in one work week, every house. */
export function weekHoursFor(shifts: readonly CheckShift[], staffId: string, weekStart: string): number {
  return shifts
    .filter((shift) => shift.staffId === staffId && inWeek(shift, weekStart))
    .reduce((sum, shift) => sum + shiftHours(shift.startsAt, shift.endsAt), 0);
}

export function formatHours(hours: number): string {
  const minutes = Math.round(hours * 60);
  if (minutes % 15 === 0) return `${minutes / 60} h`;
  const wholeHours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return wholeHours ? `${wholeHours} h ${remainder} min` : `${remainder} min`;
}

function overlaps(a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/** Leave on any day the shift touches, counted as the database counts it. */
function onLeave(approvedLeave: readonly ApprovedLeave[], staffId: string, shift: { startsAt: string; endsAt: string }): boolean {
  const { first, last } = shiftDaySpan(shift);
  return approvedLeave.some((leave) => leave.staffId === staffId && leave.dates.some((date) => date >= first && date <= last));
}

function clock(iso: string): string {
  const [h, m] = chicagoWallClock(iso).hhmm.split(":").map(Number);
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * Checks for putting `staffId` on a shift. `agencyShifts` are every
 * non-cancelled shift the viewer can read around this week (all houses);
 * the shift being changed (`shiftId`) is left out of its own checks.
 */
export function checkAssignment(input: {
  shiftId: string | null;
  staffId: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
  agencyShifts: readonly CheckShift[];
  approvedLeave: readonly ApprovedLeave[];
  uncleared: boolean;
  lines: OvertimeLines;
  /**
   * T586: the person's unmet readiness requirements. Empty = READY; `null`
   * = not checked yet (loading, failed or never read), which needs the same
   * manager's reason as NOT READY — it is never treated as READY.
   */
  notReady?: readonly string[] | null;
  /** Why this person needs a reason to work at this house (outsideHouseNote); null = its own staff. */
  outsideNote?: string | null;
  /** The shift has ended: the one question is why the record changes. */
  correction?: boolean;
}): AssignmentCheck {
  const others = input.agencyShifts.filter((shift) => shift.id !== input.shiftId);
  const blockers: string[] = [];
  const needsReason: AssignmentCheck["needsReason"] = [];
  const warnings: string[] = [];

  const clash = others.find((shift) => shift.staffId === input.staffId && overlaps(shift, input));
  if (clash) {
    const where = clash.siteName ? ` at ${clash.siteName}` : "";
    blockers.push(
      `${input.staffName} is already on ${clock(clash.startsAt)} to ${clock(clash.endsAt)}${where}. One person cannot work two shifts at once.`,
    );
  }

  const date = chicagoWallClock(input.startsAt).date;
  const weekStart = workWeekStart(date, input.lines.weekStartsOn);
  const draft: CheckShift = { id: input.shiftId ?? "draft", staffId: input.staffId, startsAt: input.startsAt, endsAt: input.endsAt };
  const weekHours = weekHoursFor([...others, draft], input.staffId, weekStart);
  const flagLine = input.lines.weeklyLimitHours + input.lines.toleranceHours;
  const status = weeklyHoursStatus(weekHours, input.lines);
  if (status === "overtime") {
    needsReason.push({
      kind: "overtime",
      text: `This puts ${input.staffName} at ${formatHours(weekHours)} this week, past the ${formatHours(flagLine)} overtime line. Enter the reason for scheduling overtime.`,
    });
  } else if (status === "approaching" || weekHours > input.lines.weeklyLimitHours) {
    warnings.push(
      `${input.staffName} will have ${formatHours(weekHours)} this week (limit ${formatHours(input.lines.weeklyLimitHours)}).`,
    );
  }

  if (input.correction) {
    return {
      blockers,
      needsReason: [
        { kind: "correction", text: "This shift has already ended. Write why the record is being corrected. It is kept in the activity log." },
      ],
      warnings,
      weekHours,
    };
  }

  if (onLeave(input.approvedLeave, input.staffId, input)) {
    needsReason.push({
      kind: "time_off",
      text: `${input.staffName} has approved time off then. Say why they are working it.`,
    });
  }

  if (input.uncleared) {
    needsReason.push({
      kind: "uncleared",
      text: `${input.staffName} is not cleared to work alone yet. A manager's reason is required to schedule them.`,
    });
  }

  if (input.outsideNote) {
    needsReason.push({ kind: "outside", text: `${input.staffName}: ${input.outsideNote}` });
  }

  if (input.notReady === null) {
    needsReason.push({
      kind: "unchecked",
      text: `${input.staffName}'s readiness has not been checked yet. Wait a moment, or give a manager's reason to publish them anyway.`,
    });
  } else if (input.notReady && input.notReady.length > 0) {
    const shown = input.notReady.slice(0, 3).join("; ");
    const more = input.notReady.length > 3 ? `; and ${input.notReady.length - 3} more` : "";
    needsReason.push({
      kind: "not_ready",
      text: `${input.staffName} is NOT READY: ${shown}${more}. Publishing them needs a manager's reason.`,
    });
  }

  return { blockers, needsReason, warnings, weekHours };
}

const OVERRIDE_LABELS: Record<CheckReasonKind, string> = {
  overtime: "Overtime reason",
  uncleared: "Not-cleared override",
  time_off: TIME_OFF_NOTE_LABEL,
  not_ready: NOT_READY_NOTE_LABEL,
  unchecked: UNCHECKED_NOTE_LABEL,
  outside: OUTSIDE_NOTE_LABEL,
  correction: CORRECTION_NOTE_LABEL,
};

/** What a shift's notes carry when a scheduler overrode a check. */
export function overrideNote(kinds: readonly CheckReasonKind[], reason: string): string {
  return `${kinds.map((kind) => OVERRIDE_LABELS[kind]).join(" · ")}: ${reason.trim()}`;
}

export function splitShiftReason(notes: string | null | undefined): { prefix: string; reason: string } {
  const text = notes ?? "";
  const separator = text.indexOf(": ");
  if (separator !== -1) {
    const labels = text.slice(0, separator).split(" · ");
    if (labels.every((label) => label === "Overtime approved" || Object.values(OVERRIDE_LABELS).includes(label))) {
      return { prefix: text.slice(0, separator + 2), reason: text.slice(separator + 2) };
    }
  }
  return { prefix: "", reason: text };
}

/** Older coverage saves wrote this prefix after collecting only a reason. */
export function shiftNotesForDisplay(notes: string | null): string | null {
  return notes?.replace(/^Overtime approved(?= · |:)/, "Overtime reason") ?? null;
}

export interface BulkRow {
  staffId: string;
  startsAt: string;
  endsAt: string;
}

/**
 * Which bulk rows may be created without a manager's decision. Rows are
 * taken in order; each accepted row counts toward the next one's hours.
 * A row is left open when it would double-book, reach overtime (past the
 * weekly limit, so bulk fills never create overtime at all), land on
 * approved leave, or put a not-cleared DSP on the floor.
 */
export function planBulkRows<T extends BulkRow>(input: {
  rows: readonly T[];
  agencyShifts: readonly CheckShift[];
  approvedLeave: readonly ApprovedLeave[];
  unclearedIds: ReadonlySet<string>;
  lines: OvertimeLines;
  nameOf: (staffId: string) => string;
  /**
   * T586: each person's readiness (`[]` READY, reasons when NOT READY,
   * `null` not checked). NOT READY and unchecked staff are never put on the
   * floor by a bulk fill.
   */
  readinessOf?: (staffId: string) => readonly string[] | null;
  /** Someone who would need a reason to work at this house is left out. */
  outsideNoteOf?: (staffId: string) => string | null;
  now?: Date;
}): { keep: T[]; skipped: { row: T; why: string }[] } {
  const keep: T[] = [];
  const skipped: { row: T; why: string }[] = [];
  const placed: CheckShift[] = [...input.agencyShifts];
  for (const row of input.rows) {
    const name = input.nameOf(row.staffId);
    if (shiftHasEnded(row.endsAt, input.now)) {
      skipped.push({ row, why: "the shift has already ended" });
      continue;
    }
    if (input.outsideNoteOf?.(row.staffId)) {
      skipped.push({ row, why: `${name} is not assigned to this house` });
      continue;
    }
    if (input.unclearedIds.has(row.staffId)) {
      skipped.push({ row, why: `${name} is not cleared to work alone` });
      continue;
    }
    if (input.readinessOf) {
      const readiness = input.readinessOf(row.staffId);
      if (readiness === null) {
        skipped.push({ row, why: `${name}'s readiness is not checked yet` });
        continue;
      }
      if (readiness.length > 0) {
        skipped.push({ row, why: `${name} is NOT READY` });
        continue;
      }
    }
    if (placed.some((shift) => shift.staffId === row.staffId && overlaps(shift, row))) {
      skipped.push({ row, why: `${name} is already working then` });
      continue;
    }
    const date = chicagoWallClock(row.startsAt).date;
    if (onLeave(input.approvedLeave, row.staffId, row)) {
      skipped.push({ row, why: `${name} has approved time off` });
      continue;
    }
    const weekStart = workWeekStart(date, input.lines.weekStartsOn);
    const after =
      weekHoursFor(placed, row.staffId, weekStart) + shiftHours(row.startsAt, row.endsAt);
    if (after > input.lines.weeklyLimitHours) {
      skipped.push({ row, why: `${name} would reach ${formatHours(after)} this week` });
      continue;
    }
    keep.push(row);
    placed.push({ id: `bulk-${placed.length}`, staffId: row.staffId, startsAt: row.startsAt, endsAt: row.endsAt });
  }
  return { keep, skipped };
}

/** Hours this work week for everyone on the board, highest first. */
export function weekHoursSummary(input: {
  staff: readonly { id: string; name: string }[];
  agencyShifts: readonly CheckShift[];
  weekStart: string;
  lines: OvertimeLines;
}): { id: string; name: string; hours: number; status: ReturnType<typeof weeklyHoursStatus> }[] {
  return input.staff
    .map((person) => {
      const hours = weekHoursFor(input.agencyShifts, person.id, input.weekStart);
      return { id: person.id, name: person.name, hours, status: weeklyHoursStatus(hours, input.lines) };
    })
    .filter((row) => row.hours > 0)
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
}
