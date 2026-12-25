/**
 * Time exception system (2026-12-18, Paycor study builds #1 + #2).
 *
 * MODEL — derived exceptions with stored acknowledgments. An exception is
 * never a row someone has to remember to close: it is DERIVED from the punch
 * data every time it is read (an unpaired punch, a late clock-in, a pending
 * missed-punch report ...). What a person DID about it is stored:
 *   - an acknowledgment (hr_time_exception_acks): who, when, and the note;
 *   - the resolution of an acknowledged exception (resolved_at / resolved_by,
 *     stamped by the database when the punch that caused it is fixed);
 *   - a missed-punch report's decision (hr_missed_punch_reports.reviewed_*).
 * Fixing the punch therefore resolves its exception automatically — the
 * derivation simply stops producing it — and nothing can go stale.
 *
 * This module is the ONE TypeScript statement of the rules. The local (demo)
 * store calls deriveTimeExceptions directly; the hosted database runs the
 * same rules in private.derive_time_exceptions
 * (supabase/migrations/20261218213000_time_exception_system.sql). Keys,
 * kinds, severities, windows and comparisons must stay identical in both —
 * src/data/timeExceptions.test.ts pins the SQL side's shape.
 *
 * Rules (Central time, America/Chicago, decides every work date):
 *   Punches pair as clock SESSIONS in time order (punched_at, then id): an
 *   "in" opens a session, an "out" closes whatever session is open (the T278
 *   rule the timecard uses). Break/transfer kinds are timeline events (D59:
 *   no break punches are created any more) and never pair.
 *   CRITICAL
 *   - missed_out   a session never closed: its "in" is still open after the
 *                  matched published shift's end + 15 minutes, or — with no
 *                  published shift — 16 hours after the clock-in (the
 *                  longest shift the product accepts).
 *   - missed_in    a clock-out with no open clock-in.
 *   - extra_in     a clock-in recorded while already clocked in.
 *   - reported_missed_punch  an employee's missed-punch report waiting for a
 *                  decision (approve creates the punch; deny needs a note).
 *   NON-CRITICAL (the flags the hub already computed)
 *   - late_in      clock-in later than the matched shift start + grace.
 *   - early_out    clock-out earlier than the matched shift end - grace.
 *   - over_schedule  a work day's closed-session minutes exceed the minutes
 *                  of the published shifts those sessions matched + grace
 *                  (only days that HAD a matched shift — an agency that does
 *                  not publish schedules is never flagged for every day).
 *   - offline_punch  a punch recorded offline, queued for review.
 *   - auto_clockout  a clock-out the system filled in automatically.
 *   Grace = hr_punch_rules.grace_minutes (default 5). Shift matching is the
 *   same rule as hr.ts findPublishedShiftForPunch: a PUBLISHED shift for the
 *   person (or an unassigned shift at the punch's house), with the clock-in
 *   between the shift start and 60 minutes after its end; the latest start
 *   wins.
 *
 * D71 GPS clock-in (20261224190000) adds three NON-CRITICAL location kinds,
 * derived from the flags the database stamps on a phone / web punch
 * (private.enforce_punch_geofence; mirror: src/data/geofence.ts):
 *   - away_from_house  a clock-out taken outside the house's radius
 *                      (exception_flags outside_geofence).
 *   - no_location      a clock-in or clock-out taken with no usable location
 *                      (no_location).
 *   - mock_location    a punch whose phone reported a simulated location
 *                      (mock_location) — flagged, never blocked.
 * Keys are "<kind>:<punch id>". A clock-in outside the radius never becomes
 * an exception: the database refuses it.
 */
import { describeDistance, houseWords } from "./geofence";
import { MAX_HR_SHIFT_MINUTES, MISSED_PUNCH_GRACE_MINUTES } from "./hr";
import type { HrMissedPunchReport, HrPunch, HrShift } from "./hr";

export const EXCEPTION_TIME_ZONE = "America/Chicago";
/** Default grace when the agency has no hr_punch_rules row. */
export const DEFAULT_EXCEPTION_GRACE_MINUTES = 5;
/** A published shift still matches a clock-in up to this long after its end. */
export const SHIFT_MATCH_TAIL_MINUTES = 60;

