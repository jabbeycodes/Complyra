/**
 * The hosted half of charging approved leave. The database charges it with the
 * approval (20261230230000_leave_balance_of_record.sql, proven in
 * supabase/tests/leave_balance_of_record.sql). Migrations reach the hosted
 * database separately from the app, so the app still charges when the database
 * has not, and leaves it alone when it has. The real supabase-js client runs
 * against an in-memory network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";

type Row = Record<string, unknown>;

/** A hosted project holding one 16-hour PTO request. */
function hosted(opts: { status: string; databaseCharges: boolean; ledger?: Row[]; chargeRace?: boolean }) {
  const request: Row = {
    id: "r1", agency_id: "a1", staff_id: "dsp", kind: "pto", starts_on: "2099-06-01", ends_on: "2099-06-02",
    status: opts.status, total_hours: 16, reason: "",
  };
  const ledger: Row[] = [...(opts.ledger ?? [])];
  const entry = (kind: "debit" | "restore"): Row => ({
    id: kind, agency_id: "a1", staff_id: "dsp", leave_type: "pto", period_start: "2026-12-30", accrued: 0,
    used: kind === "debit" ? 16 : 0, adjustment: kind === "restore" ? 16 : 0, submission_key: `time-off:r1:${kind}`,
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const client = createClient("https://example.invalid", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const table = new URL(String(input)).pathname.replace("/rest/v1/", "");
        const method = init?.method ?? "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Row) : {};
        const one = new Headers(init?.headers).get("Accept")?.includes("vnd.pgrst.object");
        if (table === "hr_time_off_requests") {
          if (method === "PATCH") {
            Object.assign(request, body);
            if (opts.databaseCharges) ledger.push(entry(body.status === "approved" ? "debit" : "restore"));
          }
          return json(one ? request : [request]);
        }
        if (table === "hr_accrual_ledger") {
          if (method === "GET") return json(opts.chargeRace ? [] : ledger);
          if (ledger.some((e) => e.submission_key === body.submission_key)) {
            return json({ code: "23505", message: "duplicate key" }, 409);
          }
          ledger.push(body);
          return json(one ? body : [body], 201);
        }
        return json(one ? {} : [], method === "POST" ? 201 : 200);
      },
    },
  });
  const net = () => ledger.reduce((n, e) => n + Number(e.accrued ?? 0) - Number(e.used ?? 0) + Number(e.adjustment ?? 0), 0);
  return { store: new SupabaseHrStore(client, "a1", "manager"), ledger, net };
}

test("approving: the database charged the leave, so the app neither charges it again nor reports an error", async () => {
  const { store, ledger, net } = hosted({ status: "pending", databaseCharges: true });
  assert.equal((await store.decideTimeOffRequest("r1", true)).status, "approved");
  assert.equal(ledger.length, 1);
  assert.equal(net(), -16);
});

test("approving before the migration is applied: the app charges the leave", async () => {
  const { store, net } = hosted({ status: "pending", databaseCharges: false });
  await store.decideTimeOffRequest("r1", true);
  assert.equal(net(), -16);
});

test("approving: a charge the app could not see yet is still not an error", async () => {
  const { store, net } = hosted({ status: "pending", databaseCharges: true, chargeRace: true });
  assert.equal((await store.decideTimeOffRequest("r1", true)).status, "approved");
  assert.equal(net(), -16);
});

const CHARGED: Row = { id: "d", leave_type: "pto", used: 16, submission_key: "time-off:r1:debit" };

for (const databaseCharges of [true, false]) {
  test(`cancelling approved leave gives the hours back once (${databaseCharges ? "database" : "app"} posts it)`, async () => {
    const { store, net } = hosted({ status: "approved", databaseCharges, ledger: [CHARGED] });
    assert.equal((await store.cancelTimeOffRequest("r1", { reason: "Plans changed" })).status, "cancelled");
    assert.equal(net(), 0);
  });
}

test("cancelling leave that was never charged gives nothing back", async () => {
  const { store, ledger } = hosted({ status: "approved", databaseCharges: false });
  await store.cancelTimeOffRequest("r1", { reason: "Plans changed" });
  assert.deepEqual(ledger, []);
});
