import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { agencyClock } from "../../../src/data/operatingReminders.ts";
import { sweepAgencies } from "./sweep.ts";
import { DEMO_READ_ONLY_MESSAGE, demoWritesLocked } from "../_shared/demo-lock.ts";

/**
 * sweep-operating-reminders — missing Shift notes, unmarked doses, and
 * open PRN follow-ups when nobody has the app open; also medication-order
 * and certificate expiry reminders at each agency's configured lead times.
 * Certificate reminders reach the holder and the agency's HR and
 * Administrator seats through queue_certificate_reminders (service role only).
 *
 * The signed-in bell uses the same notice list. This job judges yesterday
 * and the dose clock in America/Chicago. It inserts each agency's notices in
 * one request with the service role, and falls back to queue_system_notice
 * (service role only) one at a time if that request is refused.
 *
 * Authorization matches delegation-ack-sweep: the platform verifies the JWT,
 * then the caller must present the service role key or be an active
 * administrator.
 *
 * Deployed to Complyra. A cron job calls it only when the project URL and
 * service key are in Vault. The job command reads those secrets at run time
 * and does not store the key in the schedule. There is no phone push.
 * Redeploy from a single bundle: Deno cannot follow the extensionless
 * imports in src/.
 *
 * Returns { notices_queued, agencies, actor }.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ADMIN_ROLE_KEYS = ["administrator"];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function fail(message: string, status: number) {
  return json({ error: message }, status);
}

function jwtRole(bearer: string): string | null {
  const parts = bearer.split(".");
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST" && req.method !== "GET") return fail("Method not allowed", 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return fail("Server is not configured", 500);

  const authHeader = req.headers.get("Authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : "";
  if (!bearer) return fail("Missing authorization", 401);

  const admin = createClient(url, service);
  let authorized = false;
  let actor = "service_role";
  // The gateway already checked the signature. Hosted functions now hold a
  // secret key that is not the same string as the service-role JWT, so the
  // cron sends the JWT and we accept it when its role claim is service_role.
  if (bearer === service || jwtRole(bearer) === "service_role") {
    authorized = true;
  } else {
    const caller = createClient(url, anon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await caller.auth.getUser();
    if (user) {
      if (await demoWritesLocked(caller)) return fail(DEMO_READ_ONLY_MESSAGE, 403);
      const today = agencyClock(new Date()).today;
      const { data: membership } = await admin
        .from("memberships")
        .select("id")
        .eq("user_id", user.id)
        .in("role_key", ADMIN_ROLE_KEYS)
        .or(`expires_on.is.null,expires_on.gte.${today}`)
        .limit(1);
      if (membership && membership.length > 0) {
        authorized = true;
        actor = user.id;
      }
    }
  }
  if (!authorized) return fail("Not authorized: service_role or an admin member is required.", 403);

  let agencyId: string | null = null;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (body && typeof body.agency_id === "string") agencyId = body.agency_id;
    } catch {
      agencyId = null;
    }
  }
  const { data: agencies, error } = agencyId
    ? await admin.from("agencies").select("id").eq("id", agencyId).eq("status", "active")
    : await admin.from("agencies").select("id").eq("status", "active");
  if (error || !agencies) return fail("Could not load agencies", 500);

  const noticesQueued = await sweepAgencies(admin, agencies.map((agency) => String(agency.id)));
  if (noticesQueued === null) return fail("Could not complete the operating reminder sweep", 500);
  return json({ notices_queued: noticesQueued, agencies: agencies.length, actor });
});
