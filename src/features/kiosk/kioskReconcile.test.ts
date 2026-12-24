/**
 * kioskReconcile.test.ts — A2: matching a queued punch to its server copy and
 * laying unconfirmed queued punches over the server state.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isConfirmedOnServer, overlayPending, statusFromServer } from "./kioskReconcile";
import type { QueuedPunch } from "./kioskQueue";
import type { KioskPunchKind } from "./kioskClient";

function queued(id: string, kind: KioskPunchKind, punchedAt: string, staffId = "staff-1"): QueuedPunch {
  return {
    id,
    token: "tok",
    clientTimestamp: punchedAt,
    attempts: 0,
    input: { staffId, pass: "pass", siteId: "site-1", kind, punchedAt, offline: true },
  };
}

const NOT_IN = {
  clockedIn: false,
  sinceIso: null,
  scheduledShiftLabel: null,
  onBreak: false,
  breakSinceIso: null,
};

describe("isConfirmedOnServer", () => {
  test("same kind at the same instant is confirmed, whatever the ISO spelling", () => {
    const record = queued("q1", "in", "2026-12-13T14:05:06.789Z");
    assert.equal(
      isConfirmedOnServer(record, { punches: [{ kind: "in", punchedAt: "2026-12-13T14:05:06.789+00:00" }] }),
      true,
    );
  });

  test("a different kind or a different instant is not", () => {
    const record = queued("q1", "in", "2026-12-13T14:05:06.789Z");
    assert.equal(
      isConfirmedOnServer(record, { punches: [{ kind: "out", punchedAt: "2026-12-13T14:05:06.789Z" }] }),
      false,
    );
    assert.equal(
      isConfirmedOnServer(record, { punches: [{ kind: "in", punchedAt: "2026-12-13T14:05:07.789Z" }] }),
      false,
    );
    assert.equal(isConfirmedOnServer(record, { punches: [] }), false);
  });
});

describe("overlayPending", () => {
  test("a server-confirmed clock-in stands when nothing is queued", () => {
    const base = statusFromServer(
      { clockedIn: true, sinceIso: "2026-12-13T13:00:00.000Z", onBreak: false, breakSinceIso: null, punches: [] },
      "Day 7a–3p",
    );
    assert.deepEqual(overlayPending(base, [], "staff-1"), base);
  });

  test("an unsent clock-in counts until it syncs; an unsent clock-out closes it", () => {
    const inOnly = overlayPending(NOT_IN, [queued("q1", "in", "2026-12-13T13:00:00.000Z")], "staff-1");
    assert.equal(inOnly.clockedIn, true);
    assert.equal(inOnly.sinceIso, "2026-12-13T13:00:00.000Z");
    const closed = overlayPending(
      NOT_IN,
      [queued("q2", "out", "2026-12-13T21:00:00.000Z"), queued("q1", "in", "2026-12-13T13:00:00.000Z")],
      "staff-1",
    );
    assert.equal(closed.clockedIn, false, "applied oldest first, whatever the list order");
  });

  test("another person's queued punches never change this person's state", () => {
    const next = overlayPending(NOT_IN, [queued("q1", "in", "2026-12-13T13:00:00.000Z", "staff-2")], "staff-1");
    assert.equal(next.clockedIn, false);
  });
});
