import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPermissions, type RoleKey } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import { settingsSections } from "./settingsSections";

const session = (roleKey: RoleKey, siteId: string | null = null, storedRole: string = roleKey) =>
  ({ roleKey: storedRole, role: roleKey === "administrator" ? "administrator" : "dsp", siteId, permissions: defaultPermissions(roleKey) }) as unknown as SessionUser;
const ids = (s: SessionUser) => settingsSections(s).map((x) => x.id);

test("an administrator sees every agency section, then home and personal", () => {
  assert.deepEqual(ids(session("administrator")), ["organization", "session", "access", "compliance", "rules", "hr", "signatures", "homes", "personal"]);
});

test("T814: a DSP sees only their own account, on a desktop and on a phone", () => {
  assert.deepEqual(ids(session("dsp")), ["personal"]);
  assert.deepEqual(settingsSections(session("dsp"), { phone: true }).map((x) => x.id), ["personal"]);
});

test("T814: a role this page does not know gets no agency section", () => {
  assert.deepEqual(ids(session("dsp", null, "somebody_new")), ["personal"]);
});

test("T814: a DSP granted one power sees that section and no other agency section", () => {
  const granted = session("dsp");
  granted.permissions = { ...granted.permissions, "timeclock.manage_remote_punch": true };
  assert.deepEqual(ids(granted), ["homes", "personal"]);
});

test("the settings matrix: which sections each role's default access opens", () => {
  const readOnly = ["organization", "session", "compliance", "signatures"];
  const matrix: Partial<Record<RoleKey, string[]>> = {
    house_manager: [...readOnly, "homes", "personal"],
    program_manager: ["organization", "session", "compliance", "hr", "signatures", "homes", "personal"],
    nurse: [...readOnly, "personal"],
    hr: ["organization", "session", "access", "compliance", "hr", "signatures", "homes", "personal"],
    auditor: [...readOnly, "personal"],
  };
  for (const [role, sections] of Object.entries(matrix)) assert.deepEqual(ids(session(role as RoleKey)), sections, role);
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
