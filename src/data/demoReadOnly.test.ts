/** What a visitor on the shared demo sees when a save is refused. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { DEMO_READ_ONLY_MESSAGE, demoReadOnlyFetch } from "./demoReadOnly";

const REFUSED = { code: "25006", message: "cannot execute UPDATE in a read-only transaction", details: null, hint: null };
const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A server that refuses every table write; `locked` is its answer about the caller. */
function backend(locked: unknown) {
  const asked: { url: string; auth: string | null }[] = [];
  const serve: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    asked.push({ url: request.url, auth: request.headers.get("Authorization") });
    if (request.url.endsWith("/rpc/demo_writes_locked")) return answer(locked);
    return request.method === "GET" ? answer([]) : answer(REFUSED, 405);
  };
  const client = createClient("http://backend.test", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: demoReadOnlyFetch(serve) },
  });
  return { client, asked };
}

test("a refused save on the shared demo says so in plain words", async () => {
  const { client, asked } = backend(true);
  const { error } = await client.from("sites").update({ name: "x" }).eq("id", "1");
  assert.equal(error?.message, DEMO_READ_ONLY_MESSAGE);
  assert.equal(error?.code, "25006", "the code stays, for callers that look at it");
  assert.equal(asked[1].auth, asked[0].auth, "the server is asked about the same caller");
  assert.match(DEMO_READ_ONLY_MESSAGE, /shared demo/);
  assert.doesNotMatch(DEMO_READ_ONLY_MESSAGE, /transaction|execute|SQL/i);
});

test("a refused file on the shared demo says the same", async () => {
  // Storage answers a read-only refusal in its own words, without the code.
  const words = "The database is currently in read-only mode. Please try again later.";
  const upload = (locked: boolean) => {
    const serve: typeof fetch = async (input) =>
      String(input).endsWith("/rpc/demo_writes_locked") ? answer(locked) : answer({ statusCode: "503", error: "x", message: words }, 503);
    return createClient("http://backend.test", "anon", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: demoReadOnlyFetch(serve) },
    }).storage.from("agency-assets").upload("a.png", new Blob(["x"]));
  };
  assert.equal((await upload(true)).error?.message, DEMO_READ_ONLY_MESSAGE);
  assert.equal((await upload(false)).error?.message, words);
});

test("a database that stopped saving for another reason is not called a demo", async () => {
  // Supabase also answers 25006 to everyone when a project runs out of disk.
  const { client } = backend(false);
  const { error } = await client.from("sites").update({ name: "x" }).eq("id", "1");
  assert.equal(error?.message, REFUSED.message);
});

test("reads and other refusals pass through without a second question", async () => {
  const asked: string[] = [];
  const serve: typeof fetch = async (input) => {
    asked.push(String(input));
    return answer({ code: "42501", message: "denied" }, 403);
  };
  const response = await demoReadOnlyFetch(serve)("http://backend.test/rest/v1/sites");
  assert.deepEqual(await response.json(), { code: "42501", message: "denied" });
  assert.equal(asked.length, 1);
});

/** HostedApi over a signed-in stub whose server refuses `refuse`. */
function demoApi(refuse: string) {
  const session = { userId: "u1", agencyId: "a1", roleKey: "administrator", email: "demo@example.invalid", permissions: {} };
  const calls: string[] = [];
  const client = {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: async () => (calls.push("signInWithPassword"), { error: null }),
      updateUser: async () => (calls.push("updateUser"), { error: { message: "Database error updating user" } }),
    },
    rpc: async (name: string) => {
      calls.push(name);
      if (name === "demo_writes_locked") return { data: true, error: null };
      return name === refuse ? { data: null, error: REFUSED } : { data: null, error: null };
    },
    from: (table: string) => { throw new Error(`unexpected read of ${table}`); },
  };
  const api = new HostedApi(client as never);
  Object.assign(api, {
    requireSession: async () => session,
    sweepOperatingReminders: async () => [],
    fetchNotificationWindow: async () => [],
  });
  return { api, calls };
}

test("the bell still opens when the demo refuses the reminder check", async () => {
  const { api, calls } = demoApi("sweep_consent_alerts");
  assert.deepEqual(await api.listNotifications(), []);
  assert.equal(calls.filter((name) => name === "retire_stale_consent_notices").length, 0, "nothing else is attempted");
});

test("changing the demo password is refused before anything is sent", async () => {
  const { api, calls } = demoApi("");
  await assert.rejects(() => api.changePassword("published-one", "another-one"), { message: DEMO_READ_ONLY_MESSAGE });
  assert.deepEqual(calls, ["demo_writes_locked"]);
});
