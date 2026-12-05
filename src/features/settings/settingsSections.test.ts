import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPermissions, type RoleKey } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import { settingsSections } from "./settingsSections";

const session = (roleKey: RoleKey, siteId: string | null = null) =>
  ({ roleKey, role: roleKey === "administrator" ? "administrator" : "dsp", siteId, permissions: defaultPermissions(roleKey) }) as unknown as SessionUser;
const ids = (s: SessionUser) => settingsSections(s).map((x) => x.id);

test("an administrator sees every agency section, then home and personal", () => {
  assert.deepEqual(ids(session("administrator")), ["organization", "access", "compliance", "rules", "hr", "offboarding", "signatures", "homes", "personal"]);
});

test("a DSP is not shown agency controls they cannot use", () => {
  assert.deepEqual(ids(session("dsp")), ["organization", "compliance", "signatures", "personal"]);
});

test("each section says whose setting it is", () => {
  const scope = Object.fromEntries(settingsSections(session("administrator")).map((s) => [s.id, s.scope]));
  assert.equal(scope.rules, "Whole agency");
  assert.equal(scope.homes, "One home");
  assert.equal(scope.personal, "Only you");
});

test("offboarding is limited to permitted Admin and HR roles", () => {
  const hr = session("hr");
  assert.ok(ids(hr).includes("offboarding"));
  assert.ok(!ids({
    ...hr,
    permissions: { ...hr.permissions, "members.manage_employment": false },
  }).includes("offboarding"));
  assert.ok(!ids(session("program_manager")).includes("offboarding"));
});
