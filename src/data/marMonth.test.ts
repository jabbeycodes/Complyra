import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildMarMonth,
  monthDays,
  monthLabel,
  shiftMonth,
  staffInitials,
  type BuildMarMonthInput,
} from "./marMonth";
import type {
  MedDoseMark,
  MedInventoryView,
  MedicationOrder,
  PrnDoseLog,
} from "./types";

function view(overrides: Partial<MedInventoryView>): MedInventoryView {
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
    doseExceptions: [],
    ...overrides,
  };
}

function mark(overrides: Partial<MedDoseMark>): MedDoseMark {
  return {
    id: `m-${Math.random()}`,
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-1",
    doseDate: "2026-11-01",
    doseTime: "08:00",
    status: "given",
    markedBy: "u1",
    markedByName: "Dee Staff",
    markedAt: "2026-11-01T14:00:00.000Z",
    ...overrides,
  };
}

function prn(overrides: Partial<PrnDoseLog>): PrnDoseLog {
  return {
    id: `p-${Math.random()}`,
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-prn",
    givenAt: "2026-11-03T15:00:00.000Z",
    givenOn: "2026-11-03",
    pills: 1,
    reason: "Headache",
    followUp: null,
    givenByName: "Pat Lee",
    givenByUserId: "u2",
    remainingAfter: 10,
    ...overrides,
  };
}

function base(overrides: Partial<BuildMarMonthInput> = {}): BuildMarMonthInput {
  return {
    month: "2026-11",
    inventory: [view({})],
    marks: [],
    prnLogs: [],
    todayIso: "2026-11-10",
    nowMinutes: 9 * 60,
    windowAfterMinutes: 60,
    ...overrides,
  };
}

describe("MAR month helpers", () => {
  it("lists every day of the month, leap years included", () => {
    assert.equal(monthDays("2026-11").length, 30);
    assert.equal(monthDays("2028-02").length, 29);
    assert.equal(monthDays("2026-11")[0], "2026-11-01");
  });

  it("shifts months across a year boundary", () => {
    assert.equal(shiftMonth("2026-12", 1), "2027-01");
    assert.equal(shiftMonth("2026-01", -1), "2025-12");
    assert.equal(monthLabel("2026-11"), "November 2026");
  });

  it("makes initials from names", () => {
    assert.equal(staffInitials("Dee Staff"), "DS");
    assert.equal(staffInitials("Mary Ann Jones"), "MJ");
    assert.equal(staffInitials("Cher"), "CH");
  });
});

