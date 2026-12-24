import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { CONVERSATION_START_FAILED, SITE_GROUP_MANAGED_MESSAGE } from "./messaging";
import type { SessionUser } from "./types";

/**
 * T2 (partner QA 2026-12-06; DSP, HM and PM seats): starting a conversation
 * showed the raw "new row violates row-level security policy for table
 * message_threads". Creation now goes through ONE create_message_thread RPC
 * (thread + participants + first message atomically, 20261217220000), and
 * no database text ever reaches the screen: only plain sentences the RPC
 * raises itself (P0001) pass through; anything else shows the plain
 * fallback and the detail is logged.
 *
 * Test design carried over from PR #416 (superseded), adapted.
 */

const RLS_ERROR = {
  code: "42501",
  message: 'new row violates row-level security policy for table "message_threads"',
  details: null,
  hint: null,
};

function stubClient(
  rpcResult: { data: unknown; error: unknown },
  threadRow: Record<string, unknown> = {},
) {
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
            last_message_at: "2026-12-07T12:00:00Z", kind: "direct", site_id: null,
            ...threadRow,
          }]
        : table === "messages"
          ? [{
              id: "message-1", thread_id: "thread-1", agency_id: "agency-1",
              sender_id: "user-1", kind: "user", body: "Hello",
              created_at: "2026-12-07T12:00:01Z",
            }]
          : table === "message_participants"
            ? [{
                thread_id: "thread-1", agency_id: "agency-1", user_id: "user-1",
                added_by: null, added_at: "2026-12-07T12:00:00Z",
                last_read_at: "2026-12-07T12:00:00Z", hidden_at: null,
              }]
            : [];
    builder.then = (resolve: (value: unknown) => void) => resolve({ data: rows, error: null });
    builder.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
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

function hostedApi(
  rpcResult: { data: unknown; error: unknown },
  roleKey = "dsp",
  threadRow: Record<string, unknown> = {},
) {
  const { client, calls } = stubClient(rpcResult, threadRow);
  const api = new HostedApi(client);
  const internals = api as unknown as {
    requireSession(): Promise<SessionUser>;
    messagingMemberships(): Promise<Record<string, unknown>[]>;
    messagePeople(): Promise<{ names: Map<string, string>; roles: Map<string, string> }>;
    emitMessageNotification(): Promise<void>;
  };
  internals.requireSession = async () =>
    ({ userId: "user-1", agencyId: "agency-1", roleKey, role: roleKey === "dsp" ? "dsp" : "manager", fullName: "Staff" }) as SessionUser;
  internals.messagingMemberships = async () => [
    { user_id: "user-1" }, { user_id: "user-2" }, { user_id: "user-3" },
  ];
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

for (const roleKey of ["dsp", "house_manager", "program_manager"]) {
  test(`a ${roleKey} seat starts a conversation through ONE create_message_thread RPC, never a RETURNING insert`, async () => {
    const { api, calls } = hostedApi({ data: "thread-1", error: null }, roleKey);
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
}

test("a raw database refusal shows plain language and logs the detail instead", async () => {
  const { api } = hostedApi({ data: null, error: RLS_ERROR });
  const { result, logged } = await quietly(() =>
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
  );
  assert.ok("error" in result, "creation must fail");
  assert.equal(result.error.message, CONVERSATION_START_FAILED);
  assert.doesNotMatch(result.error.message, /row-level security|message_threads|violates|policy/i);
  assert.equal(logged.length, 1, "the detail is logged once");
  assert.match(JSON.stringify(logged[0]), /row-level security/);
});

test("a plain refusal the RPC raises itself (P0001) reaches the person as written", async () => {
  const { api } = hostedApi({
    data: null,
    error: { code: "P0001", message: "Choose staff members in this agency who can use messaging.", details: null, hint: null },
  });
  await assert.rejects(
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
    /^Error: Choose staff members in this agency who can use messaging\.$/,
  );
});

test("a P0001 error that still carries database text is not passed through", async () => {
  const { api } = hostedApi({
    data: null,
    error: { code: "P0001", message: 'new row violates row-level security policy for table "messages"', details: null, hint: null },
  });
  const { result } = await quietly(() =>
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
  );
  assert.ok("error" in result);
  assert.equal(result.error.message, CONVERSATION_START_FAILED);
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
  const { result } = await quietly(() =>
    api.createMessageThread({ recipientUserIds: ["user-2"], body: "Hello" }),
  );
  assert.deepEqual(result, { value: "thread-1" });
});

test("D67: nobody adds a person to a house group by hand", async () => {
  const { api, calls } = hostedApi({ data: null, error: null }, "house_manager", {
    kind: "site_group", site_id: "site-1", created_by: null, subject: "Maple House",
  });
  await assert.rejects(api.addThreadParticipant("thread-1", "user-3"), (err: Error) => {
    assert.equal(err.message, SITE_GROUP_MANAGED_MESSAGE);
    return true;
  });
  assert.deepEqual(calls.writes, []);
});

test("D67: a house group row maps its kind and site, and a null creator safely", async () => {
  const { api } = hostedApi({ data: null, error: null }, "dsp", {
    kind: "site_group", site_id: "site-1", created_by: null, subject: "Maple House",
  });
  const detail = await api.getMessageThread("thread-1");
  assert.equal(detail.kind, "site_group");
  assert.equal(detail.siteId, "site-1");
  assert.equal(detail.title, "Maple House");
  assert.equal(detail.createdBy, "");
});
