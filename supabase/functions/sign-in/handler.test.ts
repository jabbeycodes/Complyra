/**
 * sign-in (audit S1). Stubbed clients only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_FAILURE_LIMIT,
  IP_FAILURE_LIMIT,
  SIGN_IN_NOT_RECOGNIZED,
  SIGN_IN_THROTTLED,
  accountKey,
  handleSignIn,
} from "./handler.ts";

interface Stub {
  allowed?: boolean;
  email?: string | null;
  goodPassword?: string;
  rpcError?: string;
}

function deps(stub: Stub = {}, extraEnv: Record<string, string> = {}) {
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const signIns: { email: string; password: string }[] = [];
  const env: Record<string, string> = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    SUPABASE_ANON_KEY: "anon",
    ...extraEnv,
  };
  const authOptions: unknown[] = [];
  return {
    rpcCalls,
    signIns,
    authOptions,
    deps: {
      env: (key: string) => env[key],
      createClient: (_url: string, key: string, options?: unknown) => {
        if (key !== "service") authOptions.push({ key, options });
        return {
        rpc: async (name: string, args: Record<string, unknown>) => {
          assert.equal(key, "service", "throttle and lookup use the service client");
          rpcCalls.push({ name, args });
          if (stub.rpcError) return { data: null, error: { message: stub.rpcError } };
          if (name === "sign_in_allowed") return { data: stub.allowed ?? true, error: null };
          if (name === "sign_in_resolve")
            return { data: stub.email ? [{ user_id: "u1", email: stub.email }] : [], error: null };
          return { data: null, error: null };
        },
        auth: {
          signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
            assert.notEqual(key, "service", "the password check never uses the service key");
            signIns.push({ email, password });
            return password === (stub.goodPassword ?? "right")
              ? { data: { session: { access_token: "at", refresh_token: "rt" } }, error: null }
              : { data: { session: null }, error: { message: "Invalid login credentials" } };
          },
        },
        };
      },
    },
  };
}

function post(body: unknown, ip = "203.0.113.9") {
  return new Request("https://fn/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
    body: JSON.stringify(body),
  });
}

const BODY = { agencyCode: "evergreen-mo", username: " Sarah.Mitchell ", password: "right" };

test("a correct sign-in returns only the session, never the email", async () => {
  const run = deps({ email: "sarah.mitchell@evergreen.example" });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { access_token: "at", refresh_token: "rt" });
  assert.ok(!JSON.stringify(body).includes("@"), "no email in the response");
  assert.deepEqual(
    run.rpcCalls.map((c) => c.name),
    ["sign_in_allowed", "sign_in_resolve", "sign_in_clear"],
  );
  assert.equal(run.rpcCalls[2].args.p_key, accountKey("evergreen-mo", "sarah.mitchell"));
});

test("unknown username and wrong password give the same answer and both count as failures", async () => {
  const unknown = deps({ email: null });
  const wrong = deps({ email: "sarah.mitchell@evergreen.example" });
  const a = await handleSignIn(post(BODY), unknown.deps);
  const b = await handleSignIn(post({ ...BODY, password: "nope" }), wrong.deps);
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.deepEqual(await a.json(), await b.json());
  assert.deepEqual(await (await handleSignIn(post(BODY), deps({ email: null }).deps)).json(), {
    error: SIGN_IN_NOT_RECOGNIZED,
    code: "not_recognized",
  });
  for (const run of [unknown, wrong]) {
    const failure = run.rpcCalls.find((c) => c.name === "sign_in_record_failure");
    assert.deepEqual(failure?.args.p_keys, [accountKey("evergreen-mo", "sarah.mitchell"), "ip:203.0.113.9"]);
  }
  assert.equal(unknown.signIns.length, 0);
});

test("throttled callers are refused before the account is looked up", async () => {
  const run = deps({ allowed: false, email: "sarah.mitchell@evergreen.example" });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, SIGN_IN_THROTTLED);
  assert.deepEqual(run.rpcCalls.map((c) => c.name), ["sign_in_allowed"]);
  assert.deepEqual(run.rpcCalls[0].args.p_limits, [ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT]);
  assert.equal(run.signIns.length, 0);
});

test("missing fields are rejected without touching the database", async () => {
  const run = deps();
  const res = await handleSignIn(post({ agencyCode: "X", username: "", password: "p" }), run.deps);
  assert.equal(res.status, 400);
  assert.equal(run.rpcCalls.length, 0);
});

test("a database failure is a safe 500 with no detail", async () => {
  const run = deps({ rpcError: "relation private.sign_in_failures does not exist" });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(await res.json()).includes("relation"));
});

test("with a secret auth key, Auth is told the real user's IP", async () => {
  const run = deps({ email: "sarah.mitchell@evergreen.example" }, { SIGN_IN_AUTH_KEY: "sb_secret_x" });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 200);
  assert.deepEqual(run.authOptions, [
    {
      key: "sb_secret_x",
      options: { auth: { persistSession: false }, global: { headers: { "Sb-Forwarded-For": "203.0.113.9" } } },
    },
  ]);
});
