/**
 * T490 / D66: an activated order's first scheduled dose derives from the
 * ORDER'S START DATE, not the activation timestamp (Therap parity).
 *
 * The defect: a once-daily 8:00 a.m. order activated on Dec 17 (after 8:00),
 * discontinued and re-added starting Dec 16, still read "Before the first
 * scheduled dose" on Dec 17 with Dec 18 as the first markable slot — the
 * T119 rule keyed the first dose to the next due time after activation, so
 * a new script whose first dose is today could not be recorded today.
 *
 * These tests drive the real LocalApi on a mocked clock: activation, then
 * the site due items, the MAR day passes and the month grid at later
 * instants. Test people are seed fixtures.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { groupPasses } from "../features/mobile/mar";
import { buildMarMonth } from "./marMonth";

/** D61: a prescription (script) on file, so activation is not refused for a missing script. */
const testScript = () => new File(["%PDF-1.4"], "script.pdf", { type: "application/pdf" });


function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

type Ctx = { api: LocalApi; person: { id: string; siteId: string }; medicationId: string };

async function setup(iso: string) {
  mock.timers.setTime(Date.parse(iso));
  const st = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(st);
  const session = await api.signIn(login(DEMO_NURSE_USERNAME));
  const workspace = await api.loadWorkspace(session);
  const person = workspace.individuals.find((p) => p.name === "Ellis Hart");
  assert.ok(person, "seed includes the test person");
  return { api, person };
}

async function addAndActivate(
  api: LocalApi,
  person: { id: string },
  scheduleTimes: string[],
  extra: { startDate?: string; isPrn?: boolean; medicationName?: string } = {},
) {
  const draft = await api.createMedicationOrder({
    prescriptionFile: testScript(),
    individualId: person.id,
    medicationName: extra.medicationName ?? "Levetiracetam",
    dose: "500 mg",
    route: "By mouth",
    schedule: extra.isPrn ? "As needed" : "Daily",
    scheduleTimes,
    isPrn: extra.isPrn,
    prescriberName: "Dr. Rivera",
    reason: "Seizure control",
    startDate: extra.startDate,
  });
  const active = await api.activateMedicationOrder(draft.id, { initialCount: 30 });
  assert.ok(active.medicationId);
  return active;
}

async function activateAt(
  iso: string,
  scheduleTimes: string[],
  extra: { startDate?: string; isPrn?: boolean } = {},
): Promise<Ctx> {
  const { api, person } = await setup(iso);
  const active = await addAndActivate(api, person, scheduleTimes, extra);
  return { api, person, medicationId: active.medicationId! };
}

async function medDueAt(ctx: Ctx, iso: string) {
  mock.timers.setTime(Date.parse(iso));
  const due = await ctx.api.getSiteDueItems(ctx.person.siteId);
  return due.items
    .filter((item) => item.kind === "medication" && item.med?.medicationId === ctx.medicationId)
    .map((item) => `${item.med!.doseDate} ${item.med!.doseTime} ${item.severity}`);
}

async function inventoryFor(ctx: Ctx) {
  return (await ctx.api.getMedInventory(ctx.person.id)).filter((row) => row.medicationId === ctx.medicationId);
}

async function monthAt(ctx: Ctx, todayIso: string, nowMinutes: number) {
  return buildMarMonth({
    month: "2026-12",
    inventory: await inventoryFor(ctx),
    marks: [],
    prnLogs: [],
    orders: await ctx.api.listMedicationOrders(ctx.person.id),
    todayIso,
    nowMinutes,
    windowAfterMinutes: 60,
  });
}

function cellOf(month: ReturnType<typeof buildMarMonth>, medicationId: string, time: string, date: string) {
  return month.rows.find((row) => row.medicationId === medicationId && row.doseTime === time)!.cells.find((c) => c.date === date)!;
}

async function withClock(fn: () => Promise<void>) {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-17T15:30:00.000Z") });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
}

test("T490 repro: an order starting today, activated after its 8 a.m. time, has a markable 8 a.m. slot today", () =>
  withClock(async () => {
    // 9:30 a.m. Central on Dec 17: the 8:00 window closed at 9:00.
    const ctx = await activateAt("2026-12-17T15:30:00.000Z", ["08:00"], { startDate: "2026-12-17" });
    const [view] = await inventoryFor(ctx);
    assert.equal(view.firstDoseDate, "2026-12-17", "the first dose is on the start date, not tomorrow");
    assert.equal(view.firstDoseTime, "08:00");
    assert.deepEqual(
      groupPasses([view], [], "2026-12-17").map((pass) => pass.doseTime),
      ["08:00"],
      "today's MAR lists the 8 a.m. dose so it can be recorded today",
    );
    assert.deepEqual(
      await medDueAt(ctx, "2026-12-17T15:35:00.000Z"),
      ["2026-12-17 08:00 overdue"],
      "it carries the usual late / overdue treatment instead of being skipped",
    );
    const month = await monthAt(ctx, "2026-12-17", 9 * 60 + 35);
    const today = cellOf(month, ctx.medicationId, "08:00", "2026-12-17");
    assert.equal(today.status, "no_record");
    assert.doesNotMatch(today.detail, /Before the first scheduled dose/);
  }));

