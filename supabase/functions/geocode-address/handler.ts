/**
 * geocode-address (D71 GPS clock-in): turn a house's street address into a
 * map pin with the free US Census Bureau geocoder, for Settings → Homes
 * "Find from address". The browser cannot call the geocoder itself (the app's
 * Content-Security-Policy allows only the app and Supabase, and the geocoder
 * sends no CORS headers), so this function asks on its behalf.
 *
 * It only LOOKS UP: nothing is written. The admin sees the pin and saves it
 * through public.set_site_gps_pin, which checks
 * timeclock.manage_remote_punch and audits the change.
 *
 * Who may ask: only someone who can save a pin. list_site_gps_pins, called AS
 * THE CALLER, returns houses only to holders of that same permission, so the
 * database stays the one place that decides it. Each person also gets a
 * limited number of lookups per window, counted in the throttle ledger sign-in
 * and password recovery use, so no account can run this as a free geocoding
 * service. If either check cannot be made, nothing is looked up.
 *
 * Kept free of Deno and jsr imports so it runs under the unit suite.
 */
import { geocodeAddress, MAX_ADDRESS_LENGTH, type FetchLike } from "../_shared/censusGeocoder.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export const GEOCODE_UNAVAILABLE =
  "The address lookup is not answering right now. Try again in a minute, or use your current location at the house.";

export const GEOCODE_NOT_ALLOWED =
  "You don't have permission to set house pins, so the address lookup is not available to you.";

/** Lookups one person may make per window: more than a careful admin pins by hand. */
export const GEOCODE_LOOKUP_LIMIT = 60;
export const GEOCODE_WINDOW_MINUTES = 15;

export const GEOCODE_THROTTLED =
  "That is a lot of address lookups in a short time. Wait 15 minutes, or type the numbers.";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// deno-lint-ignore no-explicit-any
type Client = any;

export interface GeocodeDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
  fetch: FetchLike;
}

/** True when the caller manages house pins in at least one of their agencies. */
async function managesHousePins(caller: Client, admin: Client, userId: string): Promise<boolean> {
  const { data: memberships, error } = await admin.from("memberships").select("agency_id").eq("user_id", userId);
  if (error) throw error;
  for (const { agency_id } of (memberships ?? []) as { agency_id: string }[]) {
    const pins = await caller.rpc("list_site_gps_pins", { p_agency_id: agency_id });
    if (pins.error) throw pins.error;
    if (pins.data?.length) return true;
  }
  return false;
}

/** Counts this lookup, then checks it: counting first means a burst cannot slip past the limit. */
async function withinLookupLimit(admin: Client, userId: string): Promise<boolean> {
  const keys = [`geocode:${userId}`];
  const counted = await admin.rpc("sign_in_record_failure", { p_keys: keys });
  if (counted.error) throw counted.error;
  const allowed = await admin.rpc("sign_in_allowed", {
    p_keys: keys,
    // sign_in_allowed refuses AT the limit, and this lookup is already counted.
    p_limits: [GEOCODE_LOOKUP_LIMIT + 1],
    p_window_minutes: GEOCODE_WINDOW_MINUTES,
  });
  if (allowed.error) throw allowed.error;
  return allowed.data === true;
}

export async function handleGeocodeAddress(req: Request, deps: GeocodeDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Sign in first.", code: "signed_out" }, 401);
  const url = deps.env("SUPABASE_URL");
  const anon = deps.env("SUPABASE_ANON_KEY");
  const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: GEOCODE_UNAVAILABLE, code: "server_error" }, 500);

  const caller = deps.createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const {
    data: { user },
  } = await caller.auth.getUser();
  if (!user) return json({ error: "Sign in first.", code: "signed_out" }, 401);

  let address = "";
  try {
    const body = (await req.json()) as { address?: unknown };
    address = typeof body?.address === "string" ? body.address.trim() : "";
  } catch {
    address = "";
  }
  if (!address || address.length > MAX_ADDRESS_LENGTH) {
    return json({ error: "Enter the house's street address first.", code: "bad_address" }, 400);
  }

  try {
    const admin = deps.createClient(url, service, { auth: { persistSession: false } });
    if (!(await managesHousePins(caller, admin, user.id))) {
      return json({ error: GEOCODE_NOT_ALLOWED, code: "not_allowed" }, 403);
    }
    if (!(await withinLookupLimit(admin, user.id))) {
      return json({ error: GEOCODE_THROTTLED, code: "throttled" }, 429);
    }
  } catch (err) {
    console.error("geocode-address: could not check the caller", { message: (err as Error)?.message });
    return json({ error: GEOCODE_UNAVAILABLE, code: "server_error" }, 500);
  }

  try {
    const match = await geocodeAddress(address, deps.fetch);
    return json({ match });
  } catch (err) {
    console.error("geocode-address: geocoder failed", { message: (err as Error)?.message });
    return json({ error: GEOCODE_UNAVAILABLE, code: "geocoder_unavailable" }, 502);
  }
}
