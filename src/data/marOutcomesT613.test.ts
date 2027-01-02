import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import type { MedDoseException, MedDoseMark, MedInventoryView } from "./types";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { MAR_CORRECTION_REASON_MESSAGE } from "./dueItems";
import { MAR_CELL_CODE, MAR_CELL_DEFINITION, MAR_LEGEND, buildMarMonth } from "./marMonth";
import { exceptionDeductsPills, projectMedInventory } from "./medInventory";
import { orderActiveWithoutScript } from "./medicationOrders";
import type { Medication } from "./chart";

/**
 * Medication journey T613–T616 (sim, 2026-12-21). The database half lives
 * in supabase/tests/mar_outcomes_t613_t617.sql; these cover the app half.
 */

async function fixture() {
  const st = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(st);
  const person = st.db.individuals.find((p) => p.fullName.includes("Ellis"))!;
  const hm = st.db.profiles.find((p) => p.username === DEMO_HM_USERNAME)!;
  st.db.memberships.find((m) => m.userId === hm.id)!.siteId = person.siteId;
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD });
  return { st, api, person, medId: `${person.id}-med-keppra` };
}

function exc(overrides: Partial<MedDoseException>): MedDoseException {
  return {
    id: `e-${Math.random()}`,
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-1",
    occurredOn: "2026-11-03",
    kind: "refused",
    pillsAffected: 1,
    reason: "Declined",
    createdBy: "u1",
    createdAt: "2026-11-03T14:05:00.000Z",
    ...overrides,
  };
}

function mark(overrides: Partial<MedDoseMark>): MedDoseMark {
  return {
    id: `m-${Math.random()}`,
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-1",
    doseDate: "2026-11-03",
    doseTime: "08:00",
    status: "given",
    markedBy: "u1",
    markedByName: "Dee Staff",
    markedAt: "2026-11-03T14:00:00.000Z",
    ...overrides,
  };
}

function view(doseExceptions: MedDoseException[]): MedInventoryView {
  return {
    id: "inv",
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-1",
    lowThresholdDays: 7,
    doseTimes: ["08:00", "20:00"],
    reorderAcknowledgedOn: null,
    updatedAt: null,
    medicationName: "Simulamine",
    strength: "10 mg",
    kind: "scheduled",
    dosesPerDay: 2,
    quantityOnDelivery: 60,
    deliveredOn: "2026-10-01",
    currentCount: 40,
    daysRemaining: 20,
    reorderPointPills: 14,
    status: "ok",
    alertActive: false,
    prnDosesSinceDelivery: 0,
    deliveries: [],
    doseExceptions,
  };
}

function month(marks: MedDoseMark[], exceptions: MedDoseException[]) {
  return buildMarMonth({
    month: "2026-11",
    inventory: [view(exceptions)],
    marks,
    prnLogs: [],
    todayIso: "2026-11-10",
    nowMinutes: 9 * 60,
    windowAfterMinutes: 60,
  });
}

describe("T613: an active order with no script is flagged", () => {
  it("only an ACTIVE order without a script reads as Script missing", () => {
    assert.equal(orderActiveWithoutScript({ status: "active", prescriptionFileId: null }), true);
    assert.equal(orderActiveWithoutScript({ status: "active", prescriptionFileId: "f1" }), false);
    // A draft without a script is "waiting for its script", not flagged.
    assert.equal(orderActiveWithoutScript({ status: "draft", prescriptionFileId: null }), false);
    assert.equal(orderActiveWithoutScript({ status: "discontinued", prescriptionFileId: null }), false);
  });
});

describe("T614: Refused / Held / Wasted are MAR outcomes on the month grid", () => {
  it("a Wasted mark shows as W with its reason, and Held / Wasted / On hold / LOA are counted", () => {
    const grid = month(
      [
        mark({ id: "m1", doseDate: "2026-11-03", doseTime: "08:00", status: "wasted" }),
        mark({ id: "m2", doseDate: "2026-11-03", doseTime: "20:00", status: "held" }),
        mark({ id: "m3", doseDate: "2026-11-04", doseTime: "08:00", status: "on_hold" }),
        mark({ id: "m4", doseDate: "2026-11-04", doseTime: "20:00", status: "loa" }),
      ],
      [
        exc({ kind: "wasted", reason: "Dropped on the floor" }),
        exc({ kind: "held", reason: "Pulse under 50", createdAt: "2026-11-04T02:00:00.000Z" }),
      ],
    );
    const am = grid.rows.find((row) => row.doseTime === "08:00")!;
    const pm = grid.rows.find((row) => row.doseTime === "20:00")!;
    const wasted = am.cells.find((cell) => cell.date === "2026-11-03")!;
    assert.equal(wasted.status, "wasted");
    assert.equal(wasted.code, "W");
    assert.ok(wasted.detail.includes("Dropped on the floor"), wasted.detail);
    assert.equal(pm.cells.find((cell) => cell.date === "2026-11-03")!.code, "H");
    assert.equal(grid.totals.wasted, 1);
    assert.equal(grid.totals.held, 1);
    assert.equal(grid.totals.onHold, 1);
    assert.equal(grid.totals.loa, 1);
  });

  it("a Wasted mark and the exception saved with it count ONCE (no double outcome)", () => {
    const grid = month(
      [mark({ id: "m1", doseTime: "20:00", status: "wasted" })],
      [exc({ kind: "wasted", reason: "Spat out" })],
    );
    const am = grid.rows.find((row) => row.doseTime === "08:00")!;
    assert.equal(
      am.cells.find((cell) => cell.date === "2026-11-03")!.status,
      "no_record",
      "the paired wasted exception does not also fill the morning slot",
    );
    assert.equal(grid.totals.wasted, 1);
  });

  it("an older Wasted exception with no mark fills the earliest open dose, like Refused", () => {
    const grid = month([], [exc({ kind: "wasted", reason: "Contaminated" })]);
    const am = grid.rows.find((row) => row.doseTime === "08:00")!;
    assert.equal(am.cells.find((cell) => cell.date === "2026-11-03")!.status, "wasted");
  });

  it("the legend lists Wasted and defines Held and On hold in different plain words", () => {
    assert.ok(MAR_LEGEND.includes("wasted"));
    assert.equal(MAR_CELL_CODE.held, "H");
    assert.equal(MAR_CELL_CODE.on_hold, "OH");
    assert.ok(MAR_CELL_DEFINITION.held && MAR_CELL_DEFINITION.on_hold);
    assert.notEqual(MAR_CELL_DEFINITION.held, MAR_CELL_DEFINITION.on_hold);
    assert.match(MAR_CELL_DEFINITION.on_hold!, /prescriber/i);
    assert.match(MAR_CELL_DEFINITION.held!, /one dose/i);
  });
});