test("T490: activated before today's dose time — the dose is simply due on time", () =>
  withClock(async () => {
    // 7:30 a.m. Central.
    const ctx = await activateAt("2026-12-17T13:30:00.000Z", ["08:00", "20:00"], { startDate: "2026-12-17" });
    assert.deepEqual(await medDueAt(ctx, "2026-12-17T14:30:00.000Z"), ["2026-12-17 08:00 due"]);
  }));

test("T490: a back-dated start surfaces every dose between the start date and today", () =>
  withClock(async () => {
    // Activated Dec 17 9:30 a.m. Central for an order that started Dec 15.
    const ctx = await activateAt("2026-12-17T15:30:00.000Z", ["08:00", "20:00"], { startDate: "2026-12-15" });
    const [view] = await inventoryFor(ctx);
    assert.equal(view.firstDoseDate, "2026-12-15");
    assert.equal(view.firstDoseTime, "08:00");
    for (const day of ["2026-12-15", "2026-12-16", "2026-12-17"]) {
      assert.deepEqual(
        groupPasses([view], [], day).map((pass) => pass.doseTime),
        ["08:00", "20:00"],
        `${day}: both doses are on the MAR (markable)`,
      );
    }
    const month = await monthAt(ctx, "2026-12-17", 9 * 60 + 35);
    const status = (time: string, date: string) => cellOf(month, ctx.medicationId, time, date).status;
    assert.equal(status("08:00", "2026-12-14"), "not_ordered", "the day before the start date is not on order");
    assert.equal(status("08:00", "2026-12-15"), "no_record", "the start day's first dose is owed");
    assert.equal(status("20:00", "2026-12-15"), "no_record");
    assert.equal(status("08:00", "2026-12-16"), "no_record", "intermediate doses are never silently skipped");
    assert.equal(status("20:00", "2026-12-16"), "no_record");
    assert.equal(status("08:00", "2026-12-17"), "no_record", "today's passed dose is owed");
    assert.equal(status("20:00", "2026-12-17"), "not_due", "tonight's dose is not due yet");
  }));

test("T490: a future start shows nothing markable early", () =>
  withClock(async () => {
    const ctx = await activateAt("2026-12-17T15:30:00.000Z", ["08:00", "20:00"], { startDate: "2026-12-20" });
    const [view] = await inventoryFor(ctx);
    assert.equal(view.firstDoseDate, "2026-12-20");
    assert.equal(view.firstDoseTime, "08:00");
    assert.deepEqual(groupPasses([view], [], "2026-12-17"), [], "nothing on today's MAR");
    assert.deepEqual(groupPasses([view], [], "2026-12-19"), [], "nothing the day before the start");
    assert.deepEqual(groupPasses([view], [], "2026-12-20").map((pass) => pass.doseTime), ["08:00", "20:00"]);
    assert.deepEqual(await medDueAt(ctx, "2026-12-17T15:35:00.000Z"), [], "nothing reads due or overdue before the start");
  }));

test("T490: an order discontinued and re-added with an earlier start date honours the new start date", () =>
  withClock(async () => {
    // Dec 17, 9:00 a.m. Central: an order starting Dec 17 goes live, is
    // discontinued, and is re-added starting Dec 16 (the reported path).
    const { api, person } = await setup("2026-12-17T15:00:00.000Z");
    const first = await addAndActivate(api, person, ["08:00"], { startDate: "2026-12-17" });
    mock.timers.setTime(Date.parse("2026-12-17T15:10:00.000Z"));
    await api.discontinueMedicationOrder(first.id, "Entered with the wrong start date");
    mock.timers.setTime(Date.parse("2026-12-17T15:30:00.000Z"));
    const readded = await addAndActivate(api, person, ["08:00"], { startDate: "2026-12-16" });
    const ctx: Ctx = { api, person, medicationId: readded.medicationId! };
    const [view] = await inventoryFor(ctx);
    assert.equal(view.firstDoseDate, "2026-12-16", "the re-added order's start date, not the activation day + 1");
    assert.equal(view.firstDoseTime, "08:00");
    assert.deepEqual(groupPasses([view], [], "2026-12-16").map((pass) => pass.doseTime), ["08:00"]);
    assert.deepEqual(groupPasses([view], [], "2026-12-17").map((pass) => pass.doseTime), ["08:00"], "today's dose is markable today");
    const month = await monthAt(ctx, "2026-12-17", 9 * 60 + 35);
    assert.equal(cellOf(month, ctx.medicationId, "08:00", "2026-12-16").status, "no_record");
    assert.equal(cellOf(month, ctx.medicationId, "08:00", "2026-12-17").status, "no_record");
  }));

test("T490: a PRN order has no first scheduled dose and owes nothing", () =>
  withClock(async () => {
    const ctx = await activateAt("2026-12-17T15:30:00.000Z", [], { isPrn: true, startDate: "2026-12-15" });
    const [view] = await inventoryFor(ctx);
    assert.equal(view.kind, "prn");
    assert.equal(view.firstDoseDate, null);
    assert.equal(view.firstDoseTime, null);
    assert.deepEqual(await medDueAt(ctx, "2026-12-17T15:35:00.000Z"), []);
  }));
