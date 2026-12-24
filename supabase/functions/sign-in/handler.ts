/**
 * sign-in request handling (audit S1), kept free of Deno and jsr imports so it
 * runs under the unit suite. index.ts wires in the runtime.
 *
 * The browser sends provider code, username and password. The server resolves
 * the account, checks the throttle, signs in, and returns only the session.
 * The account email never leaves the server, and an unknown username and a
 * wrong password get the same answer.
 *
 *   200 { access_token, refresh_token }
 *   400 { code: "invalid_input" }
 *   401 { code: "not_recognized", attemptsLeft }   unknown account OR wrong password
 *   429 { code: "throttled" }        too many recent failures (locked)
 *   500 { code: "server_error" }
 *
 * T495 lockout (2026-12-18): 5 failed tries per account in 15 minutes lock
 * that account for the rest of the window — the house kiosk's standard
 * (T262), stronger than the 10 this used to allow. Even the right password
 * is refused while locked. Failures count against three buckets: the typed
 * provider code + username, the caller's network, and — when the typed
 * name resolves to a real account — that account itself (`user:<id>`), so
 * signing in by username and by email prefix share one lock. The warning
 * ("2 more tries…") is computed from the TYPED bucket only, which an
 * unknown username fills exactly like a real one, so the 401 answer stays
 * identical for unknown accounts and wrong passwords. An administrator can
 * clear the lock early (public.unlock_staff_sign_in, Activity-logged).
 * Keep the constants in step with src/data/signInLockout.ts.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Failures allowed per 15 minutes (T495: the kiosk's 5 / 15 minutes). */
export const ACCOUNT_FAILURE_LIMIT = 5;
export const IP_FAILURE_LIMIT = 30;
export const THROTTLE_WINDOW_MINUTES = 15;
/** Warn once this many tries (or fewer) remain. */
export const WARN_REMAINING = 2;

export const SIGN_IN_NOT_RECOGNIZED =
  "That agency code, username, or password is not recognized.";
export const SIGN_IN_THROTTLED =
  "Too many sign-in attempts. Sign-in is paused for 15 minutes. Wait and try again, or ask your administrator to unlock your sign-in or reset your password.";

export function notRecognizedMessage(remaining: number) {
  if (remaining > WARN_REMAINING || remaining < 1) return SIGN_IN_NOT_RECOGNIZED;
  return `${SIGN_IN_NOT_RECOGNIZED} ${remaining} more ${remaining === 1 ? "try" : "tries"} before sign-in is paused for 15 minutes.`;
}
export const SIGN_IN_RETRY = "We couldn’t sign you in because of a problem on our side. Please try again.";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// deno-lint-ignore no-explicit-any
type Client = any;

export interface SignInDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  return (
    forwarded?.split(",")[0]?.trim() ||
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

export function accountKey(agencyCode: string, username: string) {
  return `acct:${agencyCode.trim().toUpperCase()}:${username.trim().toLowerCase()}`;
}

/** The resolved account's own bucket (shared by every name that reaches it). */
export function userKey(userId: string) {
  return `user:${userId}`;
}

export async function handleSignIn(req: Request, deps: SignInDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = deps.env("SUPABASE_URL");
  const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
  const anon = deps.env("SUPABASE_ANON_KEY");
  if (!url || !service || !anon) {
    console.error("sign-in: missing server configuration");
    return json({ error: SIGN_IN_RETRY, code: "server_error" }, 500);
  }

  let body: { agencyCode?: unknown; username?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: SIGN_IN_NOT_RECOGNIZED, code: "invalid_input" }, 400);
  }
  const agencyCode = typeof body.agencyCode === "string" ? body.agencyCode.trim() : "";
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!agencyCode || !username || !password || agencyCode.length > 40 || username.length > 80 || password.length > 200) {
    return json({ error: SIGN_IN_NOT_RECOGNIZED, code: "invalid_input" }, 400);
  }

  const admin = deps.createClient(url, service, { auth: { persistSession: false } });
  const acct = accountKey(agencyCode, username);
  const ip = `ip:${clientIp(req)}`;

  try {
    const resolved = await admin.rpc("sign_in_resolve", {
      p_agency_code: agencyCode,
      p_username: username,
    });
    if (resolved.error) throw resolved.error;
    const row = Array.isArray(resolved.data) ? resolved.data[0] : resolved.data;
    const email: string | undefined = row?.email ?? undefined;
    const userId: string | undefined = typeof row?.user_id === "string" ? row.user_id : undefined;

    const keys = userId ? [acct, ip, userKey(userId)] : [acct, ip];
    const limits = userId
      ? [ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT, ACCOUNT_FAILURE_LIMIT]
      : [ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT];
    const allowed = await admin.rpc("sign_in_allowed", {
      p_keys: keys,
      p_limits: limits,
      p_window_minutes: THROTTLE_WINDOW_MINUTES,
    });
    if (allowed.error) throw allowed.error;
    if (allowed.data !== true) {
      return json({ error: SIGN_IN_THROTTLED, code: "throttled" }, 429);
    }

    let session: { access_token: string; refresh_token: string } | null = null;
    if (email) {
      // Supabase Auth rate-limits password sign-in by IP. Called from here,
      // every user would share this function's IP. With a secret API key
      // (SIGN_IN_AUTH_KEY, an sb_secret_… key) and "IP address forwarding"
      // enabled under Authentication > Rate Limits, Auth counts the real
      // user's IP from Sb-Forwarded-For instead. Without it, the anon key
      // still works; the throttle above remains the per-account guard.
      const forwardingKey = deps.env("SIGN_IN_AUTH_KEY");
      const realIp = clientIp(req);
      const authClient = forwardingKey
        ? deps.createClient(url, forwardingKey, {
            auth: { persistSession: false },
            global: realIp === "unknown" ? undefined : { headers: { "Sb-Forwarded-For": realIp } },
          })
        : deps.createClient(url, anon, { auth: { persistSession: false } });
      const { data, error } = await authClient.auth.signInWithPassword({ email, password });
      if (!error && data?.session) {
        session = { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
      }
    }

    if (!session) {
      const failed = await admin.rpc("sign_in_record_failure", { p_keys: keys });
      if (failed.error) console.error("sign-in: could not record failure", { message: failed.error.message });
      // The warning reads the TYPED bucket only (see the header): identical
      // for an unknown username and a wrong password.
      const counted = await admin.rpc("sign_in_failure_count", {
        p_key: acct,
        p_window_minutes: THROTTLE_WINDOW_MINUTES,
      });
      const failures = typeof counted.data === "number" ? counted.data : null;
      if (failures !== null && failures >= ACCOUNT_FAILURE_LIMIT) {
        // This try used the last one: say so now, not on the next try.
        return json({ error: SIGN_IN_THROTTLED, code: "throttled" }, 429);
      }
      const attemptsLeft = failures === null ? null : ACCOUNT_FAILURE_LIMIT - failures;
      return json({
        error: attemptsLeft === null ? SIGN_IN_NOT_RECOGNIZED : notRecognizedMessage(attemptsLeft),
        code: "not_recognized",
        attemptsLeft,
      }, 401);
    }

    for (const key of userId ? [acct, userKey(userId)] : [acct]) {
      const cleared = await admin.rpc("sign_in_clear", { p_key: key });
      if (cleared.error) console.error("sign-in: could not clear failures", { message: cleared.error.message });
    }
    return json(session);
  } catch (err) {
    const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
    console.error("sign-in: unexpected failure", { code, message });
    return json({ error: SIGN_IN_RETRY, code: "server_error" }, 500);
  }
}
