/**
 * A health record review (#105) through the real hosted client, together with
 * the rule that the shared demo sign-in saves nothing (#720).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { DEMO_READ_ONLY_MESSAGE, demoReadOnlyFetch } from "./demoReadOnly";
import { HostedApi } from "./hostedApi";

type Row = Record<string, unknown>;
const REFUSED = { code: "25006", message: "cannot execute UPDATE in a read-only transaction", details: null, hint: null };

/** Functions that only read. */
const READS = ["rpc/health_entries_to_review"];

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

const ENTRY = {
  id: "e1", agency_id: "a1", individual_id: "i1", kind: "vitals", occurred_on: "2027-01-01", title: "Temp 102",
  details: { temperatureF: "102" }, flagged_abnormal: false, recorded_by_user_id: "u2", created_at: "2027-01-01T15:00:00Z",
};
const tables = { health_track_entries: [ENTRY], profiles: [{ id: "u2", full_name: "Test Staff" }] };
const waiting = { "rpc/health_entries_to_review": () => [ENTRY] };

test("a review goes to the database, then to Activity", async () => {
  const { api, writes } = backend(tables, waiting);
  await api.reviewHealthTrackEntry("e1", " Called the nurse. ");
  assert.deepEqual(writes[0], { to: "rpc/review_health_track_entry", body: { p_entry_id: "e1", p_note: "Called the nurse." } });
  assert.equal(writes.length, 2, "one review and one Activity entry");
});

test("on the shared demo the list still shows, and a review is refused in plain words", async () => {
  const { api, writes } = backend(tables, waiting, true);
  const [entry] = await api.listHealthEntriesToReview();
  assert.deepEqual([entry.id, entry.recordedByName], ["e1", "Test Staff"]);
  await assert.rejects(() => api.reviewHealthTrackEntry("e1", "Called the nurse."), { message: DEMO_READ_ONLY_MESSAGE });
  assert.deepEqual(writes.map((write) => write.to), ["rpc/review_health_track_entry"], "no Activity entry for a review that was not saved");
});
