import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_KEYS, defaultPermissions } from "../../data/permissions";
import { PERMISSION_GROUPS, RETIRED_PERMISSION_KEYS, permissionChanges, searchPermissionGroups } from "./permissionGroups";

test("every live permission appears in exactly one group; retired keys in none", () => {
  const grouped = PERMISSION_GROUPS.flatMap((g) => [...g.keys]);
  const live = PERMISSION_KEYS.filter((k) => !RETIRED_PERMISSION_KEYS.includes(k));
  assert.deepEqual([...grouped].sort(), [...live].sort());
  for (const key of RETIRED_PERMISSION_KEYS) assert.ok(PERMISSION_KEYS.includes(key), `${key} stays in the catalog`);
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
