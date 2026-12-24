/**
 * DOC-LINK-1 (simulation Phase 19 angle B): binder documents used to
 * open on 3,600-second Supabase signed URLs. Tested live, the URL
 * rendered the full document signed out and signed in as a different
 * tenant's admin — the token was the only credential.
 *
 * The fix, pinned here:
 *  - identity-class documents (SS card, driver's license, I-9-class)
 *    NEVER get a signed URL from the app; they are fetched as bytes
 *    through the authenticated binder-document-download edge function;
 *  - every other binder document's signed URL is minted on click with
 *    an expiry of at most DOCUMENT_SIGNED_URL_SECONDS (300).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";
import {
  DOCUMENT_SIGNED_URL_SECONDS,
  isIdentityDocumentKey,
} from "./documentClasses";

const AGENCY = "agency-doclink";
const USER = "user-doclink";

describe("identity document classification (DOC-LINK-1)", () => {
  test("identity-class keys classify as identity", () => {
    for (const key of [
      "drivers-license",
      "drivers_license",
      "social_security_document",
      "identity_document",
      "social-security-card",
      "social-security",
      "i-9",
      "i9",
      "employment-eligibility",
      "passport",
      "birth-certificate",
      "federal-w4",
      "missouri-w4",
      "direct-deposit",
    ]) {
      assert.equal(isIdentityDocumentKey(key), true, key);
    }
  });

  test("ordinary binder items do not classify as identity", () => {
    for (const key of [
      "background-authorization",
      "fcsr-record",
      "fcsr-registration",
      "cpr-first-aid",
      "l1ma",
      "resume",
      "mvr",
      "relias-driving",
      "education-record",
      "offer-letter",
      "onboarding-packet",
      "emergency-contact",
      "",
    ]) {
      assert.equal(isIdentityDocumentKey(key), false, key);
    }
  });

  test("the signed-URL cap for private documents is five minutes", () => {
    assert.equal(DOCUMENT_SIGNED_URL_SECONDS, 300);
    assert.ok(DOCUMENT_SIGNED_URL_SECONDS <= 300);
  });
});

interface BinderStub {
  row: Record<string, unknown> | null;
  signedSeconds: number[];
  invokeCalls: Array<{ name: string; body: unknown }>;
}

function binderClient(row: Record<string, unknown> | null) {
  const stub: BinderStub = { row, signedSeconds: [], invokeCalls: [] };
  const client = {
    from: (table: string) => {
      assert.equal(table, "hr_binder_documents");
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: stub.row, error: null });
      return chain;
    },
    storage: {
      from: (bucket: string) => {
        assert.equal(bucket, "binder-documents");
        return {
          createSignedUrl: async (path: string, seconds: number) => {
            stub.signedSeconds.push(seconds);
            return {
              data: { signedUrl: `https://example.invalid/sign/${path}` },
              error: null,
            };
          },
        };
      },
    },
    functions: {
      invoke: async (name: string, opts: { body: unknown }) => {
        stub.invokeCalls.push({ name, body: opts.body });
        return {
          data: new Blob([new Uint8Array([37, 80, 68, 70])], {
            type: "application/octet-stream",
          }),
          error: null,
        };
      },
    },
  } as unknown as SupabaseClient;
  return { client, stub };
}

describe("binder document delivery (DOC-LINK-1)", () => {
  test("a non-identity document gets a signed URL of at most 300 seconds", async () => {
    const { client, stub } = binderClient({
      storage_path: "agency/staff/fcsr.pdf",
      item_key: "fcsr-record",
      file_name: "fcsr.pdf",
      mime_type: "application/pdf",
    });
    const store = new SupabaseHrStore(client, AGENCY, USER);
    const url = await store.getBinderDocumentFileUrl("doc-1");
    assert.equal(url, "https://example.invalid/sign/agency/staff/fcsr.pdf");
    assert.deepEqual(stub.signedSeconds, [300]);
    assert.ok(stub.signedSeconds.every((s) => s <= 300));
    assert.deepEqual(stub.invokeCalls, []);
  });

  test("an identity document NEVER gets a signed URL", async () => {
    const { client, stub } = binderClient({
      storage_path: "agency/staff/license.pdf",
      item_key: "drivers-license",
      file_name: "license.pdf",
      mime_type: "application/pdf",
    });
    const store = new SupabaseHrStore(client, AGENCY, USER);
    const url = await store.getBinderDocumentFileUrl("doc-2");
    assert.equal(url, null);
    assert.deepEqual(stub.signedSeconds, []);
  });

  test("an identity document is fetched through the authenticated route", async () => {
    const { client, stub } = binderClient({
      storage_path: "agency/staff/ss.pdf",
      item_key: "social_security_document",
      file_name: "ss-card.pdf",
      mime_type: "application/pdf",
    });
    const store = new SupabaseHrStore(client, AGENCY, USER);
    const file = await store.getBinderDocumentFile("doc-3");
    assert.ok(file);
    assert.equal(file.name, "ss-card.pdf");
    // The edge function answers octet-stream; the store re-types the
    // bytes with the document's stored mime type for viewing.
    assert.equal(file.blob.type, "application/pdf");
    assert.deepEqual(new Uint8Array(await file.blob.arrayBuffer()), new Uint8Array([37, 80, 68, 70]));
    assert.deepEqual(stub.invokeCalls, [
      { name: "binder-document-download", body: { documentId: "doc-3" } },
    ]);
    assert.deepEqual(stub.signedSeconds, []);
  });
});