describe("buildMarMonth", () => {
  it("makes one row per scheduled dose time, with a cell for each day", () => {
    const month = buildMarMonth(base());
    assert.equal(month.rows.length, 2);
    assert.deepEqual(
      month.rows.map((row) => row.doseTime),
      ["08:00", "20:00"],
    );
    assert.equal(month.rows[0].cells.length, 30);
  });

  it("reads Given / Missed marks with the recorder's initials", () => {
    const month = buildMarMonth(
      base({
        marks: [
          mark({}),
          mark({ doseTime: "20:00", status: "missed", markedByName: "Pat Lee" }),
        ],
      }),
    );
    const am = month.rows[0].cells[0];
    assert.equal(am.status, "given");
    assert.equal(am.code, "G");
    assert.equal(am.initials, "DS");
    assert.match(am.detail, /Given at 8:00 AM by Dee Staff/);
    assert.equal(month.rows[1].cells[0].status, "missed");
    assert.deepEqual(
      month.staff.map((s) => s.initials),
      ["DS", "PL"],
    );
  });

  it("flags a late mark and keeps its reason", () => {
    const month = buildMarMonth(
      base({ marks: [mark({ late: true, lateReason: "Pharmacy delay" })] }),
    );
    const cell = month.rows[0].cells[0];
    assert.equal(cell.late, true);
    assert.match(cell.detail, /Late: Pharmacy delay/);
  });

  it("fills a refusal into the earliest unmarked dose that day", () => {
    const month = buildMarMonth(
      base({
        inventory: [
          view({
            doseExceptions: [
              {
                id: "e1",
                agencyId: "a",
                individualId: "ind-1",
                medicationId: "med-1",
                occurredOn: "2026-11-02",
                kind: "refused",
                pillsAffected: 1,
                reason: "Spit out",
                createdBy: "u1",
                createdAt: "2026-11-02T14:00:00.000Z",
              },
            ],
          }),
        ],
        marks: [mark({ doseDate: "2026-11-02", doseTime: "08:00" })],
      }),
    );
    assert.equal(month.rows[0].cells[1].status, "given");
    assert.equal(month.rows[1].cells[1].status, "refused");
    assert.equal(month.rows[1].cells[1].code, "R");
    assert.equal(month.totals.refused, 1);
  });

  it("uses the agency dose window to tell Not due from No record today", () => {
    // 9:00 Central: the 8:00 dose with a 60-minute window is still open.
    const open = buildMarMonth(base({ nowMinutes: 9 * 60 }));
    assert.equal(open.rows[0].cells[9].status, "not_due");
    // A 30-minute window has already closed by 9:00.
    const closed = buildMarMonth(base({ nowMinutes: 9 * 60, windowAfterMinutes: 30 }));
    assert.equal(closed.rows[0].cells[9].status, "no_record");
    assert.equal(closed.rows[0].cells[9].code, "?");
  });

  it("leaves future days Not due and past unrecorded days No record", () => {
    const month = buildMarMonth(base());
    assert.equal(month.rows[0].cells[20].status, "not_due");
    assert.equal(month.rows[0].cells[2].status, "no_record");
    assert.equal(month.rows[0].noRecordCount, 9);
  });

  it("blanks days before the order started and after it was discontinued", () => {
    const order = {
      id: "o1",
      medicationId: "med-1",
      medicationName: "Simulamine",
      dose: "10 mg",
      isPrn: false,
      status: "discontinued",
      startDate: "2026-11-05",
      discontinuedAt: "2026-11-07T18:00:00.000Z",
    } as MedicationOrder;
    const month = buildMarMonth(base({ orders: [order] }));
    assert.equal(month.rows[0].cells[3].status, "not_ordered");
    assert.equal(month.rows[0].cells[4].status, "no_record");
    assert.equal(month.rows[0].cells[7].status, "not_ordered");
    assert.equal(month.rows[0].dueCount, 3);
  });

  it("T490: a med discontinued and re-added on the same medication stays on order from the re-added start date", () => {
    const discontinued = {
      id: "o1",
      medicationId: "med-1",
      medicationName: "Simulamine",
      dose: "10 mg",
      isPrn: false,
      status: "discontinued",
      startDate: "2026-11-07",
      discontinuedAt: "2026-11-07T16:00:00.000Z",
    } as MedicationOrder;
    const readded = {
      ...discontinued,
      id: "o2",
      status: "active",
      startDate: "2026-11-06",
      discontinuedAt: null,
    } as MedicationOrder;
    const month = buildMarMonth(
      base({
        inventory: [view({ doseTimes: ["08:00"], firstDoseDate: "2026-11-06", firstDoseTime: "08:00" })],
        orders: [discontinued, readded],
        nowMinutes: 10 * 60,
      }),
    );
    const cells = month.rows[0].cells;
    assert.equal(cells[4].status, "not_ordered", "Nov 5: before the re-added start date");
    assert.equal(cells[5].status, "no_record", "Nov 6: the re-added start date is owed");
    assert.equal(cells[7].status, "no_record", "Nov 8: past the old order's discontinue day, the re-added order still covers it");
    assert.equal(cells[9].status, "no_record", "Nov 10 (today, window closed): owed today");
    assert.equal(cells[10].status, "not_due");
  });

  it("ends an order span on the Central discontinue day, not the next UTC day", () => {
    const earlier = {
      id: "o1",
      medicationId: "med-1",
      medicationName: "Simulamine",
      dose: "10 mg",
      isPrn: false,
      status: "discontinued",
      startDate: "2026-11-02",
      discontinuedAt: "2026-11-03T18:00:00.000Z",
    } as MedicationOrder;
    const later = {
      ...earlier,
      id: "o2",
      startDate: "2026-11-05",
      // 7:30 PM CST on Nov 7 is already Nov 8 in UTC.
      discontinuedAt: "2026-11-08T01:30:00.000Z",
    } as MedicationOrder;
    const month = buildMarMonth(base({ orders: [earlier, later] }));
    const cells = month.rows[0].cells;
    assert.equal(cells[6].status, "no_record", "Nov 7: Central discontinue day is still on order");
    assert.equal(cells[7].status, "not_ordered", "Nov 8: next Central day is not on order");
  });

  it("counts PRN doses per day on the PRN row", () => {
    const month = buildMarMonth(
      base({
        inventory: [
          view({}),
          view({
            medicationId: "med-prn",
            medicationName: "Acetaminophen",
            kind: "prn",
            doseTimes: [],
          }),
        ],
        prnLogs: [prn({}), prn({ givenAt: "2026-11-03T22:00:00.000Z", reason: "Fever" })],
      }),
    );
    const prnRow = month.rows.find((row) => row.kind === "prn")!;
    assert.equal(prnRow.doseTime, null);
    const cell = prnRow.cells[2];
    assert.equal(cell.status, "prn");
    assert.equal(cell.code, "P×2");
    assert.equal(cell.prnCount, 2);
    assert.match(cell.detail, /Fever/);
    assert.equal(prnRow.cells[0].status, "not_ordered");
    assert.equal(month.totals.prn, 2);
    // Scheduled rows come before PRN rows.
    assert.equal(month.rows[month.rows.length - 1].kind, "prn");
  });

  it("keeps a discontinued med's records on the month they happened", () => {
    const month = buildMarMonth(
      base({
        inventory: [],
        marks: [mark({ medicationId: "med-old", doseDate: "2026-11-02" })],
        orders: [
          {
            id: "o2",
            medicationId: "med-old",
            medicationName: "Oldazine",
            dose: "5 mg",
            isPrn: false,
            status: "discontinued",
            startDate: "2026-10-01",
            discontinuedAt: "2026-11-04T12:00:00.000Z",
          } as MedicationOrder,
        ],
      }),
    );
    assert.equal(month.rows.length, 1);
    assert.equal(month.rows[0].medicationName, "Oldazine");
    assert.equal(month.rows[0].offMar, true);
    assert.equal(month.rows[0].cells[1].status, "given");
    assert.equal(month.rows[0].cells[10].status, "not_ordered");
  });

  it("ignores records from other months", () => {
    const month = buildMarMonth(
      base({ marks: [mark({ doseDate: "2026-10-31" })] }),
    );
    assert.equal(month.totals.given, 0);
  });
});
