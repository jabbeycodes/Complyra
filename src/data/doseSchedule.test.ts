/**
 * The pure first-dose rule (T490 / D66: from the order's start date) and the
 * dose consumers that honour the stamp (site due items / bell, the
 * closed-app sweep, shift accountability; T119 cutoff mechanics).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { doseSlotScheduled, firstDueDose, scheduledDoseTimesOn } from "./doseSchedule";
import { computeMedDueItems } from "./dueItems";
import { noticesForAgency } from "./operatingReminders";
import { medicationAccountabilityItems } from "./shiftAccountability";

const BID = ["08:00", "20:00"];

test("T490 firstDueDose: an order starting today schedules today's first dose whatever the activation minute", () => {
  for (const now of ["2026-12-10T13:30:00Z", "2026-12-10T18:00:00Z", "2026-12-11T03:30:00Z", "2026-12-10T14:00:59Z"]) {
    assert.deepEqual(
      firstDueDose({ doseTimes: BID, now: new Date(now), startDate: "2026-12-10" }),
      { date: "2026-12-10", time: "08:00" },
      `activated ${now}`,
    );
  }
});

test("T490 firstDueDose: the reported case — 8 a.m. daily, start Dec 16, activated Dec 17 9:30 a.m. -> Dec 16 08:00", () => {
  assert.deepEqual(
    firstDueDose({ doseTimes: ["08:00"], now: new Date("2026-12-17T15:30:00Z"), startDate: "2026-12-16" }),
    { date: "2026-12-16", time: "08:00" },
  );
});

test("T490 firstDueDose: a back-dated start surfaces the doses in between; a future start starts there", () => {
  const noon = new Date("2026-12-10T18:00:00Z");
  assert.deepEqual(firstDueDose({ doseTimes: BID, now: noon, startDate: "2026-12-01" }), { date: "2026-12-01", time: "08:00" });
  assert.deepEqual(firstDueDose({ doseTimes: BID, now: noon, startDate: "2026-12-15" }), { date: "2026-12-15", time: "08:00" });
  assert.deepEqual(firstDueDose({ doseTimes: BID, now: noon, startDate: "2026-12-15T00:00:00Z" }), { date: "2026-12-15", time: "08:00" });
});

test("T490 firstDueDose: no start date falls back to the activation day on the agency (Central) clock", () => {
  // 05:30 UTC Dec 11 = 11:30 p.m. CST Dec 10.
  assert.deepEqual(firstDueDose({ doseTimes: BID, now: new Date("2026-12-11T05:30:00Z") }), { date: "2026-12-10", time: "08:00" });
  // 06:30 UTC Dec 11 = 12:30 a.m. CST Dec 11.
  assert.deepEqual(firstDueDose({ doseTimes: BID, now: new Date("2026-12-11T06:30:00Z") }), { date: "2026-12-11", time: "08:00" });
});

test("T490 firstDueDose: unsorted / repeated times are ordered by time of day", () => {
  assert.deepEqual(
    firstDueDose({ doseTimes: ["20:00", " 08:00", "08:00"], now: new Date("2026-12-10T18:00:00Z"), startDate: "2026-12-10" }),
    { date: "2026-12-10", time: "08:00" },
  );
});

test("T119 firstDueDose: PRN / no dose times schedule nothing", () => {
  assert.equal(firstDueDose({ doseTimes: [], now: new Date("2026-12-10T18:00:00Z") }), null);
  assert.equal(firstDueDose({ doseTimes: ["  "], now: new Date("2026-12-10T18:00:00Z") }), null);
});

test("T119 doseSlotScheduled: slots before the first dose are off the schedule; later days are untouched", () => {
  const start = { firstDoseDate: "2026-12-10", firstDoseTime: "20:00" };
  assert.equal(doseSlotScheduled(start, "2026-12-10", "08:00"), false);
  assert.equal(doseSlotScheduled(start, "2026-12-10", "20:00"), true);
  assert.equal(doseSlotScheduled(start, "2026-12-09", "20:00"), false);
  assert.equal(doseSlotScheduled(start, "2026-12-11", "08:00"), true);
  assert.equal(doseSlotScheduled(null, "2026-12-10", "08:00"), true, "no stamp = every slot, as before");
  assert.equal(doseSlotScheduled({ firstDoseDate: null, firstDoseTime: null }, "2026-12-10", "08:00"), true);
  assert.deepEqual(scheduledDoseTimesOn(BID, start, "2026-12-10"), ["20:00"]);
});

const dose = (extra: { firstDoseDate?: string | null; firstDoseTime?: string | null } = {}) => ({
  individualId: "ellis",
  individualName: "Ellis Hart",
  medicationId: "lev",
  medName: "Levetiracetam",
  strength: "500 mg",
  doseTimes: BID,
  ...extra,
});

test("T119 defect at the detector: a passed slot before the first dose never reads overdue", () => {
  const input = { doseDate: "2026-12-10", nowMinutes: 12 * 60, marks: [] };
  // Without a stamp (the pre-T119 behaviour, still used for older rows) the 8 a.m. slot is overdue.
  assert.deepEqual(computeMedDueItems({ ...input, scheduledDoses: [dose()] }).map((i) => `${i.doseTime} ${i.state}`), ["08:00 overdue"]);
  // With the activation stamp, nothing is owed at activation.
  assert.deepEqual(
    computeMedDueItems({ ...input, scheduledDoses: [dose({ firstDoseDate: "2026-12-10", firstDoseTime: "20:00" })] }),
    [],
  );
  // The kept slot still goes due and overdue on its own clock.
  assert.deepEqual(
    computeMedDueItems({ ...input, nowMinutes: 21 * 60 + 30, scheduledDoses: [dose({ firstDoseDate: "2026-12-10", firstDoseTime: "20:00" })] })
      .map((i) => `${i.doseTime} ${i.state}`),
    ["20:00 overdue"],
  );
});

test("T119: the closed-app sweep sends no unmarked-dose notice for a slot before the first dose", () => {
  const base = {
    // 12:30 p.m. CST: the 8 a.m. window closed at 9:00.
    now: new Date("2026-12-10T18:30:00.000Z"),
    rules: {
      noteGraceMinutes: 30,
      medWindowBeforeMinutes: 60,
      medWindowAfterMinutes: 60,
      unrecordedReminderMinutes: 60,
      prnFollowupMinutes: 60,
      prnReminderRepeatMinutes: 15,
    },
    sites: [{ id: "cedar", name: "Cedar House", facts: { staffed24h: true } }],
    memberships: [{ userId: "sarah", role: "administrator", siteId: null, expiresOn: null }],
    profiles: [{ id: "sarah", fullName: "Sarah Mitchell" }],
    individuals: [{ id: "ellis", name: "Ellis Hart", siteId: "cedar" }],
    notes: [],
    aloneTime: [],
    medications: [{ id: "lev", name: "Levetiracetam", individualId: "ellis", kind: "scheduled", strength: "500 mg" }],
    marks: [],
    prnEvents: [],
  };
  const unrecorded = (doseTimes: Parameters<typeof noticesForAgency>[0]["doseTimes"]) =>
    noticesForAgency({ ...base, doseTimes }).filter((n) => n.type === "med.unrecorded");
  assert.ok(unrecorded([{ medicationId: "lev", doseTimes: BID }]).length > 0, "unstamped rows keep the old behaviour");
  assert.equal(
    unrecorded([{ medicationId: "lev", doseTimes: BID, firstDoseDate: "2026-12-10", firstDoseTime: "20:00" }]).length,
    0,
  );
});

test("T119: shift accountability owes no dose before the first dose", () => {
  const items = medicationAccountabilityItems({
    scheduledDoses: [dose({ firstDoseDate: "2026-12-10", firstDoseTime: "20:00" })],
    marks: [],
    dates: ["2026-12-10", "2026-12-11"],
  });
  assert.deepEqual(
    items.map((item) => item.id),
    ["acc-med:2026-12-10:lev:20:00", "acc-med:2026-12-11:lev:08:00", "acc-med:2026-12-11:lev:20:00"],
  );
});

test("T490: a slot on the start date that has passed is owed (overdue), not skipped", () => {
  const first = firstDueDose({ doseTimes: BID, now: new Date("2026-12-10T18:00:00Z"), startDate: "2026-12-10" })!;
  const start = { firstDoseDate: first.date, firstDoseTime: first.time };
  assert.deepEqual(scheduledDoseTimesOn(BID, start, "2026-12-10"), ["08:00", "20:00"]);
  assert.deepEqual(scheduledDoseTimesOn(BID, start, "2026-12-09"), [], "nothing before the start date");
  assert.deepEqual(
    computeMedDueItems({
      doseDate: "2026-12-10",
      nowMinutes: 12 * 60,
      marks: [],
      scheduledDoses: [dose({ firstDoseDate: first.date, firstDoseTime: first.time })],
    }).map((i) => `${i.doseTime} ${i.state}`),
    ["08:00 overdue"],
  );
});
