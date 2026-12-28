/**
 * D71: reading the phone's location at the punch moment. Stubbed position
 * readers only — no device, no network.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  capturePunchFix,
  missingLocationNote,
  preparePunchLocation,
  type PositionReader,
} from "./punchLocationCapture";
import type { ClockLocationRequirement } from "./geofence";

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

  test("a position that is not a place on the map, or that the phone marks invalid, is no position", async () => {
    for (const [lat, lng, acc] of [[91, 0, 5], [0, -181, 5], [NaN, 0, 5], [0, Infinity, 5], [38.6, -90.2, -1]]) {
      assert.deepEqual(await capturePunchFix(at(lat, lng, acc)), { status: "unavailable" }, `${lat}, ${lng}, ${acc}`);
    }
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

  test("a permission question nobody answers stops waiting, so the punch can go ahead", async () => {
    const unanswered: PositionReader = () => new Promise(() => {});
    assert.deepEqual(await capturePunchFix(unanswered, 20), { status: "unavailable" });
  });
});

describe("preparePunchLocation", () => {
  const counting = () => {
    const c = { asked: 0 };
    const read: PositionReader = async () => (c.asked++, { coords: { latitude: 0, longitude: 0, accuracy: 1 } });
    return { c, read };
  };

  test("no check wired, or no pin at the person's houses: location is never asked for", async () => {
    for (const requirement of [undefined, notRequired]) {
      const { c, read } = counting();
      assert.deepEqual(await preparePunchLocation({ requirement, read }), { location: undefined, status: null });
      assert.equal(c.asked, 0, "only at the punch moment, and only when it matters");
    }
  });

  test("locked: a good fix goes with the punch", async () => {
    const r = await preparePunchLocation({ requirement: required, read: at(38.6, -90.2, 10) });
    assert.deepEqual(r, { location: { fix: { lat: 38.6, lng: -90.2, accuracyM: 10 }, houses: [] }, status: "ok" });
  });

  test("location denied or unavailable: the punch goes ahead without one", async () => {
    const denied = await preparePunchLocation({ requirement: required, read: failing({ code: 1 }) });
    assert.deepEqual(denied, { location: { fix: null, houses: [] }, status: "denied" });
    const lost = await preparePunchLocation({ requirement: required, read: failing({ code: 2 }) });
    assert.deepEqual(lost, { location: { fix: null, houses: [] }, status: "unavailable" });
  });

  test("a rough fix never leaves the phone: it counts as no location", async () => {
    const poor = await preparePunchLocation({ requirement: required, read: at(1, 2, 800) });
    assert.deepEqual(poor, { location: { fix: null, houses: [] }, status: "poor" });
    const edge = await preparePunchLocation({ requirement: required, read: at(1, 2, 500) });
    assert.equal(edge.location?.fix?.accuracyM, 500, "500 m is still usable");
  });

  test("the check itself failed: try for a fix, never block; the database decides", async () => {
    const broken = async () => {
      throw new Error("offline");
    };
    const r = await preparePunchLocation({ requirement: broken, read: failing({ code: 1 }) });
    assert.deepEqual(r, { location: { fix: null, houses: [] }, status: "denied" });
  });
});

describe("missingLocationNote", () => {
  const flagged = { exceptionFlags: ["no_location"] };
  test("says the punch is saved, what the manager sees, and how to share next time", () => {
    const denied = missingLocationNote("in", "denied", flagged) ?? "";
    assert.match(denied, /^You are clocked in\./);
    assert.match(denied, /manager/);
    assert.match(denied, /turn on location for ComplyRer/i);
    const out = missingLocationNote("out", "unavailable", flagged) ?? "";
    assert.match(out, /^You are clocked out\./);
    assert.match(out, /could not find where you are/);
    assert.equal(missingLocationNote("out", "poor", flagged), out);
  });
  test("nothing to say when the saved punch was not flagged", () => {
    assert.equal(missingLocationNote("in", "denied", { exceptionFlags: [] }), null);
    assert.equal(missingLocationNote("in", "denied", {}), null, "database not updated yet");
    assert.equal(missingLocationNote("in", "ok", { exceptionFlags: ["mock_location"] }), null);
  });
});
