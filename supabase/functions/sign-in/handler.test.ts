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
  THROTTLE_WINDOW_MINUTES,
  accountKey,
  handleSignIn,
  notRecognizedMessage,
  userKey,
} from "./handler.ts";
import {
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_LOCK_MINUTES,
  SIGN_IN_LOCKED_MESSAGE,
  signInFailedMessage,
} from "../../../src/data/signInLockout.ts";

interface Stub {
  allowed?: boolean;
  email?: string | null;
  goodPassword?: string;
  rpcError?: string;
  /** Failures in the typed bucket AFTER this try is recorded. */
  failuresAfter?: number;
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
          if (name === "sign_in_failure_count") return { data: stub.failuresAfter ?? 1, error: null };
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
    ["sign_in_resolve", "sign_in_allowed", "sign_in_clear", "sign_in_clear"],
  );
  assert.equal(run.rpcCalls[2].args.p_key, accountKey("evergreen-mo", "sarah.mitchell"));
  assert.equal(run.rpcCalls[3].args.p_key, userKey("u1"), "success also clears the account's own bucket");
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
    attemptsLeft: 4,
  });
  const acct = accountKey("evergreen-mo", "sarah.mitchell");
  assert.deepEqual(unknown.rpcCalls.find((c) => c.name === "sign_in_record_failure")?.args.p_keys,
    [acct, "ip:203.0.113.9"]);
  assert.deepEqual(wrong.rpcCalls.find((c) => c.name === "sign_in_record_failure")?.args.p_keys,
    [acct, "ip:203.0.113.9", userKey("u1")], "a real account also counts against its own bucket");
  for (const run of [unknown, wrong]) {
    assert.deepEqual(run.rpcCalls.find((c) => c.name === "sign_in_failure_count")?.args,
      { p_key: acct, p_window_minutes: THROTTLE_WINDOW_MINUTES }, "the warning reads the typed bucket only");
  }
  assert.equal(unknown.signIns.length, 0);
});

test("a locked account is refused before the password is checked — even the right one", async () => {
  const run = deps({ allowed: false, email: "sarah.mitchell@evergreen.example" });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, SIGN_IN_THROTTLED);
  assert.deepEqual(run.rpcCalls.map((c) => c.name), ["sign_in_resolve", "sign_in_allowed"]);
  assert.deepEqual(run.rpcCalls[1].args.p_keys,
    [accountKey("evergreen-mo", "sarah.mitchell"), "ip:203.0.113.9", userKey("u1")]);
  assert.deepEqual(run.rpcCalls[1].args.p_limits, [ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT, ACCOUNT_FAILURE_LIMIT]);
  assert.equal(run.signIns.length, 0);
});

test("an unknown name is throttled on the typed and network buckets only", async () => {
  const run = deps({ allowed: false, email: null });
  const res = await handleSignIn(post(BODY), run.deps);
  assert.equal(res.status, 429);
  assert.deepEqual(run.rpcCalls[1].args.p_limits, [ACCOUNT_FAILURE_LIMIT, IP_FAILURE_LIMIT]);
});

test("T495: the kiosk standard — 5 tries, a warning at 2 left, locked on the 5th", async () => {
  assert.equal(ACCOUNT_FAILURE_LIMIT, 5);
  assert.equal(THROTTLE_WINDOW_MINUTES, 15);
  const answers = [];
  for (let n = 1; n <= 5; n += 1) {
    const res = await handleSignIn(post({ ...BODY, password: "nope" }),
      deps({ email: "sarah.mitchell@evergreen.example", failuresAfter: n }).deps);
    answers.push({ status: res.status, ...(await res.json()) });
  }
  assert.deepEqual(answers.map((a) => a.status), [401, 401, 401, 401, 429]);
  assert.equal(answers[0].error, SIGN_IN_NOT_RECOGNIZED, "no warning while plenty of tries remain");
  assert.equal(answers[1].error, SIGN_IN_NOT_RECOGNIZED);
  assert.match(answers[2].error, /2 more tries before sign-in is paused for 15 minutes\.$/);
  assert.match(answers[3].error, /1 more try before sign-in is paused for 15 minutes\.$/);
  assert.equal(answers[4].error, SIGN_IN_THROTTLED, "the 5th failure says it is locked now");
  assert.equal(answers[4].code, "throttled");
});

test("the edge function and the app agree on the lockout numbers and wording", () => {
  assert.equal(ACCOUNT_FAILURE_LIMIT, SIGN_IN_FAILURE_LIMIT);
  assert.equal(THROTTLE_WINDOW_MINUTES, SIGN_IN_LOCK_MINUTES);
  assert.equal(SIGN_IN_THROTTLED, SIGN_IN_LOCKED_MESSAGE);
  for (const left of [0, 1, 2, 3, 4, 5]) assert.equal(notRecognizedMessage(left), signInFailedMessage(left));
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
