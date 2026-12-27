/**
 * D72 + Dimension 2 scheduling safeguards (sim 2026-12-21): T585 overlap,
 * T586 publish gate, T587 safe defaults, T590 graded week status, T602
 * instant notices, T603 reminders, T604 acknowledgement.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HrShift } from "./hr";
import {
  ShiftOverlapError,
  acknowledgementLine,
  dueReminderKinds,
  findShiftOverlaps,
  notesWithPublishOverride,
  overlapMessage,
  planShiftNotices,
  publishGate,
  safeShiftDefaultDate,
  shiftChangeKind,
  shiftDeepLink,
  shiftHasEnded,
  shiftIdFromLink,
  shiftWhen,
  weekPublishLine,
  weekPublishState,
} from "./shiftSafeguards";

// Tue Dec 22 2026, 7:00 AM–3:00 PM Central = 13:00–21:00 UTC.
const DAY_START = "2026-12-22T13:00:00.000Z";
const DAY_END = "2026-12-22T21:00:00.000Z";

function shift(over: Partial<HrShift> = {}): HrShift {
  return {
    id: "s1",
    agencyId: "a1",
    siteId: "maple",
    staffId: "dsp-1",
    title: "Day",
    startsAt: DAY_START,
    endsAt: DAY_END,
    status: "published",
    notes: null,
    createdBy: "hm-1",
    ...over,
  };
}

test("shifts are said on the agency clock, plainly", () => {
  assert.equal(shiftWhen(DAY_START, DAY_END), "Tue, Dec 22, 7:00 AM to 3:00 PM");
});

test("T585: an overlapping shift for the same person is found at any house; drafts count, cancelled and other people do not", () => {
  const pool = [
    { ...shift({ id: "a", siteId: "oak", startsAt: "2026-12-22T19:00:00.000Z", endsAt: "2026-12-23T03:00:00.000Z" }), siteName: "Oak House" },
    { ...shift({ id: "b", status: "scheduled", startsAt: "2026-12-22T12:00:00.000Z", endsAt: "2026-12-22T14:00:00.000Z" }) },
    { ...shift({ id: "c", status: "cancelled" }) },
    { ...shift({ id: "d", staffId: "dsp-2" }) },
    { ...shift({ id: "e", startsAt: DAY_END, endsAt: "2026-12-23T05:00:00.000Z" }) }, // back-to-back: no overlap
  ];
  const clashes = findShiftOverlaps({ id: null, staffId: "dsp-1", startsAt: DAY_START, endsAt: DAY_END }, pool);
  assert.deepEqual(clashes.map((row) => row.id), ["a", "b"]);
  assert.equal(
    overlapMessage("Alex", clashes[0]),
    "Alex is already on Tue, Dec 22, 1:00 PM to 9:00 PM at Oak House.",
  );
  assert.match(overlapMessage("Alex", clashes[1]), /\(a draft\)\.$/);
  // The shift being edited never clashes with itself; open shifts never clash.
  assert.deepEqual(findShiftOverlaps({ id: "a", staffId: "dsp-1", startsAt: pool[0].startsAt, endsAt: pool[0].endsAt }, [pool[0]]), []);
  assert.deepEqual(findShiftOverlaps({ id: null, staffId: null, startsAt: DAY_START, endsAt: DAY_END }, pool), []);
});

test("the overlap error says who, when and what to do, and offers no way around it", () => {
  const err = new ShiftOverlapError([shift({ id: "x" })]);
  assert.match(err.message, /already on Tue, Dec 22, 7:00 AM to 3:00 PM/);
  assert.match(err.message, /Change the time or the person\.$/);
  assert.doesNotMatch(err.message, /reason/);
});

test("a shift is past once it has ended, not while it is under way", () => {
  assert.equal(shiftHasEnded(DAY_END, new Date("2026-12-22T20:59:00.000Z")), false);
  assert.equal(shiftHasEnded(DAY_END, new Date(DAY_END)), true);
});

test("T587: a new shift never defaults into the past", () => {
  assert.equal(safeShiftDefaultDate("2026-12-20", "2026-12-21"), "2026-12-21");
  assert.equal(safeShiftDefaultDate("2026-12-27", "2026-12-21"), "2026-12-27");
  assert.equal(safeShiftDefaultDate("", "2026-12-21"), "2026-12-21");
});

test("T586: the publish gate holds NOT READY, overlapping and past drafts back with plain reasons", () => {
  const now = new Date("2026-12-21T12:00:00.000Z");
  const drafts = [
    shift({ id: "ready", status: "scheduled", staffId: "dsp-ready" }),
    shift({ id: "notready", status: "scheduled", staffId: "dsp-new" }),
    shift({ id: "clash", status: "scheduled", staffId: "dsp-busy" }),
    shift({ id: "past", status: "scheduled", staffId: "dsp-ready", startsAt: "2026-12-20T13:00:00.000Z", endsAt: "2026-12-20T21:00:00.000Z" }),
  ];
  const others = [shift({ id: "busy-elsewhere", staffId: "dsp-busy" })];
  const result = publishGate({
    drafts,
    allShifts: [...drafts, ...others],
    // READY is an explicit empty list; a missing person is "not checked".
    notReady: new Map<string, string[]>([
      ["dsp-new", ["CPR certificate missing", "TB test expired"]],
      ["dsp-ready", []],
      ["dsp-busy", []],
    ]),
    nameOf: (id) => ({ "dsp-new": "Sam", "dsp-busy": "Jo", "dsp-ready": "Kim" })[id] ?? "Staff",
    now,
  });
  assert.deepEqual(result.clear.map((row) => row.id), ["ready"]);
  const held = new Map(result.held.map((row) => [row.shift.id, row.holds]));
  assert.equal(held.get("notready")?.[0].kind, "not_ready");
  assert.equal(held.get("notready")?.[0].text, "Sam is NOT READY: CPR certificate missing; TB test expired.");
  assert.equal(held.get("notready")?.[0].overridable, true);
  assert.equal(held.get("clash")?.[0].kind, "overlap");
  assert.equal(held.get("clash")?.[0].overridable, false, "a double booking never publishes, whatever is written");
  assert.equal(held.get("past")?.[0].kind, "past");
  assert.equal(held.get("past")?.[0].overridable, false);
  const notes = notesWithPublishOverride(null, ["not_ready", "outside"], "Shadowing a trainer");
  assert.equal(notes, "Published while NOT READY: Shadowing a trainer · Covering from outside this house: Shadowing a trainer");
});

test("a draft for someone from outside the house waits for a written reason", () => {
  const draft = shift({ id: "d", status: "scheduled" });
  const gate = publishGate({
    drafts: [draft],
    allShifts: [],
    notReady: new Map([["dsp-1", []]]),
    nameOf: () => "Sam",
    outsideNote: () => "Works at Oak House, not assigned here. Needs a written reason.",
    now: new Date("2026-12-21T12:00:00.000Z"),
  });
  assert.deepEqual(gate.held[0].holds, [
    { kind: "outside", text: "Sam: Works at Oak House, not assigned here. Needs a written reason.", overridable: true },
  ]);
});

test("T590: week status is graded, never binary", () => {
  const state = weekPublishState([
    shift({ id: "1" }),
    shift({ id: "2", status: "scheduled" }),
    shift({ id: "3", status: "scheduled", staffId: null }),
    shift({ id: "4", status: "cancelled" }),
  ]);
  assert.deepEqual(state, { total: 3, published: 1, drafts: 2, unassigned: 1, level: "partial" });
  assert.equal(weekPublishLine(state), "1 of 3 shifts published · 2 drafts staff cannot see yet · 1 with nobody assigned.");
  assert.equal(weekPublishState([shift()]).level, "complete");
  assert.equal(weekPublishState([shift({ status: "scheduled" })]).level, "none");
  assert.equal(weekPublishState([]).level, "empty");
});

test("T603: reminder cadence — day before, morning of (late starts only), 1 hour before, never after the start", () => {
  // Day shift starting 7:00 AM Central.
  const day = shift();
  assert.deepEqual(dueReminderKinds(day, new Date("2026-12-21T12:00:00.000Z")), []); // 25 h before
  assert.deepEqual(dueReminderKinds(day, new Date("2026-12-21T14:00:00.000Z")), ["day_before"]);
  assert.deepEqual(dueReminderKinds(day, new Date("2026-12-22T11:00:00.000Z")), []); // 2 h before: past the day-before window
  assert.deepEqual(dueReminderKinds(day, new Date("2026-12-22T12:30:00.000Z")), ["hour_before"]); // 6:30 AM, no morning-of for a 7 AM start
  assert.deepEqual(dueReminderKinds(day, new Date("2026-12-22T13:00:00.000Z")), []); // started
  // Evening shift starting 3:00 PM Central (21:00 UTC): morning-of from 7:00 AM.
  const evening = shift({ startsAt: "2026-12-22T21:00:00.000Z", endsAt: "2026-12-23T05:00:00.000Z" });
  assert.deepEqual(dueReminderKinds(evening, new Date("2026-12-22T12:30:00.000Z")), ["day_before"]); // 6:30 AM
  assert.deepEqual(dueReminderKinds(evening, new Date("2026-12-22T13:15:00.000Z")), ["day_before", "morning_of"]);
  assert.deepEqual(dueReminderKinds(evening, new Date("2026-12-22T20:15:00.000Z")), ["hour_before"]);
  // Drafts and open shifts are never reminded.
  assert.deepEqual(dueReminderKinds(shift({ status: "scheduled" }), new Date("2026-12-22T12:30:00.000Z")), []);
  assert.deepEqual(dueReminderKinds(shift({ staffId: null }), new Date("2026-12-22T12:30:00.000Z")), []);
});

test("T602: change kinds for the person on the shift", () => {
  const before = shift();
  assert.equal(shiftChangeKind(null, before, "dsp-1"), "scheduled");
  assert.equal(shiftChangeKind(shift({ status: "scheduled" }), before, "dsp-1"), "scheduled");
  assert.equal(shiftChangeKind(before, shift({ startsAt: "2026-12-22T14:00:00.000Z" }), "dsp-1"), "changed");
  assert.equal(shiftChangeKind(before, shift({ status: "cancelled" }), "dsp-1"), "cancelled");
  assert.equal(shiftChangeKind(before, shift({ staffId: "dsp-2" }), "dsp-1"), "cancelled");
  assert.equal(shiftChangeKind(before, shift({ staffId: "dsp-2" }), "dsp-2"), "scheduled");
  assert.equal(shiftChangeKind(before, shift({ notes: "Bring keys" }), "dsp-1"), null);
});

test("T602: deep links open the exact shift", () => {
  assert.equal(shiftDeepLink("abc-123"), "/hub/schedule#shift-abc-123");
  assert.equal(shiftIdFromLink("/hub/schedule#shift-abc-123"), "abc-123");
  assert.equal(shiftIdFromLink("#/hub/schedule#shift-abc-123"), "abc-123");
  assert.equal(shiftIdFromLink("/hub/team-schedule"), null);
});

test("T602/T603: local planner — scheduled, changed, cancelled, deleted, reminders, and the scheduler's draft warning", () => {
  const now = new Date("2026-12-21T14:00:00.000Z"); // Mon 8:00 AM Central
  const siteNameOf = (id: string | null) => (id === "maple" ? "Maple House" : id === "oak" ? "Oak House" : null);
  const windowFromIso = "2026-12-19T00:00:00.000Z";
  const first = planShiftNotices({ userId: "dsp-1", shifts: [shift()], seen: {}, siteNameOf, now, windowFromIso });
  const types = first.notices.map((row) => row.type);
  assert.deepEqual(types, ["hr.shift_scheduled", "hr.shift_reminder"]);
  assert.equal(first.notices[0].title, "You are scheduled");
  assert.equal(first.notices[0].body, "Tue, Dec 22, 7:00 AM to 3:00 PM at Maple House. Open it to see the details and tap Got it.");
  assert.equal(first.notices[0].deepLink, "/hub/schedule#shift-s1");
  assert.equal(first.notices[1].title, "You work tomorrow");

  // Moved to Oak House: a change notice naming both.
  const moved = planShiftNotices({ userId: "dsp-1", shifts: [shift({ siteId: "oak" })], seen: first.seen, siteNameOf, now, windowFromIso });
  const changed = moved.notices.find((row) => row.type === "hr.shift_changed");
  assert.ok(changed);
  assert.match(changed.body, /^Now Tue, Dec 22, 7:00 AM to 3:00 PM at Oak House\. It was .* at Maple House\./);

  // Cancelled, then (separately) deleted outright.
  const cancelled = planShiftNotices({ userId: "dsp-1", shifts: [shift({ status: "cancelled" })], seen: first.seen, siteNameOf, now, windowFromIso });
  assert.ok(cancelled.notices.some((row) => row.type === "hr.shift_cancelled"));
  const deleted = planShiftNotices({ userId: "dsp-1", shifts: [], seen: first.seen, siteNameOf, now, windowFromIso });
  assert.deepEqual(deleted.notices.map((row) => row.type), ["hr.shift_cancelled"]);
  assert.equal(deleted.notices[0].body, "Tue, Dec 22, 7:00 AM to 3:00 PM at Maple House is no longer on your schedule. You do not work it.");
  assert.deepEqual(deleted.seen, {});

  // Nothing new to say: only the (deduped) reminder repeats.
  const again = planShiftNotices({ userId: "dsp-1", shifts: [shift()], seen: first.seen, siteNameOf, now, windowFromIso });
  assert.deepEqual(again.notices.map((row) => row.type), ["hr.shift_reminder"]);
  assert.equal(again.notices[0].dedupeKey, first.notices[1].dedupeKey);

  // The scheduler hears about a draft starting within 24 hours at their house only.
  const draft = shift({ id: "d1", status: "scheduled", startsAt: "2026-12-21T20:00:00.000Z", endsAt: "2026-12-22T04:00:00.000Z" });
  const hm = planShiftNotices({ userId: "hm-1", shifts: [draft], seen: {}, siteNameOf, now, schedulesSites: new Set(["maple"]), windowFromIso });
  assert.deepEqual(hm.notices.map((row) => row.type), ["hr.shift_unpublished_soon"]);
  assert.equal(hm.notices[0].deepLink, "/hub/team-schedule");
  const otherHouse = planShiftNotices({ userId: "hm-2", shifts: [draft], seen: {}, siteNameOf, now, schedulesSites: new Set(["oak"]), windowFromIso });
  assert.deepEqual(otherHouse.notices, []);
});

test("T604: the manager sees whether the person has seen the shift", () => {
  assert.equal(acknowledgementLine(shift()), "Not seen by staff yet");
  assert.equal(acknowledgementLine(shift({ acknowledgedAt: "2026-12-21T15:05:00.000Z" })), "Seen by staff · Mon, Dec 21, 9:05 AM");
  assert.equal(acknowledgementLine(shift({ status: "scheduled" })), null);
  assert.equal(acknowledgementLine(shift({ staffId: null })), null);
});
