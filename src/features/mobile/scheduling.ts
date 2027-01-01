/**
 * Mobile Scheduling — the week coverage board and shift accountability
 * on a phone.
 *
 * Everything here is a phone layout over the SAME stores and rules the
 * desktop coverage board (features/coverage/SiteCoverageBoard) uses:
 * shifts are read and written through the HR store (listShifts /
 * updateShift), and the accountability line comes from the Phase 2
 * engine (getShiftAccountability — attribution rules live in
 * data/shiftAccountability.ts, nowhere else). Semantics mirrored from
 * the desktop board, deliberately:
 * - "Assign" and "Change" write the assignee of record on the shift
 *   (updateShift with a staffId patch). The engine attributes the whole
 *   window to whoever the shift names when it is read, so the card's
 *   owner and counts follow the new assignee immediately.
 * - "Cancel shift" is the desktop button's own action: it cancels the shift
 *   row (updateShift with status "cancelled"). It does NOT return the
 *   shift to open — the desktop board has no unassign-to-open action,
 *   and this view does not invent one.
 * - There is no publish step here: the desktop board writes rows directly
 *   in "published" status, so a phone assignment (or "Assign a shift")
 *   is published the moment it saves. The desktop "Publish week" (board
 *   and Team Schedule) publishes drafts through the publish gate; this
 *   phone board never writes drafts.
 * - The staff list follows the board's rule (active staff — an expired
 *   record drops off — sorted by name), narrowed by one phone-first
 *   guard the task adds: a person with APPROVED time off overlapping
 *   the shift is not offered at all. Who else is offered, and who is
 *   listed but cannot be picked, is data/shiftEligibility.ts, as on the
 *   desktop board.
 *
 * Wording: status always rides in text (never color alone); people in
 * care are "Individuals"; the note a shift owes is the "Shift note".
 */
import type { HrShift, HrTimeOffRequest } from "../../data/hr";
import { shiftCandidates, type CandidateGroup } from "../../data/shiftEligibility";
import type { OverlapShift } from "../../data/shiftSafeguards";
import {
  accountabilityStateLabel,
  type ShiftAccountability,
} from "../../data/shiftAccountability";
import { canStillOffer, isOpenForResponses, slotsLeft, type HrOpenShift } from "../../data/openShifts";
import { shiftBlocksForSite } from "../../data/dueItems";
import { openBlocksForDay } from "../coverage/coveragePlan";
import {
  chicagoShiftInstants,
  chicagoWallClock,
  dayHeading,
  shiftTouchesDate,
} from "../coverage/coverageWeek";
import { formatDoseTime } from "./mar";
import { personLabel } from "../../components/personLabel";

/** The board's staff-choice shape; workspace staff rows satisfy it. */
export interface SchedStaffChoice {
  id: string;
  name: string;
  role: string;
  roleKey?: string;
  siteId: string | null;
  siteName?: string | null;
  assignedSiteIds?: readonly string[];
  site: string;
  expiresOn: string | null;
}

/** "8:00 AM – 4:00 PM" in Central; an end past midnight says so. */
export function shiftTimeLabel(startsAt: string, endsAt: string): string {
  const start = chicagoWallClock(startsAt);
  const end = chicagoWallClock(endsAt);
  const tail = end.date !== start.date ? " next day" : "";
  return `${formatDoseTime(start.hhmm)} – ${formatDoseTime(end.hhmm)}${tail}`;
}

/**
 * The Central calendar dates a shift touches, first to last. The end is
 * read a minute early so a shift ending at midnight belongs to the day
 * it worked, not the day it merely touches.
 */
export function shiftCentralDateSpan(
  startsAt: string,
  endsAt: string,
): { from: string; to: string } {
  const from = chicagoWallClock(startsAt).date;
  const endInstant = new Date(Date.parse(endsAt) - 60_000).toISOString();
  const to = chicagoWallClock(endInstant).date;
  return { from, to: to < from ? from : to };
}

/** The approved time-off request covering any of [fromDate, toDate], if one exists. */
export function approvedTimeOffCovering(
  requests: readonly HrTimeOffRequest[],
  staffId: string,
  fromDate: string,
  toDate: string,
): HrTimeOffRequest | null {
  return (
    requests.find(
      (row) =>
        row.staffId === staffId &&
        row.status === "approved" &&
        row.startsOn <= toDate &&
        row.endsOn >= fromDate,
    ) ?? null
  );
}

