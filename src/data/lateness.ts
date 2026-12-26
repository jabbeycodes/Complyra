/**
 * Points ledger: balance, warnings, disputes and write-ups, plus the
 * recognition cap and reminder slots.
 *
 * Pure. The hosted app does this in the database (20261203150000); the demo
 * uses these functions. Points are stored positive and shown as a minus.
 */
import { agencyClockDay } from "./agencyClock";
import { SHIFT_BLOCKS, blockForShiftLabel, type ShiftBlockDef, type ShiftBlockId } from "./dueItems";
import type { CorrectiveActionLevel } from "./performanceRecords";
import type { RolesCharged } from "./rules";

export type LatenessKind = "late_recording" | "late_note" | "late_clock_in";

export interface LatenessEntry {
  id: string;
  agencyId: string;
  userId: string;
  kind: LatenessKind;
  points: number;
  occurredAt: string;
  sourceKey: string;
  disputeUntil: string;
  disputedAt: string | null;
  disputeReason: string | null;
  decision: "kept" | "removed" | null;
  decisionReason: string | null;
  decidedByName: string | null;
  /** The issued write-up this point went into. */
  writeupId: string | null;
  /** That write-up reset the balance, so this point no longer counts. */
  cleared: boolean;
}

export type LatenessDraft = Pick<
  LatenessEntry,
  "id" | "agencyId" | "userId" | "kind" | "occurredAt" | "sourceKey"
>;

export interface LatenessWriteup {
  id: string;
  agencyId: string;
  userId: string;
  status: "flagged" | "issued" | "waived" | "withdrawn";
  balance: number;
  level: string | null;
  reason: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  correctiveActionId: string | null;
  flaggedAt: string;
}

export interface LatenessBook {
  entries: LatenessEntry[];
  writeups: LatenessWriteup[];
}

export interface LatenessLedger extends LatenessBook {
  writeupThreshold: number;
  resetAfterWriteup: boolean;
  /** Visible to the whole agency. Details are not. */
  balances: { userId: string; name: string; balance: number }[];
}

export type WriteupDecision =
  | { issue: false; reason: string }
  | {
      issue: true;
      level: CorrectiveActionLevel;
      reason: string;
      expectations?: string;
      followUpDate?: string | null;
    };

interface Decider {
  userId: string;
  name: string;
  at: string;
}

export interface LatenessRules {
  pointsPerLateItem: number;
  warningLevels: number[];
  writeupThreshold: number;
  disputeWindowDays: number;
}

export interface LatenessPostResult {
  added: boolean;
  points: number;
  balance: number;
  /** Warning level this event crossed. Null when it flagged a write-up. */
  crossedWarning: number | null;
  flagged: LatenessWriteup | null;
  disputeUntil: string;
}

const sum = (rows: LatenessEntry[]) => rows.reduce((total, row) => total + row.points, 0);
const counted = (rows: LatenessEntry[], userId: string) =>
  rows.filter((row) => row.userId === userId && row.decision !== "removed");

export function latenessBalance(entries: LatenessEntry[], userId: string): number {
  return sum(counted(entries, userId).filter((row) => !row.cleared));
}

/** Points that have not gone into an issued write-up yet. */
function towardWriteup(entries: LatenessEntry[], userId: string): number {
  return sum(counted(entries, userId).filter((row) => !row.writeupId));
}

export function roleIsCharged(roleKey: string, rule: RolesCharged): boolean {
  if (rule === "everyone" || roleKey === "dsp") return true;
  return rule === "dsp_and_house_manager" && roleKey === "house_manager";
}

/** Verbal, then written, then final. Waived write-ups do not move it. */
export function suggestedWriteupLevel(writeups: LatenessWriteup[]): CorrectiveActionLevel {
  const issued = writeups.filter((row) => row.status === "issued").length;
  if (issued === 0) return "Verbal warning";
  return issued === 1 ? "Written warning" : "Final warning";
}

