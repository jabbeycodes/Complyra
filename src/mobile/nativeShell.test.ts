import { test } from "node:test";
import assert from "node:assert/strict";
import { expireStaleSession, LAST_ACTIVITY_KEY, onHardwareBack } from "./nativeShell";
import { INACTIVITY_TIMEOUT_MS } from "../security/inactivity";

function storage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  } as Storage;
}
const NOW = 1_800_000_000_000;
const TOKEN = "sb-abc-auth-token";

test("reopening the app after the idle limit drops the saved sign-in", () => {
  const s = storage({ [TOKEN]: "t", theme: "x", [LAST_ACTIVITY_KEY]: String(NOW - INACTIVITY_TIMEOUT_MS) });
  expireStaleSession(s, NOW);
  assert.equal(s.getItem(TOKEN), null);
  assert.equal(s.getItem(LAST_ACTIVITY_KEY), null);
  assert.equal(s.getItem("theme"), "x");
});

test("reopening the app within the idle limit stays signed in", () => {
  const s = storage({ [TOKEN]: "t", [LAST_ACTIVITY_KEY]: String(NOW - 60_000) });
  expireStaleSession(s, NOW);
  assert.equal(s.getItem(TOKEN), "t");
});

test("a saved sign-in with no readable or a future activity time is dropped", () => {
  for (const at of [undefined, "nonsense", String(NOW + 3_600_000)]) {
    const s = storage({ [TOKEN]: "t", ...(at ? { [LAST_ACTIVITY_KEY]: at } : {}) });
    expireStaleSession(s, NOW);
    assert.equal(s.getItem(TOKEN), null);
  }
});

test("Back closes an open dialog, then goes back, then leaves the app", () => {
  const run = (dialogOpen: boolean, canGoBack: boolean) => {
    const did: string[] = [];
    onHardwareBack({ dialogOpen, canGoBack }, {
      closeDialog: () => did.push("close"), back: () => did.push("back"), leave: () => did.push("leave"),
    });
    return did.join();
  };
  assert.equal(run(true, true), "close");
  assert.equal(run(false, true), "back");
  assert.equal(run(false, false), "leave");
});
