/**
 * viewer-access (Phase 8, family / guardian access). Kept free of Deno and
 * jsr imports so it runs under the unit suite; index.ts wires the runtime.
 *
 * Two actions. "check" runs when the family member OPENS the link: it says
 * whether the link can still be used, without using it up, so a used,
 * expired or turned-off link stops at an explanation instead of showing a
 * password form that can only fail (F8-3). "activate" is the submit: the
 * family member chooses their own password. The link is the same discipline as
 * employee activation (invite-member): a 64-hex single-use token, stored only
 * as a hash, expiring, claimed and finished by the service role. The auth
 * account is created only here, at activation — never with a staff-chosen or
 * plaintext password.
 *
 *   check:    200 { ready: true }  ·  410 { error }  ·  503 { error }
 *   activate: 200 { activated: true, agencyCode, username }
 *   400 { error }   password rules
 *   410 { error }   link expired, revoked, used, or made up
 *   503 { error }   could not confirm
 */

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export const LINK_UNAVAILABLE = "This link has expired, was already used, or was turned off. Ask the agency for a new link.";
export const PASSWORD_RULE = "Choose a password with at least 12 characters and at most 72 UTF-8 bytes.";
export const NOT_CONFIRMED = "We could not finish setting up your account. Please try again, or ask the agency for a new link.";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

// deno-lint-ignore no-explicit-any
type Client = any;

export interface ViewerAccessDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
  newClaimId?: () => string;
}

interface Claimed {
  relationshipId: string;
  email: string;
  fullName: string;
  username: string;
  agencyCode: string;
}

export async function handleViewerAccess(request: Request, deps: ViewerAccessDeps): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const raw = await request.text();
    if (raw.length > 4000) return json({ error: "Request is too large." }, 413);
    let input: { action?: unknown; token?: unknown; password?: unknown };
    try {
      input = JSON.parse(raw);
    } catch {
      return json({ error: "Request is not valid." }, 400);
    }
    if (input?.action === "check") {
      if (typeof input.token !== "string" || !/^[0-9a-f]{64}$/.test(input.token)) {
        return json({ error: LINK_UNAVAILABLE }, 410);
      }
      const url = deps.env("SUPABASE_URL");
      const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !service) return json({ error: NOT_CONFIRMED }, 503);
      const db = deps.createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await db.rpc("viewer_activation_check", { p_token: input.token });
      if (error) return json({ error: NOT_CONFIRMED }, 503);
      return data === true ? json({ ready: true }) : json({ error: LINK_UNAVAILABLE }, 410);
    }
    if (input?.action !== "activate") return json({ error: "Unknown action." }, 400);
    const password = input.password;
    if (typeof password !== "string" || password.length < 12 || new TextEncoder().encode(password).length > 72) {
      return json({ error: PASSWORD_RULE }, 400);
    }
    if (typeof input.token !== "string" || !/^[0-9a-f]{64}$/.test(input.token)) {
      return json({ error: LINK_UNAVAILABLE }, 410);
    }
    const url = deps.env("SUPABASE_URL");
    const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !service) return json({ error: NOT_CONFIRMED }, 503);
    const db = deps.createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

    const claim = deps.newClaimId?.() ?? crypto.randomUUID();
    const { data: claimed, error: claimError } = await db.rpc("viewer_activation_claim", {
      p_token: input.token, p_claim: claim,
    });
    if (claimError) return json({ error: NOT_CONFIRMED }, 503);
    const invitation = claimed as Claimed | null;
    if (!invitation?.relationshipId || !invitation.email) return json({ error: LINK_UNAVAILABLE }, 410);
    const release = () => db.rpc("viewer_activation_finish", {
      p_relationship: invitation.relationshipId, p_claim: claim, p_user: null, p_success: false,
    });

    const { data: created, error: createError } = await db.auth.admin.createUser({
      email: invitation.email, password, email_confirm: true,
      user_metadata: { full_name: invitation.fullName, job_title: "Family access" },
    });
    if (createError || !created?.user) {
      await release();
      const status = (createError as { status?: number } | null)?.status ?? 0;
      if (status === 422 && /password/i.test(String((createError as { message?: string }).message ?? ""))) {
        return json({ error: "Choose a stronger password and try again." }, 400);
      }
      return json({ error: NOT_CONFIRMED }, 503);
    }
    const userId: string = created.user.id;
    const { data: finished, error: finishError } = await db.rpc("viewer_activation_finish", {
      p_relationship: invitation.relationshipId, p_claim: claim, p_user: userId, p_success: true,
    });
    if (finishError || finished !== true) {
      // Nothing links to the new auth user yet; remove it so the sign-in name
      // stays free for the next link.
      await db.auth.admin.deleteUser(userId);
      await release();
      return json({ error: NOT_CONFIRMED }, 503);
    }
    return json({ activated: true, agencyCode: invitation.agencyCode, username: invitation.username });
  } catch {
    return json({ error: NOT_CONFIRMED }, 503);
  }
}
