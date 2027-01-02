/**
 * geocode-address (D71): address → house pin via the US Census geocoder.
 * Stubbed client and fetch only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "../../../src/data/hostedApi.ts";
import {
  GEOCODE_LOOKUP_LIMIT,
  GEOCODE_NOT_ALLOWED,
  GEOCODE_THROTTLED,
  GEOCODE_UNAVAILABLE,
  handleGeocodeAddress,
} from "./handler.ts";
import {
  censusGeocodeUrl,
  isParseableAddress,
  parseCensusResponse,
} from "../_shared/censusGeocoder.ts";

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://example.invalid",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
};

const CENSUS_HIT = {
  result: {
    addressMatches: [
      {
        coordinates: { x: -90.19940123, y: 38.6270049 },
        matchedAddress: "100 MAIN ST, SAINT LOUIS, MO, 63101",
      },
    ],
  },
};

const ADDRESS = "100 Main St, St. Louis, MO 63101";

/**
 * A small in-memory stand-in for the two things the gate asks the database:
 * which house pins the CALLER may manage (list_site_gps_pins, as the caller)
 * and the shared throttle ledger (service role only).
 */
function deps(opts: {
  user?: { id: string } | null;
  census?: unknown;
  censusStatus?: number;
  throws?: boolean;
  /** Agencies the caller belongs to → how many house pins they may manage there. */
  agencies?: Record<string, number>;
  /** Lookups already in the caller's bucket. */
  used?: number;
  failing?: "memberships" | "list_site_gps_pins" | "sign_in_record_failure" | "sign_in_allowed";
}) {
  const urls: string[] = [];
  const agencies = opts.agencies ?? { a1: 2 };
  const user = opts.user === undefined ? { id: "u1" } : opts.user;
  const ledger: string[] = Array.from({ length: opts.used ?? 0 }, () => "geocode:u1");
  const fail = (name: string) => (opts.failing === name ? { data: null, error: { message: "down" } } : null);
  const caller = {
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async (name: string, args: { p_agency_id: string }) => {
      assert.equal(name, "list_site_gps_pins", "the caller's own client only asks for their pins");
      return (
        fail(name) ?? {
          data: Array.from({ length: agencies[args.p_agency_id] ?? 0 }, (_, i) => ({ id: `s${i}` })),
          error: null,
        }
      );
    },
  };
  const admin = {
    from: (table: string) => ({
      select: () => ({
        eq: async (column: string, value: string) => {
          assert.deepEqual([table, column, value], ["memberships", "user_id", user?.id]);
          return fail(table) ?? { data: Object.keys(agencies).map((agency_id) => ({ agency_id })), error: null };
        },
      }),
    }),
    rpc: async (name: string, args: { p_keys: string[]; p_limits?: number[] }) => {
      const failed = fail(name);
      if (failed) return failed;
      if (name === "sign_in_record_failure") {
        ledger.push(...args.p_keys);
        return { data: null, error: null };
      }
      assert.equal(name, "sign_in_allowed");
      const ok = args.p_keys.every((key, i) => ledger.filter((k) => k === key).length < args.p_limits![i]);
      return { data: ok, error: null };
    },
  };
  return {
    urls,
    ledger,
    deps: {
      env: (k: string) => ENV[k],
      createClient: (_url: string, key: string) => (key === "service" ? admin : caller),
      fetch: async (url: string) => {
        urls.push(url);
        if (opts.throws) throw new Error("network down");
        return {
          ok: (opts.censusStatus ?? 200) < 400,
          status: opts.censusStatus ?? 200,
          json: async () => opts.census ?? CENSUS_HIT,
        };
      },
    },
  };
}

function post(body: unknown, auth = true) {
  return new Request("https://example.invalid/functions/v1/geocode-address", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: "Bearer t" } : {}) },
    body: JSON.stringify(body),
  });
}

test("a signed-in admin gets the pin for a street address", async () => {
  const d = deps({});
  const res = await handleGeocodeAddress(post({ address: "100 Main St, St. Louis, MO 63101" }), d.deps);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.match, { lat: 38.627005, lng: -90.199401, matchedAddress: "100 MAIN ST, SAINT LOUIS, MO, 63101" });
  assert.equal(d.urls.length, 1);
  assert.match(d.urls[0], /^https:\/\/geocoding\.geo\.census\.gov\/geocoder\/locations\/onelineaddress\?/);
  assert.match(d.urls[0], /benchmark=Public_AR_Current/);
});

test("no match answers null, not an error", async () => {
  const d = deps({ census: { result: { addressMatches: [] } } });
  const res = await handleGeocodeAddress(post({ address: "1 Nowhere Rd, Faketown, MO 00000" }), d.deps);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).match, null);
});

test("an unparseable line is never sent to the geocoder", async () => {
  const d = deps({});
  const res = await handleGeocodeAddress(post({ address: "Maple House" }), d.deps);
  assert.equal((await res.json()).match, null);
  assert.equal(d.urls.length, 0);
});

