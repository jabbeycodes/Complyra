/**
 * shiftSafeguards.ts — D72 + Dimension 2 scheduling safeguards (T585–T590,
 * T602–T604). One pure module so the Team Schedule, the coverage board,
 * the phone, the local store and the tests all apply the SAME rules; the
 * hosted database mirrors each rule in
 * supabase/migrations/20261221100000_d72_shift_safeguards_notify.sql.
 *
 *  - Overlap (T585): one person is never on two overlapping shifts
 *    (drafts included, cancelled excluded, at any house). No written
 *    reason changes that: the stores and the database refuse the write
 *    (20261224110000_shift_overlap_block_past_corrections.sql).
 *  - Past shifts: once a shift has ended, who, when, where and its status
 *    change only as a correction with a reason, kept in the audit log.
 *  - Approved time off: nobody is put on a shift that touches it without a
 *    written reason, kept with the shift and in the audit log. The stores
 *    and the database refuse the rest (20261225220000_shift_time_off_guard.sql).
 *  - Publish gate (T586): a NOT READY assignee, an overlap, or a shift in
 *    the past holds a shift back from publishing. Each hold names its
 *    reason in plain words; NOT READY, covering from outside the house
 *    and approved time off can be overridden with a written reason, an overlap or the past cannot.
 *  - Safe defaults (T587): a new shift starts as a draft (not visible to
 *    staff) on today or later, never on a past day.
 *  - Graded week status (T590): "3 of 7 shifts published · 4 drafts" —
 *    never a binary that clears when one shift is published.
 *  - Staff notices (T602/T603): what a scheduled / changed / cancelled
 *    notice and each reminder says, its deep link to the shift, and the
 *    reminder cadence (day before, morning of, 1 hour before).
 */
import type { HrShift, HrTimeOffRequest } from "./hr";

export const SHIFT_ZONE = "America/Chicago";

/* ------------------------------------------------------------------ */
/* Clock helpers (Central — the agency clock the schedule uses)        */
/* ------------------------------------------------------------------ */

function centralParts(iso: string): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SHIFT_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = Number(read("hour")) % 24;
  return { date: `${read("year")}-${read("month")}-${read("day")}`, hour, minute: Number(read("minute")) };
}

/** Today's date on the agency clock (YYYY-MM-DD). */
export function centralToday(now: Date = new Date()): string {
  return centralParts(now.toISOString()).date;
}

