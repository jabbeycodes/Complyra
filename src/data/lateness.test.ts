import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyLatenessPoint,
  clockInIsLate,
  scheduledStartIso,
  notePastGrace,
  prnFollowupStillOpen,
  recognitionAwardProblem,
  recognitionUsedThisMonth,
  reminderSlot,
  decidePoint,
  decideWriteup,
  disputePoint,
  latenessBalance,
  roleIsCharged,
  suggestedWriteupLevel,
  type LatenessBook,
  type LatenessDraft,
  type LatenessRules,
  type LatenessWriteup,
} from "./lateness";

const rules: LatenessRules = {
  pointsPerLateItem: 1,
  warningLevels: [5, 8, 9],
  writeupThreshold: 10,
  disputeWindowDays: 7,
};

function draft(sourceKey: string, occurredAt: string): LatenessDraft {
  return { id: sourceKey, agencyId: "agency-1", userId: "user-1", kind: "late_recording", occurredAt, sourceKey };
}

/** Adds `count` late items and returns the book. */
function late(count: number, start: LatenessBook = { entries: [], writeups: [] }, prefix = "e") {
  let book = start;
  let result!: ReturnType<typeof applyLatenessPoint>["result"];
  for (let n = 1; n <= count; n += 1) {
    const applied = applyLatenessPoint(book, draft(`${prefix}${n}`, `2026-10-${String(n).padStart(2, "0")}T12:00:00.000Z`), rules);
    book = applied.book;
    result = applied.result;
  }
  return { book, result };
}

const by = { userId: "hm", name: "Dana Lee", at: "2026-10-20T12:00:00.000Z" };

test("warnings lead to one flagged write-up, and flagging does not reset the balance", () => {
  assert.equal(late(9).result.crossedWarning, 9);
  const flagged = late(10);
  assert.equal(flagged.result.flagged?.status, "flagged");
  assert.equal(flagged.result.balance, 10);
  const next = late(1, flagged.book, "x");
  assert.equal(next.result.flagged, null);
  assert.equal(next.result.balance, 11);
  const again = late(1, next.book, "x");
  assert.equal(again.result.added, false);
  assert.equal(again.book.entries.length, 11);
});

test("issuing resets the balance and keeps history; without the reset rule it keeps counting", () => {
  const { book } = late(10);
  const issued = decideWriteup(book, book.writeups[0].id, { issue: true, level: "Verbal warning", reason: "r" }, by, true, "action-1");
  assert.equal(latenessBalance(issued.entries, "user-1"), 0);
  assert.equal(issued.entries.length, 10);
  assert.equal(issued.writeups[0].correctiveActionId, "action-1");
  const kept = decideWriteup(book, book.writeups[0].id, { issue: true, level: "Verbal warning", reason: "r" }, by, false, "action-1");
  assert.equal(latenessBalance(kept.entries, "user-1"), 10);
  // The next write-up needs a full set of new points, not one per late item.
  assert.equal(late(9, kept, "k").book.writeups.length, 1);
  assert.equal(late(10, kept, "k").book.writeups.length, 2);
});

test("waiving keeps the balance and the next late item flags again", () => {
  const { book } = late(10);
  const waived = decideWriteup(book, book.writeups[0].id, { issue: false, reason: "New" }, by, true, null);
  assert.equal(latenessBalance(waived.entries, "user-1"), 10);
  assert.equal(late(1, waived, "n").result.flagged?.status, "flagged");
  assert.throws(() => decideWriteup(waived, book.writeups[0].id, { issue: false, reason: "x" }, by, true, null), /already decided/);
});

test("removing a point withdraws a write-up that is no longer earned", () => {
  const { book } = late(10);
  const removed = decidePoint(book, "e3", true, "On leave", by, 10);
  assert.equal(latenessBalance(removed.entries, "user-1"), 9);
  assert.equal(removed.writeups[0].status, "withdrawn");
});

