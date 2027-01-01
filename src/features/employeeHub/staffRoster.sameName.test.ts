import { test } from "node:test";
import assert from "node:assert/strict";
import { hubStaffLabel } from "./staffRoster";

const staff = [
  { userId: "1", fullName: "Same Staff", roleKey: "dsp", siteName: "North", email: "one@example.com" },
  { userId: "2", fullName: "Same Staff", roleKey: "nurse", siteName: "North", email: "two@example.com", deactivated: true },
  { userId: "3", fullName: "Other Staff", roleKey: "dsp", siteName: "North", email: "three@example.com" },
];

test("Employee Hub lists tell staff with one name apart", () => {
  const labels = staff.map((s) => hubStaffLabel(s, staff));
  assert.notEqual(labels[0], labels[1].replace(" (deactivated)", ""));
  assert.match(labels[0], /^Same Staff · /);
  assert.match(labels[1], /^Same Staff · Nurse.* \(deactivated\)$/);
  assert.equal(labels[2], "Other Staff");
  assert.equal(hubStaffLabel(staff[0]), "Same Staff", "a row that is not picked from keeps the plain name");
});