describe("T615: only Wasted pills leave the bottle", () => {
  const prnMed: Medication = {
    id: "med-prn",
    agencyId: "a",
    individualId: "ind-1",
    name: "Reliefol",
    strength: "5 mg",
    kind: "prn",
    controlled: false,
    pillsPerDay: 0,
    remainingPills: 10,
    lastDeliveryOn: "2026-11-01",
    lastCountdownOn: "2026-11-01",
  };
  const prnException = (kind: MedDoseException["kind"]) =>
    exc({ id: `e-${kind}`, medicationId: "med-prn", kind, occurredOn: "2026-11-02" });

  it("exceptionDeductsPills is true for Wasted only", () => {
    assert.equal(exceptionDeductsPills("wasted"), true);
    assert.equal(exceptionDeductsPills("refused"), false);
    assert.equal(exceptionDeductsPills("held"), false);
  });

  it("a PRN med's count ignores refused / held and subtracts wasted", () => {
    const projected = projectMedInventory({
      med: prnMed,
      inventory: null,
      deliveries: [],
      prnDoses: [{ date: "2026-11-02", pills: 1 }],
      doseExceptions: [prnException("refused"), prnException("held"), prnException("wasted")],
      today: "2026-11-03",
    });
    // 10 counted - 1 PRN dose - 1 wasted = 8; the refused and held pills stay.
    assert.equal(projected.currentCount, 8);
    assert.equal(projected.doseExceptions.length, 3);
  });
});

describe("T616: a recorded dose is final; corrections need a reason (local API)", () => {
  it("a correction without a reason is refused; with one it lands and history keeps the old version", async () => {
    const { st, api, person, medId } = await fixture();
    const day = addDaysIso(centralTodayIso(), -1);
    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "refused",
      lateReason: "Entered after the pass",
    });
    const recorded = (await api.getMedDoseMarks(person.id, day)).find(
      (m) => m.medicationId === medId && m.doseTime === "08:00",
    )!;
    assert.equal(recorded.status, "refused");

    await assert.rejects(
      api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: "08:00",
        status: "given",
        baseMarkedAt: recorded.markedAt,
        correctionReason: "   ",
      }),
      (err: Error) => err.message === MAR_CORRECTION_REASON_MESSAGE,
    );
    const unchanged = (await api.getMedDoseMarks(person.id, day)).find(
      (m) => m.medicationId === medId && m.doseTime === "08:00",
    )!;
    assert.equal(unchanged.status, "refused", "the refused dose was not re-charted");

    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "given",
      baseMarkedAt: recorded.markedAt,
      correctionReason: "Refusal charted on the wrong person",
    });
    const corrected = (await api.getMedDoseMarks(person.id, day)).find(
      (m) => m.medicationId === medId && m.doseTime === "08:00",
    )!;
    assert.equal(corrected.status, "given");
    assert.equal(corrected.correctionReason, "Refusal charted on the wrong person");
    const history = (st.db as unknown as { medDoseMarkHistory: Array<MedDoseMark & { correctionReason: string }> })
      .medDoseMarkHistory;
    assert.equal(history.length, 1);
    assert.equal(history[0].status, "refused", "the replaced Refused entry is kept as a new row");
    assert.equal(history[0].correctionReason, "Refusal charted on the wrong person");
  });

  it("Wasted records on the dose slot like Refused / Held (T614)", async () => {
    const { api, person, medId } = await fixture();
    const day = addDaysIso(centralTodayIso(), -1);
    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "wasted",
      lateReason: "Entered after the pass",
    });
    const marks = await api.getMedDoseMarks(person.id, day);
    assert.equal(marks.find((m) => m.medicationId === medId && m.doseTime === "08:00")?.status, "wasted");
  });
});