/** "7:00 AM" on the agency clock. */
export function clockLabel(iso: string): string {
  const { hour, minute } = centralParts(iso);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** "Tue, Dec 22" on the agency clock. */
export function dayLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: SHIFT_ZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

/** "Tue, Dec 22, 7:00 AM to 3:00 PM" — the one way a shift is said aloud. */
export function shiftWhen(startsAt: string, endsAt: string): string {
  return `${dayLabel(startsAt)}, ${clockLabel(startsAt)} to ${clockLabel(endsAt)}`;
}

/* ------------------------------------------------------------------ */
/* Overlap (T585)                                                      */
/* ------------------------------------------------------------------ */

export interface OverlapCandidate {
  id: string | null;
  staffId: string | null;
  startsAt: string;
  endsAt: string;
}

export type OverlapShift = Pick<HrShift, "id" | "staffId" | "startsAt" | "endsAt" | "status" | "siteId"> & {
  siteName?: string | null;
};

function spansOverlap(a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/**
 * Every other non-cancelled shift the same person already holds that
 * overlaps the candidate. An open (unassigned) candidate never overlaps.
 */
export function findShiftOverlaps<T extends OverlapShift>(candidate: OverlapCandidate, shifts: readonly T[]): T[] {
  if (!candidate.staffId) return [];
  return shifts.filter(
    (shift) =>
      shift.id !== candidate.id &&
      shift.status !== "cancelled" &&
      shift.staffId === candidate.staffId &&
      spansOverlap(shift, candidate),
  );
}

/** "Alex is already on Tue, Dec 22, 7:00 AM to 3:00 PM at Maple House." */
export function overlapMessage(staffName: string, clash: OverlapShift): string {
  const where = clash.siteName ? ` at ${clash.siteName}` : "";
  const draft = clash.status === "scheduled" ? " (a draft)" : "";
  return `${staffName} is already on ${shiftWhen(clash.startsAt, clash.endsAt)}${where}${draft}.`;
}

/** The error the stores throw for an overlap. Nothing overrides it. */
export class ShiftOverlapError extends Error {
  readonly conflicts: OverlapShift[];
  constructor(conflicts: OverlapShift[], staffName = "This person") {
    const first = conflicts[0];
    super(
      `${first ? overlapMessage(staffName, first) : `${staffName} already has a shift then.`} ` +
        "One person cannot work two shifts at once. Change the time or the person.",
    );
    this.name = "ShiftOverlapError";
    this.conflicts = conflicts;
  }
}

/** The database refusal text (supabase migration) — read back as an overlap. */
export function isOverlapRefusal(message: string | null | undefined): boolean {
  return /overlap/i.test(message ?? "") && /shift/i.test(message ?? "");
}

/* ------------------------------------------------------------------ */
/* Past shifts: corrected on the record, never silently edited         */
/* ------------------------------------------------------------------ */

/**
 * A shift is past once it has ended. One that is under way can still be
 * handed over: that is relief, not a rewrite of what happened.
 */
export function shiftHasEnded(endsAt: string, now: Date = new Date()): boolean {
  return Date.parse(endsAt) <= now.getTime();
}

export const CORRECTION_NOTE_LABEL = "Past shift corrected";

/** The refusal for changing who, when, where or the status of a past shift. */
export class PastShiftError extends Error {
  constructor() {
    super("This shift has already ended. To correct the record, write the reason for the correction.");
    this.name = "PastShiftError";
  }
}

/** The database's wording of the same refusal. */
export function isPastShiftRefusal(message: string | null | undefined): boolean {
  return /shift has already ended/i.test(message ?? "");
}

export function notesWithCorrection(notes: string | null, reason: string): string {
  return appendNoteLine((notes ?? "").trim(), `${CORRECTION_NOTE_LABEL}: ${reason.trim()}`);
}

/* ------------------------------------------------------------------ */
/* Approved time off: a written reason, kept with the shift            */
/* ------------------------------------------------------------------ */

export const TIME_OFF_NOTE_LABEL = "Working approved time off";

/** The refusal for putting someone on a shift during their approved time off. */
export class TimeOffConflictError extends Error {
  constructor(message = "This person has approved time off then. Write the reason they are working it, or choose someone else.") {
    super(message);
    this.name = "TimeOffConflictError";
  }
}

export type TimeOffSpan = Pick<HrTimeOffRequest, "staffId" | "status" | "startsOn" | "endsOn">;

/** The first and last agency day a shift touches. One ending at midnight does not touch the next day. */
export function shiftDaySpan(shift: { startsAt: string; endsAt: string }): { first: string; last: string } {
  return {
    first: centralParts(shift.startsAt).date,
    last: centralParts(new Date(Date.parse(shift.endsAt) - 60_000).toISOString()).date,
  };
}

/** True when the shift touches a day this person has approved time off. */
export function approvedTimeOffDuring(
  timeOff: readonly TimeOffSpan[],
  staffId: string,
  shift: { startsAt: string; endsAt: string },
): boolean {
  const { first, last } = shiftDaySpan(shift);
  return timeOff.some(
    (row) => row.staffId === staffId && row.status === "approved" && row.startsOn <= last && row.endsOn >= first,
  );
}

/**
 * The database refused because of time off this screen could not see (a house
 * manager reads only their own houses' requests). Adding this row makes the
 * screen ask for the reason, exactly as if it had been read.
 */
export function timeOffForShift(staffId: string, shift: { startsAt: string; endsAt: string }): TimeOffSpan {
  const { first, last } = shiftDaySpan(shift);
  return { staffId, status: "approved", startsOn: first, endsOn: last };
}

/** The database's wording of the refusal. */
export function isTimeOffRefusal(message: string | null | undefined): boolean {
  return /has approved time off then/i.test(message ?? "");
}

function appendNoteLine(notes: string, line: string): string {
  if (notes.includes(line)) return notes;
  return notes ? `${notes} · ${line}` : line;
}

/* ------------------------------------------------------------------ */
/* Safe defaults (T587)                                                */
/* ------------------------------------------------------------------ */

/**
 * The date a new shift starts on: the day the manager clicked when that
 * is today or later, otherwise today — a new shift never defaults into
 * the past. A week entirely in the past starts on today too.
 */
export function safeShiftDefaultDate(preferred: string, today: string): string {
  return preferred && preferred >= today ? preferred : today;
}

/** A new shift is saved as a draft until the manager publishes it. */
export const SAFE_DEFAULT_STATUS: HrShift["status"] = "scheduled";

/** True when a shift (or its start) is already in the past. */
export function shiftIsPast(startsAt: string, now: Date = new Date()): boolean {
  return Date.parse(startsAt) < now.getTime();
}

/* ------------------------------------------------------------------ */
/* Publish gate (T586)                                                 */
/* ------------------------------------------------------------------ */

export type PublishHoldKind = "not_ready" | "unchecked" | "outside" | "time_off" | "overlap" | "past" | "unassigned";

export interface PublishHold {
  kind: PublishHoldKind;
  /** Plain sentence, read-aloud friendly. */
  text: string;
  /** True when a written reason lets the shift publish anyway. */
  overridable: boolean;
}

export interface GateShift extends OverlapShift {
  title?: string;
  timeOffReason?: string | null;
}

export interface GateResult<T extends GateShift> {
  /** Publishes without a decision. */
  clear: T[];
  /** Held back, with every reason in words. */
  held: Array<{ shift: T; holds: PublishHold[] }>;
}

/**
 * Sorts draft shifts into "publishes now" and "held back, here is why".
 * `notReady` maps staff id → unmet requirement labels: an empty list is
 * READY. A person with no entry, or `null`, has NOT been checked yet (the
 * read is still loading, failed, or never ran) and is held back — never
 * waved through as READY (T586 fails closed). `allShifts` is every shift
 * the viewer can read around the week (all houses) for the overlap check.
 */
export function publishGate<T extends GateShift>(input: {
  drafts: readonly T[];
  allShifts: readonly OverlapShift[];
  notReady: ReadonlyMap<string, readonly string[] | null>;
  nameOf: (staffId: string) => string;
  /** Why this person needs a reason to work at this shift's house; null = the house's own staff. */
  outsideNote?: (shift: T) => string | null;
  timeOff?: readonly TimeOffSpan[];
  now?: Date;
}): GateResult<T> {
  const now = input.now ?? new Date();
  const clear: T[] = [];
  const held: GateResult<T>["held"] = [];
  for (const shift of input.drafts) {
    const holds: PublishHold[] = [];
    const name = shift.staffId ? input.nameOf(shift.staffId) : "";
    if (shiftIsPast(shift.startsAt, now)) {
      holds.push({
        kind: "past",
        text: `${shiftWhen(shift.startsAt, shift.endsAt)} has already started. Staff cannot work a shift in the past; change the date first.`,
        overridable: false,
      });
    }
    if (shift.staffId) {
      const reasons = input.notReady.get(shift.staffId) ?? null;
      if (reasons === null) {
        holds.push({ kind: "unchecked", text: uncheckedReadinessMessage(name), overridable: true });
      } else if (reasons.length > 0) {
        holds.push({
          kind: "not_ready",
          text: `${name} is NOT READY: ${reasons.slice(0, 3).join("; ")}${reasons.length > 3 ? `; and ${reasons.length - 3} more` : ""}.`,
          overridable: true,
        });
      }
      const outside = input.outsideNote?.(shift);
      if (outside) holds.push({ kind: "outside", text: `${name}: ${outside}`, overridable: true });
      // A reason already written for this person and time still stands.
      if (!shift.timeOffReason && approvedTimeOffDuring(input.timeOff ?? [], shift.staffId, shift)) {
        holds.push({ kind: "time_off", text: `${name} has approved time off then.`, overridable: true });
      }
      const clash = findShiftOverlaps(shift, input.allShifts)[0];
      if (clash) {
        holds.push({ kind: "overlap", text: overlapMessage(name, clash), overridable: false });
      }
    }
    if (holds.length) held.push({ shift, holds });
    else clear.push(shift);
  }
  return { clear, held };
}

/** The words for a person whose readiness has not been checked. */
export function uncheckedReadinessMessage(name: string): string {
  return `${name || "This person"}'s readiness has not been checked yet, so this shift is held back. Wait a moment and try again, or write why it should publish anyway.`;
}

/**
 * One person's readiness for a publish decision, read from a loaded
 * verdict map: `[]` READY, the unmet reasons when NOT READY, and `null`
 * when there is no verdict for them yet (loading, failed or never read).
 * Callers gate `null` exactly like NOT READY: it is never "clear".
 */
export function publishReadiness<R>(
  byStaff: ReadonlyMap<string, { verdict: string; reasons: readonly R[] }>,
  staffId: string,
  reasonText: (reason: R) => string,
): string[] | null {
  const row = byStaff.get(staffId);
  if (!row) return null;
  return row.verdict === "not_ready" ? row.reasons.map(reasonText) : [];
}

/** Notes after a NOT READY publish override. */
export const NOT_READY_NOTE_LABEL = "Published while NOT READY";
/** Notes after publishing someone whose readiness was not checked. */
export const UNCHECKED_NOTE_LABEL = "Published before readiness was checked";

/** Notes after putting someone from outside the house on a shift. */
export const OUTSIDE_NOTE_LABEL = "Covering from outside this house";

const OVERRIDE_NOTE_LABELS: Partial<Record<PublishHoldKind, string>> = {
  not_ready: NOT_READY_NOTE_LABEL,
  unchecked: UNCHECKED_NOTE_LABEL,
  outside: OUTSIDE_NOTE_LABEL,
  time_off: TIME_OFF_NOTE_LABEL,
};

export function notesWithPublishOverride(notes: string | null, kinds: readonly PublishHoldKind[], reason: string): string {
  return kinds.reduce((out, kind) => {
    const label = OVERRIDE_NOTE_LABELS[kind];
    return label ? appendNoteLine(out, `${label}: ${reason.trim()}`) : out;
  }, (notes ?? "").trim());
}

/* ------------------------------------------------------------------ */
/* Graded week status (T590)                                           */
/* ------------------------------------------------------------------ */

export interface WeekPublishState {
  total: number;
  published: number;
  drafts: number;
  /** Published or draft rows with nobody named. */
  unassigned: number;
  level: "empty" | "none" | "partial" | "complete";
}

export function weekPublishState(shifts: ReadonlyArray<Pick<HrShift, "status" | "staffId">>): WeekPublishState {
  const live = shifts.filter((shift) => shift.status !== "cancelled");
  const published = live.filter((shift) => shift.status === "published").length;
  const drafts = live.filter((shift) => shift.status === "scheduled").length;
  const unassigned = live.filter((shift) => !shift.staffId).length;
  const total = live.length;
  const level =
    total === 0 ? "empty" : published === 0 ? "none" : drafts > 0 ? "partial" : "complete";
  return { total, published, drafts, unassigned, level };
}

/** One plain sentence for the week's state. */
export function weekPublishLine(state: WeekPublishState): string {
  if (state.level === "empty") return "No shifts are on this week yet. Staff cannot see when they work.";
  const published = `${state.published} of ${state.total} shift${state.total === 1 ? "" : "s"} published`;
  const drafts =
    state.drafts > 0
      ? ` · ${state.drafts} draft${state.drafts === 1 ? "" : "s"} staff cannot see yet`
      : "";
  const open = state.unassigned > 0 ? ` · ${state.unassigned} with nobody assigned` : "";
  return `${published}${drafts}${open}.`;
}

/* ------------------------------------------------------------------ */
/* Staff notices and reminders (T602/T603)                             */
/* ------------------------------------------------------------------ */

export type ShiftNoticeType =
  | "hr.shift_scheduled"
  | "hr.shift_changed"
  | "hr.shift_cancelled"
  | "hr.shift_reminder"
  | "hr.shift_unpublished_soon";

/** Opens My Schedule on that exact shift. */
export function shiftDeepLink(shiftId: string): string {
  return `/hub/schedule#shift-${shiftId}`;
}

/** The shift id a deep link or anchor names, or null. */
export function shiftIdFromLink(link: string | null | undefined): string | null {
  const match = /#shift-([0-9A-Za-z-]+)$/.exec(link ?? "");
  return match ? match[1] : null;
}

/** Opens Team Schedule (the manager's side). */
export const TEAM_SCHEDULE_LINK = "/hub/team-schedule";

export interface NoticeShift {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  siteName: string | null;
}

function at(siteName: string | null): string {
  return siteName ? ` at ${siteName}` : "";
}

export function scheduledNotice(shift: NoticeShift): { title: string; body: string } {
  return {
    title: "You are scheduled",
    body: `${shiftWhen(shift.startsAt, shift.endsAt)}${at(shift.siteName)}. Open it to see the details and tap Got it.`,
  };
}

export function changedNotice(shift: NoticeShift, before: Pick<NoticeShift, "startsAt" | "endsAt" | "siteName">): {
  title: string;
  body: string;
} {
  const was = `${shiftWhen(before.startsAt, before.endsAt)}${at(before.siteName)}`;
  return {
    title: "Your shift changed",
    body: `Now ${shiftWhen(shift.startsAt, shift.endsAt)}${at(shift.siteName)}. It was ${was}. Open it and tap Got it.`,
  };
}

export function cancelledNotice(shift: Pick<NoticeShift, "startsAt" | "endsAt" | "siteName">): {
  title: string;
  body: string;
} {
  return {
    title: "Your shift was cancelled",
    body: `${shiftWhen(shift.startsAt, shift.endsAt)}${at(shift.siteName)} is no longer on your schedule. You do not work it.`,
  };
}

export type ReminderKind = "day_before" | "morning_of" | "hour_before";

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  day_before: "Tomorrow",
  morning_of: "Today",
  hour_before: "In 1 hour",
};

export function reminderNotice(shift: NoticeShift, kind: ReminderKind): { title: string; body: string } {
  const when = `${clockLabel(shift.startsAt)} to ${clockLabel(shift.endsAt)}${at(shift.siteName)}`;
  if (kind === "hour_before") {
    return { title: "Your shift starts in 1 hour", body: `${when}. Clock in when you arrive.` };
  }
  if (kind === "morning_of") {
    return { title: "You work today", body: `${when}.` };
  }
  return { title: "You work tomorrow", body: `${dayLabel(shift.startsAt)}, ${when}.` };
}

/** Morning-of reminders go out at this Central hour… */
export const MORNING_REMINDER_HOUR = 7;
/** …and only for shifts starting at or after this hour (earlier ones get the hour-before). */
export const MORNING_REMINDER_MIN_START_HOUR = 10;

/**
 * Which reminders are due for a published, assigned shift at `now`
 * (sweep cadence: every 15 minutes hosted, every notification read local).
 *  - day_before: from 24 h before the start until 3 h before it;
 *  - morning_of: from 7:00 AM Central on the start day, only for shifts
 *    starting at 10:00 AM or later, until 1 h before the start;
 *  - hour_before: from 1 h before the start until the start.
 * A reminder never fires after the shift has started. Dedupe per shift,
 * kind and start time, so a moved shift is reminded again.
 */
export function dueReminderKinds(shift: Pick<HrShift, "startsAt" | "status" | "staffId">, now: Date = new Date()): ReminderKind[] {
  if (shift.status !== "published" || !shift.staffId) return [];
  const start = Date.parse(shift.startsAt);
  const t = now.getTime();
  if (!Number.isFinite(start) || t >= start) return [];
  const hour = 3_600_000;
  const kinds: ReminderKind[] = [];
  if (t >= start - 24 * hour && t < start - 3 * hour) kinds.push("day_before");
  const startParts = centralParts(shift.startsAt);
  const nowParts = centralParts(now.toISOString());
  if (
    startParts.hour >= MORNING_REMINDER_MIN_START_HOUR &&
    nowParts.date === startParts.date &&
    nowParts.hour >= MORNING_REMINDER_HOUR &&
    t < start - hour
  ) {
    kinds.push("morning_of");
  }
  if (t >= start - hour) kinds.push("hour_before");
  return kinds;
}

export function reminderDedupeKey(shift: Pick<HrShift, "id" | "startsAt">, kind: ReminderKind, staffId: string): string {
  return `shift_reminder:${shift.id}:${kind}:${Date.parse(shift.startsAt) / 1000}:${staffId}`;
}

/** What changed between two saved versions of a shift, for the staff member. */
export function shiftChangeKind(
  before: Pick<HrShift, "staffId" | "status" | "startsAt" | "endsAt" | "siteId"> | null,
  after: Pick<HrShift, "staffId" | "status" | "startsAt" | "endsAt" | "siteId"> | null,
  staffId: string,
): "scheduled" | "changed" | "cancelled" | null {
  const visibleBefore = Boolean(before && before.status === "published" && before.staffId === staffId);
  const visibleAfter = Boolean(after && after.status === "published" && after.staffId === staffId);
  if (!visibleBefore && visibleAfter) return "scheduled";
  if (visibleBefore && !visibleAfter) return "cancelled";
  if (visibleBefore && visibleAfter && before && after) {
    if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt || before.siteId !== after.siteId) {
      return "changed";
    }
  }
  return null;
}