test("signed out callers are refused", async () => {
  const noHeader = await handleGeocodeAddress(post({ address: "100 Main St, St. Louis, MO" }, false), deps({}).deps);
  assert.equal(noHeader.status, 401);
  const noUser = await handleGeocodeAddress(post({ address: "100 Main St, St. Louis, MO" }), deps({ user: null }).deps);
  assert.equal(noUser.status, 401);
});

test("signed-in staff who cannot set a house pin are refused before any lookup", async () => {
  for (const agencies of [{ a1: 0 }, {}]) {
    const d = deps({ agencies });
    const res = await handleGeocodeAddress(post({ address: ADDRESS }), d.deps);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: GEOCODE_NOT_ALLOWED, code: "not_allowed" });
    assert.equal(d.urls.length, 0);
    assert.equal(d.ledger.length, 0);
  }
});

test("managing pins in any one of the caller's agencies is enough", async () => {
  const d = deps({ agencies: { a1: 0, a2: 1 } });
  const res = await handleGeocodeAddress(post({ address: ADDRESS }), d.deps);
  assert.equal(res.status, 200);
  assert.equal(d.urls.length, 1);
});

test("the last lookup in the window goes through and the next one is a plain 429", async () => {
  const d = deps({ used: GEOCODE_LOOKUP_LIMIT - 1 });
  assert.equal((await handleGeocodeAddress(post({ address: ADDRESS }), d.deps)).status, 200);
  const res = await handleGeocodeAddress(post({ address: ADDRESS }), d.deps);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: GEOCODE_THROTTLED, code: "throttled" });
  assert.equal(d.urls.length, 1);
});

test("a burst sent at once cannot pass the limit", async () => {
  const d = deps({ used: GEOCODE_LOOKUP_LIMIT - 2 });
  const all = await Promise.all(
    Array.from({ length: 10 }, () => handleGeocodeAddress(post({ address: ADDRESS }), d.deps)),
  );
  assert.ok(all.filter((r) => r.status === 200).length <= 2);
  assert.ok(d.urls.length <= 2);
});

test("one person's lookups never use up another's", async () => {
  const d = deps({ user: { id: "u2" }, used: GEOCODE_LOOKUP_LIMIT });
  assert.equal((await handleGeocodeAddress(post({ address: ADDRESS }), d.deps)).status, 200);
});

test("when the permission or the limit cannot be checked, nothing is looked up", async () => {
  for (const failing of ["memberships", "list_site_gps_pins", "sign_in_record_failure", "sign_in_allowed"] as const) {
    const d = deps({ failing });
    const res = await handleGeocodeAddress(post({ address: ADDRESS }), d.deps);
    assert.equal(res.status, 500, failing);
    assert.equal((await res.json()).error, GEOCODE_UNAVAILABLE);
    assert.equal(d.urls.length, 0);
  }
});

test("an empty address is a plain 400", async () => {
  const res = await handleGeocodeAddress(post({ address: "  " }), deps({}).deps);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /street address/);
});

test("a geocoder outage is a plain 502", async () => {
  for (const opts of [{ throws: true }, { censusStatus: 503 }]) {
    const res = await handleGeocodeAddress(post({ address: "100 Main St, St. Louis, MO 63101" }), deps(opts).deps);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error, GEOCODE_UNAVAILABLE);
  }
});

test("only POST and the CORS preflight are answered", async () => {
  const pre = await handleGeocodeAddress(new Request("https://x.invalid", { method: "OPTIONS" }), deps({}).deps);
  assert.equal(pre.status, 200);
  const get = await handleGeocodeAddress(new Request("https://x.invalid", { method: "GET" }), deps({}).deps);
  assert.equal(get.status, 405);
});

test("address parsing and response parsing", () => {
  assert.equal(isParseableAddress("123 Main St, Springfield, MO 65801"), true);
  assert.equal(isParseableAddress("123 Main St 65801"), true);
  assert.equal(isParseableAddress("123B Elm Ave, Columbia"), true);
  assert.equal(isParseableAddress("Main St, Springfield"), false);
  assert.equal(isParseableAddress("Springfield"), false);
  assert.equal(isParseableAddress(""), false);
  assert.equal(parseCensusResponse({ result: { addressMatches: [{ coordinates: { x: "bad", y: 1 } }] } }), null);
  assert.equal(parseCensusResponse(null), null);
  assert.match(censusGeocodeUrl("1 A St, B, MO"), /address=1\+A\+St%2C\+B%2C\+MO/);
});

test("the app shows a refused or limited lookup in this function's own words", async () => {
  // The app's real call and the real supabase-js client, answered by the real handler.
  const ask = (d: ReturnType<typeof deps>) =>
    HostedApi.prototype.geocodeHouseAddress.call(
      {
        requireSession: async () => ({}),
        client: createClient("https://example.invalid", "anon", {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { fetch: (input, init) => handleGeocodeAddress(new Request(input, init), d.deps) },
        }),
      } as unknown as HostedApi,
      ADDRESS,
    );
  assert.equal((await ask(deps({})))?.lat, 38.627005);
  await assert.rejects(ask(deps({ agencies: { a1: 0 } })), { message: GEOCODE_NOT_ALLOWED });
  await assert.rejects(ask(deps({ used: GEOCODE_LOOKUP_LIMIT })), { message: GEOCODE_THROTTLED });
});
