/**
 * T827 / T242: the Staff page's Open requirements column.
 *
 * Run: node --import tsx --test src/data/openRequirements.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openRequirementCounts } from "./openRequirements";
import { requirementsVisibleTo } from "./dashboard";
import { ROLE_TEMPLATE_BY_KEY } from "./permissions";
import { demoContext } from "../testSupport/reportRuns";

test("T827: HR has no Open requirements count, and no care-record permission was added to give it one", async () => {
  const { session, workspace } = await demoContext("hr");
  assert.equal(ROLE_TEMPLATE_BY_KEY.hr.permissions["individuals.view"], false);
  assert.equal(openRequirementCounts(session, workspace.requirements), null);
});

test("T827: the column follows the permission, not the role name", async () => {
  const { session } = await demoContext("hr");
  const granted = { ...session, permissions: { ...session.permissions, "individuals.view": true } };
  const counts = openRequirementCounts(granted, [
    { owner: "Test Person", status: "Overdue" },
    { owner: "Test Person", status: "Compliant" },
    { owner: "Someone Else", status: "Due soon" },
  ]);
  assert.equal(counts?.("Test Person"), 1);
  assert.equal(counts?.("Nobody"), 0);
});

for (const roleKey of ["administrator", "house_manager", "program_manager", "dsp"]) {
  test(`T827: ${roleKey} counts equal the open rows each person owns`, async () => {
    const { session, workspace } = await demoContext(roleKey);
    const visible = requirementsVisibleTo(session, workspace.requirements);
    const counts = openRequirementCounts(session, visible);
    assert.ok(counts);
    const open = visible.filter((row) => row.status !== "Compliant");
    const owners = [...new Set(visible.map((row) => row.owner))];
    for (const owner of owners) assert.equal(counts(owner), open.filter((row) => row.owner === owner).length, owner);
    assert.equal(owners.reduce((sum, owner) => sum + counts(owner), 0), open.length);
    if (roleKey === "dsp") assert.ok(owners.every((owner) => owner === session.fullName), "a DSP counts only their own");
  });
}
