import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForFunctions } from "./functionReadiness";

const BOOT_ERROR = () =>
  new Response(JSON.stringify({ code: "BOOT_ERROR", message: "Worker failed to boot" }), { status: 503 });

/** A fake backend and clock: each call takes the next answer, the last repeats. */
function backend(...answers: (() => Response)[]) {
  const calls: { url: string; method?: string }[] = [];
  let clock = 0;
  return {
    calls,
    options: {
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method });
        return (answers.length > 1 ? answers.shift()! : answers[0])();
      }) as unknown as typeof fetch,
      now: () => clock,
      sleep: async (ms: number) => { clock += ms; },
      log: () => {},
    },
  };
}

test("waits through a failed cold start, then goes on", async () => {
  const b = backend(BOOT_ERROR, () => { throw new TypeError("fetch failed"); }, () => new Response("ok"));
  await waitForFunctions("http://127.0.0.1:54321", ["sign-in"], b.options);
  assert.equal(b.calls.length, 3);
  assert.deepEqual(b.calls[0], { url: "http://127.0.0.1:54321/functions/v1/sign-in", method: "OPTIONS" });
});

test("checks every function named", async () => {
  const b = backend(() => new Response("ok"));
  await waitForFunctions("http://127.0.0.1:54321", ["sign-in", "invite-member"], b.options);
  assert.deepEqual(b.calls.map((c) => c.url.split("/").pop()), ["sign-in", "invite-member"]);
});

test("a function that never starts still fails, and says why", async () => {
  const b = backend(BOOT_ERROR);
  await assert.rejects(
    waitForFunctions("http://127.0.0.1:54321", ["sign-in"], b.options),
    /sign-in did not start.*503.*BOOT_ERROR/,
  );
});

test("a function that does not exist fails at once", async () => {
  const b = backend(() => new Response("Function not found", { status: 404 }));
  await assert.rejects(waitForFunctions("http://127.0.0.1:54321", ["typo"], b.options), /404 Function not found/);
  assert.equal(b.calls.length, 1);
});
