/**
 * Per-person work runs side by side (full test, 2026-12-05). Loading the
 * workspace set up each Individual's renewal and training rows one person
 * at a time, and the staff clearance list read each staff member's
 * training one person at a time — about 4 and 5 seconds on the demo
 * agency. Setup requests now overlap; the clearance list is one group read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";

const AGENCY = "agency-1";

function fakeClient(rowsByTable: Record<string, unknown[]>) {
  const inFlight = new Map<string, number>();
  const maxInFlight = new Map<string, number>();
  const reads = new Map<string, number>();
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of [
      "select", "eq", "neq", "is", "in", "gte", "lte", "lt", "gt", "or", "not",
      "order", "limit", "range", "contains", "filter", "match", "ilike",
    ]) {
      chain[m] = () => chain;
    }
    const settle = async (single: boolean) => {
      const now = (inFlight.get(table) ?? 0) + 1;
      inFlight.set(table, now);
      reads.set(table, (reads.get(table) ?? 0) + 1);
      maxInFlight.set(table, Math.max(maxInFlight.get(table) ?? 0, now));
      await new Promise((r) => setTimeout(r, 5));
      inFlight.set(table, (inFlight.get(table) ?? 1) - 1);
      const rows = rowsByTable[table] ?? [];
      return { data: single ? (rows[0] ?? null) : rows, error: null, count: rows.length };
    };
    chain.maybeSingle = () => settle(true);
    chain.single = () => settle(true);
    chain.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      settle(false).then(ok, bad);
    for (const m of ["insert", "upsert", "update", "delete"]) {
      chain[m] = () => chain;
    }
    return chain;
  };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: "admin-1", email: "a@example.invalid" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async (name: string) =>
      name === "login_context"
        ? {
            data: {
              profile: { id: "admin-1", full_name: "Admin", email: "a@example.invalid", username: "admin" },
              membership: { agency_id: AGENCY, role: "administrator", role_key: "administrator", site_id: null },
              agency: { id: AGENCY, name: "Agency", agency_code: "AG-MO", status: "active" },
            },
            error: null,
          }
        : name === "agency_scorecard"
          ? { data: { score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 }, error: null }
          : { data: null, error: null },
    from,
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  } as unknown as SupabaseClient;
  return { client, maxInFlight, reads };
}

test("the staff clearance list reads every staff member's training at once", async () => {
  const members = ["s1", "s2", "s3", "s4"].map((id) => ({ user_id: id, site_id: null, role_key: "dsp" }));
  const { client, reads } = fakeClient({ memberships: members });
  const api = new HostedApi(client);
  const rows = await api.listStaffNeedingClearance();
  assert.equal(rows.length, 4);
  // One read for the whole list (trainingProfileBatch), not one per person.
  assert.equal(reads.get("training_requirements"), 1);
});

test("workspace setup prepares each Individual at the same time", async () => {
  const individuals = ["i1", "i2", "i3"].map((id) => ({
    id,
    agency_id: AGENCY,
    site_id: "site-1",
    full_name: `Person ${id}`,
    status: "active",
  }));
  const { client, maxInFlight } = fakeClient({
    individuals,
    sites: [{ id: "site-1", agency_id: AGENCY, program_id: "p1", name: "Home A" }],
  });
  const api = new HostedApi(client);
  const session = await api.getSession();
  await api.loadWorkspace(session!);
  assert.ok(
    (maxInFlight.get("clinical_renewals") ?? 0) > 1,
    `renewal setup ran one person at a time (max in flight ${maxInFlight.get("clinical_renewals")})`,
  );
});