export function applyLatenessPoint(
  book: LatenessBook,
  draft: LatenessDraft,
  rules: LatenessRules,
): { book: LatenessBook; result: LatenessPostResult } {
  const points = Math.max(1, Math.trunc(rules.pointsPerLateItem));
  const disputeUntil = addUtcDays(draft.occurredAt, rules.disputeWindowDays);
  const before = latenessBalance(book.entries, draft.userId);
  if (book.entries.some((row) => row.agencyId === draft.agencyId && row.sourceKey === draft.sourceKey)) {
    return {
      book,
      result: { added: false, points: 0, balance: before, crossedWarning: null, flagged: null, disputeUntil },
    };
  }
  const entries: LatenessEntry[] = [
    ...book.entries,
    {
      ...draft,
      points,
      disputeUntil,
      disputedAt: null,
      disputeReason: null,
      decision: null,
      decisionReason: null,
      decidedByName: null,
      writeupId: null,
      cleared: false,
    },
  ];
  const balance = before + points;
  const due = towardWriteup(entries, draft.userId) >= rules.writeupThreshold;
  const open = book.writeups.some((row) => row.userId === draft.userId && row.status === "flagged");
  const flagged: LatenessWriteup | null =
    due && !open
      ? {
          id: `writeup-${draft.id}`,
          agencyId: draft.agencyId,
          userId: draft.userId,
          status: "flagged",
          balance,
          level: null,
          reason: null,
          decidedByName: null,
          decidedAt: null,
          correctiveActionId: null,
          flaggedAt: draft.occurredAt,
        }
      : null;
  return {
    book: { entries, writeups: flagged ? [...book.writeups, flagged] : book.writeups },
    result: {
      added: true,
      points,
      balance,
      crossedWarning: due ? null : highestNewlyCrossed(before, balance, rules.warningLevels),
      flagged,
      disputeUntil,
    },
  };
}

/** "Dec 26", on the agency's own calendar. */
export function formatPointDate(iso: string, agencyTimezone: string | null | undefined): string {
  return agencyClockDay(iso, agencyTimezone);
}

export function canDispute(entry: LatenessEntry, now: Date): boolean {
  return !entry.disputedAt && !entry.decision && now.getTime() < Date.parse(entry.disputeUntil);
}

export function disputePoint(
  book: LatenessBook,
  entryId: string,
  userId: string,
  reason: string,
  now: Date,
): LatenessBook {
  const entry = book.entries.find((row) => row.id === entryId && row.userId === userId);
  if (!entry) throw new Error("You can dispute only your own points.");
  if (entry.disputedAt || entry.decision) {
    throw new Error("This point has already been disputed or decided.");
  }
  if (!canDispute(entry, now)) throw new Error("The time to dispute this point has passed.");
  if (!reason.trim()) throw new Error("Say why this point is wrong.");
  const next = { ...entry, disputedAt: now.toISOString(), disputeReason: reason.trim() };
  return { ...book, entries: book.entries.map((row) => (row.id === entryId ? next : row)) };
}

export function decidePoint(
  book: LatenessBook,
  entryId: string,
  remove: boolean,
  reason: string,
  by: Decider,
  writeupThreshold: number,
): LatenessBook {
  const entry = book.entries.find((row) => row.id === entryId);
  if (!entry) throw new Error("You cannot decide this point.");
  if (!reason.trim()) throw new Error("Give a reason.");
  if (entry.decision === "removed") throw new Error("This point was already removed.");
  if (!remove && (!entry.disputedAt || entry.decision)) {
    throw new Error("There is no open dispute on this point.");
  }
  const entries = book.entries.map((row) =>
    row.id === entryId
      ? {
          ...row,
          decision: remove ? ("removed" as const) : ("kept" as const),
          decisionReason: reason.trim(),
          decidedByName: by.name,
        }
      : row,
  );
  const earned = towardWriteup(entries, entry.userId) >= writeupThreshold;
  return {
    entries,
    writeups: book.writeups.map((row) =>
      remove && !earned && row.userId === entry.userId && row.status === "flagged"
        ? { ...row, status: "withdrawn", decidedAt: by.at, reason: "A point was removed." }
        : row,
    ),
  };
}

