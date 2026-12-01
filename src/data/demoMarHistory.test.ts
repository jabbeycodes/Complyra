/**
 * The interactive demo's month of MAR history: present in the browser demo
 * store so the MAR month view reads like a real home, absent from the base
 * seed the data-layer tests mark and count against.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { todayIso } from "./chart";
import { addDaysIso } from "./hmChecklist";
import { addMarMonthHistory } from "./demoShowcase";
import { createEvergreenSeed } from "./seed";

function demoDb() {
  const db = structuredClone(createEvergreenSeed());
  addMarMonthHistory(db);
  return db;
}

test("the base seed carries no month history (tests mark those days)", () => {
  const db = createEvergreenSeed();
  assert.equal(db.medDoseMarks.filter((row) => row.id.startsWith("mm-month-")).length, 0);
});

test("the demo has every scheduled dose time for the 35 days before today", () => {
  const db = demoDb();
  const today = todayIso();
  const history = db.medDoseMarks.filter((row) => row.id.startsWith("mm-month-"));
  assert.ok(history.length > 0);
  assert.ok(history.every((row) => row.doseDate < today), "today is left to the due-items seed");
  assert.ok(history.every((row) => row.doseDate >= addDaysIso(today, -35)));
  const inv = (db.medInventory ?? []).find((row) => row.doseTimes.length > 0);
  assert.ok(inv);
  const yesterday = addDaysIso(today, -1);
  for (const time of inv.doseTimes) {
    assert.ok(
      db.medDoseMarks.some(
        (row) => row.medicationId === inv.medicationId && row.doseDate === yesterday && row.doseTime === time,
      ),
      `${time} yesterday is recorded`,
    );
  }
});

test("each kind of mark the grid explains appears at least once", () => {
  const db = demoDb();
  const history = db.medDoseMarks.filter((row) => row.id.startsWith("mm-month-"));
  for (const status of ["given", "missed", "loa", "on_hold"] as const) {
    assert.ok(history.some((row) => row.status === status), status);
  }
  const late = history.find((row) => row.late);
  assert.ok(late?.lateReason, "a late mark carries its reason");
  assert.ok(
    db.medDoseExceptions.some((row) => row.id.startsWith("mx-month-") && row.kind === "refused" && row.reason),
    "a refusal with its reason",
  );
  assert.ok((db.prnDoseLogs ?? []).some((row) => row.id.startsWith("prn-month-") && row.reason));
  assert.ok(history.every((row) => row.markedByName && row.markedBy), "every mark names who recorded it");
});

test("the history is deterministic and applying it twice adds nothing", () => {
  const a = demoDb();
  const b = demoDb();
  assert.deepEqual(
    a.medDoseMarks.map((row) => `${row.id}:${row.status}`),
    b.medDoseMarks.map((row) => `${row.id}:${row.status}`),
  );
  const before = a.medDoseMarks.length + a.medDoseExceptions.length + (a.prnDoseLogs ?? []).length;
  addMarMonthHistory(a);
  assert.equal(a.medDoseMarks.length + a.medDoseExceptions.length + (a.prnDoseLogs ?? []).length, before);
});
