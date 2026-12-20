/**
 * D71: reading the phone's location at the punch moment. Stubbed position
 * readers only — no device, no network.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  LOCATION_DENIED_MESSAGE,
  capturePunchFix,
  preparePunchLocation,
  type PositionReader,
} from "./punchLocationCapture";
import { GEOFENCE_NO_FIX_MESSAGE, type ClockLocationRequirement } from "./geofence";

const at = (lat: number, lng: number, accuracy: number): PositionReader => async () => ({
  coords: { latitude: lat, longitude: lng, accuracy },
});
const failing = (err: unknown): PositionReader => async () => {
  throw err;
};
const required: () => Promise<ClockLocationRequirement> = async () => ({ required: true, houses: [] });
const notRequired: () => Promise<ClockLocationRequirement> = async () => ({ required: false, houses: [] });

describe("capturePunchFix", () => {
  test("a good fix", async () => {
    assert.deepEqual(await capturePunchFix(at(38.6, -90.2, 12)), {
      status: "ok",
      fix: { lat: 38.6, lng: -90.2, accuracyM: 12 },
    });
  });

  test("accuracy worse than 500 m is a poor fix (counts as no fix)", async () => {
    assert.equal((await capturePunchFix(at(38.6, -90.2, 900))).status, "poor");
  });

  test("permission denied — browser code 1 or the native plugin's words", async () => {
    assert.equal((await capturePunchFix(failing({ code: 1, message: "User denied Geolocation" }))).status, "denied");
    assert.equal((await capturePunchFix(failing(new Error("Location permission request was denied.")))).status, "denied");
  });

  test("timeout / services off / no hardware", async () => {
    assert.equal((await capturePunchFix(failing({ code: 3, message: "Timeout expired" }))).status, "unavailable");
    assert.equal((await capturePunchFix(failing(new Error("Location services are not enabled")))).status, "unavailable");
  });

  test("a reported mock location is carried through", async () => {
    const mocked: PositionReader = async () =>
      ({ coords: { latitude: 1, longitude: 2, accuracy: 5, isMock: true } }) as never;
    const r = await capturePunchFix(mocked);
    assert.equal(r.status === "ok" && r.fix.mock, true);
  });
});

describe("preparePunchLocation", () => {
  test("no check wired (older callers): no location, nothing asked", async () => {
    let asked = 0;
    const r = await preparePunchLocation({ kind: "in", read: async () => (asked++, { coords: { latitude: 0, longitude: 0, accuracy: 1 } }) });
    assert.deepEqual(r, { ok: true, location: undefined });
    assert.equal(asked, 0);
  });

  test("no pin at the person's houses: location is never asked for", async () => {
    let asked = 0;
    const r = await preparePunchLocation({
      kind: "in",
      requirement: notRequired,
      read: async () => (asked++, { coords: { latitude: 0, longitude: 0, accuracy: 1 } }),
    });
    assert.deepEqual(r, { ok: true, location: undefined });
    assert.equal(asked, 0, "only at the punch moment, and only when it decides the punch");
  });

  test("locked: a good fix goes with the punch", async () => {
    const r = await preparePunchLocation({ kind: "in", requirement: required, read: at(38.6, -90.2, 10) });
    assert.ok(r.ok);
    assert.deepEqual(r.ok && r.location?.fix, { lat: 38.6, lng: -90.2, accuracyM: 10 });
  });

  test("locked clock-in with location off or no fix: stopped with plain words", async () => {
    const denied = await preparePunchLocation({ kind: "in", requirement: required, read: failing({ code: 1 }) });
    assert.deepEqual(denied, { ok: false, message: LOCATION_DENIED_MESSAGE });
    const poor = await preparePunchLocation({ kind: "in", requirement: required, read: at(1, 2, 800) });
    assert.deepEqual(poor, { ok: false, message: GEOFENCE_NO_FIX_MESSAGE });
    assert.match(LOCATION_DENIED_MESSAGE, /kiosk/);
    assert.match(LOCATION_DENIED_MESSAGE, /missed-punch report/);
  });

  test("locked clock-out with no fix still goes ahead (the database flags it)", async () => {
    const r = await preparePunchLocation({ kind: "out", requirement: required, read: failing({ code: 2 }) });
    assert.deepEqual(r, { ok: true, location: { fix: null, houses: [] } });
  });

  test("the check itself failed: try for a fix, never block — the database decides", async () => {
    const broken = async () => {
      throw new Error("offline");
    };
    const r = await preparePunchLocation({ kind: "in", requirement: broken, read: failing({ code: 1 }) });
    assert.deepEqual(r, { ok: true, location: { fix: null, houses: [] } });
  });
});
