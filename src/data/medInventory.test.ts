import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed } from "./seed";
import {
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { todayIso, type Medication } from "./chart";
import {
  deliveryHistoryLabel,
  inventoryCountdownLabel,
  medHasCountOnFile,
  medOnHand,
  medSupplyClaim,
  medSupplyDisplayState,
  projectInventory,
  projectMedInventory,
  summarizeMedSupply,
  type MedOnHand,
} from "./medInventory";
import { medCountdown } from "../features/mobile/medcount";
import type { MedDeliverySummary, MedDoseMark, MedInventoryView } from "./types";

function hmLogin() {
  return {
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_HM_USERNAME,
password: DEMO_PASSWORD,
  };
}

function dspLogin() {
  return {
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_DSP_USERNAME,
password: DEMO_PASSWORD,
  };
}

function med(overrides: Partial<Medication> = {}): Medication {
  return {
    id: "med-1",
    agencyId: "a",
    individualId: "i",
    name: "Levetiracetam",
    strength: "500 mg tablet",
    kind: "scheduled",
    controlled: false,
    pillsPerDay: 2,
    remainingPills: 30,
    lastDeliveryOn: "2026-09-01",
    lastCountdownOn: "2026-09-01",
    ...overrides,
  };
}

// ---------- projectInventory: the projection math ----------

test("scheduled meds drop by doses-per-day per elapsed day", () => {
  const out = projectInventory({
    deliveryQty: 30,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    today: "2026-09-06",
  });
  assert.equal(out.currentCount, 20);
  assert.equal(out.daysRemaining, 10);
  assert.equal(out.status, "ok");
  assert.equal(out.alertActive, false);
});

test("delivery day itself counts zero elapsed days", () => {
  const out = projectInventory({
    deliveryQty: 30,
    dosesPerDay: 2,
    deliveredOn: "2026-09-06",
    today: "2026-09-06",
  });
  assert.equal(out.currentCount, 30);
  assert.equal(out.daysRemaining, 15);
});

test("status moves ok -> low -> critical -> out as supply drains", () => {
  const base = {
    deliveryQty: 30,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    lowThresholdDays: 7,
  };
  assert.equal(projectInventory({ ...base, today: "2026-09-01" }).status, "ok");
  // 8 days left after 7 elapsed -> still ok (threshold is 7)
  assert.equal(projectInventory({ ...base, today: "2026-09-08" }).status, "ok");
  // 7 days left -> low
  assert.equal(projectInventory({ ...base, today: "2026-09-09" }).status, "low");
  // 2 days left -> critical
  assert.equal(projectInventory({ ...base, today: "2026-09-14" }).status, "critical");
  // 0 pills -> out
  assert.equal(projectInventory({ ...base, today: "2026-09-16" }).status, "out");
  const out = projectInventory({ ...base, today: "2026-09-16" });
  assert.equal(out.currentCount, 0);
  assert.equal(out.daysRemaining, 0);
});

test("count never goes negative past the run-out date", () => {
  const out = projectInventory({
    deliveryQty: 10,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    today: "2026-10-01",
  });
  assert.equal(out.currentCount, 0);
  assert.equal(out.status, "out");
});

test("logged PRN doses decrement; scheduled meds ignore dose logs", () => {
  const prn = projectInventory({
    deliveryQty: 12,
    dosesPerDay: 0,
    deliveredOn: "2026-09-01",
    today: "2026-09-10",
    dosesLogged: [
      { date: "2026-09-03", pills: 2 },
      { date: "2026-09-05", pills: 1 },
    ],
  });
  assert.equal(prn.currentCount, 9);
  assert.equal(prn.daysRemaining, null);
  assert.equal(prn.status, "ok");

  const scheduled = projectInventory({
    deliveryQty: 30,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    today: "2026-09-06",
    dosesLogged: [{ date: "2026-09-03", pills: 99 }],
  });
  assert.equal(scheduled.currentCount, 20);
});

test("doses outside the delivery window are ignored", () => {
  const out = projectInventory({
    deliveryQty: 12,
    dosesPerDay: 0,
    deliveredOn: "2026-09-05",
    today: "2026-09-10",
    dosesLogged: [
      { date: "2026-09-01", pills: 4 },
      { date: "2026-09-20", pills: 4 },
      { date: "2026-09-06", pills: 3 },
    ],
  });
  assert.equal(out.currentCount, 9);
});

test("PRN status uses pill thresholds (critical at <= 2 pills)", () => {
  const low = projectInventory({
    deliveryQty: 12,
    dosesPerDay: 0,
    deliveredOn: "2026-09-01",
    today: "2026-09-10",
    dosesLogged: [{ date: "2026-09-06", pills: 6 }],
    lowThresholdDays: 7,
  });
  assert.equal(low.currentCount, 6);
  assert.equal(low.status, "low");

  const critical = projectInventory({
    deliveryQty: 12,
    dosesPerDay: 0,
    deliveredOn: "2026-09-01",
    today: "2026-09-10",
    dosesLogged: [{ date: "2026-09-06", pills: 10 }],
  });
  assert.equal(critical.status, "critical");
});

test("acknowledging silences the alert until the next day", () => {
  const input = {
    deliveryQty: 14,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    today: "2026-09-09",
    lowThresholdDays: 7,
  };
  assert.equal(projectInventory(input).alertActive, true);
  assert.equal(
    projectInventory({ ...input, reorderAcknowledgedOn: "2026-09-09" }).alertActive,
    false,
  );
  assert.equal(
    projectInventory({ ...input, today: "2026-09-10", reorderAcknowledgedOn: "2026-09-09" })
      .alertActive,
    true,
  );
});

test("custom threshold moves the low boundary and the reorder point", () => {
  const out = projectInventory({
    deliveryQty: 30,
    dosesPerDay: 2,
    deliveredOn: "2026-09-01",
    today: "2026-09-06",
    lowThresholdDays: 14,
  });
  assert.equal(out.daysRemaining, 10);
  assert.equal(out.status, "low");
  assert.equal(out.reorderPointPills, 28);
});

// ---------- projectMedInventory: view assembly ----------

test("newest delivery anchors the projection; history is newest-first", () => {
  const view = projectMedInventory({
    med: med(),
    inventory: null,
    deliveries: [
      { id: "d1", medicationId: "med-1", countedOn: "2026-09-01", remainingPills: 30, pillsPerDay: 2, recordedBy: "u" },
      { id: "d2", medicationId: "med-1", countedOn: "2026-09-08", remainingPills: 40, pillsPerDay: 2, recordedBy: "u" },
    ],
    prnDoses: [],
    doseExceptions: [],
    today: "2026-09-10",
  });
  assert.equal(view.quantityOnDelivery, 40);
  assert.equal(view.deliveredOn, "2026-09-08");
  assert.equal(view.currentCount, 36);
  assert.equal(view.daysRemaining, 18);
  assert.equal(view.deliveries[0].id, "d2");
  assert.equal(view.lowThresholdDays, 7);
});

test("same-day counts anchor on the later-recorded row, in either input order", () => {
  // Two counts on one day (a morning count and an evening recount):
  // the projection anchor must be the later-recorded row no matter
  // what order the backend returned the rows in — otherwise the
  // forecast figure flips between loads with no count event between.
  const morning = { id: "d-am", medicationId: "med-1", countedOn: "2026-09-08", countedAt: "2026-09-08T14:00:00Z", remainingPills: 30, pillsPerDay: 2, recordedBy: "u" };
  const evening = { id: "d-pm", medicationId: "med-1", countedOn: "2026-09-08", countedAt: "2026-09-08T23:00:00Z", remainingPills: 26, pillsPerDay: 2, recordedBy: "u" };
  for (const deliveries of [[morning, evening], [evening, morning]]) {
    const view = projectMedInventory({
      med: med(),
      inventory: null,
      deliveries,
      prnDoses: [],
      doseExceptions: [],
      today: "2026-09-10",
    });
    assert.equal(view.quantityOnDelivery, 26);
    assert.equal(view.deliveredOn, "2026-09-08");
    assert.equal(view.lastCountedOn, "2026-09-08");
    // 26 pills, 2 elapsed days at 2/day.
    assert.equal(view.currentCount, 22);
    assert.deepEqual(view.deliveries.map((row) => row.id), ["d-pm", "d-am"]);
  }
});

test("a legacy same-day count (no timestamp) never outranks a timestamped one", () => {
  // The countdown's baseline pick has always ordered timestamped rows
  // ahead of legacy rows on the same day; the projection anchor is
  // the same pick, so the two lenses share one baseline.
  const legacy = { id: "d-legacy", medicationId: "med-1", countedOn: "2026-09-08", remainingPills: 40, pillsPerDay: 2, recordedBy: "u" };
  const stamped = { id: "d-stamped", medicationId: "med-1", countedOn: "2026-09-08", countedAt: "2026-09-08T14:00:00Z", remainingPills: 26, pillsPerDay: 2, recordedBy: "u" };
  for (const deliveries of [[legacy, stamped], [stamped, legacy]]) {
    const view = projectMedInventory({
      med: med(),
      inventory: null,
      deliveries,
      prnDoses: [],
      doseExceptions: [],
      today: "2026-09-10",
    });
    assert.equal(view.quantityOnDelivery, 26);
    assert.equal(view.deliveries[0].id, "d-stamped");
  }
});

test("stored threshold and acknowledgment flow into the view", () => {
  const view = projectMedInventory({
    med: med(),
    inventory: {
      id: "inv-1",
      agencyId: "a",
      individualId: "i",
      medicationId: "med-1",
      lowThresholdDays: 14,
      doseTimes: [],
      reorderAcknowledgedOn: "2026-09-10",
      updatedAt: "2026-09-10T00:00:00Z",
    },
    deliveries: [],
    prnDoses: [],
    doseExceptions: [],
    today: "2026-09-10",
  });
  // 30 pills, 2/day, delivered 2026-09-01 -> 12 left, 6 days, low at 14-day threshold
  assert.equal(view.status, "low");
  assert.equal(view.alertActive, false);
  assert.equal(inventoryCountdownLabel(view), "12 pills remaining · ~6 days left");
});

test("PRN meds without dose logs fall back to the decremented row count", () => {
  const view = projectMedInventory({
    med: med({ kind: "prn", pillsPerDay: 0, remainingPills: 7 }),
    inventory: null,
    deliveries: [
      { id: "d1", medicationId: "med-1", countedOn: "2026-09-01", remainingPills: 12, pillsPerDay: 0, recordedBy: "u" },
    ],
    prnDoses: [],
    doseExceptions: [],
    today: "2026-09-10",
  });
  assert.equal(view.currentCount, 7);
  assert.equal(view.daysRemaining, null);
  assert.equal(view.status, "low");
});

// ---------- summarizeMedSupply ----------

function viewWithStatus(status: MedInventoryView["status"], individualId = "i"): MedInventoryView {
  return {
    id: `inv-${status}`,
    agencyId: "a",
    individualId,
    medicationId: `med-${status}`,
    medicationName: `Med ${status}`,
    strength: "1 mg",
    kind: "scheduled",
    dosesPerDay: 1,
    doseTimes: [],
    quantityOnDelivery: 10,
    deliveredOn: "2026-09-01",
    lowThresholdDays: 7,
    reorderAcknowledgedOn: null,
    updatedAt: null,
    currentCount: 1,
    daysRemaining: 1,
    reorderPointPills: 7,
    status,
    alertActive: status !== "ok",
    prnDosesSinceDelivery: 0,
    deliveries: [],
    doseExceptions: [],
  };
}

test("supply summary counts by status and flags the home", () => {
  const summary = summarizeMedSupply("s1", "Cedar House", [
    viewWithStatus("ok"),
    viewWithStatus("low"),
    viewWithStatus("critical"),
    viewWithStatus("out"),
  ]);
  assert.equal(summary.totalMeds, 4);
  assert.equal(summary.okCount, 1);
  assert.equal(summary.lowCount, 1);
  assert.equal(summary.criticalCount, 1);
  assert.equal(summary.outCount, 1);
  assert.equal(summary.allClear, false);
  assert.deepEqual(
    summary.alerts.map((a) => a.status),
    ["out", "critical", "low"],
  );
  assert.match(summary.summary, /Cedar House/);
});

test("all-clear summary reads clean", () => {
  const summary = summarizeMedSupply("s1", "Cedar House", [viewWithStatus("ok")]);
  assert.equal(summary.allClear, true);
  assert.match(summary.summary, /the 1 counted medication is stocked/);
});

test("never-counted meds are not tallied as out of stock (batch 31: forecast counted 9 no-count meds as '9 out')", () => {
  const neverCounted: MedInventoryView = {
    ...viewWithStatus("out", "i2"),
    medicationId: "med-never",
    medicationName: "Simulamine",
    lastCountedOn: null,
  };
  const summary = summarizeMedSupply("s1", "Cedar House", [
    viewWithStatus("ok"),
    neverCounted,
  ]);
  assert.equal(summary.totalMeds, 2);
  assert.equal(summary.outCount, 0);
  assert.equal(summary.alerts.length, 0);
  // Not out, and not all clear either: nobody knows how much is left.
  assert.equal(summary.allClear, false);
  assert.deepEqual(summary.needsCount.map((row) => row.medicationId), ["med-never"]);
  assert.match(summary.summary, /1 medication not counted yet/);
});

test("a home whose meds are all uncounted reads as uncounted, not stocked or out", () => {
  const neverCounted: MedInventoryView = {
    ...viewWithStatus("out"),
    lastCountedOn: null,
  };
  const summary = summarizeMedSupply("s1", "Cedar House", [neverCounted]);
  assert.equal(summary.outCount, 0);
  assert.equal(summary.okCount, 0);
  assert.match(summary.summary, /no medication counts recorded yet/);
});

// ---------- summarizeMedSupply with on-hand figures (PR #261) ----------
// The site tally must take its reorder decision from the same countdown
// the chart board headlines. These fixtures straddle the reorder
// threshold in both directions: the time-based projection and the
// dose-mark countdown land on opposite sides, and the tally must follow
// the countdown.

const STRADDLE_TODAY = "2026-10-31";

function straddleView(
  overrides: Partial<MedInventoryView> & { medicationId: string },
): MedInventoryView {
  return {
    ...viewWithStatus("ok", overrides.medicationId),
    doseTimes: ["08:00", "20:00"],
    doseExceptions: [],
    ...overrides,
  };
}

function givenMarks(
  medicationId: string,
  doses: Array<[string, string]>,
): MedDoseMark[] {
  return doses.map(([doseDate, doseTime], i) => ({
    id: `mark-${medicationId}-${i}`,
    agencyId: "a",
    individualId: "i",
    medicationId,
    doseDate,
    doseTime,
    status: "given",
    markedBy: "u-dsp",
    markedByName: "Dee Staff",
    markedAt: `${doseDate}T14:00:00.000Z`,
  }));
}

test("site tally follows the countdown when the projection says reorder but doses were barely given", () => {
  // Counted 28 pills on Oct 21 at 2/day. The projection burns by the
  // calendar: 8 pills, 4 days left — "low", a reorder alert. Only two
  // doses were actually charted Given, so the countdown — the chart's
  // headline — says 26 on hand, 13 days left: no reorder.
  const view = straddleView({
    medicationId: "med-straddle-a",
    status: "low",
    currentCount: 8,
    daysRemaining: 4,
    reorderPointPills: 14,
    alertActive: true,
    dosesPerDay: 2,
    lastCountedOn: "2026-10-21",
    deliveries: [
      {
        id: "da",
        countedOn: "2026-10-21",
        countedAt: "2026-10-21T13:00:00.000Z",
        remainingPills: 28,
        pillsPerDay: 2,
        recordedBy: "u",
        recordedByName: null,
        expectedPills: null,
        varianceReason: null,
      },
    ],
  });
  const marks = givenMarks("med-straddle-a", [
    ["2026-10-25", "08:00"],
    ["2026-10-25", "20:00"],
  ]);
  const onHand = medOnHand(view, marks, STRADDLE_TODAY);
  assert.deepEqual(
    onHand.kind === "counted" ? [onHand.pillsLeft, onHand.daysLeft] : null,
    [26, 13],
  );
  const byProjection = summarizeMedSupply("s1", "Cedar House", [view], STRADDLE_TODAY);
  assert.equal(byProjection.lowCount, 1);
  assert.equal(byProjection.alerts.length, 1);
  const byCountdown = summarizeMedSupply(
    "s1",
    "Cedar House",
    [view],
    STRADDLE_TODAY,
    new Map<string, MedOnHand>([[view.medicationId, onHand]]),
  );
  assert.equal(byCountdown.lowCount, 0);
  assert.equal(byCountdown.okCount, 1);
  assert.equal(byCountdown.alerts.length, 0);
  assert.equal(byCountdown.allClear, true);
});

test("site tally follows the countdown when the projection says stocked but doses burned through the supply", () => {
  // Counted 28 pills on Oct 30 at 2/day in one 2-pill dose. The
  // projection burns one calendar day: 26 pills, 13 days — "ok". Twelve
  // doses were actually charted Given, so the countdown says 4 on hand,
  // 2 days left: critical, a reorder alert.
  const view = straddleView({
    medicationId: "med-straddle-b",
    status: "ok",
    currentCount: 26,
    daysRemaining: 13,
    reorderPointPills: 14,
    alertActive: false,
    dosesPerDay: 2,
    doseTimes: ["08:00"],
    lastCountedOn: "2026-10-30",
    deliveries: [
      {
        id: "db",
        countedOn: "2026-10-30",
        countedAt: "2026-10-30T13:00:00.000Z",
        remainingPills: 28,
        pillsPerDay: 2,
        recordedBy: "u",
        recordedByName: null,
        expectedPills: null,
        varianceReason: null,
      },
    ],
  });
  const marks = givenMarks(
    "med-straddle-b",
    Array.from({ length: 12 }, (_, i) => [
      "2026-10-31",
      `${String(6 + i).padStart(2, "0")}:00`,
    ] as [string, string]),
  );
  const onHand = medOnHand(view, marks, STRADDLE_TODAY);
  assert.deepEqual(
    onHand.kind === "counted" ? [onHand.pillsLeft, onHand.daysLeft] : null,
    [4, 2],
  );
  const byProjection = summarizeMedSupply("s1", "Cedar House", [view], STRADDLE_TODAY);
  assert.equal(byProjection.okCount, 1);
  assert.equal(byProjection.alerts.length, 0);
  const byCountdown = summarizeMedSupply(
    "s1",
    "Cedar House",
    [view],
    STRADDLE_TODAY,
    new Map<string, MedOnHand>([[view.medicationId, onHand]]),
  );
  assert.equal(byCountdown.criticalCount, 1);
  assert.equal(byCountdown.okCount, 0);
  assert.equal(byCountdown.allClear, false);
  assert.equal(byCountdown.alerts.length, 1);
  assert.equal(byCountdown.alerts[0].status, "critical");
  assert.equal(byCountdown.alerts[0].currentCount, 4);
  assert.equal(byCountdown.alerts[0].daysRemaining, 2);
});

test("an unavailable on-hand figure makes no claim: no alert, no all-clear", () => {
  const view = straddleView({
    medicationId: "med-straddle-c",
    status: "low",
    lastCountedOn: "2026-10-21",
  });
  const summary = summarizeMedSupply(
    "s1",
    "Cedar House",
    [view],
    STRADDLE_TODAY,
    new Map<string, MedOnHand>([[view.medicationId, { kind: "unavailable" }]]),
  );
  assert.equal(summary.alerts.length, 0);
  assert.equal(summary.lowCount, 0);
  assert.equal(summary.okCount, 0);
  assert.equal(summary.allClear, false);
  assert.match(summary.summary, /unavailable for 1 medication/);
});

// ---------- deliveryHistoryLabel (wave 5A item 1) ----------

const RECORDER_UUID = "89c8764a-0f4e-4ef9-8158-e815154f927a";

function deliveryFixture(
  overrides: Partial<MedDeliverySummary> = {},
): MedDeliverySummary {
  return {
    id: "d1",
    countedOn: "2026-10-30",
    countedAt: "2026-10-30T19:42:00.000Z",
    remainingPills: 28,
    pillsPerDay: 2,
    recordedBy: RECORDER_UUID,
    recordedByName: "Harper Lane",
    expectedPills: 30,
    varianceReason: "One tablet dropped and discarded",
    ...overrides,
  };
}

const LABEL_CONTEXT = {
  medicationName: "Levetiracetam 500 mg tablet",
  individualName: "Ellis Hart",
};

test("variance history label names the person, med, figures, reason, recorder and time — never the raw id", () => {
  const label = deliveryHistoryLabel(deliveryFixture(), LABEL_CONTEXT);
  assert.match(label, /Levetiracetam 500 mg tablet for Ellis Hart/);
  assert.match(label, /expected 30, counted 28/);
  assert.match(label, /One tablet dropped and discarded/);
  assert.match(label, /recorded by Harper Lane/);
  assert.match(label, /Fri, Oct 30/);
  assert.match(label, /2:42 PM/);
  assert.ok(!label.includes(RECORDER_UUID), "the raw user id must never render");
});

test("a count that matches expectation renders the plain counted figure", () => {
  const label = deliveryHistoryLabel(
    deliveryFixture({ expectedPills: 28, varianceReason: null }),
    LABEL_CONTEXT,
  );
  assert.match(label, /28 pills counted/);
  assert.doesNotMatch(label, /expected/);
});

test("an unresolved recorder name falls back to 'Staff member', never the id", () => {
  const label = deliveryHistoryLabel(
    deliveryFixture({ recordedByName: null }),
    LABEL_CONTEXT,
  );
  assert.match(label, /recorded by Staff member/);
  assert.ok(!label.includes(RECORDER_UUID));
});

test("legacy rows without a recorded timestamp show the count date only", () => {
  const label = deliveryHistoryLabel(
    deliveryFixture({ countedAt: null }),
    LABEL_CONTEXT,
  );
  assert.match(label, /^Fri, Oct 30 — /);
  assert.doesNotMatch(label, /PM|AM/);
});

// ---------- one count state: board and forecast agree (wave 5A item 2) ----------

test("medSupplyDisplayState gates every supply claim on the views having loaded", () => {
  const counted = { ...viewWithStatus("ok"), lastCountedOn: "2026-09-01" };
  assert.deepEqual(medSupplyDisplayState(undefined, "loading"), {
    kind: "loading",
  });
  assert.deepEqual(medSupplyDisplayState(counted, "loading"), {
    kind: "loading",
  });
  assert.deepEqual(medSupplyDisplayState(counted, "failed"), {
    kind: "unavailable",
  });
  assert.deepEqual(medSupplyDisplayState(undefined, "ready"), {
    kind: "never-counted",
  });
  assert.deepEqual(medSupplyDisplayState(counted, "ready"), {
    kind: "counted",
    status: "ok",
  });
});

test("board countdown and forecast predicate agree on every count state (batch 33 steady state)", () => {
  const today = "2026-09-10";
  const cases: Array<{
    name: string;
    view: MedInventoryView;
    counted: boolean;
  }> = [
    {
      name: "never counted (row at zero, no count date)",
      view: projectMedInventory({
        med: med({ remainingPills: 0, lastDeliveryOn: null, lastCountdownOn: null }),
        inventory: null,
        deliveries: [],
        prnDoses: [],
        doseExceptions: [],
        today,
      }),
      counted: false,
    },
    {
      name: "counted via a delivery record",
      view: projectMedInventory({
        med: med(),
        inventory: null,
        deliveries: [
          { id: "d1", medicationId: "med-1", countedOn: "2026-09-08", remainingPills: 40, pillsPerDay: 2, recordedBy: "u" },
        ],
        prnDoses: [],
        doseExceptions: [],
        today,
      }),
      counted: true,
    },
    {
      name: "maintained row count (date set, no delivery rows)",
      view: projectMedInventory({
        med: med(),
        inventory: null,
        deliveries: [],
        prnDoses: [],
        doseExceptions: [],
        today,
      }),
      counted: true,
    },
    {
      name: "counted down to zero is still counted — not never-counted",
      view: projectMedInventory({
        med: med(),
        inventory: null,
        deliveries: [
          { id: "d1", medicationId: "med-1", countedOn: "2026-09-01", remainingPills: 2, pillsPerDay: 2, recordedBy: "u" },
        ],
        prnDoses: [],
        doseExceptions: [],
        today,
      }),
      counted: true,
    },
  ];
  for (const fixture of cases) {
    assert.equal(
      medHasCountOnFile(fixture.view),
      fixture.counted,
      `${fixture.name}: forecast predicate`,
    );
    assert.equal(
      medCountdown(fixture.view, [], today).hasBaseline,
      fixture.counted,
      `${fixture.name}: board countdown baseline`,
    );
    assert.equal(
      medSupplyDisplayState(fixture.view, "ready").kind,
      fixture.counted ? "counted" : "never-counted",
      `${fixture.name}: shared display state`,
    );
  }
});

test("projectMedInventory carries the resolved recorder name into delivery summaries", () => {
  const view = projectMedInventory({
    med: med(),
    inventory: null,
    deliveries: [
      {
        id: "d1",
        medicationId: "med-1",
        countedOn: "2026-09-01",
        remainingPills: 30,
        pillsPerDay: 2,
        recordedBy: RECORDER_UUID,
        recordedByName: "Harper Lane",
      },
    ],
    prnDoses: [],
    doseExceptions: [],
    today: "2026-09-10",
  });
  assert.equal(view.deliveries[0].recordedByName, "Harper Lane");
});

// ---------- LocalApi integration ----------

async function hmClient() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const hm = store.db.profiles.find((p) => p.username === DEMO_HM_USERNAME)!;
  store.db.memberships.find((m) => m.userId === hm.id)!.siteId =
    store.db.individuals.find((p) => p.fullName.includes("Ellis"))!.siteId;
  const client = new LocalApi(store);
  const session = await client.signIn(hmLogin());
  const workspace = await client.loadWorkspace(session);
  const ellis = workspace.individuals.find((p) => p.name.includes("Ellis"))!;
  const siteId = store.db.sites.find((s) => s.agencyId === session.agencyId)!.id;
  return { client, store, session, ellis, siteId };
}

