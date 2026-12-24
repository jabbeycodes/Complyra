/**
 * binder-document-download (DOC-LINK-1): identity-class binder documents
 * are served only through this authenticated route. Stubbed clients
 * only: no network, no database.
 *
 * The cases mirror the live evidence: a signed URL rendered the file
 * signed out and as another tenant's admin. Here there is no URL at
 * all — the request itself must carry an authorized session, the row
 * must be visible to that caller under RLS, and the document must be
 * identity-class.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  handleBinderDocumentDownload,
  isIdentityDocumentKey,
} from "./handler.ts";

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://example.invalid",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
};

const FILE_BYTES = new Uint8Array([37, 80, 68, 70]); // "%PDF"

interface Stub {
  /** Signed-in user; null = session the gateway let through but auth rejects. */
  user?: { id: string } | null;
  /** Row the caller can see; null = RLS hides it (wrong tenant / no access). */
  row?: Record<string, unknown> | null;
  downloadError?: { message: string } | null;
}

function deps(stub: Stub) {
  const calls: string[] = [];
  const caller = {
    auth: {
      getUser: async () => ({
        data: { user: stub.user === undefined ? { id: "user-1" } : stub.user },
        error: null,
      }),
    },
    from: (table: string) => {
      calls.push(`from:${table}`);
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: stub.row ?? null, error: null });
      return chain;
    },
  };
  const admin = {
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          calls.push(`download:${bucket}:${path}`);
          if (stub.downloadError) return { data: null, error: stub.downloadError };
          return {
            data: { arrayBuffer: async () => FILE_BYTES.buffer },
            error: null,
          };
        },
      }),
    },
  };
  return {
    calls,
    deps: {
      env: (key: string) => ENV[key],
      createClient: (_url: string, key: string) =>
        key === "service" ? admin : caller,
    },
  };
}

function request(documentId?: unknown, withAuth = true) {
  return new Request("https://example.invalid/binder-document-download", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(withAuth ? { Authorization: "Bearer token" } : {}),
    },
    body: JSON.stringify(documentId === undefined ? {} : { documentId }),
  });
}

const IDENTITY_ROW = {
  item_key: "drivers-license",
  file_name: "license.pdf",
  mime_type: "application/pdf",
  storage_path: "agency-1/staff-1/drivers-license/license.pdf",
};

test("signed-out request is refused before anything is read", async () => {
  const { deps: d, calls } = deps({ row: IDENTITY_ROW });
  const res = await handleBinderDocumentDownload(request("doc-1", false), d);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "signed_out");
  assert.deepEqual(calls, []);
});

test("a session auth cannot verify is refused", async () => {
  const { deps: d, calls } = deps({ user: null, row: IDENTITY_ROW });
  const res = await handleBinderDocumentDownload(request("doc-1"), d);
  assert.equal(res.status, 401);
  assert.equal(calls.some((c) => c.startsWith("download:")), false);
});

test("wrong-tenant / no-access caller gets the same 404 as a missing document", async () => {
  // RLS hides the row: maybeSingle answers null, exactly as it does for
  // a document that does not exist.
  const { deps: d, calls } = deps({ row: null });
  const res = await handleBinderDocumentDownload(request("doc-1"), d);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, "not_found");
  assert.equal(calls.some((c) => c.startsWith("download:")), false);
});

test("authorized holder is streamed the file, marked non-cacheable", async () => {
  const { deps: d, calls } = deps({ row: IDENTITY_ROW });
  const res = await handleBinderDocumentDownload(request("doc-1"), d);
  assert.equal(res.status, 200);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), FILE_BYTES);
  assert.equal(res.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.match(res.headers.get("Content-Disposition") ?? "", /license\.pdf/);
  assert.ok(calls.includes(`download:binder-documents:${IDENTITY_ROW.storage_path}`));
});

test("a non-identity document is refused here — this route is not a general bypass", async () => {
  const { deps: d, calls } = deps({
    row: { ...IDENTITY_ROW, item_key: "background-authorization" },
  });
  const res = await handleBinderDocumentDownload(request("doc-1"), d);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "not_identity_document");
  assert.equal(calls.some((c) => c.startsWith("download:")), false);
});

test("a missing document id is a 400, not a lookup", async () => {
  const { deps: d } = deps({ row: IDENTITY_ROW });
  const res = await handleBinderDocumentDownload(request(undefined), d);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "invalid_input");
});

test("identity classification matches the app copy over the shared fixtures", () => {
  for (const key of [
    "drivers-license",
    "drivers_license",
    "social_security_document",
    "identity_document",
    "social-security-card",
    "i-9",
    "federal-w4",
    "missouri-w4",
    "passport",
    "birth-certificate",
    "direct-deposit",
  ]) {
    assert.equal(isIdentityDocumentKey(key), true, key);
  }
  for (const key of [
    "background-authorization",
    "fcsr-record",
    "cpr-first-aid",
    "resume",
    "mvr",
    "relias-driving",
    "education-record",
    "offer-letter",
    "",
  ]) {
    assert.equal(isIdentityDocumentKey(key), false, key);
  }
});
