/**
 * Supply "unknown" state (live-site finding, Dec 25): every medication read
 * Stocked with a run-out date, and nobody could say "we do not know how many
 * are left". A count that is unknown, was never taken, or is too old to trust
 * must read as needing a count, never as stocked, until a real count lands.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { mapMedication } from "./hostedMappers";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD, type MedDoseMark, type MedInventoryView } from "./types";
import { todayIso, type Medication, type MedicationDelivery } from "./chart";
import { addDaysIso } from "./menuRecords";
import {
  boardSupplyText,
  countEntryExpected,
  countEntryPrefill,
  medOnHand,
  medSupplyClaim,
  medSupplyDisplayState,
  onHandDaysLeftLabel,
  onHandHeadline,
  projectMedInventory,
  scheduledRateOutlook,
  summarizeMedSupply,
  supplyCountdown,
  type MedOnHand,
} from "./medInventory";

const TODAY = todayIso();

function med(overrides: Partial<Medication> = {}): Medication {
  return {
    id: "m1", agencyId: "a", individualId: "i", name: "Testoprofen", strength: "10 mg",
    kind: "scheduled", controlled: false, pillsPerDay: 1, remainingPills: 30,
    lastDeliveryOn: TODAY, lastCountdownOn: TODAY, ...overrides,
  };
}

function count(daysAgo: number, pills: number): MedicationDelivery {
  const countedOn = addDaysIso(TODAY, -daysAgo);
  return {
    id: `d${daysAgo}`, medicationId: "m1", countedOn, countedAt: `${countedOn}T05:30:00.000Z`,
    remainingPills: pills, pillsPerDay: 1, recordedBy: "u",
  };
}

function viewOf(m: Medication, deliveries: MedicationDelivery[] = []): MedInventoryView {
  const view = projectMedInventory({
    med: m, inventory: null, deliveries, prnDoses: [], doseExceptions: [], today: TODAY,
  });
  return { ...view, doseTimes: m.kind === "scheduled" ? ["00:01"] : [] };
}

const MARK = {
  countUnknownAt: new Date().toISOString(),
  countUnknownBy: "u",
  countUnknownReason: "Bottle is with the pharmacy",
};

function onHandMap(view: MedInventoryView, marks: MedDoseMark[] = []) {
  return new Map<string, MedOnHand>([[view.medicationId, medOnHand(view, marks, TODAY)]]);
}

test("a count marked unknown makes no stock claim, no days left, no run-out date", () => {
  for (const kind of ["scheduled", "prn"] as const) {
    const view = viewOf(med({ ...MARK, kind }), [count(0, 30)]);
    assert.equal(view.status, "unknown");
    assert.equal(view.daysRemaining, null);
    assert.equal(view.alertActive, false);
    const state = medOnHand(view, [], TODAY);
    assert.equal(state.kind, "unknown");
    assert.equal(onHandHeadline(state), "Count unknown, needs a count");
    assert.equal(onHandDaysLeftLabel(state), null);
    assert.equal(scheduledRateOutlook(state, 1, TODAY), null);
    assert.deepEqual(medSupplyClaim(view, state, TODAY), { status: "unknown", alertActive: false });
    const board = boardSupplyText(medSupplyDisplayState(view, "ready"), state, kind, 1);
    assert.match(board, /^Count unknown, needs a count/);
    assert.doesNotMatch(board, /\d/);
    const phone = supplyCountdown(view, [], TODAY);
    assert.equal(phone.label, "Count unknown, needs a count");
    assert.equal(phone.pillsLeft, null);
  }
});

test("the count box starts empty when unknown, but the last figure is still checked", () => {
  const view = viewOf(med(MARK), [count(0, 30)]);
  const state = medOnHand(view, [], TODAY);
  assert.equal(countEntryPrefill(state), null);
  assert.equal(countEntryExpected(state), 30);
});

test("the mark holds while dose records load or fail: never a fallback to stocked", () => {
  const view = viewOf(med(MARK), [count(0, 30)]);
  for (const load of ["loading", "failed"] as const) {
    assert.equal(medOnHand(view, null, TODAY, load).kind, "unknown");
  }
});

test("never counted: status is unknown, not an invented out of stock", () => {
  const view = viewOf(med({ remainingPills: 0, lastDeliveryOn: null }));
  assert.equal(view.status, "unknown");
  assert.equal(view.daysRemaining, null);
  assert.deepEqual(medSupplyClaim(view, medOnHand(view, [], TODAY), TODAY), {
    status: "unknown", alertActive: false,
  });
});

test("a home with any unknown, never-counted or out-of-date count is not all clear", () => {
  const never = viewOf(med({ remainingPills: 0, lastDeliveryOn: null }));
  const marked = viewOf(med(MARK), [count(0, 30)]);
  const old = viewOf(med(), [count(12, 10)]);
  for (const view of [never, marked, old]) {
    const summary = summarizeMedSupply("s", "Cedar House", [view], TODAY, onHandMap(view));
    assert.equal(summary.allClear, false);
    assert.equal(summary.okCount, 0);
    assert.equal(summary.alerts.length, 0, "not a reorder alert either");
    assert.deepEqual(summary.needsCount.map((row) => row.medicationId), ["m1"]);
    assert.doesNotMatch(summary.summary, /stocked/);
  }
});

test("a counted home still reads stocked", () => {
  const view = viewOf(med(), [count(0, 30)]);
  const summary = summarizeMedSupply("s", "Cedar House", [view], TODAY, onHandMap(view));
  assert.equal(summary.allClear, true);
  assert.equal(summary.okCount, 1);
  assert.deepEqual(summary.needsCount, []);
});

test("out-of-date count: uncharted doses could have used every pill, so stocked is withheld", () => {
  // 10 pills counted 12 days ago at one a day, no dose charted since.
  const view = viewOf(med(), [count(12, 10)]);
  const state = medOnHand(view, [], TODAY);
  assert.equal(state.kind === "counted" && state.stale, true);
  assert.equal(medSupplyClaim(view, state, TODAY)?.status, "unknown");
  assert.equal(onHandDaysLeftLabel(state), null);
  assert.equal(scheduledRateOutlook(state, 1, TODAY), null);
  assert.equal(countEntryPrefill(state), null);
  assert.equal(countEntryExpected(state), 10);
  assert.match(supplyCountdown(view, [], TODAY).label, /needs a count/);
  // The desktop MAR prints only the headline, so the headline says it too.
  assert.equal(onHandHeadline(state), "On hand: 10 pills at most, needs a count");
  assert.equal(
    boardSupplyText(medSupplyDisplayState(view, "ready"), state, "scheduled", 1),
    "On hand: 10 pills at most, needs a count · 1 per day",
  );
});

test("doses charted (even as missed) keep the count current; low stays low", () => {
  const view = viewOf(med(), [count(12, 10)]);
  const marks = Array.from({ length: 13 }, (_, i) => ({
    id: `k${i}`, agencyId: "a", individualId: "i", medicationId: "m1",
    doseDate: addDaysIso(TODAY, -i), doseTime: "00:01", status: "missed",
    markedBy: "u", markedByName: "U", markedAt: "",
  })) as MedDoseMark[];
  const charted = medOnHand(view, marks, TODAY);
  assert.equal(medSupplyClaim(view, charted, TODAY)?.status, "ok");
  // On hand is the most there can be, so a low figure is still low.
  const low = viewOf(med(), [count(12, 5)]);
  assert.equal(medSupplyClaim(low, medOnHand(low, [], TODAY), TODAY)?.status, "low");
});

test("hosted rows carry the mark through the mapper", () => {
  const mapped = mapMedication({
    id: "m1", agency_id: "a", individual_id: "i", name: "X", strength: "", kind: "prn",
    controlled: false, pills_per_day: 0, remaining_pills: 4, last_delivery_on: TODAY,
    count_unknown_at: "2026-12-25T15:00:00Z", count_unknown_by: "u", count_unknown_reason: "Spilled",
  });
  assert.equal(viewOf(mapped).status, "unknown");
  assert.equal(viewOf(mapped).countUnknown?.reason, "Spilled");
});

// ---------- Demo store, end to end ----------

async function signedIn(username: string) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const ellisRow = store.db.individuals.find((p) => p.fullName.includes("Ellis"))!;
  const profile = store.db.profiles.find((p) => p.username === username)!;
  store.db.memberships.find((m) => m.userId === profile.id)!.siteId = ellisRow.siteId;
  const api = new LocalApi(store);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
  const view = async (name: string) =>
    (await api.getMedInventory(ellisRow.id)).find((row) => row.medicationName === name)!;
  return { store, api, ellis: ellisRow, view };
}

test("unknown then counted: the mark shows everywhere, and a real count clears it", async () => {
  const { store, api, ellis, view } = await signedIn(DEMO_HM_USERNAME);
  const before = await view("Levetiracetam");
  const expected = countEntryExpected(medOnHand(before, [], TODAY))!;

  await assert.rejects(
    api.markMedCountUnknown({ medicationId: before.medicationId, reason: "  " }),
    /why/i,
  );
  await api.markMedCountUnknown({ medicationId: before.medicationId, reason: "Bottle at the pharmacy" });

  const marked = await view("Levetiracetam");
  assert.equal(marked.status, "unknown");
  assert.equal(marked.countUnknown?.reason, "Bottle at the pharmacy");
  assert.ok(marked.countUnknown?.markedByName, "names who marked it");
  const home = await api.getMedicationSupplyStatus(ellis.siteId);
  assert.equal(home.allClear, false);
  assert.ok(home.needsCount.some((row) => row.medicationId === before.medicationId));
  assert.ok(store.db.audit.some((row) => row.action === "medication.count_unknown"));

  // A correction needs a figure to correct.
  await assert.rejects(
    api.adjustMedInventory({ medicationId: before.medicationId, quantityDelta: 5, reason: "found" }),
    /unknown/i,
  );
  assert.equal((await view("Levetiracetam")).status, "unknown");

  // Marking unknown is not a way around explaining missing pills.
  await assert.rejects(
    api.recordMedDelivery({ medicationId: before.medicationId, remainingPills: expected - 2, pillsPerDay: 1 }),
    /variance/i,
  );
  await api.recordMedDelivery({
    medicationId: before.medicationId, remainingPills: 40, pillsPerDay: 2,
    varianceReason: "Counted after the pharmacy returned it",
  });
  const counted = await view("Levetiracetam");
  assert.equal(counted.countUnknown, null);
  assert.equal(counted.status, "ok");
  assert.equal(counted.currentCount, 40);
});

test("only the people who record counts can mark one unknown", async () => {
  const { api, view } = await signedIn(DEMO_DSP_USERNAME);
  const row = await view("Levetiracetam");
  await assert.rejects(
    api.markMedCountUnknown({ medicationId: row.medicationId, reason: "x" }),
    /House manager, RN, or PM/,
  );
});
