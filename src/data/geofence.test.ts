/**
 * D71 GPS clock-in — the geofence rules (TS statement), their parity with
 * the database half (20261224200000_d71_gps_clock_lock.sql), the local store
 * mirror, and the local API's pin admin. Generic fixtures, fake ids.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/geofence.test.ts
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_GEOFENCE_RADIUS_M,
  NO_FIX_ACCURACY_M,
  describeDistance,
  evaluatePunchGeofence,
  geofenceOutsideMessage,
  hasUsableFix,
  haversineMeters,
  locationRequiredFor,
  punchLocationWords,
  validateHousePin,
  type GeofenceHouse,
} from "./geofence";
import {
  SupabaseHrStore,
  createHrStore,
  isMissingLocationColumn,
  punchLocationColumns,
  throwPunchRefusal,
} from "./hrStore";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore, type ComplyraApi } from "./localApi";
import { plainReads } from "./plainReads";
import { describeTimeException } from "./timeExceptions";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const SQL = readFileSync(
  new URL("../../supabase/migrations/20261224200000_d71_gps_clock_lock.sql", import.meta.url),
  "utf8",
);

// A house pin; 0.001° of latitude ≈ 111.2 m.
const LAT = 38.627;
const LNG = -90.1994;
const house = (over: Partial<GeofenceHouse> = {}): GeofenceHouse => ({
  siteId: "house-a",
  name: "Maple House",
  latitude: LAT,
  longitude: LNG,
  radiusM: 150,
  gpsRequired: true,
  ...over,
});
const north = (meters: number) => LAT + meters / 111_195;

describe("distance", () => {
  test("haversine matches known distances", () => {
    assert.equal(Math.round(haversineMeters(LAT, LNG, LAT, LNG)), 0);
    assert.ok(Math.abs(haversineMeters(LAT, LNG, north(1000), LNG) - 1000) < 1);
    // St. Louis → Kansas City is about 383 km as the crow flies.
    const km = haversineMeters(38.627, -90.1994, 39.0997, -94.5786) / 1000;
    assert.ok(km > 375 && km < 390, `${km}`);
  });

  test("plain US words: feet under 1,000 ft, tenths of a mile under 10, whole miles beyond", () => {
    assert.equal(describeDistance(10), "50 feet");
    assert.equal(describeDistance(274), "900 feet");
    assert.equal(describeDistance(305), "0.2 miles");
    assert.equal(describeDistance(645), "0.4 miles");
    assert.equal(describeDistance(1609.344), "1 mile");
    assert.equal(describeDistance(2253), "1.4 miles");
    assert.equal(describeDistance(19312), "12 miles");
    assert.equal(describeDistance(null), "an unknown distance");
  });

  test("the refusal names the house and the distance", () => {
    assert.equal(
      geofenceOutsideMessage(645, "Maple House"),
      "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.",
    );
    assert.equal(geofenceOutsideMessage(645, "  "), "You look about 0.4 miles from the house. Clock in when you arrive at the house.");
  });
});

describe("evaluatePunchGeofence", () => {
  test("no locked house: today's behaviour", () => {
    for (const houses of [[], [house({ latitude: null, longitude: null })], [house({ gpsRequired: false })]]) {
      const d = evaluatePunchGeofence({ kind: "in", fix: null, houses });
      assert.equal(d.outcome, "accept");
      assert.deepEqual(d.outcome === "accept" && d.flags, []);
    }
  });

  test("inside the radius: accepted with the distance", () => {
    const d = evaluatePunchGeofence({ kind: "in", fix: { lat: north(60), lng: LNG, accuracyM: 15 }, houses: [house()] });
    assert.equal(d.outcome, "accept");
    assert.equal(d.distanceM, 60);
    assert.equal(d.geofenceSiteId, "house-a");
  });

  test("outside: clock-in refused in plain words", () => {
    const d = evaluatePunchGeofence({ kind: "in", fix: { lat: north(645), lng: LNG, accuracyM: 15 }, houses: [house()] });
    assert.equal(d.outcome, "refuse");
    assert.equal(d.outcome === "refuse" && d.message, "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.");
  });

  test("accuracy allowance, capped at the radius", () => {
    // 250 m out with 120 m accuracy: 150 + 120 = 270 → inside.
    assert.equal(evaluatePunchGeofence({ kind: "in", fix: { lat: north(250), lng: LNG, accuracyM: 120 }, houses: [house()] }).outcome, "accept");
    // 320 m out with 400 m accuracy: allowance capped at 150 → 300 → refused.
    assert.equal(evaluatePunchGeofence({ kind: "in", fix: { lat: north(320), lng: LNG, accuracyM: 400 }, houses: [house()] }).outcome, "refuse");
  });

  test("no fix or accuracy worse than 500 m: the clock-in is kept and flagged, never refused", () => {
    for (const kind of ["in", "transfer"] as const) {
      for (const fix of [null, { lat: north(9000), lng: LNG, accuracyM: NO_FIX_ACCURACY_M + 1 }]) {
        const d = evaluatePunchGeofence({ kind, fix, houses: [house()] });
        assert.equal(d.outcome, "accept");
        assert.deepEqual(d.outcome === "accept" && d.flags, ["no_location"]);
        assert.equal(d.distanceM, null);
        assert.equal(d.geofenceSiteId, "house-a");
      }
    }
  });

  test("clock-out is softer: kept and flagged", () => {
    const away = evaluatePunchGeofence({ kind: "out", fix: { lat: north(3000), lng: LNG, accuracyM: 10 }, houses: [house()] });
    assert.equal(away.outcome, "accept");
    assert.deepEqual(away.outcome === "accept" && away.flags, ["outside_geofence"]);
    const blind = evaluatePunchGeofence({ kind: "out", fix: null, houses: [house()] });
    assert.deepEqual(blind.outcome === "accept" && blind.flags, ["no_location"]);
    assert.equal(blind.distanceM, null);
  });

  test("a mock location is flagged, never blocked", () => {
    const d = evaluatePunchGeofence({ kind: "in", fix: { lat: LAT, lng: LNG, accuracyM: 5, mock: true }, houses: [house()] });
    assert.equal(d.outcome, "accept");
    assert.deepEqual(d.outcome === "accept" && d.flags, ["mock_location"]);
  });

  test("a transfer follows clock-in rules for its destination", () => {
    assert.equal(evaluatePunchGeofence({ kind: "transfer", fix: { lat: north(3000), lng: LNG, accuracyM: 10 }, houses: [house()] }).outcome, "refuse");
  });

  test("several houses: the nearest inside wins; an unpinned house of theirs keeps today's behaviour", () => {
    const b = house({ siteId: "house-b", name: "Oak House", latitude: north(5000) });
    const atB = evaluatePunchGeofence({ kind: "in", fix: { lat: north(5000), lng: LNG, accuracyM: 10 }, houses: [house(), b] });
    assert.equal(atB.geofenceSiteId, "house-b");
    const unpinned = house({ siteId: "house-c", name: "Elm House", latitude: null, longitude: null });
    assert.equal(evaluatePunchGeofence({ kind: "in", fix: null, houses: [house(), unpinned] }).outcome, "accept");
    assert.equal(locationRequiredFor([house(), unpinned]), false);
    assert.equal(locationRequiredFor([house(), b]), true);
    assert.equal(locationRequiredFor([]), false);
  });

  test("a house that is not locked: a location sent anyway decides nothing and leaves nothing", () => {
    const unpinned = house({ siteId: "house-c", name: "Elm House", latitude: null, longitude: null });
    const nothing = { outcome: "accept", flags: [], distanceM: null, geofenceSiteId: null };
    for (const houses of [[], [unpinned], [house({ gpsRequired: false })], [house(), unpinned]]) {
      for (const kind of ["in", "out", "transfer"] as const) {
        for (const lat of [LAT, north(9000)]) {
          assert.deepEqual(evaluatePunchGeofence({ kind, fix: { lat, lng: LNG, accuracyM: 5, mock: true }, houses }), nothing);
        }
        assert.deepEqual(evaluatePunchGeofence({ kind, fix: null, houses }), nothing);
      }
    }
  });

  test("a malformed fix is no fix: kept and flagged, never refused", () => {
    for (const [lat, lng, accuracyM] of [[91, LNG, 5], [LAT, -181, 5], [NaN, LNG, 5], [LAT, Infinity, 5], [LAT, LNG, -1], [LAT, LNG, NaN]]) {
      assert.equal(hasUsableFix({ lat, lng, accuracyM }), false);
      assert.deepEqual(evaluatePunchGeofence({ kind: "in", fix: { lat, lng, accuracyM }, houses: [house()] }), {
        outcome: "accept",
        flags: ["no_location"],
        distanceM: null,
        geofenceSiteId: "house-a",
      });
    }
    assert.equal(hasUsableFix({ lat: LAT, lng: LNG, accuracyM: NO_FIX_ACCURACY_M }), true);
  });

  test("pin validation matches set_site_gps_pin", () => {
    assert.throws(() => validateHousePin({ latitude: 1, longitude: null, radiusM: 150 }), /both numbers/);
    assert.throws(() => validateHousePin({ latitude: 91, longitude: 0, radiusM: 150 }), /not a place on the map/);
    assert.throws(() => validateHousePin({ latitude: 1, longitude: 1, radiusM: 20 }), /between 50 and 1000/);
    assert.doesNotThrow(() => validateHousePin({ latitude: null, longitude: null, radiusM: 150 }));
  });
});

describe("where a punch was taken, in a manager's words", () => {
  const p = (over: object) => ({ exceptionFlags: [] as string[], distanceM: null, ...over });
  test("distance and house, never bare coordinates", () => {
    assert.equal(punchLocationWords(p({ distanceM: 60 }), "Maple House"), "About 200 feet from Maple House");
    assert.equal(punchLocationWords(p({ distanceM: 645, exceptionFlags: ["outside_geofence"] }), "Maple House"), "About 0.4 miles from Maple House");
    assert.equal(punchLocationWords(p({ distanceM: 60 }), null), "About 200 feet from the house");
  });
  test("no location, a simulated location, and punches that never had one", () => {
    assert.equal(punchLocationWords(p({ exceptionFlags: ["no_location"] }), "Maple House"), "No location shared");
    assert.equal(punchLocationWords(p({ distanceM: 0, exceptionFlags: ["mock_location"] }), "Maple House"), "About 50 feet from Maple House (simulated location)");
    assert.equal(punchLocationWords(p({}), "Maple House"), null);
    assert.equal(punchLocationWords({}, null), null);
  });
});

describe("the database half says the same thing", () => {
  test("wording, thresholds and defaults", () => {
    assert.ok(SQL.includes("You look about %s from %s. Clock in when you arrive at the house."));
    assert.ok(!SQL.includes("geofence_no_fix_message"), "the database never refuses for a missing location");
    assert.ok(SQL.includes("v_accuracy between 0 and 500"), "500 m no-fix threshold");
    assert.ok(SQL.includes("v_lat between -90 and 90") && SQL.includes("v_lng between -180 and 180"), "a place on the map");
    assert.ok(SQL.includes(`geofence_radius_m integer not null default ${DEFAULT_GEOFENCE_RADIUS_M}`));
    assert.ok(SQL.includes("check (geofence_radius_m between 50 and 1000)"));
    assert.ok(SQL.includes("h.radius_m + least(v_accuracy, h.radius_m::double precision)"), "allowance capped at the radius");
    assert.ok(SQL.includes("2 * 6371008.8 * asin"), "same Earth radius");
    for (const flag of ["outside_geofence", "no_location", "mock_location"]) assert.ok(SQL.includes(`'${flag}'`));
  });

  test("coordinates are kept only after every house is known to be locked and the clock-in was not refused", () => {
    const body = SQL.slice(SQL.indexOf("function private.enforce_punch_geofence()"), SQL.indexOf("create trigger hr_punches_b_geofence before"));
    const at = (s: string) => {
      assert.equal(body.split(s).length, 2, `exactly one: ${s}`);
      return body.indexOf(s);
    };
    const unlocked = at("if v_any_unlocked or not v_any_locked then");
    assert.ok(unlocked < at("array_append(new.exception_flags, 'mock_location')"));
    assert.ok(unlocked < at("raise exception"));
    assert.ok(at("raise exception") < at("insert into private.hr_punch_locations"));
  });

  test("exemptions: kiosk, punches for someone else, system writes", () => {
    assert.ok(SQL.includes("new.verification_method = 'kiosk_pin'"));
    assert.ok(SQL.includes("new.staff_id is distinct from auth.uid()"));
    assert.ok(SQL.includes("auth.uid() is null"));
  });
});

describe("the hosted insert carries only the fix", () => {
  test("punchLocationColumns never sends server-owned fields", () => {
    assert.deepEqual(punchLocationColumns(undefined), {});
    assert.deepEqual(punchLocationColumns({ fix: null }), {});
    const cols = punchLocationColumns({ fix: { lat: 1, lng: 2, accuracyM: 3, mock: true } });
    assert.deepEqual(cols, { punch_lat: 1, punch_lng: 2, accuracy_m: 3, location_mock: true });
  });

  test("an unusable fix is never sent", () => {
    for (const fix of [{ lat: 1, lng: 2, accuracyM: 501 }, { lat: 91, lng: 2, accuracyM: 3 }, { lat: 1, lng: 2, accuracyM: -1 }]) {
      assert.deepEqual(punchLocationColumns({ fix }), {});
    }
  });

  test("before the migration lands, a missing location column is recognised (the punch retries without it)", () => {
    assert.equal(isMissingLocationColumn({ code: "PGRST204", message: "Could not find the 'punch_lat' column of 'hr_punches' in the schema cache" }), true);
    assert.equal(isMissingLocationColumn({ code: "42703", message: 'column "accuracy_m" of relation "hr_punches" does not exist' }), true);
    assert.equal(isMissingLocationColumn({ code: "P0001", message: "You look about 0.4 miles from Maple House." }), false);
    assert.equal(isMissingLocationColumn({ code: "42501", message: "new row violates row-level security policy" }), false);
    assert.equal(isMissingLocationColumn(null), false);
  });

  test("a database refusal (P0001) reaches the person word for word", () => {
    const words = "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.";
    assert.throws(() => throwPunchRefusal({ code: "P0001", message: words }, "Could not clock in"), (e: Error) => e.message === words);
    assert.throws(() => throwPunchRefusal({ code: "42501", message: "rls" }, "Could not clock in"), /Could not clock in: rls/);
    assert.doesNotThrow(() => throwPunchRefusal(null, "x"));
  });
});

describe("T728: a house name typed with tags reads plainly in every sentence", () => {
  const tagged = "Maple <b>House</b>";
  const words = "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.";
  test("the refusal, from the database and from the local store", async () => {
    assert.equal(geofenceOutsideMessage(645, tagged), words);
    assert.throws(
      () => throwPunchRefusal({ code: "P0001", message: words.replace("Maple House", tagged) }, "Could not clock in"),
      (e: Error) => e.message === words,
    );
  });
  test("the manager's words and the exception queue", () => {
    assert.equal(punchLocationWords({ exceptionFlags: [], distanceM: 60 }, tagged), "About 200 feet from Maple House");
    const row = { kind: "away_from_house", punchAt: "2026-12-24T18:00:00Z", distanceM: 645, siteName: tagged } as Parameters<typeof describeTimeException>[0];
    assert.match(describeTimeException(row), /about 0\.4 miles from Maple House\.$/);
  });
  test("the house pin list on Settings", async () => {
    const api = plainReads({ listHouseGpsPins: async () => [{ siteId: "house-a", name: tagged }] } as unknown as ComplyraApi);
    assert.equal((await api.listHouseGpsPins())[0].name, "Maple House");
  });
});

describe("local store mirror", () => {
  async function store(tag: string) {
    const s = createHrStore({ agencyId: `agency-d71-${tag}`, userId: `staff-d71-${tag}`, roleKey: "dsp" });
    await s.grantRemotePunch(`staff-d71-${tag}`, `staff-d71-${tag}`);
    return s;
  }

  test("inside: the punch is saved with where it was taken", async () => {
    const s = await store("inside");
    const p = await s.clockIn(undefined, { fix: { lat: north(40), lng: LNG, accuracyM: 12 }, houses: [house()] });
    assert.equal(p.distanceM, 40);
    assert.equal(p.geofenceSiteId, "house-a");
    // Times are taken out first: a punch at 38.6 seconds past reads like the latitude.
    const kept = JSON.stringify(p).replace(/T\d\d:\d\d:\d\d\.\d{3}Z/g, "");
    assert.ok(!/38\.6|-90\.1/.test(kept), "distance only: no coordinates on the punch");
    assert.deepEqual(p.exceptionFlags, []);
  });

  test("outside: the clock-in is refused and nothing is saved", async () => {
    const s = await store("outside");
    await assert.rejects(
      () => s.clockIn(undefined, { fix: { lat: north(645), lng: LNG, accuracyM: 12 }, houses: [house()] }),
      /You look about 0.4 miles from Maple House/,
    );
    const all = await s.listPunches("staff-d71-outside", "2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z");
    assert.equal(all.length, 0);
  });

  test("location denied: the clock-in is saved and flagged", async () => {
    const s = await store("denied");
    const p = await s.clockIn(undefined, { fix: null, houses: [house()] });
    assert.deepEqual(p.exceptionFlags, ["no_location"]);
    assert.equal(p.geofenceSiteId, "house-a");
  });

  test("a rough or malformed location: saved and flagged, with nothing about it kept", async () => {
    for (const [tag, fix] of [
      ["rough", { lat: north(9000), lng: LNG, accuracyM: 501 }],
      ["malformed", { lat: 91, lng: LNG, accuracyM: 5 }],
    ] as const) {
      const p = await (await store(tag)).clockIn(undefined, { fix, houses: [house()] });
      assert.deepEqual(p.exceptionFlags, ["no_location"]);
      assert.equal(p.distanceM, null);
      assert.ok(!("accuracyM" in p) && !("locationMock" in p));
    }
  });

  test("a house that is not locked: nothing about the location is kept", async () => {
    const fix = { lat: north(9000), lng: LNG, accuracyM: 5, mock: true };
    for (const [tag, houses] of [
      ["lock-off", [house({ gpsRequired: false })]],
      ["mixed", [house(), house({ siteId: "house-c", latitude: null, longitude: null })]],
    ] as const) {
      const p = await (await store(tag)).clockIn(undefined, { fix, houses: [...houses] });
      assert.deepEqual(p.exceptionFlags, []);
      assert.equal(p.distanceM, null);
      assert.equal(p.geofenceSiteId, null);
      assert.ok(!("accuracyM" in p) && !("locationMock" in p));
    }
  });

  test("clock-out away from the house is kept and flagged", async () => {
    const s = await store("out");
    await s.clockIn(undefined, { fix: { lat: LAT, lng: LNG, accuracyM: 5 }, houses: [house()] });
    const out = await s.clockOut(undefined, { fix: { lat: north(3000), lng: LNG, accuracyM: 5 }, houses: [house()] });
    assert.deepEqual(out.exceptionFlags, ["outside_geofence"]);
  });

  test("no houses passed: today's behaviour", async () => {
    const s = await store("none");
    const p = await s.clockIn();
    assert.equal(p.kind, "in");
  });
});

const DEMO_PASSWORD_VALUE: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

describe("local API: house pins", () => {
  function demo() {
    const seed = createEvergreenSeed();
    const api = new LocalApi(new MemoryStore(seed));
    const signInAs = (username: string) =>
      api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD_VALUE });
    const manager = seed.memberships.find((m) => m.roleKey === "house_manager" && m.siteId)!;
    const homeA = manager.siteId!;
    const dspA = seed.memberships.find((m) => m.roleKey === "dsp" && m.siteId === homeA)!;
    const username = (id: string) => seed.profiles.find((p) => p.id === id)!.username;
    return { seed, api, signInAs, homeA, manager, dspA, username };
  }

  test("no pin: the prompt case, and the Time Clock needs no location", async () => {
    const { api, signInAs, homeA, dspA, username } = demo();
    await signInAs("tanya.brooks");
    const pins = await api.listHouseGpsPins();
    const a = pins.find((p) => p.siteId === homeA)!;
    assert.equal(a.latitude, null);
    assert.equal(a.radiusM, 150);
    assert.equal(a.gpsRequired, true);
    assert.ok(a.canChange);
    await api.signOut();
    await signInAs(username(dspA.userId));
    const need = await api.clockLocationRequirement();
    assert.equal(need.required, false);
  });

  test("HR sets the pin (audited); the house's staff then need a location", async () => {
    const { seed, api, signInAs, homeA, dspA, username } = demo();
    await signInAs("tanya.brooks");
    await api.setHouseGpsPin(homeA, { latitude: LAT, longitude: LNG, radiusM: 150, gpsRequired: true, source: "device" });
    const audit = seed.audit.find((a) => a.action === "site.gps_pin_changed");
    assert.ok(audit && audit.targetId === homeA && /House pin set/.test(audit.detail));
    await api.signOut();
    await signInAs(username(dspA.userId));
    const need = await api.clockLocationRequirement();
    assert.equal(need.required, true);
    assert.equal(need.houses[0].siteId, homeA);
  });

  test("a house manager and a DSP cannot change the pin", async () => {
    const { api, signInAs, homeA, manager, dspA, username } = demo();
    for (const who of [manager.userId, dspA.userId]) {
      await signInAs(username(who));
      assert.deepEqual(await api.listHouseGpsPins(), []);
      await assert.rejects(
        () => api.setHouseGpsPin(homeA, { latitude: LAT, longitude: LNG, radiusM: 150, gpsRequired: true, source: "manual" }),
        /permission to change the house pin/,
      );
      await api.signOut();
    }
  });

  test("the lock can be turned off per house", async () => {
    const { api, signInAs, homeA, dspA, username } = demo();
    await signInAs("tanya.brooks");
    await api.setHouseGpsPin(homeA, { latitude: LAT, longitude: LNG, radiusM: 250, gpsRequired: false, source: "manual" });
    await api.signOut();
    await signInAs(username(dspA.userId));
    assert.equal((await api.clockLocationRequirement()).required, false);
  });
});

describe("hosted store: the punch insert", () => {
  type Row = Record<string, unknown>;
  /** hr_punches as the database answers it, with or without the D71 columns. */
  function fakeClient(opts: { migrated: boolean; refuse?: string; leaky?: boolean }) {
    const rows: Row[] = [];
    const inserts: Row[] = [];
    const from = (table: string) => {
      let pending: Row | null = null;
      let error: { message: string; code?: string } | null = null;
      const chain: Record<string, unknown> = {};
      const list = () => (table === "hr_punches" ? rows : [{ id: "grant-1" }]);
      for (const m of ["select", "order", "is", "eq", "gte", "lte"]) chain[m] = () => chain;
      chain.insert = (values: Row) => {
        inserts.push(values);
        if (!opts.migrated && "punch_lat" in values) {
          error = { code: "PGRST204", message: "Could not find the 'accuracy_m' column of 'hr_punches' in the schema cache" };
        } else if (opts.refuse) {
          error = { code: "P0001", message: opts.refuse };
        } else {
          const located = "punch_lat" in values;
          pending = { ...values, id: `p-${rows.length + 1}`, distance_m: located ? 42 : null };
          // The insert trigger blanks the coordinates on the row it saves.
          if (located && !opts.leaky) Object.assign(pending, { punch_lat: null, punch_lng: null });
          rows.push(pending);
        }
        return chain;
      };
      chain.single = async () => (error ? { data: null, error } : { data: pending, error: null });
      chain.maybeSingle = async () => ({ data: list()[0] ?? null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: list(), error: null }).then(ok);
      return chain;
    };
    const client = {
      from,
      rpc: async (name: string) =>
        name === "phone_clock_allowed" ? { data: true, error: null } : { data: null, error: { message: name } },
    } as unknown as SupabaseClient;
    return { client, rows, inserts };
  }
  const FIX = { fix: { lat: LAT, lng: LNG, accuracyM: 9 } };

  test("the fix is sent with the punch and the server's distance is read back", async () => {
    const { client, inserts } = fakeClient({ migrated: true });
    const punch = await new SupabaseHrStore(client, "agency-h", "staff-h").clockIn(undefined, FIX);
    assert.equal(inserts[0].punch_lat, LAT);
    assert.equal(inserts[0].accuracy_m, 9);
    assert.ok(!("distance_m" in inserts[0]), "the client never sends the distance");
    assert.equal(punch.distanceM, 42);
  });

  test("no punch in the app carries coordinates, even if a row did", async () => {
    const { client } = fakeClient({ migrated: true, leaky: true });
    const s = new SupabaseHrStore(client, "agency-h", "staff-h");
    const saved = await s.clockIn(undefined, FIX);
    const listed = await s.listPunches("staff-h", "2000-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z");
    assert.equal(listed.length, 1);
    for (const p of [saved, ...listed]) {
      assert.equal(p.distanceM, 42);
      assert.ok(!Object.values(p).includes(LAT) && !Object.values(p).includes(LNG));
    }
  });

  test("the database refusal is shown word for word", async () => {
    const words = "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.";
    const { client } = fakeClient({ migrated: true, refuse: words });
    await assert.rejects(
      () => new SupabaseHrStore(client, "agency-h", "staff-h").clockIn(undefined, FIX),
      (e: Error) => e.message === words,
    );
  });

  test("before the migration is applied, the punch still saves (retried without the location columns)", async () => {
    const { client, rows, inserts } = fakeClient({ migrated: false });
    const punch = await new SupabaseHrStore(client, "agency-h", "staff-h").clockIn(undefined, FIX);
    assert.equal(inserts.length, 2);
    assert.ok(!("punch_lat" in inserts[1]));
    assert.equal(rows.length, 1);
    assert.equal(punch.kind, "in");
  });
});

