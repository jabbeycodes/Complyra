/**
 * Partner finding (payroll journey 2026-12-21): a session that ended on its
 * own dropped to sign-in with no word of why. The note is shown once.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { SESSION_ENDED_NOTICE, clearSessionEnded, markSessionEnded, takeSessionEnded } from "./sessionEndedNotice";

describe("session-ended notice", () => {
  const store = new Map<string, string>();
  before(() => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  after(() => {
    delete (globalThis as Record<string, unknown>).sessionStorage;
  });

  test("is read once after a session ends on its own", () => {
    assert.equal(takeSessionEnded(), false, "nothing to say on a fresh visit");
    markSessionEnded();
    assert.equal(takeSessionEnded(), true);
    assert.equal(takeSessionEnded(), false, "shown once");
  });

  test("a deliberate sign-out clears it", () => {
    markSessionEnded();
    clearSessionEnded();
    assert.equal(takeSessionEnded(), false);
  });

  test("says what happened in plain words", () => {
    assert.match(SESSION_ENDED_NOTICE, /^You were signed out because your session ended\. Sign in again to carry on\./);
  });
});