export type TimeExceptionKind =
  | "missed_out"
  | "missed_in"
  | "extra_in"
  | "reported_missed_punch"
  | "late_in"
  | "early_out"
  | "over_schedule"
  | "offline_punch"
  | "auto_clockout"
  | "away_from_house"
  | "no_location"
  | "mock_location";

export type TimeExceptionSeverity = "critical" | "non_critical";
export type TimeExceptionStatus = "pending" | "acknowledged" | "resolved";

export interface TimeExceptionKindInfo {
  /** Short reason code shown on the row (agency-extensible later). */
  reasonCode: string;
  label: string;
  severity: TimeExceptionSeverity;
  /** What to do about it, in plain words. */
  help: string;
}

export const TIME_EXCEPTION_KINDS: Record<TimeExceptionKind, TimeExceptionKindInfo> = {
  missed_out: {
    reasonCode: "MISSED-OUT",
    label: "Missed clock-out",
    severity: "critical",
    help: "Add the clock-out on the timecard, or acknowledge it with a note.",
  },
  missed_in: {
    reasonCode: "MISSED-IN",
    label: "Missed clock-in",
    severity: "critical",
    help: "Add the clock-in on the timecard, or acknowledge it with a note.",
  },
  extra_in: {
    reasonCode: "EXTRA-IN",
    label: "Clocked in twice",
    severity: "critical",
    help: "A clock-out is missing between the two clock-ins. Fix the timecard, or acknowledge it with a note.",
  },
  reported_missed_punch: {
    reasonCode: "REPORTED",
    label: "Missed punch reported",
    severity: "critical",
    help: "The employee reported a missed punch. Approve it to add the punch, or deny it with a note they can read.",
  },
  late_in: {
    reasonCode: "LATE",
    label: "Late clock-in",
    severity: "non_critical",
    help: "Acknowledge it with a note, or correct the punch if the time is wrong.",
  },
  early_out: {
    reasonCode: "EARLY",
    label: "Early clock-out",
    severity: "non_critical",
    help: "Acknowledge it with a note, or correct the punch if the time is wrong.",
  },
  over_schedule: {
    reasonCode: "OVER-SCHEDULE",
    label: "Worked past schedule",
    severity: "non_critical",
    help: "Worked longer than the published shift. Acknowledge it with a note.",
  },
  offline_punch: {
    reasonCode: "OFFLINE",
    label: "Recorded offline",
    severity: "non_critical",
    help: "The device was offline when this punch was taken. Check the time, then acknowledge it.",
  },
  auto_clockout: {
    reasonCode: "AUTO-OUT",
    label: "Clock-out set by the system",
    severity: "non_critical",
    help: "The clock-out was filled in automatically. Check the time, then acknowledge it.",
  },
  away_from_house: {
    reasonCode: "AWAY",
    label: "Clocked out away from the house",
    severity: "non_critical",
    help: "The phone was outside the house's GPS area at clock-out. Ask what happened, then acknowledge it with a note.",
  },
  no_location: {
    reasonCode: "NO-LOCATION",
    label: "No location shared",
    severity: "non_critical",
    help: "The phone was not sharing its location, or could not find it. Check that they were at the house, then acknowledge it with a note.",
  },
  mock_location: {
    reasonCode: "MOCK-LOCATION",
    label: "Simulated location",
    severity: "non_critical",
    help: "The phone reported a simulated (fake) location for this punch. Check with the employee, then acknowledge it with a note.",
  },
};

export const CRITICAL_KINDS: readonly TimeExceptionKind[] = (
  Object.keys(TIME_EXCEPTION_KINDS) as TimeExceptionKind[]
).filter((k) => TIME_EXCEPTION_KINDS[k].severity === "critical");

export function severityOf(kind: TimeExceptionKind): TimeExceptionSeverity {
  return TIME_EXCEPTION_KINDS[kind].severity;
}

export function isTimeExceptionKind(value: unknown): value is TimeExceptionKind {
  return typeof value === "string" && value in TIME_EXCEPTION_KINDS;
}

