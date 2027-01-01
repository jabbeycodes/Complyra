import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEMO_READ_ONLY_MESSAGE as APP_MESSAGE } from "../../../src/data/demoReadOnly.ts";
import { DEMO_READ_ONLY_MESSAGE, demoWritesLocked } from "./demo-lock.ts";

const caller = (data: unknown, error: { code: string } | null = null) => ({
  rpc: async (name: string) => (assert.equal(name, "demo_writes_locked"), { data, error }),
});

test("a demo caller is held, everyone else is not", async () => {
  assert.equal(await demoWritesLocked(caller(true)), true);
  assert.equal(await demoWritesLocked(caller(false)), false);
});

test("no clear answer holds the caller, except before the migration is applied", async () => {
  assert.equal(await demoWritesLocked(caller(null)), true);
  assert.equal(await demoWritesLocked(caller(null, { code: "57014" })), true);
  assert.equal(await demoWritesLocked(caller(null, { code: "PGRST202" })), false);
});

test("the app and the functions say the same thing", () => {
  assert.equal(DEMO_READ_ONLY_MESSAGE, APP_MESSAGE);
});

// Each of these writes with the service key for a signed-in caller, which no
// database rule about the caller can stop. verify-demo-read-only.ts calls them.
for (const path of [
  "invite-member/index.ts", "apply-signature/index.ts", "notify-event/index.ts", "extract-pcsp/index.ts",
  "draft-shift-note/handler.ts", "schedule-hm-checklists/index.ts", "select-weekly-winners/index.ts",
  "delegation-ack-sweep/index.ts", "sweep-operating-reminders/index.ts",
]) {
  test(`${path} checks for the demo`, () => {
    assert.match(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), /await demoWritesLocked\(/);
  });
}
