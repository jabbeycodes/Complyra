/**
 * A PRN result (#101) through the real hosted client, together with two rules
 * that reached main separately: reads name their columns (#718), and the shared
 * demo sign-in saves nothing (#720).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { DEMO_READ_ONLY_MESSAGE, demoReadOnlyFetch } from "./demoReadOnly";
import { HostedApi } from "./hostedApi";

type Row = Record<string, unknown>;
const REFUSED = { code: "25006", message: "cannot execute UPDATE in a read-only transaction", details: null, hint: null };

/** Functions that only read. */
const READS: string[] = [];

/** PostgREST in small: a read answers only the columns it asked for. `demo` refuses every write. */
function backend(tables: Record<string, Row[]>, functions: Record<string, (input: Row) => unknown>, demo = false) {
  const writes: { to: string; body: Row }[] = [];
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const serve: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const to = url.pathname.replace("/rest/v1/", "");
    if (to === "rpc/demo_writes_locked") return answer(demo);
    if (request.method === "GET") {
      const columns = (url.searchParams.get("select") ?? "*").split(",").map((column) => column.trim());
      const rows = (tables[to] ?? []).map((row) => columns[0] === "*" ? row : Object.fromEntries(columns.map((column) => [column, row[column]])));
      return answer(request.headers.get("Accept")?.includes("pgrst.object") ? rows[0] ?? null : rows);
    }
    const body = await request.json();
    if (READS.includes(to)) return answer(functions[to](body));
    writes.push({ to, body });
    return demo ? answer(REFUSED, 405) : answer(functions[to]?.(body) ?? null);
  };
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: demoReadOnlyFetch(serve) },
  }));
  Object.assign(api, {
    requireSession: async () => ({
      userId: "u1", agencyId: "a1", roleKey: "administrator", fullName: "Test Admin", email: "user@example.invalid",
      permissions: { "health.record": true },
    }),
  });
  return { api, writes };
}

const tables = () => ({
  individuals: [{ id: "i1", agency_id: "a1" }],
  medications: [{ id: "m1" }],
  prn_dose_logs: [{
    id: "d1", agency_id: "a1", medication_id: "m1", logged_on: "2027-01-01", logged_at: "2027-01-01T15:00:00Z", pills_used: 1,
    remaining_after: 9, logged_by: "Test Staff", reason: "Headache", result: null, result_at: null, result_by_name: null,
  }] as Row[],
});

test("a result goes to the database by dose, and is read back on that dose", async () => {
  const stored = tables();
  const { api, writes } = backend(stored, {
    "rpc/record_prn_result": ({ p_result }) => void Object.assign(stored.prn_dose_logs[0], {
      result: p_result, result_at: "2027-01-01T15:30:00Z", result_by_name: "Test Admin",
    }),
  });
  assert.equal((await api.listPrnDoses("i1"))[0].result, null);
  await api.recordPrnFollowup("d1", { result: " Better " });
  assert.deepEqual(writes, [{ to: "rpc/record_prn_result", body: { p_dose_id: "d1", p_result: "Better" } }]);
  const [dose] = await api.listPrnDoses("i1");
  assert.deepEqual([dose.result, dose.resultByName, dose.resultAt], ["Better", "Test Admin", "2027-01-01T15:30:00Z"]);
});

test("on the shared demo the result is refused in plain words and the dose still shows", async () => {
  const { api, writes } = backend(tables(), {}, true);
  await assert.rejects(() => api.recordPrnFollowup("d1", { result: "Better" }), { message: DEMO_READ_ONLY_MESSAGE });
  assert.deepEqual(writes.map((write) => write.to), ["rpc/record_prn_result"], "nothing else is attempted");
  assert.equal((await api.listPrnDoses("i1"))[0].result, null);
});
