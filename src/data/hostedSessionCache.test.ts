/**
 * Hosted session lookup (full test, 2026-12-05): every hosted method
 * checks who is signed in, and each check was four server calls (user,
 * login_context, agency identity, role permissions). Opening Audit Me ran
 * it 34 times — 136 requests and ~18 seconds. The lookup is now shared
 * while in flight, kept for a short while, and dropped whenever sign-in
 * state changes. Row-level security still checks every request.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";

function fakeClient() {
  const calls = { getUser: 0, loginContext: 0 };
  let authListener: ((event: string) => void) | null = null;
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "limit", "insert", "update"]) {
    chain[m] = () => chain;
  }
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.single = async () => ({ data: null, error: null });
  chain.then = (ok: (v: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(ok);
  const client = {
    auth: {
      getUser: async () => {
        calls.getUser++;
        return { data: { user: { id: "user-1", email: "a@example.invalid" } } };
      },
      signOut: async () => ({ error: null }),
      onAuthStateChange: (cb: (event: string) => void) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    rpc: async (name: string) => {
      if (name !== "login_context") return { data: null, error: null };
      calls.loginContext++;
      return {
        data: {
          profile: { id: "user-1", full_name: "Dana Rivers", email: "a@example.invalid", username: "dana" },
          membership: { agency_id: "agency-1", role: "administrator", role_key: "administrator", site_id: null },
          agency: { id: "agency-1", name: "Test agency", agency_code: "TEST-MO", status: "active" },
        },
        error: null,
      };
    },
    from: () => chain,
    functions: { invoke: async () => ({ data: null, error: null }) },
  } as unknown as SupabaseClient;
  return { client, calls, emit: (event: string) => authListener?.(event) };
}

test("checks running at the same time share one lookup", async () => {
  const { client, calls } = fakeClient();
  const api = new HostedApi(client);
  const sessions = await Promise.all([api.getSession(), api.getSession(), api.getSession()]);
  assert.equal(sessions[0]?.userId, "user-1");
  assert.equal(calls.getUser, 1);
  assert.equal(calls.loginContext, 1);
});

test("a check soon after reuses the lookup", async () => {
  const { client, calls } = fakeClient();
  const api = new HostedApi(client);
  await api.getSession();
  await api.getSession();
  assert.equal(calls.loginContext, 1);
});

test("the lookup is redone after it goes stale", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const { client, calls } = fakeClient();
    const api = new HostedApi(client);
    await api.getSession();
    mock.timers.tick(60_000);
    await api.getSession();
    assert.equal(calls.loginContext, 2);
  } finally {
    mock.timers.reset();
  }
});

test("signing out drops the kept lookup", async () => {
  const { client, calls } = fakeClient();
  const api = new HostedApi(client);
  await api.getSession();
  await api.signOut();
  await api.getSession();
  assert.equal(calls.loginContext, 2);
});

test("a sign-in state change drops the kept lookup", async () => {
  const { client, calls, emit } = fakeClient();
  const api = new HostedApi(client);
  await api.getSession();
  emit("SIGNED_IN");
  await api.getSession();
  assert.equal(calls.loginContext, 2);
});

test("a token refresh keeps the lookup", async () => {
  const { client, calls, emit } = fakeClient();
  const api = new HostedApi(client);
  await api.getSession();
  emit("TOKEN_REFRESHED");
  await api.getSession();
  assert.equal(calls.loginContext, 1);
});