export function decideWriteup(
  book: LatenessBook,
  writeupId: string,
  decision: WriteupDecision,
  by: Decider,
  reset: boolean,
  correctiveActionId: string | null,
): LatenessBook {
  const writeup = book.writeups.find((row) => row.id === writeupId);
  if (!writeup) throw new Error("You cannot decide this write-up.");
  if (writeup.status !== "flagged") throw new Error("This write-up was already decided.");
  if (!decision.reason.trim()) throw new Error("Give a reason.");
  const next: LatenessWriteup = {
    ...writeup,
    status: decision.issue ? "issued" : "waived",
    level: decision.issue ? decision.level : null,
    balance: decision.issue ? latenessBalance(book.entries, writeup.userId) : writeup.balance,
    reason: decision.reason.trim(),
    decidedByName: by.name,
    decidedAt: by.at,
    correctiveActionId,
  };
  return {
    writeups: book.writeups.map((row) => (row.id === writeupId ? next : row)),
    entries: decision.issue
      ? book.entries.map((row) =>
          row.userId === writeup.userId && !row.writeupId && row.decision !== "removed"
            ? { ...row, writeupId, cleared: row.cleared || reset }
            : row,
        )
      : book.entries,
  };
}

/** Which reminder bucket `now` falls in. A new bucket is a new reminder. */
export function reminderSlot(nowMs: number, intervalMinutes: number): number {
  const interval = Math.max(1, intervalMinutes) * 60_000;
  return Math.floor(nowMs / interval);
}

/** Local calendar date plus an "HH:MM" window start, as an ISO timestamp. */
export function scheduledStartIso(dateStamp: string, hhmm: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const [year, month, day] = dateStamp.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** True when the punch is after the scheduled start plus the saved minutes. */
export function clockInIsLate(
  scheduledStartIso: string,
  punchedAtIso: string,
  lateAfterMinutes: number,
): boolean {
  const start = Date.parse(scheduledStartIso);
  const punched = Date.parse(punchedAtIso);
  if (!Number.isFinite(start) || !Number.isFinite(punched)) return false;
  return punched > start + Math.max(0, lateAfterMinutes) * 60_000;
}

/**
 * A note saved after its shift block has ended, plus the agency's grace.
 * Unknown shift labels are not charged.
 */
export function notePastGrace(input: {
  noteDate: string;
  shift: string;
  now: Date;
  graceMinutes: number;
  blocks?: Record<ShiftBlockId, ShiftBlockDef>;
}): boolean {
  const blockId = blockForShiftLabel(input.shift);
  if (!blockId) return false;
  const blocks = input.blocks ?? SHIFT_BLOCKS;
  const [year, month, day] = input.noteDate.slice(0, 10).split("-").map(Number);
  const start = new Date(year, (month || 1) - 1, day || 1).getTime();
  const end = start + blocks[blockId].endMin * 60_000 + Math.max(0, input.graceMinutes) * 60_000;
  return input.now.getTime() > end;
}

export function prnFollowupStillOpen(
  events: { action: string; targetId: string | null; createdAt: string }[],
  medicationId: string,
  givenAt: string,
): boolean {
  return !events.some(
    (event) =>
      event.action === "medication.prn_effectiveness" &&
      event.targetId === medicationId &&
      event.createdAt > givenAt,
  );
}

export interface RecognitionAward {
  id: string;
  agencyId: string;
  managerId: string;
  recipientId: string;
  points: number;
  reason: string;
  month: string;
  createdAt: string;
}

export function recognitionUsedThisMonth(
  awards: RecognitionAward[],
  agencyId: string,
  managerId: string,
  month: string,
): number {
  return awards
    .filter((row) => row.agencyId === agencyId && row.managerId === managerId && row.month === month)
    .reduce((sum, row) => sum + row.points, 0);
}

export function recognitionAwardProblem(used: number, points: number, cap: number): string | null {
  if (!Number.isInteger(points) || points < 1) return "Award at least 1 point.";
  const left = Math.max(0, cap - used);
  if (used + points > cap) {
    return left === 0
      ? `You have used all ${cap} recognition points for this month.`
      : `That award is over this month's cap of ${cap}. You have ${left} left.`;
  }
  return null;
}

function highestNewlyCrossed(before: number, after: number, levels: number[]): number | null {
  const crossed = levels.filter((level) => Number.isFinite(level) && level > before && level <= after);
  if (crossed.length === 0) return null;
  return Math.max(...crossed);
}

function addUtcDays(iso: string, days: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  date.setUTCDate(date.getUTCDate() + Math.max(0, Math.trunc(days)));
  return date.toISOString();
}