test("delivery-day count drives the projection; new delivery refreshes it", async () => {
  const { client, ellis } = await hmClient();
  const today = todayIso();
  const before = await client.getMedInventory(ellis.id);
  const keppra = before.find((v) => v.medicationName === "Levetiracetam")!;
  assert.ok(keppra);

  await client.recordMedDelivery({
    medicationId: keppra.medicationId,
    remainingPills: 60,
    pillsPerDay: 2,
    countedOn: today,
    varianceReason: "Test restock count",
  });
  const after = await client.getMedInventory(ellis.id);
  const view = after.find((v) => v.medicationId === keppra.medicationId)!;
  assert.equal(view.currentCount, 60);
  assert.equal(view.daysRemaining, 30);
  assert.equal(view.status, "ok");
  assert.equal(view.deliveredOn, today);
  assert.ok(view.deliveries.some((d) => d.countedOn === today && d.remainingPills === 60));
});

test("adjustMedInventory corrects the count and requires a reason", async () => {
  const { client, ellis } = await hmClient();
  const today = todayIso();
  const [keppra] = await client.getMedInventory(ellis.id).then((rows) =>
    rows.filter((v) => v.medicationName === "Levetiracetam"),
  );
  await client.recordMedDelivery({
    medicationId: keppra.medicationId,
    remainingPills: 60,
    pillsPerDay: 2,
    countedOn: today,
    varianceReason: "Test restock count",
  });
  await assert.rejects(
    client.adjustMedInventory({ medicationId: keppra.medicationId, quantityDelta: -5, reason: "  " }),
    /reason/i,
  );
  await assert.rejects(
    client.adjustMedInventory({ medicationId: keppra.medicationId, quantityDelta: 0, reason: "recount" }),
    /non-zero/i,
  );
  // Same-day counts are ordered by countedAt (compareDeliveryRecency); on a
  // fast machine the restock above and this correction can share one
  // millisecond, leaving the order to the random id. Let the clock tick.
  const restockAt = Date.now();
  while (Date.now() === restockAt) await new Promise((r) => setTimeout(r, 1));
  await client.adjustMedInventory({
    medicationId: keppra.medicationId,
    quantityDelta: -5,
    reason: "recount found 5 fewer",
  });
  const view = (await client.getMedInventory(ellis.id)).find(
    (v) => v.medicationId === keppra.medicationId,
  )!;
  assert.equal(view.currentCount, 55);
  assert.equal(view.daysRemaining, 27);
});

