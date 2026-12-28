/** T652: every notification type lands in one named group of the type filter. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTIFICATION_TYPES, notificationCategory, notificationCategoryCounts } from "./notify";

test("known types are grouped; only applicant and recognition-style types read as Other", () => {
  assert.equal(notificationCategory("hr.open_shift_posted"), "schedule");
  assert.equal(notificationCategory("appointment.reminder"), "appointments");
  assert.equal(notificationCategory("med.low_stock"), "medications");
  assert.equal(notificationCategory("something.new"), "other");
  const other = [...new Set(NOTIFICATION_TYPES.filter((type) => notificationCategory(type) === "other").map((type) => type.split(".")[0]))];
  assert.deepEqual(other.sort(), ["accountability", "candidate", "cover_sheet", "password_reset", "rating", "recognition"]);
});

test("counts list only the groups present, in a fixed order, and add up", () => {
  const rows = ["med.low_stock", "hr.shift_reminder", "hr.shift_scheduled", "something.new"].map((type) => ({ type }));
  const counts = notificationCategoryCounts(rows);
  assert.deepEqual(counts.map((row) => [row.id, row.count]), [["schedule", 2], ["medications", 1], ["other", 1]]);
  assert.equal(counts.reduce((sum, row) => sum + row.count, 0), rows.length);
});
