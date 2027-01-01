/**
 * binder-document-download: the ONLY hosted route that serves
 * identity-class binder documents (DOC-LINK-1, simulation Phase 19
 * angle B).
 *
 * A Supabase signed URL is a bearer credential — tested live, a
 * binder-document link rendered the full file signed out and signed in
 * as a different tenant's admin. Identity documents (Social Security
 * card, driver's license, I-9-class) therefore never get a signed URL.
 * They are streamed by this function only after it verifies:
 *
 *   1. a signed-in caller (verify_jwt is on for this function, and the
 *      handler re-checks the user itself),
 *   2. the document row is visible to that caller — the row is read AS
 *      THE CALLER, so hr_binder_documents RLS (private
 *      .binder_subject_visible: the staff member themselves,
 *      hub.view_team holders, administrator / compliance_admin / hr /
 *      auditor) is the access decision, exactly as in the app,
 *   3. the document is identity-class; anything else is refused so this
 *      route never becomes a general file bypass.
 *
 * A copied "link" is useless: there is no URL — the bytes move only
 * inside the authorized session's request. Kept free of Deno and jsr
 * imports so it runs under the unit suite; index.ts wires the runtime.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

export const DOWNLOAD_RETRY =
  "We couldn’t open that document because of a problem on our side. Please try again in a few minutes.";

/**
 * Identity-class item keys. This is a copy of the patterns in
 * src/data/documentClasses.ts (the app and the edge runtime share no
 * module); both copies are pinned by tests over the same fixture keys.
 * Keep them in sync.
 */
const IDENTITY_KEY_PATTERNS: readonly RegExp[] = [
  /social-security/,
  /(^|-)ssn($|-)/,
  /social-security-number/,
  /drivers?-licen[cs]e/,
  /identity/,
  /government-id/,
  /state-id/,
  /photo-id/,
  /(^|-)i-?9($|-)/,
  /employment-eligibility/,
  /employment-authorization/,
  /passport/,
  /birth-certificate/,
  /(^|-)w-?4($|-)/,
  /direct-deposit/,
];

export function isIdentityDocumentKey(rawKey: string): boolean {
  const key = String(rawKey ?? "").toLowerCase().replace(/_/g, "-");
  if (!key) return false;
  return IDENTITY_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function serverFailure(step: string, detail?: unknown) {
  const { code, message } = (detail ?? {}) as { code?: unknown; message?: unknown };
  console.error(`binder-document-download: ${step}`, { code, message });
  return json({ error: DOWNLOAD_RETRY, code: "server_error" }, 500);
}

function safeFileName(name: unknown): string {
  const cleaned = String(name ?? "")
    .replace(/["\\\r\n]/g, "")
    .trim();
  return cleaned || "document";
}

// deno-lint-ignore no-explicit-any
type Client = any;

export interface BinderDownloadDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
}

export async function handleBinderDocumentDownload(
  req: Request,
  deps: BinderDownloadDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return json({ error: "Sign in to open this document.", code: "signed_out" }, 401);
  }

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
    if (!user) {
      return json({ error: "Sign in to open this document.", code: "signed_out" }, 401);
    }

    let documentId: unknown;
    try {
      documentId = ((await req.json()) as { documentId?: unknown })?.documentId;
    } catch {
      documentId = undefined;
    }
    if (typeof documentId !== "string" || !documentId) {
      return json({ error: "Say which document to open.", code: "invalid_input" }, 400);
    }

    // Read AS THE CALLER: RLS is the access decision. A document the
    // caller may not read is indistinguishable from one that does not
    // exist — same 404 either way, so existence never leaks.
    const { data: row, error: rowError } = await caller
      .from("hr_binder_documents")
      .select("item_key, file_name, mime_type, storage_path")
      .eq("id", documentId)
      .maybeSingle();
    if (rowError) return serverFailure("document lookup", rowError);
    if (!row) return json({ error: "Document not found.", code: "not_found" }, 404);

    if (!isIdentityDocumentKey(String(row.item_key ?? ""))) {
      return json(
        {
          error: "Only identity documents open through this secure route.",
          code: "not_identity_document",
        },
        400,
      );
    }
    if (!row.storage_path) {
      return json({ error: "Document not found.", code: "not_found" }, 404);
    }

    const admin = deps.createClient(url, service);
    const { data: file, error: fileError } = await admin.storage
      .from("binder-documents")
      .download(String(row.storage_path));
    if (fileError || !file) return serverFailure("file download", fileError);

    const bytes = await file.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        ...cors,
        // octet-stream on purpose: supabase-js hands invoke() callers a
        // Blob for it, while image/* would be decoded as text and the
        // file corrupted. The client re-types the Blob from the row's
        // stored mime type.
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `inline; filename="${safeFileName(row.file_name)}"`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return serverFailure("unexpected", err);
  }
}
