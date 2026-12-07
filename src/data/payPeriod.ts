/**
 * Pay-period hours: work weeks, the agency clock, and paid leave.
 *
 * Overtime is decided one work week at a time. 29 CFR 778.104 forbids
 * averaging weeks, and 29 CFR 778.105 fixes the work week as 168 hours, so a
 * shift that crosses the start of a work week gives each week the hours
 * worked in it. Every other overnight shift stays on the day it started
 * (the night-shift rule in hr.ts).
 *
 * A period may open mid-week. Earlier hours in that week count toward the
 * weekly threshold but were paid in the previous period, so the period's
 * overtime is the week's overtime through the period end, less the week's
 * overtime before the period began.
 */
import { zonedWallTimeMs } from "./dueItems";
import {
  buildRequestDays,
  dateKeyOf,
  pairPunches,
  summarizeWeekMinutes,
  type HrOvertimeRules,
  type HrPunch,
  type HrTimeOffRequest,
  type TimecardSummary,
  type WorkSegment,
} from "./hr";
import type { OvertimeLines } from "./rules";

import { AGENCY_TIME_ZONE } from "./agencyTime";

export interface PayPeriodRange {
  /** YYYY-MM-DD, inclusive. */
  startsOn: string;
  /** YYYY-MM-DD, inclusive. */
  endsOn: string;
}

export interface PayPeriodOptions {
  overtimeRules?: HrOvertimeRules;
  weekStartsOn?: OvertimeLines["weekStartsOn"];
  unpaidBreakMinutesPerDay?: number;
  timeZone?: string;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekStartOf(date: string, startsOn: OvertimeLines["weekStartsOn"]): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -(startsOn === "monday" ? (weekday + 6) % 7 : weekday));
}

interface DayPiece {
  day: string;
  minutes: number;
  /** False for the part of a shift that carries over a week boundary. */
  startsShift: boolean;
}

function dayPieces(
  segment: WorkSegment,
  weekStartsOn: OvertimeLines["weekStartsOn"],
  timeZone: string,
): DayPiece[] {
  let day = dateKeyOf(segment.clockIn, timeZone);
  if (!segment.clockOut) return [{ day, minutes: 0, startsShift: true }];
  const end = Date.parse(segment.clockOut);
  let start = Date.parse(segment.clockIn);
  const pieces: DayPiece[] = [];
  for (;;) {
    const nextWeek = addDays(weekStartOf(day, weekStartsOn), 7);
    const boundary = zonedWallTimeMs(nextWeek, 0, timeZone);
    const stop = Math.min(end, boundary);
    pieces.push({
      day,
      minutes: Math.round((stop - start) / 60_000),
      startsShift: pieces.length === 0,
    });
    if (end <= boundary) return pieces;
    start = boundary;
    day = nextWeek;
  }
}

/** Paid minutes per day, after any unpaid break on days a shift started. */
function netMinutesByDay(punches: HrPunch[], options: PayPeriodOptions): Record<string, number> {
  const timeZone = options.timeZone ?? AGENCY_TIME_ZONE;
  const gross: Record<string, number> = {};
  const started = new Set<string>();
  for (const segment of pairPunches(punches)) {
    for (const piece of dayPieces(segment, options.weekStartsOn ?? "sunday", timeZone)) {
      gross[piece.day] = (gross[piece.day] ?? 0) + piece.minutes;
      if (piece.startsShift) started.add(piece.day);
    }
  }
  const unpaid = options.unpaidBreakMinutesPerDay ?? 0;
  return Object.fromEntries(
    Object.entries(gross).map(([day, minutes]) => [
      day,
      Math.max(0, minutes - (started.has(day) ? unpaid : 0)),
    ]),
  );
}

/**
 * Regular and overtime minutes for one person's pay period. Pass the punches
 * from payPeriodPunchWindow, not just those inside the period.
 */
export function summarizePayPeriod(
  punches: HrPunch[],
  period: PayPeriodRange,
  options: PayPeriodOptions = {},
): TimecardSummary {
  const weeks = new Map<string, Array<[string, number]>>();
  for (const entry of Object.entries(netMinutesByDay(punches, options))) {
    const week = weekStartOf(entry[0], options.weekStartsOn ?? "sunday");
    weeks.set(week, [...(weeks.get(week) ?? []), entry]);
  }
  const total: TimecardSummary = { regularMinutes: 0, overtimeMinutes: 0, totalMinutes: 0 };
  for (const days of weeks.values()) {
    const upTo = (keep: (day: string) => boolean) =>
      summarizeWeekMinutes(
        Object.fromEntries(days.filter(([day]) => keep(day))),
        options.overtimeRules,
      );
    const through = upTo((day) => day <= period.endsOn);
    const before = upTo((day) => day < period.startsOn && day <= period.endsOn);
    total.regularMinutes += through.regularMinutes - before.regularMinutes;
    total.overtimeMinutes += through.overtimeMinutes - before.overtimeMinutes;
    total.totalMinutes += through.totalMinutes - before.totalMinutes;
  }
  return total;
}

/**
 * Instants to fetch so no shift is cut in half: from the day before the first
 * work week (a shift may carry into it) to a day past the period's end.
 */
export function payPeriodPunchWindow(
  period: PayPeriodRange,
  options: Pick<PayPeriodOptions, "weekStartsOn" | "timeZone"> = {},
): { from: string; to: string } {
  const timeZone = options.timeZone ?? AGENCY_TIME_ZONE;
  const at = (date: string) => new Date(zonedWallTimeMs(date, 0, timeZone)).toISOString();
  return {
    from: at(addDays(weekStartOf(period.startsOn, options.weekStartsOn ?? "sunday"), -1)),
    to: at(addDays(period.endsOn, 2)),
  };
}

/** The punches to show on a period's timecard: whole shifts touching it. */
export function punchesInPayPeriod(
  punches: HrPunch[],
  period: PayPeriodRange,
  options: Pick<PayPeriodOptions, "weekStartsOn" | "timeZone"> = {},
): HrPunch[] {
  const timeZone = options.timeZone ?? AGENCY_TIME_ZONE;
  const inside = (day: string) => day >= period.startsOn && day <= period.endsOn;
  const shown = new Map<string, boolean>();
  for (const segment of pairPunches(punches)) {
    const touches = dayPieces(segment, options.weekStartsOn ?? "sunday", timeZone).some((p) =>
      inside(p.day),
    );
    for (const at of [segment.clockIn, segment.clockOut]) {
      if (at) shown.set(at, Boolean(shown.get(at)) || touches);
    }
  }
  return punches.filter((p) => shown.get(p.punchedAt) ?? inside(dateKeyOf(p.punchedAt, timeZone)));
}

export interface PaidLeaveHours {
  pto: number;
  sick: number;
  vacation: number;
  bereavement: number;
}

/** Approved paid leave inside the period, by kind. Unpaid leave is not paid. */
export function paidLeaveHours(
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  period: PayPeriodRange,
): PaidLeaveHours {
  const hours: PaidLeaveHours = { pto: 0, sick: 0, vacation: 0, bereavement: 0 };
  for (const request of requests) {
    if (request.staffId !== staffId || request.status !== "approved") continue;
    const kind = request.kind;
    if (kind === "unpaid" || !(kind in hours)) continue;
    // Requests saved before day rows existed count the default day.
    const days = request.days?.length
      ? request.days
      : buildRequestDays(request.startsOn, request.endsOn);
    for (const day of days) {
      if (day.date >= period.startsOn && day.date <= period.endsOn) hours[kind] += day.hours;
    }
  }
  return hours;
}