/** Acknowledgement line for the manager's view of a published shift. */
export function acknowledgementLine(shift: Pick<HrShift, "status" | "staffId"> & { acknowledgedAt?: string | null }): string | null {
  if (shift.status !== "published" || !shift.staffId) return null;
  if (shift.acknowledgedAt) return `Seen by staff · ${dayLabel(shift.acknowledgedAt)}, ${clockLabel(shift.acknowledgedAt)}`;
  return "Not seen by staff yet";
}

/* ------------------------------------------------------------------ */
/* Deep-link hand-off (notification → My Schedule)                     */
/* ------------------------------------------------------------------ */

const FOCUS_KEY = "complyrer.focusShift";

/** A notification click names the shift My Schedule should open on. */
export function rememberShiftFocus(shiftId: string | null): void {
  if (!shiftId || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(FOCUS_KEY, shiftId);
  } catch {
    // Storage off: the event below still reaches an open My Schedule.
  }
  // My Schedule may already be on screen: tell it directly.
  window.dispatchEvent(new CustomEvent(SHIFT_FOCUS_EVENT, { detail: shiftId }));
}

export const SHIFT_FOCUS_EVENT = "complyrer:focus-shift";

/** Read once: the shift a notification asked My Schedule to open on. */
export function takeShiftFocus(): string | null {
  if (typeof window === "undefined") return null;
  const fromHash = shiftIdFromLink(window.location.hash);
  try {
    const stored = window.sessionStorage.getItem(FOCUS_KEY);
    window.sessionStorage.removeItem(FOCUS_KEY);
    return fromHash ?? stored;
  } catch {
    return fromHash;
  }
}

