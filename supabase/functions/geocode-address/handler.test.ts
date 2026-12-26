/**
 * geocode-address (D71): address → house pin via the US Census geocoder.
 * Stubbed client and fetch only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GEOCODE_UNAVAILABLE, handleGeocodeAddress } from "./handler.ts";
import {
  censusGeocodeUrl,
  isParseableAddress,
  parseCensusResponse,
} from "../_shared/censusGeocoder.ts";

const ENV: Record<string, string> = { SUPABASE_URL: "https://example.invalid", SUPABASE_ANON_KEY: "anon" };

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

function deps(opts: { user?: { id: string } | null; census?: unknown; censusStatus?: number; throws?: boolean }) {
  const urls: string[] = [];
  return {
    urls,
    deps: {
      env: (k: string) => ENV[k],
      createClient: () => ({
        auth: { getUser: async () => ({ data: { user: opts.user === undefined ? { id: "u1" } : opts.user } }) },
      }),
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