describe("hosted reads", () => {
  const requirement = (result: unknown) =>
    HostedApi.prototype.clockLocationRequirement.call({
      requireSession: async () => ({ agencyId: "agency-h" }),
      client: { rpc: async () => result },
    } as unknown as HostedApi);

  test("before the migration is applied nobody is asked for their location", async () => {
    assert.deepEqual(
      await requirement({ data: null, error: { code: "PGRST202", message: "Could not find the function public.clock_location_required" } }),
      { required: false, houses: [] },
    );
    assert.deepEqual(await requirement({ data: true, error: null }), { required: true, houses: [] });
    await assert.rejects(() => requirement({ data: null, error: { code: "500", message: "down" } }));
  });

  test("the exception queue carries the server's distance and which punch it was", async () => {
    const row = {
      key: "away_from_house:p1", kind: "away_from_house", severity: "non_critical", staff_id: "s1", site_id: "h1",
      work_date: "2026-11-10", at: "2026-11-10T22:00:00Z", punch_id: "p1", punch_at: "2026-11-10T22:00:00Z",
      punch_kind: "out", distance_m: 900,
    };
    const client = {
      rpc: async () => ({ data: { derived: [row], acks: [], reports: [], names: { s1: "Staff One" }, site_names: { h1: "Maple House" } }, error: null }),
    } as unknown as SupabaseClient;
    const [ex] = await new SupabaseHrStore(client, "agency-h", "m1").listTimeExceptions({ from: "2026-11-10", to: "2026-11-10" });
    assert.equal(ex.distanceM, 900);
    assert.equal(ex.punchKind, "out");
    assert.equal(ex.siteName, "Maple House");
  });
});