/* ------------------------------------------------------------------ */
/* Local-mode notice planner (the hosted triggers + pg_cron mirror)    */
/* ------------------------------------------------------------------ */

export interface PlannedShiftNotice {
  userId: string;
  type: ShiftNoticeType;
  title: string;
  body: string;
  deepLink: string;
  entityId: string;
  dedupeKey: string;
}

type SeenShift = Pick<HrShift, "status" | "staffId" | "startsAt" | "endsAt" | "siteId">;

function seenSignature(shift: SeenShift): string {
  return JSON.stringify([shift.status, shift.staffId, shift.startsAt, shift.endsAt, shift.siteId]);
}

function parseSeen(raw: string): SeenShift | null {
  try {
    const [status, staffId, startsAt, endsAt, siteId] = JSON.parse(raw) as [
      HrShift["status"], string | null, string, string, string | null,
    ];
    return { status, staffId, startsAt, endsAt, siteId };
  } catch {
    return null;
  }
}

/**
 * What one person should be told about the shifts they can see, given the
 * versions they were last told about (`seen`, shift id → signature).
 * Scheduled / changed / cancelled notices compare against `seen`; a shift
 * that disappeared from the list (deleted) while still in the window is a
 * cancellation. Reminders follow dueReminderKinds. A scheduler also hears
 * about drafts starting within 24 hours at the houses they run.
 */
