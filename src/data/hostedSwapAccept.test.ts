/**
 * Accepting a shift swap on the hosted app: what is sent, and what the person
 * reads when the yes cannot be taken. The rules live in the database
 * (shift_swap_acceptance.sql); the board is tested on the demo store. This is
 * the join between them: the real supabase-js client, with the network replaced.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";

const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const SWAP = {
  id: "swap-1", agency_id: "agency-h", requester_id: "one", offered_shift_id: "offered", requested_shift_id: null,
  target_staff_id: "two", status: "pending", accepted_at: null, created_at: soon(-2), updated_at: soon(-2),
};
const OFFERED = { id: "offered", agency_id: "agency-h", site_id: "s", staff_id: "one", title: "Day", starts_at: soon(24), ends_at: soon(32), status: "published" };
/** What PostgREST answers when an update that expects one row changed none. */
const NO_ROW = { status: 406, body: { code: "PGRST116", message: "Cannot coerce the result to a single JSON object", details: "The result contains 0 rows", hint: null } };

function hosted(input: { swap?: object; busy?: object[]; save: { status?: number; body: unknown } }) {
  const saves: Record<string, unknown>[] = [];
  const client = createClient("https://example.invalid", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (address, init) => {
        const url = new URL(String(address));
        let answer: { status?: number; body: unknown };
        if ((init?.method ?? "GET") !== "GET") {
          saves.push(JSON.parse(String(init!.body)));
          answer = input.save;
        } else if (url.pathname.endsWith("/hr_shift_swaps")) answer = { body: { ...SWAP, ...input.swap } };
        else answer = { body: url.searchParams.has("id") ? OFFERED : (input.busy ?? []) };
        return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "Content-Type": "application/json" } });
      },
    },
  });
  return { saves, store: new SupabaseHrStore(client, "agency-h", "two") };
}

test("a yes names only the person, leaves the time to the server, and stays pending", async () => {
  const stamped = soon(0);
  const { saves, store } = hosted({ save: { body: { ...SWAP, accepted_at: stamped } } });
  const saved = await store.claimShiftSwap("swap-1", "two");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].target_staff_id, "two");
  assert.ok(!("accepted_at" in saves[0]) && !("status" in saves[0]) && !("requested_shift_id" in saves[0]));
  assert.deepEqual([saved.acceptedAt, saved.status], [stamped, "pending"]);
});

test("a swap already accepted, or one they already work through, is refused before anything is sent", async () => {
  const again = hosted({ swap: { accepted_at: soon(-1) }, save: { body: SWAP } });
  await assert.rejects(() => again.store.claimShiftSwap("swap-1", "two"), /^Error: You already accepted this swap\.$/);
  const busy = hosted({ busy: [{ ...OFFERED, id: "mine", staff_id: "two" }], save: { body: SWAP } });
  await assert.rejects(() => busy.store.claimShiftSwap("swap-1", "two"), /already working/);
  assert.equal(again.saves.length + busy.saves.length, 0);
});

test("a swap taken or withdrawn in the same moment says so in plain words", async () => {
  const { store } = hosted({ save: NO_ROW });
  await assert.rejects(
    () => store.claimShiftSwap("swap-1", "two"),
    /^Error: This swap changed while you were answering\. It may have been accepted, withdrawn or decided already\.$/,
  );
});

test("T807: shifts are read by id within the agency, in batches, and not at all for no ids", async () => {
  const asked: URLSearchParams[] = [];
  const client = createClient("https://example.invalid", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (address) => {
        asked.push(new URL(String(address)).searchParams);
        return new Response(JSON.stringify([OFFERED]), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    },
  });
  const store = new SupabaseHrStore(client, "agency-h", "two");
  assert.deepEqual(await store.listShiftsById([]), []);
  assert.equal(asked.length, 0);
  const rows = await store.listShiftsById(Array.from({ length: 101 }, (_, i) => `s${i}`));
  assert.equal(rows[0].id, "offered");
  assert.deepEqual(asked.map((q) => q.get("id")!.split(",").length), [100, 1]);
  assert.ok(asked.every((q) => q.get("agency_id") === "eq.agency-h"));
});
