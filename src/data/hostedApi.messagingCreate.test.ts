import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { CONVERSATION_START_FAILED } from "./messaging";
import type { SessionUser } from "./types";

/**
 * T2 (partner QA 2026-12-06): starting a conversation showed users the raw
 * "new row violates row-level security policy for table message_threads".
 * Creation now goes through ONE create_message_thread RPC (thread +
 * participants + first message atomically), and any failure the form could
 * not prevent shows plain language while the detail is only logged.
 */

const RLS_ERROR = {
  code: "42501",
  message: 'new row violates row-level security policy for table "message_threads"',
  details: null,
  hint: null,
};

function stubClient(rpcResult: { data: unknown; error: unknown }) {
  const calls: { rpc: { name: string; args: Record<string, unknown> }[]; writes: string[] } = {
    rpc: [],
    writes: [],
  };
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "order", "limit"]) {
      builder[method] = () => builder;
    }
    const rows =
      table === "message_threads"
        ? [{
            id: "thread-1", agency_id: "agency-1", subject: "", individual_id: null,
            created_by: "user-1", created_at: "2026-12-07T12:00:00Z",
            last_message_at: "2026-12-07T12:00:00Z",
          }]
        : table === "messages"
          ? [{
              id: "message-1", thread_id: "thread-1", agency_id: "agency-1",
              sender_id: "user-1", kind: "user", body: "Hello",
              created_at: "2026-12-07T12:00:01Z",
            }]
          : [];
    builder.then = (resolve: (value: unknown) => void) => resolve({ data: rows, error: null });
    for (const method of ["insert", "update", "upsert", "delete"]) {
      builder[method] = () => {
        calls.writes.push(`${method} ${table}`);
        return builder;
      };
    }
    return builder;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.rpc.push({ name, args });
    return rpcResult;
  };
  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}

function hostedApi(rpcResult: { data: unknown; error: unknown }) {
  const { client, calls } = stubClient(rpcResult);
  const api = new HostedApi(client);
  const internals = api as unknown as {
    requireSession(): Promise<SessionUser>;
    messagingMemberships(): Promise<Record<string, unknown>[]>;
    messagePeople(): Promise<{ names: Map<string, string>; roles: Map<string, string> }>;
    emitMessageNotification(): Promise<void>;
  };
  internals.requireSession = async () =>
    ({ userId: "user-1", agencyId: "agency-1", roleKey: "dsp", role: "dsp", fullName: "Staff" }) as SessionUser;
  internals.messagingMemberships = async () => [{ user_id: "user-1" }, { user_id: "user-2" }];
  internals.messagePeople = async () => ({ names: new Map(), roles: new Map() });
  internals.emitMessageNotification = async () => {};
  return { api, calls };
}

async function quietly<T>(run: () => Promise<T>) {
  const original = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    return { result: await run().then((value) => ({ value }), (error: Error) => ({ error })), logged };
  } finally {
    console.error = original;
  }
}

test("a conversation is created through ONE create_message_thread RPC, never a RETURNING insert", async () => {
  const { api, calls } = hostedApi({ data: "thread-1", error: null });
  const threadId = await api.createMessageThread({
    recipientUserIds: ["user-2"],
    subject: " Shift swap ",
    body: " Can you cover Saturday? ",
  });
  assert.equal(threadId, "thread-1");
  assert.deepEqual(calls.rpc.map((call) => call.name), ["create_message_thread"]);
  assert.deepEqual(calls.rpc[0].args, {
    p_agency_id: "agency-1",
    p_recipient_ids: ["user-2"],
    p_subject: "Shift swap",
    p_body: "Can you cover Saturday?",
    p_individual_id: null,
  });
  assert.deepEqual(calls.writes, [], "no direct table writes from the client");
});

test("a database refusal shows plain language and logs the detail instead", async () => {
  const { api } = hostedApi({ data: null, error: RLS_ERROR });
  const { result, logged } = await quietly(() =>
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
  );
  assert.ok("error" in result, "creation must fail");
  assert.equal(result.error.message, CONVERSATION_START_FAILED);
  assert.doesNotMatch(result.error.message, /row-level security|message_threads|violates/i);
  assert.equal(logged.length, 1, "the detail is logged once");
  assert.match(JSON.stringify(logged[0]), /row-level security/);
});

test("an unexpected empty RPC result is a failure, in plain language", async () => {
  const { api } = hostedApi({ data: null, error: null });
  const { result } = await quietly(() =>
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
  );
  assert.ok("error" in result);
  assert.equal(result.error.message, CONVERSATION_START_FAILED);
});

test("form mistakes keep their specific plain-language message and send nothing", async () => {
  const { api, calls } = hostedApi({ data: "thread-1", error: null });
  await assert.rejects(
    api.createMessageThread({ recipientUserIds: ["outsider"], body: "Hello" }),
    /Choose staff members in this agency who can use messaging\./,
  );
  await assert.rejects(
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "   " }),
    /Write a message first\./,
  );
  assert.equal(calls.rpc.length, 0);
});

test("a notification hiccup after a successful create does not report failure", async () => {
  const { api } = hostedApi({ data: "thread-1", error: null });
  (api as unknown as { messagePeople(): Promise<never> }).messagePeople = async () => {
    throw new Error("network down");
  };
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(
      await api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
      "thread-1",
    );
  } finally {
    console.warn = originalWarn;
  }
});
