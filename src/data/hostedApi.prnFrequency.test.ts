import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

type Internals = {
  raisePrnFrequencyReview(session: SessionUser, med: { id: string; agencyId: string; name: string }, line: number): Promise<void>;
};
function setup(count: number | null, error: unknown = null) {
  const calls: Array<Record<string, unknown>> = [];
  const filters: unknown[][] = [];
  const query = {
    select: () => query,
    eq: (...a: unknown[]) => (filters.push(a), query),
    gte: (...a: unknown[]) => (filters.push(a), Promise.resolve({ count, error })),
  };
  const client = {
    from: () => query,
    rpc: async (_n: string, args: Record<string, unknown>) => (calls.push(args), { data: [], error: null }),
  } as unknown as SupabaseClient;
  return { api: new HostedApi(client) as unknown as Internals, calls, filters };
}
const session = { userId: "u", permissions: { "clinical.view": true }, mustChangePassword: false } as unknown as SessionUser;
const med = { id: "m1", agencyId: "a1", name: "Ibuprofen" };

test("the nurse is told when uses in 7 days reach the agency's line", async () => {
  const { api, calls, filters } = setup(3);
  await api.raisePrnFrequencyReview(session, med, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].p_type, "med.prn_frequency");
  assert.equal(calls[0].p_role_key, "nurse");
  assert.match(String(calls[0].p_body), /3 times in the last 7 days/);
  assert.deepEqual(filters.slice(0, 2), [["agency_id", "a1"], ["medication_id", "m1"]]);
});
test("below the line, nothing is sent", async () => {
  const { api, calls } = setup(2);
  await api.raisePrnFrequencyReview(session, med, 3);
  assert.equal(calls.length, 0);
});
test("a failed count never fails the dose that was already saved", async () => {
  const { api, calls } = setup(null, { message: "down" });
  await api.raisePrnFrequencyReview(session, med, 3);
  assert.equal(calls.length, 0);
});