test("threshold, acknowledge, and supply status work end to end", async () => {
  const { client, ellis, siteId } = await hmClient();
  const today = todayIso();
  const keppra = (await client.getMedInventory(ellis.id)).find(
    (v) => v.medicationName === "Levetiracetam",
  )!;
  await client.recordMedDelivery({
    medicationId: keppra.medicationId,
    remainingPills: 60,
    pillsPerDay: 2,
    countedOn: today,
    varianceReason: "Test restock count",
  });
  await assert.rejects(
    client.setReorderThreshold({ medicationId: keppra.medicationId, lowThresholdDays: 0 }),
    /1–90/,
  );
  await client.setReorderThreshold({ medicationId: keppra.medicationId, lowThresholdDays: 30 });
  let view = (await client.getMedInventory(ellis.id)).find(
    (v) => v.medicationId === keppra.medicationId,
  )!;
  assert.equal(view.lowThresholdDays, 30);
  assert.equal(view.status, "low");
  assert.equal(view.alertActive, true);

  await client.acknowledgeReorderAlert(keppra.medicationId);
  view = (await client.getMedInventory(ellis.id)).find(
    (v) => v.medicationId === keppra.medicationId,
  )!;
  assert.equal(view.alertActive, false);

  const status = await client.getMedicationSupplyStatus(siteId);
  assert.equal(status.siteId, siteId);
  assert.ok(status.totalMeds >= 3);
  assert.equal(status.allClear, false);
  assert.ok(status.alerts.some((a) => a.medicationId === keppra.medicationId));
  assert.match(status.summary, /need/);
});