export interface StaffPick {
  id: string;
  name: string;
  /** "Alex Morgan, DSP" — plus ", other house" / ", agency" off-site. */
  label: string;
  /** "unavailable" is listed with the reason and cannot be picked. */
  group: CandidateGroup;
  /** What picking them needs, or why they cannot be picked. */
  note: string | null;
  /** The note, when it is that they already hold an overlapping shift. */
  overlapWarning: string | null;
}

/** The phone lists nobody who is off, so it has no reason box to point to. */
export const PHONE_TIME_OFF_REFUSAL =
  "This person has approved time off then. Choose someone else, or write the reason in Team Schedule on a computer.";

/** The headings `staffPicksForShift` rows sit under, in its order. */
export const PICK_GROUP_LABELS: Record<CandidateGroup, string> = {
  here: "Staff at this house",
  outside: "Not assigned to this house",
  unavailable: "Already working then",
};

/**
 * Who may be put on `shift`: the house's own staff, then people from outside
 * it, then those already on an overlapping shift. Staff with approved time
 * off are left out.
 */
export function staffPicksForShift(input: {
  staff: readonly SchedStaffChoice[];
  todayIso: string;
  shift: Pick<HrShift, "id" | "siteId" | "startsAt" | "endsAt">;
  timeOff: readonly HrTimeOffRequest[];
  /** Every house's shifts around this one. */
  allShifts: readonly OverlapShift[];
  correction?: boolean;
}): StaffPick[] {
  const { from, to } = shiftCentralDateSpan(input.shift.startsAt, input.shift.endsAt);
  const byId = new Map(input.staff.map((person) => [person.id, person]));
  return shiftCandidates({
    staff: input.correction
      ? input.staff
      : input.staff.filter((person) => !approvedTimeOffCovering(input.timeOff, person.id, from, to)),
    shift: input.shift,
    todayIso: input.todayIso,
    timeOff: [],
    shifts: input.allShifts,
  }).map((row) => {
    const person = byId.get(row.id)!;
    const where = person.siteId === input.shift.siteId ? "" : person.siteId ? ", other house" : ", agency";
    return {
      ...row,
      label: `${personLabel(person, input.staff, ["role"])}, ${person.role}${where}`,
      overlapWarning: row.group === "unavailable" ? row.note : null,
    };
  });
}

/**
 * One text line carrying a shift's accountability — the same wording the
 * desktop board prints (owner or "Unowned", the state in words, the
 * done fraction, the first missing obligations by name). Undone work
 * reads "Missing" once the window has ended and "Still to do" while it
 * can still be done.
 */
export function accountabilityLine(
  acc: ShiftAccountability,
  nowIso: string,
): string {
  const counts = `${acc.doneCount} of ${acc.totalDue} done`;
  const head =
    acc.state === "unowned"
      ? "Unowned"
      : `${acc.ownerName ?? "Unassigned"} · ${accountabilityStateLabel(acc.state)}`;
  if (acc.totalDue === 0) return `${head} · Nothing due in this window`;
  if (acc.missingItems.length === 0) return `${head} · ${counts} · All complete`;
  const verb = acc.endsAt <= nowIso ? "Missing" : "Still to do";
  const labels = acc.missingItems.slice(0, 3).map((entry) => entry.label);
  const more =
    acc.missingItems.length > 3 ? ` · and ${acc.missingItems.length - 3} more` : "";
  return `${head} · ${counts} · ${verb}: ${labels.join("; ")}${more}`;
}

/**
 * T724: where the week's shifts are. The phone board shows one house, while
 * Team Schedule lists every house, so an empty house read as "nothing is
 * published" beside "4 of 4 published". Counts the same shifts Team Schedule
 * does: not cancelled, touching a day of the week, in a house on `sites`.
 * `noHouse` is shifts saved without a house, which no house's board shows.
 */