test("a dispute needs a reason, its window, and happens once", () => {
  const { book } = late(1);
  const inTime = new Date("2026-10-05T12:00:00.000Z");
  assert.throws(() => disputePoint(book, "e1", "user-1", " ", inTime), /Say why/);
  assert.throws(() => disputePoint(book, "e1", "peer", "x", inTime), /your own/);
  assert.throws(() => disputePoint(book, "e1", "user-1", "x", new Date("2026-10-09T12:00:00.000Z")), /passed/);
  const disputed = disputePoint(book, "e1", "user-1", "On leave", inTime);
  assert.throws(() => disputePoint(disputed, "e1", "user-1", "x", inTime), /already/);
  assert.equal(decidePoint(disputed, "e1", false, "Checked", by, 10).entries[0].decision, "kept");
  assert.throws(() => decidePoint(book, "e1", false, "Checked", by, 10), /no open dispute/);
});

test("the suggested level climbs with issued write-ups only", () => {
  const row = { status: "issued" } as LatenessWriteup;
  assert.equal(suggestedWriteupLevel([]), "Verbal warning");
  assert.equal(suggestedWriteupLevel([row, { status: "waived" } as LatenessWriteup]), "Written warning");
  assert.equal(suggestedWriteupLevel([row, row, row]), "Final warning");
});

test("who can lose points", () => {
  assert.equal(roleIsCharged("dsp", "dsp"), true);
  assert.equal(roleIsCharged("house_manager", "dsp"), false);
  assert.equal(roleIsCharged("house_manager", "dsp_and_house_manager"), true);
  assert.equal(roleIsCharged("program_manager", "dsp_and_house_manager"), false);
  assert.equal(roleIsCharged("program_manager", "everyone"), true);
});

test("clock-in, note grace, reminder slots, and the recognition cap", () => {
  const start = scheduledStartIso("2026-10-13", "08:00");
  assert.ok(start);
  assert.equal(new Date(start).getHours(), 8);
  assert.equal(scheduledStartIso("2026-10-13", "nope"), null);
  assert.equal(clockInIsLate("2026-10-13T08:00:00.000Z", "2026-10-13T08:16:00.000Z", 15), true);
  assert.equal(clockInIsLate("2026-10-13T08:00:00.000Z", "2026-10-13T08:10:00.000Z", 15), false);
  const during = new Date(2026, 9, 13, 10, 0, 0);
  assert.equal(notePastGrace({ noteDate: "2026-10-13", shift: "7a–3p", now: during, graceMinutes: 30 }), false);
  const after = new Date(2026, 9, 13, 14, 31, 0);
  assert.equal(notePastGrace({ noteDate: "2026-10-13", shift: "Day", now: after, graceMinutes: 30 }), true);
  assert.equal(notePastGrace({ noteDate: "2026-10-13", shift: "custom", now: after, graceMinutes: 30 }), false);
  assert.equal(reminderSlot(0, 60), 0);
  assert.equal(reminderSlot(60 * 60_000, 60), 1);
  assert.equal(reminderSlot(60 * 60_000 + 1, 60), 1);
  const awards = [
    {
      id: "1",
      agencyId: "agency-1",
      managerId: "hm",
      recipientId: "dsp",
      points: 8,
      reason: "Covered a shift",
      month: "2026-10",
      createdAt: "2026-10-02T00:00:00.000Z",
    },
  ];
  assert.equal(recognitionUsedThisMonth(awards, "agency-1", "hm", "2026-10"), 8);
  assert.equal(recognitionAwardProblem(8, 12, 20), null);
  assert.match(recognitionAwardProblem(8, 13, 20) ?? "", /12 left/);
  assert.match(recognitionAwardProblem(20, 1, 20) ?? "", /all 20/);
});

test("a recorded PRN follow-up closes only that dose", () => {
  const events = [
    { action: "medication.prn", targetId: "med-1", createdAt: "2026-10-13T12:00:00.000Z" },
    { action: "medication.prn_effectiveness", targetId: "med-1", createdAt: "2026-10-13T13:00:00.000Z" },
    { action: "medication.prn", targetId: "med-1", createdAt: "2026-10-13T15:00:00.000Z" },
  ];
  assert.equal(prnFollowupStillOpen(events, "med-1", "2026-10-13T12:00:00.000Z"), false);
  assert.equal(prnFollowupStillOpen(events, "med-1", "2026-10-13T15:00:00.000Z"), true);
});