test("DSP can view inventory but cannot adjust it", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const client = new LocalApi(store);
  const session = await client.signIn(dspLogin());
  const workspace = await client.loadWorkspace(session);
  const ellis = workspace.individuals.find((p) => p.name.includes("Ellis"))!;
  const views = await client.getMedInventory(ellis.id);
  assert.ok(views.length > 0);
  await assert.rejects(
    client.adjustMedInventory({
      medicationId: views[0].medicationId,
      quantityDelta: 1,
      reason: "dsp correction",
    }),
    /House manager, RN, or PM/,
  );
  await assert.rejects(
    client.setReorderThreshold({ medicationId: views[0].medicationId, lowThresholdDays: 10 }),
    /House manager, RN, or PM/,
  );
});

// ---------- medSupplyClaim: the forecast badge follows the countdown (wave-5, batch 318) ----------
// The forecast card's badge, status line and reorder button used to read
// the view's time-based projection status. The projection burns the
// scheduled rate by calendar time alone, so in the wave-4 retest the
// meds counted on Oct 31 read "out" on Nov 16 — an "Out of stock" badge
// and an "Acknowledge reorder" button — while the countdown (the card's
// own headline) held 10 and 28 pills. The claim must band the countdown.

const CLAIM_TODAY = "2026-11-16";