export function weekShiftsByHouse(input: {
  sites: readonly { id: string; name: string }[];
  shifts: readonly HrShift[];
  dates: readonly string[];
}): { houses: { id: string; name: string; count: number }[]; noHouse: number } {
  const week = input.shifts.filter(
    (shift) =>
      shift.status !== "cancelled" &&
      input.dates.some((date) => shiftTouchesDate(shift.startsAt, shift.endsAt, date)),
  );
  return {
    houses: input.sites.map((site) => ({
      ...site,
      count: week.filter((shift) => shift.siteId === site.id).length,
    })),
    noHouse: week.filter((shift) => !shift.siteId).length,
  };
}

/** One thing nobody has taken yet: a shift with no name on it, or a posting. */
export type OpenWeekItem =
  | { kind: "shift"; id: string; shift: HrShift }
  | { kind: "posting"; id: string; posting: HrOpenShift };

export interface OpenWeek {
  /** Still to be worked with nobody on it, soonest first; weekly postings last. */
  items: OpenWeekItem[];
  /** Of `items`: shifts under way with nobody on them. Too late to offer; someone can still be assigned. */
  startedUnfilled: number;
  /** Shifts already over that nobody was put on. */
  endedUnfilled: number;
  /** The house's usual hours still ahead with no shift and no posting. */
  notCovered: { date: string; startsAt: string; endsAt: string }[];
}

/**
 * What is open at one house in one week. Three different facts, kept apart:
 * an open shift exists and has nobody on it; a posting is offered to staff;
 * "not covered" hours are neither, so they are never counted as open shifts.
 * `postings` null = not read, and then no hours are called uncovered.
 */
export function openWeek(input: {
  dates: readonly string[];
  shifts: readonly HrShift[];
  postings: readonly HrOpenShift[] | null;
  hours: Parameters<typeof shiftBlocksForSite>[0] | null;
  now: Date;
}): OpenWeek {
  const { dates, now } = input;
  const inWeek = (startsAt: string, endsAt: string) =>
    dates.some((date) => shiftTouchesDate(startsAt, endsAt, date));
  const live = input.shifts.filter((row) => row.status !== "cancelled" && inWeek(row.startsAt, row.endsAt));
  const nobody = live.filter((row) => !row.staffId);
  const ahead = nobody.filter((row) => Date.parse(row.endsAt) > now.getTime());
  const postings = (input.postings ?? []).filter(
    (row) =>
      isOpenForResponses(row, now) &&
      slotsLeft(row) > 0 &&
      (row.kind === "permanent"
        ? !row.effectiveFrom || row.effectiveFrom <= dates[dates.length - 1]
        : Boolean(row.startsAt && row.endsAt) && inWeek(row.startsAt!, row.endsAt!)),
  );
  const startOf = (item: OpenWeekItem) =>
    item.kind === "shift" ? Date.parse(item.shift.startsAt) : item.posting.startsAt ? Date.parse(item.posting.startsAt) : Infinity;
  const items: OpenWeekItem[] = [
    ...ahead.map((shift) => ({ kind: "shift" as const, id: shift.id, shift })),
    ...postings.map((posting) => ({ kind: "posting" as const, id: posting.id, posting })),
  ].sort((a, b) => {
    const [x, y] = [startOf(a), startOf(b)];
    return x === y ? 0 : x - y;
  });

  const existing = [
    ...live.map((row) => ({ id: row.id, staffId: row.staffId, staffName: "", startsAt: row.startsAt, endsAt: row.endsAt })),
    ...(input.postings ?? []).flatMap((row) =>
      row.status === "open" && row.startsAt && row.endsAt
        ? [{ id: row.id, staffId: null, staffName: "", startsAt: row.startsAt, endsAt: row.endsAt }]
        : [],
    ),
  ];
  const blocks = input.hours && input.postings ? shiftBlocksForSite(input.hours) : null;
  return {
    items,
    startedUnfilled: ahead.filter((row) => !canStillOffer(row.startsAt, now)).length,
    endedUnfilled: nobody.length - ahead.length,
    notCovered: blocks
      ? dates.flatMap((date) =>
          openBlocksForDay({ date, blocks, existing, now }).map((block) => ({
            date,
            ...chicagoShiftInstants(date, block.start, block.end),
          })),
        )
      : [],
  };
}

