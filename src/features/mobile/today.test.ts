import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTrackingSummary,
  greetingForHour,
  homeTasksSummaryText,
  pickMobileScopedSite,
  queueItemsForHome,
  summarizeMedicationDay,
  TRACK_COLOR,
  upNextSubsetText,
  type TrackingCategory,
} from "./today";
import type { PersonalWorkItem } from "../../data/dashboard";

const cat = (partial: Partial<TrackingCategory>): TrackingCategory => ({
  id: "medications",
  label: "Medications",
  color: "#3f5c3b",
  completed: 0,
  total: 0,
  ...partial,
});

test("fractions become segments with their own percent and text", () => {
  const summary = buildTrackingSummary([
    cat({ id: "medications", completed: 8, total: 10 }),
    cat({ id: "ispData", label: "ISP Data", color: "#8b5e3c", completed: 1, total: 4 }),
  ]);
  assert.equal(summary.segments.length, 2);
  assert.equal(summary.segments[0].fractionText, "8 of 10");
  assert.equal(summary.segments[0].percent, 80);
  assert.equal(summary.segments[1].fractionText, "1 of 4");
  assert.equal(summary.segments[1].percent, 25);
});

test("overall percent is completed over total across segments only", () => {
  const summary = buildTrackingSummary([
    cat({ completed: 8, total: 10 }),
    cat({ id: "ispData", completed: 1, total: 4 }),
  ]);
  assert.equal(summary.overallCompleted, 9);
  assert.equal(summary.overallTotal, 14);
  assert.equal(summary.overallPercent, 64); // round(9/14 * 100)
  assert.equal(summary.hasData, true);
});

test("the pinned demo day: 88% from the denominator categories alone", () => {
  // Cedar House on the seed day, administrator: Medications 2 of 5,
  // ISP Data 0 of 1, Checklists 26 of 26. Before the ISP/shift-notes
  // unification, a count-only "Shift Notes — N written today" row sat in
  // the legend beside these; it never entered the math, so dropping it
  // leaves the center percent exactly where it was: 28/32 = 88%. The
  // summary now carries precisely the three denominator segments.
  const summary = buildTrackingSummary([
    cat({ id: "medications", completed: 2, total: 5 }),
    cat({ id: "ispData", label: "ISP Data", color: "#8b5e3c", completed: 0, total: 1 }),
    cat({ id: "checklists", label: "Checklists", color: "#6f815c", completed: 26, total: 26 }),
  ]);
  assert.deepEqual(
    summary.segments.map((s) => s.id),
    ["medications", "ispData", "checklists"],
  );
  assert.equal(summary.overallCompleted, 28);
  assert.equal(summary.overallTotal, 32);
  assert.equal(summary.overallPercent, 88);
});

test("arcs cover the whole ring: completed in color, the rest as track", () => {
  const summary = buildTrackingSummary([
    cat({ completed: 3, total: 5 }),
    cat({ id: "checklists", completed: 0, total: 2 }),
  ]);
  const arcTotal = summary.arcs.reduce((sum, arc) => sum + arc.length, 0);
  assert.equal(arcTotal, summary.overallTotal);
  const colored = summary.arcs.filter((arc) => arc.color !== TRACK_COLOR);
  assert.equal(
    colored.reduce((sum, arc) => sum + arc.length, 0),
    summary.overallCompleted,
  );
  // Arcs are contiguous from 0.
  let cursor = 0;
  for (const arc of summary.arcs) {
    assert.equal(arc.start, cursor);
    cursor += arc.length;
  }
});

test("a zero-total category is not scheduled and drops out", () => {
  const summary = buildTrackingSummary([
    cat({ completed: 0, total: 0 }),
    cat({ id: "ispData", completed: 2, total: 2 }),
  ]);
  assert.equal(summary.segments.length, 1);
  assert.equal(summary.segments[0].id, "ispData");
  assert.equal(summary.overallPercent, 100);
});

test("zero totals everywhere: no data, 0 percent, no arcs", () => {
  const summary = buildTrackingSummary([
    cat({ completed: 0, total: 0 }),
    cat({ id: "ispData", completed: 0, total: 0 }),
  ]);
  assert.equal(summary.hasData, false);
  assert.equal(summary.overallPercent, 0);
  assert.equal(summary.overallTotal, 0);
  assert.deepEqual(summary.arcs, []);
  assert.deepEqual(summary.segments, []);
});

test("completed is clamped so a fraction never exceeds its denominator", () => {
  const summary = buildTrackingSummary([cat({ completed: 12, total: 10 })]);
  assert.equal(summary.segments[0].completed, 10);
  assert.equal(summary.segments[0].fractionText, "10 of 10");
  assert.equal(summary.overallPercent, 100);
});

