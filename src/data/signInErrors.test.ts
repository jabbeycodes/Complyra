import { test } from "node:test";
import assert from "node:assert/strict";
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LOGIN_FAILED_MESSAGE, LOGIN_RETRY_MESSAGE } from "./types";

/**
 * What the sign-in screen says when the sign-in function answers non-2xx. Only
 * the function's own "not recognized" may blame what the person typed. The
 * platform answers in its place when it cannot start (BOOT_ERROR), and that
 * used to read as a wrong password.
 */
async function shown(error: unknown): Promise<string> {
  const api = new HostedApi({
    functions: { invoke: async () => ({ data: null, error }) },
  } as unknown as SupabaseClient);
  return api.signIn({ agencyCode: "EVERGREEN-MO", username: "any.name", password: "typed-correctly" }).then(
    () => assert.fail("expected signIn to reject"),
    (reason: Error) => reason.message,
  );
}

function http(status: number, body: unknown) {
  return new FunctionsHttpError(
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
  );
}

test("a function that could not start is our problem, not a wrong password", async () => {
  for (const [status, body] of [
    [503, { code: "BOOT_ERROR", message: "Worker failed to boot (please check logs)" }],
    [546, { code: "WORKER_LIMIT", message: "Worker failed to respond due to a resource limit (please check logs)" }],
    [500, { code: "WORKER_ERROR", message: "Function exited due to an error (please check logs)" }],
    [502, "<html>Bad gateway</html>"],
    [504, ""],
    [500, "null"],
  ] as const) {
    assert.equal(await shown(http(status, body)), LOGIN_RETRY_MESSAGE, `status ${status}`);
  }
});

test("the function's own answers are unchanged", async () => {
  const warning = `${LOGIN_FAILED_MESSAGE} 2 more tries before sign-in is paused for 15 minutes.`;
  assert.equal(await shown(http(401, { code: "not_recognized", error: LOGIN_FAILED_MESSAGE })), LOGIN_FAILED_MESSAGE);
  assert.equal(await shown(http(401, { code: "not_recognized", error: warning })), warning);
  assert.equal(await shown(http(401, { code: "not_recognized", error: "unexpected text" })), LOGIN_FAILED_MESSAGE);
  assert.equal(await shown(http(400, { code: "invalid_input", error: LOGIN_FAILED_MESSAGE })), LOGIN_FAILED_MESSAGE);
  assert.equal(await shown(http(429, { code: "throttled", error: "Sign-in is paused." })), "Sign-in is paused.");
  assert.equal(await shown(http(500, { code: "server_error", error: "raw" })), LOGIN_RETRY_MESSAGE);
  assert.equal(await shown(new FunctionsFetchError(new Error("offline"))), LOGIN_RETRY_MESSAGE);
});