/** The line under "Open shifts" when there are none, so nobody has to guess. */
export function noOpenShiftsText(input: {
  week: OpenWeek;
  siteName: string;
  postingsRead: boolean;
}): string {
  const { week, siteName, postingsRead } = input;
  if (!postingsRead) return "We could not check every open shift just now, so there may be some that are not listed.";
  const ended = week.endedUnfilled;
  return `No open shifts left at ${siteName} this week.${
    ended > 0 ? ` ${shiftCountText(ended)} already ended with nobody assigned.` : ""
  }`;
}

/**
 * How many of the open items staff can claim in Open Shifts, how many are
 * only unfilled rows nobody was offered, and how many have started and can no
 * longer be offered. Null when nothing is open.
 */
export function offeredSummary(week: OpenWeek): string | null {
  const offered = week.items.filter((item) => item.kind === "posting").length;
  const started = week.startedUnfilled;
  const waiting = week.items.length - offered - started;
  const lines = [
    offered > 0 ? `${shiftCountText(offered)} ${offered === 1 ? "is" : "are"} offered to staff in Open Shifts.` : "",
    waiting > 0
      ? `${shiftCountText(waiting)} ${waiting === 1 ? "has" : "have"} not been offered to staff, so nobody can claim ${waiting === 1 ? "it" : "them"} yet.`
      : "",
    started > 0
      ? `${shiftCountText(started)} ${started === 1 ? "has" : "have"} already started, so ${started === 1 ? "it" : "they"} can no longer be offered to staff.`
      : "",
  ].filter(Boolean);
  return lines.length ? lines.join(" ") : null;
}

/** "1 shift", "4 shifts". */
export function shiftCountText(count: number): string {
  return `${count} ${count === 1 ? "shift" : "shifts"}`;
}

export interface DayShifts {
  date: string;
  heading: string;
  isToday: boolean;
  rows: { shift: HrShift; acc: ShiftAccountability | null }[];
}

/** The week's shifts grouped under their days, in day then start order. */
export function weekDayShifts(input: {
  dates: readonly string[];
  shifts: readonly HrShift[];
  accountability: ReadonlyMap<string, ShiftAccountability>;
  todayIso: string;
}): DayShifts[] {
  return input.dates.map((date) => ({
    date,
    heading: dayHeading(date),
    isToday: date === input.todayIso,
    rows: input.shifts
      .filter(
        (row) =>
          row.status !== "cancelled" &&
          shiftTouchesDate(row.startsAt, row.endsAt, date),
      )
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((shift) => ({
        shift,
        acc: input.accountability.get(shift.id) ?? null,
      })),
  }));
}

/**
 * The signed-in person's own shift for the Today strip: one they are in
 * right now (the engine's in-progress state, or a window that contains
 * now with everything done — the engine calls that "complete"), else
 * their next shift starting today. An ended shift never appears: its
 * misses stay attributed to its owner on the board (the engine's
 * has_missing state) without following the person around the home page.
 */
export function pickYourShift(
  rows: readonly ShiftAccountability[],
  userId: string,
  todayIso: string,
  now: Date,
): ShiftAccountability | null {
  const nowIso = now.toISOString();
  const mine = rows
    .filter((row) => row.ownerId === userId)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const live = mine.find(
    (row) =>
      row.state === "in_progress" ||
      (row.startsAt <= nowIso && nowIso < row.endsAt && row.state === "complete"),
  );
  if (live) return live;
  return (
    mine.find(
      (row) =>
        row.state === "upcoming" &&
        chicagoWallClock(row.startsAt).date === todayIso,
    ) ?? null
  );
}

/** The Today strip's two lines for the person's own shift. */
export function yourShiftText(acc: ShiftAccountability): {
  title: string;
  detail: string;
} {
  const title = `Your shift · ${shiftTimeLabel(acc.startsAt, acc.endsAt)}`;
  if (acc.totalDue === 0) {
    return { title, detail: "Nothing due in this window" };
  }
  const counts = `${acc.doneCount} of ${acc.totalDue} done`;
  if (acc.missingItems.length === 0) {
    return { title, detail: `${counts} · All complete` };
  }
  const labels = acc.missingItems.slice(0, 2).map((entry) => entry.label);
  const more =
    acc.missingItems.length > 2 ? ` · and ${acc.missingItems.length - 2} more` : "";
  const verb = acc.state === "upcoming" ? "Due on this shift" : "Still to do";
  return { title, detail: `${counts} · ${verb}: ${labels.join("; ")}${more}` };
}