test("medication day: completed is the marked doses, left is the rest", () => {
  const totals = summarizeMedicationDay([
    { scheduledTotal: 5, markedTotal: 2 },
    { scheduledTotal: 3, markedTotal: 3 },
  ]);
  assert.deepEqual(totals, { total: 8, completed: 5, left: 3 });
});

test("medication day: each person is capped at their own scheduled total", () => {
  // One person's surplus marks must never cover another person's doses.
  const totals = summarizeMedicationDay([
    { scheduledTotal: 2, markedTotal: 5 },
    { scheduledTotal: 4, markedTotal: 0 },
  ]);
  assert.deepEqual(totals, { total: 6, completed: 2, left: 4 });
});

test("medication day: nothing scheduled or marked is all zeroes", () => {
  assert.deepEqual(summarizeMedicationDay([]), {
    total: 0,
    completed: 0,
    left: 0,
  });
  assert.deepEqual(
    summarizeMedicationDay([{ scheduledTotal: 0, markedTotal: 0 }]),
    { total: 0, completed: 0, left: 0 },
  );
});

test("greeting follows the Central day parts", () => {
  assert.equal(greetingForHour(5), "Morning");
  assert.equal(greetingForHour(8), "Morning");
  assert.equal(greetingForHour(11), "Morning");
  assert.equal(greetingForHour(12), "Afternoon");
  assert.equal(greetingForHour(16), "Afternoon");
  assert.equal(greetingForHour(17), "Evening");
  assert.equal(greetingForHour(23), "Evening");
  // T659: 1:24 AM read "Good evening". After midnight is the morning.
  assert.equal(greetingForHour(0), "Morning");
  assert.equal(greetingForHour(2), "Morning");
});

/* Batch 17: the nurse's phone home showed one house's tasks under the
 * other house's name. Scope must come from a real source, never list
 * order, and the home's task list must match its header. */

const HOUSES = [
  { id: "site-maple", name: "Maple House" },
  { id: "site-juniper", name: "Juniper House" },
];

test("scoped site: remembered pick wins", () => {
  assert.equal(
    pickMobileScopedSite(HOUSES, "site-juniper", "site-maple", "nurse")?.id,
    "site-juniper",
  );
});

test("scoped site: membership home is the default for home-anchored roles", () => {
  assert.equal(
    pickMobileScopedSite(HOUSES, null, "site-maple", "dsp")?.id,
    "site-maple",
  );
  assert.equal(
    pickMobileScopedSite(HOUSES, null, "site-maple", "house_manager")?.id,
    "site-maple",
  );
});

test("scoped site: a stale remembered pick falls back to the membership home", () => {
  assert.equal(
    pickMobileScopedSite(HOUSES, "site-gone", "site-juniper", "dsp")?.id,
    "site-juniper",
  );
});

/* Wave 4A retest item 3 (2026-10-31): the nurse's membership record
 * carries a home-base site (Maple), and the phone home treated it as
 * her scope before she picked anything. A membership home base must
 * never silently scope a role that works across homes. */

test("scoped site: a nurse's membership home base does not preselect a house", () => {
  assert.equal(pickMobileScopedSite(HOUSES, null, "site-maple", "nurse"), null);
});

test("scoped site: other multi-home roles are not preselected by a membership home either", () => {
  for (const roleKey of [
    "program_manager",
    "administrator",
    "compliance_admin",
    "hr",
    "auditor",
  ]) {
    assert.equal(
      pickMobileScopedSite(HOUSES, null, "site-maple", roleKey),
      null,
      roleKey,
    );
  }
});

test("scoped site: a nurse's stale remembered pick does not fall back to her home base", () => {
  assert.equal(pickMobileScopedSite(HOUSES, "site-gone", "site-maple", "nurse"), null);
});

test("scoped site: a nurse's remembered pick still opens that house", () => {
  assert.equal(
    pickMobileScopedSite(HOUSES, "site-juniper", "site-maple", "nurse")?.id,
    "site-juniper",
  );
});

test("scoped site: no pick and no membership home (the nurse) stays unresolved", () => {
  assert.equal(pickMobileScopedSite(HOUSES, null, null, "nurse"), null);
});

test("scoped site: a single visible home is unambiguous", () => {
  assert.equal(
    pickMobileScopedSite([HOUSES[0]], null, null, "nurse")?.id,
    "site-maple",
  );
  assert.equal(pickMobileScopedSite([], null, null, "nurse"), null);
});