/** One exception as derived from the data (before acknowledgments). */
export interface DerivedTimeException {
  /** Stable identity: "<kind>:<punch id>", "over_schedule:<staff>:<date>" or "report:<report id>". */
  key: string;
  kind: TimeExceptionKind;
  severity: TimeExceptionSeverity;
  staffId: string;
  siteId: string | null;
  /** Central work date (YYYY-MM-DD). */
  workDate: string;
  /** The instant the exception is anchored to (sorting, display). */
  at: string;
  punchId: string | null;
  reportId: string | null;
  /** Structured facts the wording is built from (never server prose). */
  punchAt: string | null;
  shiftStartsAt: string | null;
  shiftEndsAt: string | null;
  workedMinutes: number | null;
  scheduledMinutes: number | null;
  /** Location kinds only (D71): which punch, and how far from the house. */
  punchKind?: HrPunch["kind"] | null;
  distanceM?: number | null;
}

/** A stored acknowledgment (mirrors public.hr_time_exception_acks). */
export interface TimeExceptionAck {
  id: string;
  agencyId: string;
  exceptionKey: string;
  kind: TimeExceptionKind;
  staffId: string;
  siteId: string | null;
  workDate: string;
  note: string;
  acknowledgedBy: string;
  acknowledgedByName?: string | null;
  acknowledgedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolvedByName?: string | null;
  resolutionNote: string | null;
}

export interface TimeExceptionHistoryEntry {
  event: "detected" | "reported" | "acknowledged" | "resolved" | "approved" | "denied";
  at: string | null;
  actorId: string | null;
  actorName: string | null;
  note: string | null;
}

/** One queue row: the derived facts plus what people did about it. */
export interface TimeException extends DerivedTimeException {
  status: TimeExceptionStatus;
  staffName?: string | null;
  siteName?: string | null;
  /** Missed-punch report facts (reported_missed_punch only). */
  report?: {
    reason: string;
    claimedInAt: string | null;
    claimedOutAt: string | null;
    createdAt: string;
    decision: "pending" | "approved" | "denied";
    reviewNote: string | null;
  } | null;
  history: TimeExceptionHistoryEntry[];
}

/* ------------------------------------------------------------------ */
/* Derivation                                                           */
/* ------------------------------------------------------------------ */

const MS_PER_MINUTE = 60_000;

