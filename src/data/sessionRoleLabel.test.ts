/** F-720-2: one sign-in read "Agency administrator" in the menu and "House Manager" in its profile. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROLE_TEMPLATE_BY_KEY } from "./permissions";
import { AGENCY_ID, createEvergreenSeed } from "./seed";
import { sessionRoleLabel } from "./status";

test("a person's role is named by the role they hold, whatever their job title says", () => {
  assert.equal(
    sessionRoleLabel({ roleKey: "administrator", jobTitle: "House Manager", platformAdmin: false }),
    ROLE_TEMPLATE_BY_KEY.administrator.name,
  );
  assert.equal(sessionRoleLabel({ roleKey: "administrator", jobTitle: "x", platformAdmin: true }), "Platform operator");
});

test("the demo's administrators are titled as administrators", () => {
  const db = createEvergreenSeed();
  const titles = db.memberships
    .filter((row) => row.agencyId === AGENCY_ID && row.roleKey === "administrator")
    .map((row) => db.profiles.find((profile) => profile.id === row.userId)?.jobTitle);
  assert.ok(titles.length >= 2);
  for (const title of titles) assert.equal(title, ROLE_TEMPLATE_BY_KEY.administrator.name);
});
