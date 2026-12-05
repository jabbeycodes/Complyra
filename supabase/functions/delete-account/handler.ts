/**
 * delete-account: the signed-in person deletes their own account (Apple App
 * Store guideline 5.1.1(v)). Kept free of Deno and jsr imports so it runs
 * under the unit suite; index.ts wires in the runtime.
 *
 * 1. prepare_account_deletion(), run as the person: ends memberships, clears
 *    contact details and the saved signature, tells administrators, audits.
 *    It refuses the only administrator, the platform owner and the demo.
 * 2. Remove the saved signature and initials images (and anything left in
 *    the person's folder from an earlier, failed attempt).
 * 3. Ban, then soft-delete the sign-in. Soft delete keeps the auth row so
 *    records the person signed keep their author.
 *
 * Step 1 is safe to repeat, so a failure in 2 or 3 can simply be retried.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

export const DELETE_RETRY =
  "We couldn’t finish deleting your account because of a problem on our side. Please try again in a few minutes.";

/** Ten years: effectively permanent, and it stops token refresh at once. */
const BAN = "876000h";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function serverFailure(step: string, detail?: unknown) {
  const { code, message } = (detail ?? {}) as { code?: unknown; message?: unknown };
  console.error(`delete-account: ${step}`, { code, message });
  return json({ error: DELETE_RETRY, code: "server_error" }, 500);
}

// deno-lint-ignore no-explicit-any
type Client = any;

export interface DeleteAccountDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
}

export async function handleDeleteAccount(req: Request, deps: DeleteAccountDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Sign in to delete your account.", code: "signed_out" }, 401);

  const url = deps.env("SUPABASE_URL");
  const anon = deps.env("SUPABASE_ANON_KEY");
  const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return serverFailure("missing settings");

  try {
    const caller = deps.createClient(url, anon, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
    } = await caller.auth.getUser();
    if (!user) return json({ error: "Sign in to delete your account.", code: "signed_out" }, 401);

    const { data, error } = await caller.rpc("prepare_account_deletion");
    if (error) {
      // P0001 carries a message written for the person (only administrator,
      // platform owner, demo account).
      if (error.code === "P0001") return json({ error: error.message, code: "refused" }, 409);
      return serverFailure("prepare", error);
    }

    const admin = deps.createClient(url, service);
    const bucket = admin.storage.from("user-signatures");
    // The database row is gone after the first run, so also sweep the
    // person's folder: a retry after a storage failure still cleans up.
    const { data: leftover, error: listError } = await bucket.list(user.id);
    if (listError) return serverFailure("signature folder", listError);
    const paths = [
      ...new Set([
        ...((data?.signaturePaths ?? []) as unknown[]),
        ...((leftover ?? []) as { name?: unknown }[]).map((f) =>
          typeof f.name === "string" && f.name ? `${user.id}/${f.name}` : null,
        ),
      ]),
    ].filter((p): p is string => typeof p === "string" && p.length > 0);
    if (paths.length > 0) {
      const { error: removeError } = await bucket.remove(paths);
      if (removeError) return serverFailure("signature files", removeError);
    }

    const { error: banError } = await admin.auth.admin.updateUserById(user.id, { ban_duration: BAN });
    if (banError) return serverFailure("ban", banError);
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id, true);
    if (deleteError) return serverFailure("soft delete", deleteError);

    return json({ deleted: true });
  } catch (err) {
    return serverFailure("unexpected", err);
  }
}
