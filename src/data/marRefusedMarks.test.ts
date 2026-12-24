import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import type { MedDoseException, MedDoseMark, MedInventoryView } from "./types";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { computeMedDueItems } from "./dueItems";
import { buildMarMonth, pairMarksWithExceptions } from "./marMonth";

/**
 * T545: Refused / Held are MAR dose outcomes. A refusal recorded for a
 * slot persists as that slot's mark (so it survives a reload, clears the
 * unmarked-dose item and refuses a second unbased save), the exception
 * saved with it carries the reason, and the pair reads as ONE refusal
 * everywhere it is listed or counted.
 */

async function fixture() {
  const st = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(st);
  const person = st.db.individuals.find((p) => p.fullName.includes("Ellis"))!;
  const hm = st.db.profiles.find((p) => p.username === DEMO_HM_USERNAME)!;
  st.db.memberships.find((m) => m.userId === hm.id)!.siteId = person.siteId;
  // D65: consent gaps never block a dose record — strip the medication
  // consent so every save below also runs in the gap state.
  st.db.consents = (st.db.consents ?? []).filter(
    (c) => !(c.individualId === person.id && c.typeId === "medication"),
  );
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD });
  return { st, api, person, medId: `${person.id}-med-keppra` };
}

describe("T545: Refused / Held as MAR marks (local API)", () => {
  it("a Refused mark persists for its slot, survives a reload and clears the due item", async () => {
    const { st, api, person, medId } = await fixture();
    const day = addDaysIso(centralTodayIso(), -1);
    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "refused",
      lateReason: "Entered after the pass",
    });
    await api.addMedDoseException({
      medicationId: medId,
      kind: "refused",
      pillsAffected: 1,
      reason: "Declined at the pass",
      occurredOn: day,
    });

    // Reload: a fresh API over the same store reads what was saved.
    const reloaded = new LocalApi(st);
    await reloaded.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD });
    const marks = await reloaded.getMedDoseMarks(person.id, day);
    const refused = marks.find((m) => m.medicationId === medId && m.doseTime === "08:00");
    assert.equal(refused?.status, "refused", "the Refused mark is stored for the slot");

    const due = computeMedDueItems({
      doseDate: day,
      nowMinutes: 23 * 60,
      scheduledDoses: [
        {
          individualId: person.id,
          individualName: person.fullName,
          medicationId: medId,
          medName: "Keppra",
          strength: "",
          doseTimes: ["08:00"],
        },
      ],
      marks,
    });
    assert.equal(due.length, 0, "a refused dose is recorded, not an unmarked dose");
  });

  it("a second save over a refusal without a base is refused with the recorded outcome", async () => {
    const { api, medId } = await fixture();
    const day = addDaysIso(centralTodayIso(), -1);
    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "refused",
      lateReason: "Entered after the pass",
    });
    await assert.rejects(
      api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: "08:00",
        status: "given",
        lateReason: "Entered after the pass",
      }),
      /^Error: Already marked refused by /,
    );
  });

  it("Held records the same way", async () => {
    const { api, person, medId } = await fixture();
    const day = addDaysIso(centralTodayIso(), -1);
    await api.markMedDose({
      medicationId: medId,
      doseDate: day,
      doseTime: "08:00",
      status: "held",
      lateReason: "Entered after the pass",
    });
    const marks = await api.getMedDoseMarks(person.id, day);
    assert.equal(marks.find((m) => m.doseTime === "08:00" && m.medicationId === medId)?.status, "held");
  });
});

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
    createdAt: "2026-11-04T02:05:00.000Z",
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

describe("T545: one refusal reads once (pairing)", () => {
  it("pairs a Refused mark with the exception saved with it; others stay unpaired", () => {
    const evening = mark({ id: "m-pm", doseTime: "20:00", status: "refused" });
    const saved = exc({ id: "e-pm", reason: "Spat it out" });
    const wasted = exc({ id: "e-w", kind: "wasted", reason: "Dropped" });
    const { byMarkId, unpaired } = pairMarksWithExceptions([evening], [saved, wasted]);
    assert.equal(byMarkId.get("m-pm")?.id, "e-pm");
    assert.deepEqual(unpaired.map((e) => e.id), ["e-w"]);
  });

  it("month grid: an evening refusal stays on the evening slot and is not counted twice", () => {
    const month = buildMarMonth({
      month: "2026-11",
      inventory: [view([exc({ reason: "Spat it out" })])],
      marks: [mark({ id: "m-pm", doseTime: "20:00", status: "refused", markedByName: "Dee Staff" })],
      prnLogs: [],
      todayIso: "2026-11-10",
      nowMinutes: 9 * 60,
      windowAfterMinutes: 60,
    });
    const am = month.rows.find((row) => row.doseTime === "08:00")!;
    const pm = month.rows.find((row) => row.doseTime === "20:00")!;
    const amCell = am.cells.find((cell) => cell.date === "2026-11-03")!;
    const pmCell = pm.cells.find((cell) => cell.date === "2026-11-03")!;
    assert.equal(pmCell.status, "refused");
    assert.ok(pmCell.detail.includes("Spat it out"), pmCell.detail);
    assert.equal(amCell.status, "no_record", "the paired exception no longer fills the morning slot");
    assert.equal(month.totals.refused, 1);
  });

  it("month grid: an older day-level refusal with no mark still fills the earliest open dose", () => {
    const month = buildMarMonth({
      month: "2026-11",
      inventory: [view([exc({ reason: "Older record" })])],
      marks: [],
      prnLogs: [],
      todayIso: "2026-11-10",
      nowMinutes: 9 * 60,
      windowAfterMinutes: 60,
    });
    const am = month.rows.find((row) => row.doseTime === "08:00")!;
    assert.equal(am.cells.find((cell) => cell.date === "2026-11-03")!.status, "refused");
    assert.equal(month.totals.refused, 1);
  });
});
