import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPermissions, type RoleKey } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import { settingsSections } from "./settingsSections";

const session = (roleKey: RoleKey, siteId: string | null = null) =>
  ({ roleKey, role: roleKey === "administrator" ? "administrator" : "dsp", siteId, permissions: defaultPermissions(roleKey) }) as unknown as SessionUser;
const ids = (s: SessionUser) => settingsSections(s).map((x) => x.id);

test("an administrator sees every agency section, then home and personal", () => {
  assert.deepEqual(ids(session("administrator")), ["organization", "session", "access", "compliance", "rules", "hr", "signatures", "homes", "personal"]);
});

test("a DSP can see session policy alongside their available agency sections", () => {
  assert.deepEqual(ids(session("dsp")), ["organization", "session", "compliance", "signatures", "personal"]);
});

test("each section says whose setting it is", () => {
  const scope = Object.fromEntries(settingsSections(session("administrator")).map((s) => [s.id, s.scope]));
  assert.equal(scope.rules, "Whole agency");
  assert.equal(scope.homes, "Per site");
  assert.equal(scope.personal, "Only you");
});

test("T661: on a phone the person's own account comes first", () => {
  const phone = settingsSections(session("administrator"), { phone: true }).map((x) => x.id);
  assert.equal(phone[0], "personal");
  assert.deepEqual([...phone].sort(), [...ids(session("administrator"))].sort(), "the same sections, none lost");
});