function claimView(opts: {
  recorded: number;
  perDay: number;
  doseTimes: string[];
  countedOn: string;
  today: string;
}): MedInventoryView {
  const view = projectMedInventory({
    med: med({
      id: "med-claim",
      pillsPerDay: opts.perDay,
      remainingPills: opts.recorded,
      lastDeliveryOn: opts.countedOn,
      lastCountdownOn: opts.today,
    }),
    inventory: null,
    deliveries: [
      {
        id: "del-claim",
        medicationId: "med-claim",
        countedOn: opts.countedOn,
        countedAt: `${opts.countedOn}T15:00:00.000Z`,
        remainingPills: opts.recorded,
        pillsPerDay: opts.perDay,
        recordedBy: "u-hm",
        recordedByName: "Hollis Manager",
      },
    ],
    prnDoses: [],
    doseExceptions: [],
    today: opts.today,
  });
  return { ...view, doseTimes: opts.doseTimes };
}

test("forecast claim: a count that ran past its supply uncharted is never out of stock (batch 318) and never stocked", () => {
  // Bailey Expirocin: 10 recorded Oct 31 at 1/day, no Given marks since.
  const bailey = claimView({
    recorded: 10,
    perDay: 1,
    doseTimes: ["08:00"],
    countedOn: "2026-10-31",
    today: CLAIM_TODAY,
  });
  // Precondition: the projection really does read "out" — 10 − 16 days × 1.
  assert.equal(bailey.status, "out");
  assert.equal(bailey.alertActive, true);
  const baileyOnHand = medOnHand(bailey, [], CLAIM_TODAY);
  assert.deepEqual(
    baileyOnHand.kind === "counted"
      ? [baileyOnHand.pillsLeft, baileyOnHand.daysLeft]
      : null,
    [10, 10],
  );
  // 16 doses due and none charted against 10 pills: it needs a count.
  assert.deepEqual(medSupplyClaim(bailey, baileyOnHand, CLAIM_TODAY), {
    status: "unknown",
    alertActive: false,
  });

  // Dana Testoprofen: 28 recorded Oct 31 at 2/day, no Given marks since.
  const dana = claimView({
    recorded: 28,
    perDay: 2,
    doseTimes: ["08:00", "20:00"],
    countedOn: "2026-10-31",
    today: CLAIM_TODAY,
  });
  // Precondition: 28 − 16 days × 2 also runs the projection dry.
  assert.equal(dana.status, "out");
  const danaOnHand = medOnHand(dana, [], CLAIM_TODAY);
  assert.deepEqual(
    danaOnHand.kind === "counted" ? [danaOnHand.pillsLeft, danaOnHand.daysLeft] : null,
    [28, 14],
  );
  assert.deepEqual(medSupplyClaim(dana, danaOnHand, CLAIM_TODAY), {
    status: "unknown",
    alertActive: false,
  });
});

