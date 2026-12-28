/**
 * viewer-access (Phase 8 family access). Stubbed clients only: no network,
 * no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LINK_UNAVAILABLE, NOT_CONFIRMED, PASSWORD_RULE, handleViewerAccess } from "./handler.ts";

const TOKEN = "a".repeat(64);
const CLAIMED = {
  relationshipId: "rel-1",
  email: "guardian.one@famva-mo.complyrer.user",
  fullName: "Guardian Person",
  username: "guardian.one",
  agencyCode: "FAMVA-MO",
};

interface Stub {
  checkResult?: unknown;
  checkError?: boolean;
  claimed?: unknown;
  claimError?: boolean;
  createError?: { status: number; message: string } | null;
  finishResult?: boolean;
  finishError?: boolean;
}

function harness(stub: Stub = {}) {
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const created: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      if (name === "viewer_activation_check") {
        return stub.checkError ? { data: null, error: { message: "db" } } : { data: stub.checkResult ?? null, error: null };
      }
      if (name === "viewer_activation_claim") {
        return stub.claimError ? { data: null, error: { message: "db" } } : { data: stub.claimed ?? null, error: null };
      }
      if (name === "viewer_activation_finish") {
        if (args.p_success !== true) return { data: false, error: null };
        return stub.finishError ? { data: null, error: { message: "db" } } : { data: stub.finishResult ?? true, error: null };
      }
      return { data: null, error: null };
    },
    auth: {
      admin: {
        createUser: async (body: Record<string, unknown>) => {
          created.push(body);
          if (stub.createError) return { data: { user: null }, error: stub.createError };
          return { data: { user: { id: "user-1" } }, error: null };
        },
        deleteUser: async (id: string) => {
          deleted.push(id);
          return { error: null };
        },
      },
    },
  };
  return {
    rpcCalls,
    created,
    deleted,
    deps: {
      env: (key: string) => ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service" })[key],
      createClient: () => client,
      newClaimId: () => "claim-1",
    },
  };
}

function post(body: unknown) {
  return new Request("https://example.test/viewer-access", { method: "POST", body: JSON.stringify(body) });
}

test("viewer-access activates: claims, creates the account with the person's own password, finishes", async () => {
  const h = harness({ claimed: CLAIMED });
  const response = await handleViewerAccess(post({ action: "activate", token: TOKEN, password: "a-long-password-1" }), h.deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { activated: true, agencyCode: "FAMVA-MO", username: "guardian.one" });
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].email, CLAIMED.email);
  assert.equal(h.created[0].password, "a-long-password-1");
  assert.deepEqual(h.rpcCalls.map((c) => c.name), ["viewer_activation_claim", "viewer_activation_finish"]);
  assert.deepEqual(h.rpcCalls[1].args, { p_relationship: "rel-1", p_claim: "claim-1", p_user: "user-1", p_success: true });
});

test("viewer-access refuses short passwords before touching the database", async () => {
  const h = harness({ claimed: CLAIMED });
  const response = await handleViewerAccess(post({ action: "activate", token: TOKEN, password: "short" }), h.deps);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, PASSWORD_RULE);
  assert.equal(h.rpcCalls.length, 0);
});

test("viewer-access answers a malformed, unknown, used, or revoked link the same way", async () => {
  const malformed = harness({ claimed: CLAIMED });
  const bad = await handleViewerAccess(post({ action: "activate", token: "nope", password: "a-long-password-1" }), malformed.deps);
  assert.equal(bad.status, 410);
  assert.equal(malformed.rpcCalls.length, 0);

  const unknown = harness({ claimed: null });
  const gone = await handleViewerAccess(post({ action: "activate", token: TOKEN, password: "a-long-password-1" }), unknown.deps);
  assert.equal(gone.status, 410);
  assert.equal((await gone.json()).error, LINK_UNAVAILABLE);
  assert.equal(unknown.created.length, 0, "no account is created for a dead link");
});

test("viewer-access releases the claim when the account cannot be created", async () => {
  const h = harness({ claimed: CLAIMED, createError: { status: 422, message: "User already registered" } });
  const response = await handleViewerAccess(post({ action: "activate", token: TOKEN, password: "a-long-password-1" }), h.deps);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, NOT_CONFIRMED);
  const finish = h.rpcCalls.find((c) => c.name === "viewer_activation_finish");
  assert.equal(finish?.args.p_success, false);
});

test("viewer-access removes the new auth user when the database cannot link it", async () => {
  const h = harness({ claimed: CLAIMED, finishResult: false });
  const response = await handleViewerAccess(post({ action: "activate", token: TOKEN, password: "a-long-password-1" }), h.deps);
  assert.equal(response.status, 503);
  assert.deepEqual(h.deleted, ["user-1"]);
});

test("viewer-access has no other actions (no grant, no read, no write path here)", async () => {
  const h = harness({ claimed: CLAIMED });
  for (const action of ["grant", "read", "revoke", undefined]) {
    const response = await handleViewerAccess(post({ action, token: TOKEN, password: "a-long-password-1" }), h.deps);
    assert.equal(response.status, 400);
  }
  assert.equal(h.rpcCalls.length, 0);
  const get = await handleViewerAccess(new Request("https://example.test/viewer-access"), h.deps);
  assert.equal(get.status, 405);
});

// F8-3: the link is checked when it is OPENED, without being used up.
test("viewer-access check: a live link answers ready and is not claimed or used", async () => {
  const h = harness({ checkResult: true });
  const response = await handleViewerAccess(post({ action: "check", token: TOKEN }), h.deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ready: true });
  assert.deepEqual(h.rpcCalls.map((c) => c.name), ["viewer_activation_check"]);
  assert.equal(h.created.length, 0);
});

test("viewer-access check: a used, expired or turned-off link dead-ends with 410", async () => {
  const h = harness({ checkResult: false });
  const response = await handleViewerAccess(post({ action: "check", token: TOKEN }), h.deps);
  assert.equal(response.status, 410);
  assert.deepEqual(await response.json(), { error: LINK_UNAVAILABLE });
  assert.equal(h.created.length, 0);
});

test("viewer-access check: a cut-short token never reaches the database", async () => {
  const h = harness({ checkResult: true });
  const response = await handleViewerAccess(post({ action: "check", token: TOKEN.slice(0, 53) }), h.deps);
  assert.equal(response.status, 410);
  assert.equal(h.rpcCalls.length, 0);
});

test("viewer-access check: a database failure is a 503, never a false 'ready'", async () => {
  const h = harness({ checkError: true });
  const response = await handleViewerAccess(post({ action: "check", token: TOKEN }), h.deps);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: NOT_CONFIRMED });
});
