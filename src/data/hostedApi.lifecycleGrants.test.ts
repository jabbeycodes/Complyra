/**
 * T455 / T456 review (PR #503): a per-person grant of individuals.discharge
 * or individuals.transfer reaches the HOSTED session. The session is built
 * from login_context + the role's permissions + the person's own active
 * hr_staff_permission_grants rows (the select policy shows a person their own
 * rows); pipelineGrantOverlay turns each grantable key on. A house manager
 * holding the grant therefore sees "Discharge" / "Move to another house" and
 * passes the hostedApi client gate, so the call reaches the RPC, which is the
 * enforcement of record (private.can_discharge_individual /
 * private.can_transfer_individual read the same rows).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { canDischargeIndividual, canTransferIndividual } from "./permissions";

type GrantRow = { permission_key: string; revoked_at?: string | null };

function fakeClient(grants: GrantRow[]) {
  const rpcCalls: string[] = [];
  const grantFilters: Array<[string, unknown]> = [];
  function chainFor(table: string) {
    const filters: Array<[string, unknown]> = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "insert", "update"]) chain[m] = () => chain;
    chain.eq = (col: string, value: unknown) => {
      filters.push([col, value]);
      return chain;
    };
    chain.is = (col: string, value: unknown) => {
      filters.push([col, value]);
      if (table === "hr_staff_permission_grants") grantFilters.push([col, value]);
      return chain;
    };
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.single = async () => ({ data: null, error: null });
    chain.then = (ok: (v: unknown) => unknown) => {
      if (table !== "hr_staff_permission_grants") return Promise.resolve({ data: [], error: null }).then(ok);
      // Mirror the query: own rows, not revoked.
      const onlyActive = filters.some(([col, value]) => col === "revoked_at" && value === null);
      const rows = grants
        .filter((row) => !onlyActive || !row.revoked_at)
        .map(({ permission_key }) => ({ permission_key }));
      return Promise.resolve({ data: rows, error: null }).then(ok);
    };
    return chain;
  }
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: "user-hm", email: "hm@example.invalid" } } }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async (name: string) => {
      if (name === "login_context") {
        return {
          data: {
            profile: { id: "user-hm", full_name: "Test House Manager", email: "hm@example.invalid", username: "hm" },
            membership: { agency_id: "agency-1", role: "manager", role_key: "house_manager", site_id: "site-1" },
            agency: { id: "agency-1", name: "Test agency", agency_code: "TEST-MO", status: "active" },
          },
          error: null,
        };
      }
      rpcCalls.push(name);
      return { data: {}, error: null };
    },
    from: (table: string) => chainFor(table),
    functions: { invoke: async () => ({ data: null, error: null }) },
  } as unknown as SupabaseClient;
  return { client, rpcCalls, grantFilters };
}

test("T456/T455 hosted: a house manager without a grant has neither power and never reaches the RPC", async () => {
  const { client, rpcCalls } = fakeClient([]);
  const api = new HostedApi(client);
  const session = await api.getSession();
  assert.ok(session);
  assert.equal(canDischargeIndividual(session), false);
  assert.equal(canTransferIndividual(session), false);
  await assert.rejects(() => api.previewIndividualDischarge("person-1"), /permission to discharge/);
  await assert.rejects(() => api.previewIndividualTransfer("person-1"), /permission to move/);
  assert.deepEqual(rpcCalls, []);
});

test("T456 hosted: an individuals.discharge grant reaches the session and passes the hostedApi gate", async () => {
  const { client, rpcCalls, grantFilters } = fakeClient([{ permission_key: "individuals.discharge" }]);
  const api = new HostedApi(client);
  const session = await api.getSession();
  assert.ok(session);
  assert.equal(session.permissions?.["individuals.discharge"], true, "the grant is in session.permissions");
  assert.equal(canDischargeIndividual(session), true, "so the chart shows Discharge / Re-admit");
  assert.equal(canTransferIndividual(session), false, "each power is separate");
  assert.deepEqual(grantFilters, [["revoked_at", null]], "only unrevoked grants are read");
  await api.previewIndividualDischarge("person-1");
  await api.previewIndividualReadmission("person-1");
  assert.deepEqual(rpcCalls, ["preview_individual_discharge", "preview_individual_readmission"]);
});

test("T455 hosted: an individuals.transfer grant reaches the session and passes the hostedApi gate", async () => {
  const { client, rpcCalls } = fakeClient([{ permission_key: "individuals.transfer" }]);
  const api = new HostedApi(client);
  const session = await api.getSession();
  assert.ok(session);
  assert.equal(canTransferIndividual(session), true);
  assert.equal(canDischargeIndividual(session), false);
  await api.previewIndividualTransfer("person-1");
  assert.deepEqual(rpcCalls, ["preview_individual_transfer"]);
});

test("T456 hosted: a revoked grant does not reach the session", async () => {
  const { client, rpcCalls } = fakeClient([
    { permission_key: "individuals.discharge", revoked_at: "2026-12-19T12:00:00Z" },
  ]);
  const api = new HostedApi(client);
  const session = await api.getSession();
  assert.ok(session);
  assert.equal(canDischargeIndividual(session), false);
  await assert.rejects(() => api.dischargeIndividual({ individualId: "person-1", reasonKey: "chose_to_leave", note: "" }));
  assert.deepEqual(rpcCalls, []);
});