test("forecast claim: a med truly at zero on hand is out, with the reorder alert active", () => {
  // 4 recorded Nov 11 at 1/day; all four doses charted Given since.
  const view = claimView({
    recorded: 4,
    perDay: 1,
    doseTimes: ["08:00"],
    countedOn: "2026-11-11",
    today: CLAIM_TODAY,
  });
  const marks = givenMarks("med-claim", [
    ["2026-11-12", "08:00"],
    ["2026-11-13", "08:00"],
    ["2026-11-14", "08:00"],
    ["2026-11-15", "08:00"],
  ]);
  const onHand = medOnHand(view, marks, CLAIM_TODAY);
  assert.deepEqual(
    onHand.kind === "counted" ? [onHand.pillsLeft, onHand.outOfStock] : null,
    [0, true],
  );
  assert.deepEqual(medSupplyClaim(view, onHand, CLAIM_TODAY), {
    status: "out",
    alertActive: true,
  });
});

test("forecast claim: the reorder threshold boundary bands by days left on hand", () => {
  // Exactly at the 7-day threshold: low, alert active.
  const atThreshold = claimView({
    recorded: 7,
    perDay: 1,
    doseTimes: ["08:00"],
    countedOn: "2026-11-14",
    today: CLAIM_TODAY,
  });
  const atOnHand = medOnHand(atThreshold, [], CLAIM_TODAY);
  assert.equal(atOnHand.kind === "counted" ? atOnHand.daysLeft : null, 7);
  assert.deepEqual(medSupplyClaim(atThreshold, atOnHand, CLAIM_TODAY), {
    status: "low",
    alertActive: true,
  });

  // One day above the threshold: ok, no alert — even though the
  // projection (8 − 2 elapsed days = 6 left) still says "low".
  const above = claimView({
    recorded: 8,
    perDay: 1,
    doseTimes: ["08:00"],
    countedOn: "2026-11-14",
    today: CLAIM_TODAY,
  });
  assert.equal(above.status, "low", "precondition: the projection disagrees");
  const aboveOnHand = medOnHand(above, [], CLAIM_TODAY);
  assert.equal(aboveOnHand.kind === "counted" ? aboveOnHand.daysLeft : null, 8);
  assert.deepEqual(medSupplyClaim(above, aboveOnHand, CLAIM_TODAY), {
    status: "ok",
    alertActive: false,
  });
});

test("forecast claim: acknowledging silences the alert until the next day; no figure, no claim", () => {
  const low = claimView({
    recorded: 7,
    perDay: 1,
    doseTimes: ["08:00"],
    countedOn: "2026-11-14",
    today: CLAIM_TODAY,
  });
  const onHand = medOnHand(low, [], CLAIM_TODAY);
  const ackedToday = { ...low, reorderAcknowledgedOn: CLAIM_TODAY };
  assert.deepEqual(medSupplyClaim(ackedToday, onHand, CLAIM_TODAY), {
    status: "low",
    alertActive: false,
  });
  const ackedYesterday = { ...low, reorderAcknowledgedOn: "2026-11-15" };
  assert.deepEqual(medSupplyClaim(ackedYesterday, onHand, CLAIM_TODAY), {
    status: "low",
    alertActive: true,
  });

  assert.equal(medSupplyClaim(low, { kind: "loading" }, CLAIM_TODAY), null);
  assert.equal(medSupplyClaim(low, { kind: "unavailable" }, CLAIM_TODAY), null);
  assert.deepEqual(medSupplyClaim(low, { kind: "never-counted" }, CLAIM_TODAY), {
    status: "unknown",
    alertActive: false,
  });
});