/** Central calendar date of an instant. */
export function centralDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: EXCEPTION_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function addDays(stamp: string, days: number): string {
  const d = new Date(`${stamp}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function ms(iso: string): number {
  return new Date(iso).getTime();
}

/** Whole minutes between two instants, rounded half up (SQL: round()). */
function minutesBetween(fromIso: string, toIso: string): number {
  return Math.max(0, Math.round((ms(toIso) - ms(fromIso)) / MS_PER_MINUTE));
}

/** hr.ts findPublishedShiftForPunch, with a deterministic tie (start desc, id). */
export function matchPublishedShift(punch: HrPunch, shifts: readonly HrShift[]): HrShift | null {
  const at = ms(punch.punchedAt);
  let best: HrShift | null = null;
  for (const shift of shifts) {
    if (shift.status !== "published") continue;
    const staffMatches =
      shift.staffId === punch.staffId ||
      (shift.staffId === null && (shift.siteId === null || shift.siteId === punch.siteId));
    if (!staffMatches) continue;
    if (at < ms(shift.startsAt) || at > ms(shift.endsAt) + SHIFT_MATCH_TAIL_MINUTES * MS_PER_MINUTE) continue;
    if (
      best === null ||
      ms(shift.startsAt) > ms(best.startsAt) ||
      (ms(shift.startsAt) === ms(best.startsAt) && shift.id < best.id)
    ) {
      best = shift;
    }
  }
  return best;
}

export interface DeriveTimeExceptionsInput {
  punches: readonly HrPunch[];
  shifts: readonly HrShift[];
  reports: readonly HrMissedPunchReport[];
  /** hr_punch_rules.grace_minutes; DEFAULT_EXCEPTION_GRACE_MINUTES when unset. */
  graceMinutes?: number | null;
  nowIso: string;
  /** Inclusive Central work-date window. Pass punches from (from - 1 day) to (to + 1 day). */
  from: string;
  to: string;
}

function blank(
  kind: TimeExceptionKind,
  key: string,
  staffId: string,
  siteId: string | null,
  workDate: string,
  at: string,
): DerivedTimeException {
  return {
    key,
    kind,
    severity: severityOf(kind),
    staffId,
    siteId,
    workDate,
    at,
    punchId: null,
    reportId: null,
    punchAt: null,
    shiftStartsAt: null,
    shiftEndsAt: null,
    workedMinutes: null,
    scheduledMinutes: null,
  };
}

/**
 * Every exception whose Central work date falls in [from, to]. Pure and
 * deterministic on its inputs (nowIso decides the time-based missed_out).
 */
export function deriveTimeExceptions(input: DeriveTimeExceptionsInput): DerivedTimeException[] {
  const grace = Math.max(0, input.graceMinutes ?? DEFAULT_EXCEPTION_GRACE_MINUTES);
  const graceMs = grace * MS_PER_MINUTE;
  const now = ms(input.nowIso);
  const windowFrom = addDays(input.from, -1);
  const windowTo = addDays(input.to, 1);
  const inRange = (date: string) => date >= input.from && date <= input.to;
  const out: DerivedTimeException[] = [];
  const emit = (row: DerivedTimeException) => {
    if (inRange(row.workDate)) out.push(row);
  };

  const byStaff = new Map<string, HrPunch[]>();
  for (const p of input.punches) {
    const d = centralDate(p.punchedAt);
    if (d < windowFrom || d > windowTo) continue;
    const list = byStaff.get(p.staffId);
    if (list) list.push(p);
    else byStaff.set(p.staffId, [p]);
  }

  for (const [staffId, list] of byStaff) {
    const sorted = [...list].sort((a, b) => ms(a.punchedAt) - ms(b.punchedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // Per work day: closed-session minutes and the matched shifts' minutes.
    const days = new Map<string, { worked: number; shifts: Map<string, number>; siteId: string | null }>();
    let open: HrPunch | null = null;

    const closeSession = (inPunch: HrPunch, outPunch: HrPunch | null) => {
      const shift = matchPublishedShift(inPunch, input.shifts);
      const inDate = centralDate(inPunch.punchedAt);
      if (shift && ms(inPunch.punchedAt) > ms(shift.startsAt) + graceMs) {
        emit({
          ...blank("late_in", `late_in:${inPunch.id}`, staffId, inPunch.siteId, inDate, inPunch.punchedAt),
          punchId: inPunch.id,
          punchAt: inPunch.punchedAt,
          shiftStartsAt: shift.startsAt,
          shiftEndsAt: shift.endsAt,
        });
      }
      if (outPunch) {
        if (shift && ms(outPunch.punchedAt) < ms(shift.endsAt) - graceMs) {
          emit({
            ...blank("early_out", `early_out:${outPunch.id}`, staffId, outPunch.siteId, centralDate(outPunch.punchedAt), outPunch.punchedAt),
            punchId: outPunch.id,
            punchAt: outPunch.punchedAt,
            shiftStartsAt: shift.startsAt,
            shiftEndsAt: shift.endsAt,
          });
        }
        const day = days.get(inDate) ?? { worked: 0, shifts: new Map<string, number>(), siteId: inPunch.siteId };
        day.worked += minutesBetween(inPunch.punchedAt, outPunch.punchedAt);
        if (shift && !day.shifts.has(shift.id)) day.shifts.set(shift.id, minutesBetween(shift.startsAt, shift.endsAt));
        days.set(inDate, day);
      } else {
        const deadline = shift
          ? ms(shift.endsAt) + MISSED_PUNCH_GRACE_MINUTES * MS_PER_MINUTE
          : ms(inPunch.punchedAt) + MAX_HR_SHIFT_MINUTES * MS_PER_MINUTE;
        if (now > deadline) {
          emit({
            ...blank("missed_out", `missed_out:${inPunch.id}`, staffId, inPunch.siteId, inDate, inPunch.punchedAt),
            punchId: inPunch.id,
            punchAt: inPunch.punchedAt,
            shiftStartsAt: shift?.startsAt ?? null,
            shiftEndsAt: shift?.endsAt ?? null,
          });
        }
      }
    };

    for (const p of sorted) {
      const date = centralDate(p.punchedAt);
      if (p.offline === true) {
        emit({ ...blank("offline_punch", `offline:${p.id}`, staffId, p.siteId, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt });
      }
      if (p.autoClockout === true) {
        emit({ ...blank("auto_clockout", `auto_clockout:${p.id}`, staffId, p.siteId, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt });
      }
      // D71: location flags the database stamped on a phone / web punch.
      const flags = p.exceptionFlags ?? [];
      const locSite = p.siteId ?? p.geofenceSiteId ?? null;
      const where = { punchKind: p.kind, distanceM: p.distanceM ?? null };
      if (flags.includes("outside_geofence")) {
        emit({ ...blank("away_from_house", `away_from_house:${p.id}`, staffId, locSite, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt, ...where });
      }
      if (flags.includes("no_location")) {
        emit({ ...blank("no_location", `no_location:${p.id}`, staffId, locSite, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt, ...where });
      }
      if (flags.includes("mock_location")) {
        emit({ ...blank("mock_location", `mock_location:${p.id}`, staffId, locSite, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt, ...where });
      }
      if (p.kind === "in") {
        if (open) {
          emit({ ...blank("extra_in", `extra_in:${p.id}`, staffId, p.siteId, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt });
        } else {
          open = p;
        }
      } else if (p.kind === "out") {
        if (open) {
          closeSession(open, p);
          open = null;
        } else {
          emit({ ...blank("missed_in", `missed_in:${p.id}`, staffId, p.siteId, date, p.punchedAt), punchId: p.id, punchAt: p.punchedAt });
        }
      }
    }
    if (open) closeSession(open, null);

    for (const [date, day] of days) {
      const scheduled = [...day.shifts.values()].reduce((a, b) => a + b, 0);
      if (scheduled > 0 && day.worked > scheduled + grace) {
        emit({
          ...blank("over_schedule", `over_schedule:${staffId}:${date}`, staffId, day.siteId, date, `${date}T12:00:00.000Z`),
          workedMinutes: day.worked,
          scheduledMinutes: scheduled,
        });
      }
    }
  }

  for (const r of input.reports) {
    if (r.status !== "pending") continue;
    emit({
      ...blank("reported_missed_punch", `report:${r.id}`, r.staffId, r.siteId, r.workDate, r.claimedInAt ?? r.claimedOutAt ?? r.createdAt),
      reportId: r.id,
      punchAt: r.claimedInAt ?? r.claimedOutAt,
    });
  }

  return sortExceptions(out);
}

export function sortExceptions<T extends Pick<DerivedTimeException, "severity" | "at" | "key">>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
    const t = ms(b.at) - ms(a.at);
    if (t) return t;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

/* ------------------------------------------------------------------ */
/* Statuses + history                                                   */
/* ------------------------------------------------------------------ */

/**
 * Join derived exceptions with what people did. Status:
 *   pending       derived, not acknowledged;
 *   acknowledged  derived, acknowledged with a note (still counted as handled);
 *   resolved      the cause is gone — an acknowledged exception whose punch was
 *                 fixed, or a decided missed-punch report.
 * An exception fixed before anyone acknowledged it leaves no queue row; its
 * fix is on the timecard (correction ledger) and in the Activity log.
 */
export function buildTimeExceptions(input: {
  derived: readonly DerivedTimeException[];
  acks: readonly TimeExceptionAck[];
  reports: readonly HrMissedPunchReport[];
  from: string;
  to: string;
  nameOf?: (userId: string | null) => string | null;
}): TimeException[] {
  const nameOf = input.nameOf ?? (() => null);
  const ackByKey = new Map(input.acks.map((a) => [a.exceptionKey, a]));
  const reportById = new Map(input.reports.map((r) => [r.id, r]));
  const derivedKeys = new Set(input.derived.map((d) => d.key));
  const rows: TimeException[] = [];

  for (const d of input.derived) {
    const ack = ackByKey.get(d.key) ?? null;
    const report = d.reportId ? reportById.get(d.reportId) ?? null : null;
    const history: TimeExceptionHistoryEntry[] = [];
    if (report) {
      history.push({ event: "reported", at: report.createdAt, actorId: report.staffId, actorName: nameOf(report.staffId), note: report.reason });
    } else {
      history.push({ event: "detected", at: d.at, actorId: null, actorName: null, note: null });
    }
    if (ack) {
      history.push({ event: "acknowledged", at: ack.acknowledgedAt, actorId: ack.acknowledgedBy, actorName: ack.acknowledgedByName ?? nameOf(ack.acknowledgedBy), note: ack.note });
    }
    rows.push({
      ...d,
      status: ack ? "acknowledged" : "pending",
      report: report ? reportFacts(report) : null,
      history,
    });
  }

  // Acknowledged exceptions the data no longer produces: resolved.
  for (const ack of input.acks) {
    if (derivedKeys.has(ack.exceptionKey)) continue;
    if (ack.workDate < input.from || ack.workDate > input.to) continue;
    const kind = isTimeExceptionKind(ack.kind) ? ack.kind : "missed_out";
    rows.push({
      ...blank(kind, ack.exceptionKey, ack.staffId, ack.siteId, ack.workDate, ack.resolvedAt ?? ack.acknowledgedAt),
      punchId: ack.exceptionKey.includes(":") && !ack.exceptionKey.startsWith("over_schedule:") ? ack.exceptionKey.split(":")[1] : null,
      status: "resolved",
      report: null,
      history: [
        { event: "detected", at: null, actorId: null, actorName: null, note: null },
        { event: "acknowledged", at: ack.acknowledgedAt, actorId: ack.acknowledgedBy, actorName: ack.acknowledgedByName ?? nameOf(ack.acknowledgedBy), note: ack.note },
        {
          event: "resolved",
          at: ack.resolvedAt,
          actorId: ack.resolvedBy,
          actorName: ack.resolvedBy ? ack.resolvedByName ?? nameOf(ack.resolvedBy) : null,
          note: ack.resolutionNote ?? "The punch was fixed.",
        },
      ],
    });
  }

  // Decided missed-punch reports in the window: resolved by the decision.
  for (const r of input.reports) {
    if (r.status === "pending") continue;
    if (r.workDate < input.from || r.workDate > input.to) continue;
    rows.push({
      ...blank("reported_missed_punch", `report:${r.id}`, r.staffId, r.siteId, r.workDate, r.reviewedAt ?? r.createdAt),
      reportId: r.id,
      punchAt: r.claimedInAt ?? r.claimedOutAt,
      status: "resolved",
      report: reportFacts(r),
      history: [
        { event: "reported", at: r.createdAt, actorId: r.staffId, actorName: nameOf(r.staffId), note: r.reason },
        { event: r.status === "approved" ? "approved" : "denied", at: r.reviewedAt, actorId: r.reviewedBy, actorName: nameOf(r.reviewedBy), note: r.reviewNote },
      ],
    });
  }

  return sortExceptions(rows);
}

function reportFacts(r: HrMissedPunchReport): NonNullable<TimeException["report"]> {
  return {
    reason: r.reason,
    claimedInAt: r.claimedInAt,
    claimedOutAt: r.claimedOutAt,
    createdAt: r.createdAt,
    decision: r.status,
    reviewNote: r.reviewNote,
  };
}

/* ------------------------------------------------------------------ */
/* Timecard score                                                       */
/* ------------------------------------------------------------------ */

export const SCORE_POINTS: Record<TimeExceptionSeverity, number> = { critical: 15, non_critical: 5 };

/** The formula, in plain words — shown on hover/tap next to every score. */
export const TIMECARD_SCORE_FORMULA =
  "Every timecard starts at 100. Each critical exception still waiting takes off 15. " +
  "Each non-critical exception still waiting takes off 5. Acknowledged or fixed exceptions take off nothing. " +
  "The score never goes below 0.";

export interface TimecardScoreResult {
  score: number;
  pendingCritical: number;
  pendingNonCritical: number;
  /** This card's arithmetic, e.g. "100 − 15 × 1 critical − 5 × 2 non-critical = 75". */
  working: string;
}

/** Score one person's period from their exceptions (any statuses). */
export function timecardScore(rows: readonly Pick<TimeException, "severity" | "status">[]): TimecardScoreResult {
  const pendingCritical = rows.filter((r) => r.status === "pending" && r.severity === "critical").length;
  const pendingNonCritical = rows.filter((r) => r.status === "pending" && r.severity === "non_critical").length;
  const raw = 100 - SCORE_POINTS.critical * pendingCritical - SCORE_POINTS.non_critical * pendingNonCritical;
  const score = Math.max(0, raw);
  const working =
    pendingCritical === 0 && pendingNonCritical === 0
      ? "Nothing is waiting, so the score is 100."
      : `100 − 15 × ${pendingCritical} critical − 5 × ${pendingNonCritical} non-critical = ${raw}` +
        (raw < 0 ? ", shown as 0" : "");
  return { score, pendingCritical, pendingNonCritical, working };
}

/* ------------------------------------------------------------------ */
/* Queue filters + tiles                                                */
/* ------------------------------------------------------------------ */

export interface TimeExceptionFilter {
  status: TimeExceptionStatus | "all";
  severity: TimeExceptionSeverity | "all";
  /** "" = every house in scope. */
  siteId: string;
  /** Only reported missed punches (the "missed-punch requests" tile). */
  reportsOnly?: boolean;
}

export const DEFAULT_EXCEPTION_FILTER: TimeExceptionFilter = { status: "pending", severity: "all", siteId: "" };

export function filterTimeExceptions(rows: readonly TimeException[], f: TimeExceptionFilter): TimeException[] {
  return rows.filter(
    (r) =>
      (f.status === "all" || r.status === f.status) &&
      (f.severity === "all" || r.severity === f.severity) &&
      (!f.siteId || r.siteId === f.siteId) &&
      (!f.reportsOnly || r.kind === "reported_missed_punch"),
  );
}

export interface TimeExceptionTileCounts {
  critical: number;
  nonCritical: number;
  missedPunchPending: number;
}

/** Tile counts are PENDING exceptions (what still needs someone). */
export function timeExceptionTileCounts(rows: readonly TimeException[]): TimeExceptionTileCounts {
  const pending = rows.filter((r) => r.status === "pending");
  return {
    critical: pending.filter((r) => r.severity === "critical").length,
    nonCritical: pending.filter((r) => r.severity === "non_critical").length,
    missedPunchPending: pending.filter((r) => r.kind === "reported_missed_punch").length,
  };
}

/** Deep-link anchors for the tiles (#/hub/exceptions#<anchor>). */
export const EXCEPTION_QUEUE_ANCHORS = {
  critical: "exceptions-critical",
  nonCritical: "exceptions-noncritical",
  missedPunch: "exceptions-missed-punch",
  all: "exceptions-queue",
} as const;

export function filterForAnchor(anchor: string | null | undefined): TimeExceptionFilter | null {
  switch (anchor) {
    case EXCEPTION_QUEUE_ANCHORS.critical:
      return { status: "pending", severity: "critical", siteId: "" };
    case EXCEPTION_QUEUE_ANCHORS.nonCritical:
      return { status: "pending", severity: "non_critical", siteId: "" };
    case EXCEPTION_QUEUE_ANCHORS.missedPunch:
      return { status: "pending", severity: "all", siteId: "", reportsOnly: true };
    case EXCEPTION_QUEUE_ANCHORS.all:
      return { ...DEFAULT_EXCEPTION_FILTER };
    default:
      return null;
  }
}

export function exceptionQueueHref(anchor: (typeof EXCEPTION_QUEUE_ANCHORS)[keyof typeof EXCEPTION_QUEUE_ANCHORS]): string {
  return `#/hub/exceptions#${anchor}`;
}

/* ------------------------------------------------------------------ */
/* Rules shared by both stores (the database enforces the same)         */
/* ------------------------------------------------------------------ */

export const TIME_EXCEPTION_ACK_NOTE_REQUIRED = "Add a note saying why you are acknowledging this exception.";
export const TIME_EXCEPTION_OWN_ACK = "Someone else must acknowledge your own time exception.";
export const TIME_EXCEPTION_NOT_PENDING = "This exception is no longer waiting. Reload the queue.";
export const TIME_EXCEPTION_REPORT_NOT_ACKABLE =
  "A reported missed punch is approved or denied, not acknowledged.";
export const MISSED_PUNCH_DENY_NOTE_REQUIRED = "Add a note the employee will see before you deny their report.";
export const TIMECARD_OVERRIDE_NOTE_REQUIRED =
  "This timecard still has critical time exceptions waiting. Add an override note to approve it anyway.";

/** A denial needs a note the employee can read. */
export function missedPunchDenyNeedsNote(approve: boolean, note: string | null | undefined): boolean {
  return !approve && !(note ?? "").trim();
}

/**
 * Approving over pending critical exceptions needs an explicit override note.
 * Returns the refusal, or null when the approval may go ahead.
 */
export function timeExceptionOverrideProblem(
  pendingCritical: number,
  overrideNote: string | null | undefined,
): string | null {
  if (pendingCritical <= 0) return null;
  return (overrideNote ?? "").trim() ? null : TIMECARD_OVERRIDE_NOTE_REQUIRED;
}

/* ------------------------------------------------------------------ */
/* Wording                                                              */
/* ------------------------------------------------------------------ */

function clock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: EXCEPTION_TIME_ZONE, hour: "numeric", minute: "2-digit" });
}

