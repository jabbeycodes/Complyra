import { test } from "node:test";
import assert from "node:assert/strict";
import { ageOn, individualsCountText, personMedStatus } from "./people";

const passes = [
  { personId: "a", doseTime: "17:00", total: 2, recorded: 0 },
  { personId: "a", doseTime: "08:00", total: 3, recorded: 3 },
  { personId: "b", doseTime: "08:00", total: 2, recorded: 1 },
  { personId: "b", doseTime: "12:00", total: 1, recorded: 0 },
  { personId: "c", doseTime: "08:00", total: 1, recorded: 1 },
];

test("next open pass is due, with doses left", () => {
  assert.deepEqual(
    personMedStatus({ passes, personId: "a", nowMinutes: 12 * 60, windowAfterMinutes: 60 }),
    { tone: "due", text: "Next meds 5:00 PM · 2 doses" },
  );
});

test("a pass past the agency window is overdue, and counts the rest", () => {
  assert.deepEqual(
    personMedStatus({ passes, personId: "b", nowMinutes: 14 * 60, windowAfterMinutes: 60 }),
    { tone: "overdue", text: "Meds overdue · 8:00 AM + 1 more" },
  );
  // At 12:30 the noon pass is still inside a 60-minute window.
  assert.deepEqual(
    personMedStatus({ passes, personId: "b", nowMinutes: 12 * 60 + 30, windowAfterMinutes: 60 }),
    { tone: "overdue", text: "Meds overdue · 8:00 AM" },
  );
  // A wider agency window keeps 8:00 AM open at 9:30.
  assert.equal(
    personMedStatus({ passes, personId: "b", nowMinutes: 9 * 60 + 30, windowAfterMinutes: 120 })?.tone,
    "due",
  );
});

test("all passes recorded reads done; nothing scheduled reads nothing", () => {
  assert.deepEqual(
    personMedStatus({ passes, personId: "c", nowMinutes: 600, windowAfterMinutes: 60 }),
    { tone: "done", text: "Today’s meds recorded" },
  );
  assert.equal(
    personMedStatus({ passes, personId: "z", nowMinutes: 600, windowAfterMinutes: 60 }),
    null,
  );
});

test("age counts whole years and waits for the birthday", () => {
  assert.equal(ageOn("1990-12-02", "2026-12-01"), 35);
  assert.equal(ageOn("1990-12-01", "2026-12-01"), 36);
  assert.equal(ageOn("", "2026-12-01"), null);
  assert.equal(ageOn(null, "2026-12-01"), null);
});

test("count text", () => {
  assert.equal(individualsCountText(1), "1 Individual");
  assert.equal(individualsCountText(4), "4 Individuals");
});
