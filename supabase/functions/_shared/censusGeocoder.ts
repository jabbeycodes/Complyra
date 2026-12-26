/**
 * D71: the free US Census Bureau geocoder (Public_AR_Current benchmark, no
 * key, no account). Used by the geocode-address edge function (Settings →
 * Homes "Find from address") and scripts/backfill-site-pins.ts (seeding pins
 * for houses that already have an address). Kept free of Deno and jsr
 * imports so it runs under the unit suite and tsx; fetch is injected.
 *
 * Coverage: US street addresses. A PO box, a rural route or a bare city
 * returns no match — the admin then uses "Use my current location" at the
 * house, or types the numbers.
 */

export interface GeocodeMatch {
  lat: number;
  lng: number;
  matchedAddress: string;
}

export const CENSUS_GEOCODER_URL =
  "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

export const MAX_ADDRESS_LENGTH = 300;

export function censusGeocodeUrl(address: string): string {
  const params = new URLSearchParams({
    address: address.trim(),
    benchmark: "Public_AR_Current",
    format: "json",
  });
  return `${CENSUS_GEOCODER_URL}?${params.toString()}`;
}

/**
 * Worth sending: a street number + street, and a locality (a comma-separated
 * city / state part, or a 5-digit ZIP). "123 Main St, Springfield, MO 65801"
 * yes; "Maple House" or "Springfield" no.
 */
export function isParseableAddress(line: string | null | undefined): boolean {
  const text = (line ?? "").trim();
  if (!text || text.length > MAX_ADDRESS_LENGTH) return false;
  if (!/^\d+[A-Za-z]?\s+\S+/.test(text)) return false;
  return /,/.test(text) || /\b\d{5}(-\d{4})?\b/.test(text);
}

/** The first match, or null. x is longitude, y is latitude. */
export function parseCensusResponse(body: unknown): GeocodeMatch | null {
  const matches = (body as { result?: { addressMatches?: unknown } } | null)?.result?.addressMatches;
  if (!Array.isArray(matches) || matches.length === 0) return null;
  const first = matches[0] as { coordinates?: { x?: unknown; y?: unknown }; matchedAddress?: unknown };
  const lng = Number(first?.coordinates?.x);
  const lat = Number(first?.coordinates?.y);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    matchedAddress: typeof first.matchedAddress === "string" ? first.matchedAddress : "",
  };
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** Look one address up. Throws only when the geocoder itself fails. */
export async function geocodeAddress(
  address: string,
  fetchImpl: FetchLike,
  timeoutMs = 10_000,
): Promise<GeocodeMatch | null> {
  if (!isParseableAddress(address)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(censusGeocodeUrl(address), {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`geocoder answered ${res.status}`);
    return parseCensusResponse(await res.json());
  } finally {
    clearTimeout(timer);
  }
}