export function planShiftNotices(input: {
  userId: string;
  shifts: readonly HrShift[];
  seen: Readonly<Record<string, string>>;
  siteNameOf: (siteId: string | null) => string | null;
  now?: Date;
  /** Houses whose drafts this person schedules ("all" = every house). */
  schedulesSites?: ReadonlySet<string> | "all" | null;
  /** The list's window start: a missing shift that started before it is history, not a deletion. */
  windowFromIso: string;
}): { notices: PlannedShiftNotice[]; seen: Record<string, string> } {
  const now = input.now ?? new Date();
  const notices: PlannedShiftNotice[] = [];
  const seen: Record<string, string> = {};
  const stamp = now.getTime();
  const notice = (shift: Pick<HrShift, "id" | "title" | "startsAt" | "endsAt" | "siteId">) => ({
    id: shift.id,
    title: shift.title,
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
    siteName: input.siteNameOf(shift.siteId),
  });
  const byId = new Map(input.shifts.map((shift) => [shift.id, shift]));

  for (const shift of input.shifts) {
    const mineNow = shift.staffId === input.userId && shift.status === "published";
    const previousRaw = input.seen[shift.id];
    const previous = previousRaw ? parseSeen(previousRaw) : null;
    if (mineNow || previous) {
      const kind = shiftChangeKind(previous, shift, input.userId);
      const future = Date.parse(shift.endsAt) > stamp;
      if (kind === "scheduled" && future) {
        const text = scheduledNotice(notice(shift));
        notices.push({ userId: input.userId, type: "hr.shift_scheduled", ...text, deepLink: shiftDeepLink(shift.id), entityId: shift.id, dedupeKey: `hr.shift_scheduled:${shift.id}:${input.userId}:${seenSignature(shift)}` });
      } else if (kind === "changed" && future && previous) {
        const text = changedNotice(notice(shift), { ...previous, siteName: input.siteNameOf(previous.siteId) });
        notices.push({ userId: input.userId, type: "hr.shift_changed", ...text, deepLink: shiftDeepLink(shift.id), entityId: shift.id, dedupeKey: `hr.shift_changed:${shift.id}:${input.userId}:${seenSignature(shift)}` });
      } else if (kind === "cancelled" && previous && Date.parse(previous.endsAt) > stamp) {
        const text = cancelledNotice({ ...previous, siteName: input.siteNameOf(previous.siteId) });
        notices.push({ userId: input.userId, type: "hr.shift_cancelled", ...text, deepLink: shiftDeepLink(shift.id), entityId: shift.id, dedupeKey: `hr.shift_cancelled:${shift.id}:${input.userId}:${seenSignature(shift)}` });
      }
      if (mineNow) seen[shift.id] = seenSignature(shift);
    }
    if (mineNow) {
      for (const kind of dueReminderKinds(shift, now)) {
        const text = reminderNotice(notice(shift), kind);
        notices.push({ userId: input.userId, type: "hr.shift_reminder", ...text, deepLink: shiftDeepLink(shift.id), entityId: shift.id, dedupeKey: reminderDedupeKey(shift, kind, input.userId) });
      }
    }
    const schedules =
      input.schedulesSites === "all" ||
      Boolean(input.schedulesSites && shift.siteId && input.schedulesSites.has(shift.siteId));
    const startsIn = Date.parse(shift.startsAt) - stamp;
    if (schedules && shift.status === "scheduled" && startsIn > 0 && startsIn <= 24 * 3_600_000) {
      notices.push({
        userId: input.userId,
        type: "hr.shift_unpublished_soon",
        title: "A shift starts soon but is not published",
        body: `${shiftWhen(shift.startsAt, shift.endsAt)}${shift.siteId && input.siteNameOf(shift.siteId) ? ` at ${input.siteNameOf(shift.siteId)}` : ""} is still a draft, so staff cannot see it. Publish it in Team Schedule.`,
        deepLink: TEAM_SCHEDULE_LINK,
        entityId: shift.id,
        dedupeKey: `shift_unpublished:${shift.id}:${Date.parse(shift.startsAt) / 1000}:${input.userId}`,
      });
    }
  }

  // Deleted while I was on it: told once, then forgotten.
  for (const [id, raw] of Object.entries(input.seen)) {
    if (byId.has(id)) continue;
    const previous = parseSeen(raw);
    if (!previous) continue;
    if (previous.startsAt < input.windowFromIso) continue;
    if (Date.parse(previous.endsAt) > stamp && previous.status === "published" && previous.staffId === input.userId) {
      const text = cancelledNotice({ ...previous, siteName: input.siteNameOf(previous.siteId) });
      notices.push({ userId: input.userId, type: "hr.shift_cancelled", ...text, deepLink: shiftDeepLink(id), entityId: id, dedupeKey: `hr.shift_cancelled:${id}:${input.userId}:deleted:${raw}` });
    }
  }
  return { notices, seen };
}