function hours(minutes: number): string {
  return `${(minutes / 60).toFixed(2)} hours`;
}

/** One plain sentence for a row, built from the structured facts. */
export function describeTimeException(ex: Pick<TimeException, "kind" | "punchAt" | "shiftStartsAt" | "shiftEndsAt" | "workedMinutes" | "scheduledMinutes" | "report" | "punchKind" | "distanceM" | "siteName">): string {
  switch (ex.kind) {
    case "missed_out":
      return ex.shiftEndsAt
        ? `Clocked in at ${clock(ex.punchAt)} for the shift ending ${clock(ex.shiftEndsAt)}, and never clocked out.`
        : `Clocked in at ${clock(ex.punchAt)} and never clocked out.`;
    case "missed_in":
      return `Clocked out at ${clock(ex.punchAt)} with no clock-in before it.`;
    case "extra_in":
      return `Clocked in again at ${clock(ex.punchAt)} while already clocked in.`;
    case "late_in":
      return `Clocked in at ${clock(ex.punchAt)}; the shift started at ${clock(ex.shiftStartsAt)}.`;
    case "early_out":
      return `Clocked out at ${clock(ex.punchAt)}; the shift ended at ${clock(ex.shiftEndsAt)}.`;
    case "over_schedule":
      return `Worked ${hours(ex.workedMinutes ?? 0)} against ${hours(ex.scheduledMinutes ?? 0)} scheduled.`;
    case "offline_punch":
      return `Punch at ${clock(ex.punchAt)} was recorded while the device was offline.`;
    case "auto_clockout":
      return `The clock-out at ${clock(ex.punchAt)} was filled in by the system.`;
    case "away_from_house":
      return ex.distanceM == null
        ? `Clocked out at ${clock(ex.punchAt)} away from the house.`
        : `Clocked out at ${clock(ex.punchAt)}, about ${describeDistance(ex.distanceM)} from ${houseWords(ex.siteName)}.`;
    case "no_location":
      return `${ex.punchKind === "in" ? "Clocked in" : ex.punchKind === "out" ? "Clocked out" : "Punched"} at ${clock(ex.punchAt)}. The phone did not share a location.`;
    case "mock_location":
      return `Punch at ${clock(ex.punchAt)} came from a simulated location.`;
    case "reported_missed_punch": {
      const r = ex.report;
      const which = r?.claimedInAt ? `clock-in at ${clock(r.claimedInAt)}` : `clock-out at ${clock(r?.claimedOutAt ?? null)}`;
      return `Reported a missed ${which}. Reason: ${r?.reason ?? ""}`;
    }
  }
}
