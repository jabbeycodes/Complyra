import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_KEYS, defaultPermissions } from "../../data/permissions";
import { PERMISSION_GROUPS, permissionChanges, searchPermissionGroups } from "./permissionGroups";

test("every permission appears in exactly one group", () => {
  const grouped = PERMISSION_GROUPS.flatMap((g) => [...g.keys]);
  assert.deepEqual([...grouped].sort(), [...PERMISSION_KEYS].sort());
});

test("search matches the plain label and drops empty groups", () => {
  const found = searchPermissionGroups("time-off");
  assert.deepEqual(found.flatMap((g) => [...g.keys]), ["hub.approve_time_off"]);
  assert.equal(searchPermissionGroups("").length, PERMISSION_GROUPS.length);
  assert.deepEqual(searchPermissionGroups("zzzz"), []);
});

test("changes list what is being added and removed", () => {
  const before = defaultPermissions("dsp");
  const after = { ...before, "audit.read": true, "health.record": false };
  assert.deepEqual(permissionChanges(before, after), { added: ["audit.read"], removed: ["health.record"] });
});
