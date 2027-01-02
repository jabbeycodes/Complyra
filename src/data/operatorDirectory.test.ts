import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";

test("the sample workspace tells the demo and Complyrer's own agency from customers", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  await api.signIn({ agencyCode: "COMPLYRER-MO", username: "platform.owner", password: DEMO_PASSWORD });
  await api.createAgency({
    name: "Cedar Homes", slug: "cedar", stateCode: "MO", adminFullName: "Sample Admin", adminUsername: "sample.admin",
    adminTempPassword: "TempPass!1", provisionedBy: "platform",
  });
  const rows = await api.listAgencies();
  assert.deepEqual(rows.map((row) => [row.name, row.kind]), [
    ["Cedar Homes", "customer"], ["Complyrer", "internal"], ["Evergreen Care", "demo"],
  ]);
  for (const row of rows) assert.ok(row.createdAt, row.name);
});

test("an agency administrator cannot list agencies", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  await assert.rejects(() => api.listAgencies(), /Only the Complyrer operator/);
});

test("the hosted list is one operator-only database call", async () => {
  const calls: string[] = [];
  const client = {
    from: (table: string) => assert.fail(`read ${table} directly`),
    rpc: async (name: string) => {
      calls.push(name);
      return { error: null, data: [{
        id: "a1", name: "Cedar Homes", agency_code: "CEDAR-MO", state_code: "MO", provisioned_by: "self",
        status: "active", email: null, phone: null, created_at: "2026-09-01T15:00:00+00:00", kind: "customer",
      }] };
    },
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () =>
    ({ userId: "user-owner", platformAdmin: true }) as SessionUser;
  assert.deepEqual(await api.listAgencies(), [{
    id: "a1", name: "Cedar Homes", agencyCode: "CEDAR-MO", stateCode: "MO", provisionedBy: "self",
    status: "active", email: "", phone: "", kind: "customer", createdAt: "2026-09-01T15:00:00+00:00",
  }]);
  assert.deepEqual(calls, ["operator_directory"]);
});
