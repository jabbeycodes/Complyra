/**
 * T119: activating a medication order schedules doses from the NEXT DUE DOSE.
 *
 * The defect: an order activated mid-day with a dose time that had already
 * passed got that dose back-filled on today's MAR, and it read overdue
 * ("Unmarked medication") at once. These tests drive the real LocalApi on a
 * mocked clock: activation, then the site due items, the MAR day passes and
 * the month grid at later instants.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { groupPasses } from "../features/mobile/mar";
import { buildMarMonth } from "./marMonth";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

async function activateAt(iso: string, scheduleTimes: string[], extra: { startDate?: string; isPrn?: boolean } = {}) {
  mock.timers.setTime(Date.parse(iso));
  const st = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(st);
  const session = await api.signIn(login(DEMO_NURSE_USERNAME));
  const workspace = await api.loadWorkspace(session);
  const ellis = workspace.individuals.find((person) => person.name === "Ellis Hart");
  assert.ok(ellis, "seed includes Ellis Hart");
  const draft = await api.createMedicationOrder({
    individualId: ellis.id,
    medicationName: "Levetiracetam",
    dose: "500 mg",
    route: "By mouth",
    schedule: extra.isPrn ? "As needed" : "Twice daily",
    scheduleTimes,
    isPrn: extra.isPrn,
    prescriberName: "Dr. Rivera",
    reason: "Seizure control",
    startDate: extra.startDate,
  });
  const active = await api.activateMedicationOrder(draft.id, { initialCount: 30 });
  assert.ok(active.medicationId);
  return { api, ellis, medicationId: active.medicationId! };
}

async function medDueAt(
  ctx: { api: LocalApi; ellis: { siteId: string }; medicationId: string },
  iso: string,
) {
  mock.timers.setTime(Date.parse(iso));
  const due = await ctx.api.getSiteDueItems(ctx.ellis.siteId);
  return due.items
    .filter((item) => item.kind === "medication" && item.med?.medicationId === ctx.medicationId)
    .map((item) => `${item.med!.doseDate} ${item.med!.doseTime} ${item.severity}`);
}

async function withClock(fn: () => Promise<void>) {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T18:00:00.000Z") });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
}

test("T119 defect: an order activated mid-day does not back-fill the passed 8 a.m. dose as overdue", () =>
  withClock(async () => {
    // 12:00 p.m. Central: 08:00 has passed (its window closed at 9:00).
    const ctx = await activateAt("2026-12-10T18:00:00.000Z", ["08:00", "20:00"]);
    assert.deepEqual(
      await medDueAt(ctx, "2026-12-10T18:05:00.000Z"),
      [],
      "no dose exists for the passed 8:00 a.m. time, so nothing reads overdue at activation",
    );
    const [view] = (await ctx.api.getMedInventory(ctx.ellis.id)).filter(
      (row) => row.medicationId === ctx.medicationId,
    );
    assert.equal(view.firstDoseDate, "2026-12-10");
    assert.equal(view.firstDoseTime, "20:00", "the schedule starts at the next due dose");
  }));

test("T119: activated between two dose times — the earlier is skipped, the later is kept and still goes overdue", () =>
  withClock(async () => {
    const ctx = await activateAt("2026-12-10T18:00:00.000Z", ["08:00", "20:00"]);
    assert.deepEqual(await medDueAt(ctx, "2026-12-11T02:00:00.000Z"), ["2026-12-10 20:00 due"], "8 p.m. Central: the kept dose is due");
    assert.deepEqual(await medDueAt(ctx, "2026-12-11T03:30:00.000Z"), ["2026-12-10 20:00 overdue"], "9:30 p.m.: an unmarked kept dose still reads overdue");
    // Later days are unchanged: tomorrow's 8 a.m. dose is scheduled as usual.
    assert.deepEqual(await medDueAt(ctx, "2026-12-11T15:30:00.000Z"), ["2026-12-11 08:00 overdue"], "the next day's 8 a.m. dose is on the schedule");
  }));

test("T119: activated before the first dose time — today's doses are all intact", () =>
  withClock(async () => {
    // 7:30 a.m. Central.
    const ctx = await activateAt("2026-12-10T13:30:00.000Z", ["08:00", "20:00"]);
    assert.deepEqual(await medDueAt(ctx, "2026-12-10T14:30:00.000Z"), ["2026-12-10 08:00 due"], "8:30 a.m.: the 8 a.m. dose is due");
    assert.deepEqual(await medDueAt(ctx, "2026-12-10T15:30:00.000Z"), ["2026-12-10 08:00 overdue"], "9:30 a.m.: unmarked, it goes overdue as before");
  }));

test("T119: activated after the last dose time — the schedule starts at tomorrow's first dose", () =>
  withClock(async () => {
    // 9:30 p.m. Central.
    const ctx = await activateAt("2026-12-11T03:30:00.000Z", ["08:00", "20:00"]);
    assert.deepEqual(await medDueAt(ctx, "2026-12-11T03:35:00.000Z"), [], "neither of today's passed doses is back-filled");
    const [view] = (await ctx.api.getMedInventory(ctx.ellis.id)).filter((row) => row.medicationId === ctx.medicationId);
    assert.equal(view.firstDoseDate, "2026-12-11");
    assert.equal(view.firstDoseTime, "08:00");
  }));

test("T119: the next due dose is judged on the agency (Central) clock, not UTC", () =>
  withClock(async () => {
    // 01:00 UTC on Dec 11 is 7:00 p.m. Central on Dec 10: tonight's 8 p.m.
    // dose is next. A UTC reading would call it Dec 11 and skip to 8 a.m.
    const evening = await activateAt("2026-12-11T01:00:00.000Z", ["08:00", "20:00"]);
    const [view] = (await evening.api.getMedInventory(evening.ellis.id)).filter((row) => row.medicationId === evening.medicationId);
    assert.equal(view.firstDoseDate, "2026-12-10");
    assert.equal(view.firstDoseTime, "20:00");
    assert.deepEqual(await medDueAt(evening, "2026-12-11T02:30:00.000Z"), ["2026-12-10 20:00 due"]);
    // 15:00 UTC is 9:00 a.m. Central: in UTC terms 08:00 has not "passed"
    // for an 08:00 UTC reading either way, but on the Central clock it has.
    const morning = await activateAt("2026-12-10T15:00:00.000Z", ["08:00", "20:00"]);
    const [m] = (await morning.api.getMedInventory(morning.ellis.id)).filter((row) => row.medicationId === morning.medicationId);
    assert.equal(m.firstDoseTime, "20:00");
    assert.deepEqual(await medDueAt(morning, "2026-12-10T15:05:00.000Z"), []);
  }));

test("T119: a PRN order has no first scheduled dose and never back-fills anything", () =>
  withClock(async () => {
    const ctx = await activateAt("2026-12-10T18:00:00.000Z", [], { isPrn: true });
    const [view] = (await ctx.api.getMedInventory(ctx.ellis.id)).filter((row) => row.medicationId === ctx.medicationId);
    assert.equal(view.kind, "prn");
    assert.equal(view.firstDoseDate, null);
    assert.equal(view.firstDoseTime, null);
    assert.deepEqual(await medDueAt(ctx, "2026-12-10T18:05:00.000Z"), []);
  }));

test("T119: the MAR day passes and the month grid leave out the skipped slot", () =>
  withClock(async () => {
    const ctx = await activateAt("2026-12-10T18:00:00.000Z", ["08:00", "20:00"]);
    const inventory = (await ctx.api.getMedInventory(ctx.ellis.id)).filter((row) => row.medicationId === ctx.medicationId);
    assert.deepEqual(
      groupPasses(inventory, [], "2026-12-10").map((pass) => pass.doseTime),
      ["20:00"],
      "the activation day's MAR shows only the kept dose",
    );
    assert.deepEqual(
      groupPasses(inventory, [], "2026-12-11").map((pass) => pass.doseTime),
      ["08:00", "20:00"],
      "the next day shows the full schedule",
    );
    const month = buildMarMonth({
      month: "2026-12",
      inventory,
      marks: [],
      prnLogs: [],
      orders: await ctx.api.listMedicationOrders(ctx.ellis.id),
      todayIso: "2026-12-11",
      nowMinutes: 12 * 60,
      windowAfterMinutes: 60,
    });
    const cell = (time: string, date: string) =>
      month.rows.find((row) => row.medicationId === ctx.medicationId && row.doseTime === time)!.cells.find((c) => c.date === date)!;
    assert.equal(cell("08:00", "2026-12-10").status, "not_ordered", "the skipped 8 a.m. slot is not a missing record");
    assert.equal(cell("20:00", "2026-12-10").status, "no_record", "the kept 8 p.m. slot still counts");
    assert.equal(cell("08:00", "2026-12-11").status, "no_record", "the next day counts as before");
  }));