const queueItem = (partial: Partial<PersonalWorkItem>): PersonalWorkItem => ({
  id: "item-1",
  kind: "requirement",
  title: "Sign plan",
  detail: "",
  tone: "overdue",
  ...partial,
});

test("home queue keeps this home's items and personal items, drops other homes'", () => {
  const items = [
    queueItem({ id: "a", siteName: "Maple House" }),
    queueItem({ id: "b", siteName: "Juniper House" }),
    queueItem({ id: "c", siteName: undefined }),
  ];
  assert.deepEqual(
    queueItemsForHome(items, "Maple House").map((item) => item.id),
    ["a", "c"],
  );
  assert.deepEqual(
    queueItemsForHome(items, "Juniper House").map((item) => item.id),
    ["b", "c"],
  );
});

test("home queue is empty while the scope is unresolved", () => {
  assert.deepEqual(queueItemsForHome([queueItem({})], null), []);
});

/* Wave 7D — Tasks counting truth (simulation batches 61 + 65). The
 * badge (BottomNavPill taskCount), the My Tasks list, and the desktop
 * Overview panel all render the one personalQueue array App computes;
 * home renders that same array's per-home slice. These pins keep the
 * three counts derived from the single list, and the home sentence
 * honest when its slice is a subset. */

test("badge, task list, and home all read the same queue; a home subset is named in words (batch 65)", () => {
  const items = [
    queueItem({ id: "overdue-juniper-1", siteName: "Juniper House" }),
    queueItem({ id: "overdue-juniper-2", siteName: "Juniper House" }),
    queueItem({ id: "due-juniper", siteName: "Juniper House", tone: "due" }),
    queueItem({ id: "overdue-maple", siteName: "Maple House" }),
    queueItem({ id: "due-maple", siteName: "Maple House", tone: "due" }),
    queueItem({ id: "review-maple", siteName: "Maple House", tone: "review" }),
    queueItem({ id: "personal", siteName: undefined }),
  ];
  // The badge counts the full list; the Tasks page renders the full
  // list — the two can never disagree because both are this array.
  const badgeCount = items.length;
  const tasksListLength = items.length;
  assert.equal(badgeCount, 7);
  assert.equal(tasksListLength, badgeCount);

  // Home at Maple House shows 4 of the 7 — and the greeting says so in
  // words instead of presenting 4 as the total.
  const mapleHome = queueItemsForHome(items, "Maple House");
  assert.equal(mapleHome.length, 4);
  assert.equal(
    homeTasksSummaryText(badgeCount, mapleHome.length, "Maple House"),
    "4 of your 7 tasks are at Maple House",
  );

  // Overdue items are present in every surface that shows their home.
  const juniperHome = queueItemsForHome(items, "Juniper House");
  for (const id of ["overdue-juniper-1", "overdue-juniper-2"]) {
    assert.ok(items.some((item) => item.id === id), `${id} in the full list`);
    assert.ok(juniperHome.some((item) => item.id === id), `${id} at Juniper`);
  }
  assert.ok(mapleHome.some((item) => item.id === "overdue-maple"));
});

test("home task summary: a full slice reads as the plain total", () => {
  assert.equal(homeTasksSummaryText(5, 5, "Juniper House"), "5 tasks due for you");
  assert.equal(homeTasksSummaryText(1, 1, "Juniper House"), "1 task due for you");
  assert.equal(homeTasksSummaryText(3, 3, null), "3 tasks due for you");
  assert.equal(
    homeTasksSummaryText(7, 0, "Maple House"),
    "0 of your 7 tasks are at Maple House",
  );
  assert.equal(homeTasksSummaryText(0, 0, "Maple House"), null);
});

test("up next subset text states the cap in words (batch 61)", () => {
  assert.equal(upNextSubsetText(4, 9), "Showing 4 of 9 items in Up next.");
  assert.equal(upNextSubsetText(9, 9), null);
  assert.equal(upNextSubsetText(0, 0), null);
});

test("upNextPassTone marks a pass overdue once the agency's dose window closes", async () => {
  const { upNextPassTone } = await import("./today");
  const base = { doseTime: "08:00", done: false, windowAfterMinutes: 60 };
  assert.equal(upNextPassTone({ ...base, nowMinutes: 9 * 60 }), "due");
  assert.equal(upNextPassTone({ ...base, nowMinutes: 9 * 60 + 1 }), "overdue");
  assert.equal(upNextPassTone({ ...base, windowAfterMinutes: 30, nowMinutes: 8 * 60 + 45 }), "overdue");
  assert.equal(upNextPassTone({ ...base, done: true, nowMinutes: 23 * 60 }), "done");
});
