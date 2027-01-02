import { mock, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";

/**
 * Suspension is enforced in the database: supabase/tests/operator_agency_suspension.sql.
 * Here: the sample workspace behaves the same, and the hosted app calls the
 * database and notices when an open tab is shut out or let back in.
 */
const OPERATOR = { agencyCode: "COMPLYRER-MO", username: "platform.owner", password: DEMO_PASSWORD };
const ADMIN = { agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD };

test("suspending shuts out staff who are signed in; reactivating restores the same records", async () => {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const admin = await api.signIn(ADMIN);
  const adminId = store.sessionUserId;
  const people = (await api.loadWorkspace(admin)).individuals.length;
  await api.signIn(OPERATOR);
  const operatorId = store.sessionUserId;
  await api.setAgencyAccess(admin.agencyId, "suspended", " Contract ended ");
  await assert.rejects(() => api.setAgencyAccess(admin.agencyId, "suspended", "Second tab"), /already suspended/);
  await assert.rejects(() => api.reviewAgency(admin.agencyId, "active", "Stale approve"), /already been approved/);

  store.sessionUserId = adminId;
  await assert.rejects(() => api.loadWorkspace(admin), /access is suspended/);
  assert.equal((await api.getSession())?.agencyStatus, "suspended");
  assert.equal((await api.signIn(ADMIN)).agencyStatus, "suspended", "signing in again reaches the explanation");

  store.sessionUserId = operatorId;
  await api.setAgencyAccess(admin.agencyId, "active", "Renewed");
  assert.deepEqual(
    store.db.audit.filter((row) => row.action === "agency.status").map((row) => row.detail).sort(),
    ["Evergreen Care reactivated: Renewed", "Evergreen Care suspended: Contract ended"],
  );
  store.sessionUserId = adminId;
  assert.equal((await api.loadWorkspace(admin)).individuals.length, people);
});

test("only an operator, with a reason, and never Complyrer's own agency", async () => {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const admin = await api.signIn(ADMIN);
  await assert.rejects(() => api.setAgencyAccess(admin.agencyId, "suspended", "Mine"), /Only the Complyrer operator/);
  const operator = await api.signIn(OPERATOR);
  await assert.rejects(() => api.setAgencyAccess(admin.agencyId, "suspended", "  "), /Add a reason/);
  await assert.rejects(() => api.setAgencyAccess(operator.agencyId, "suspended", "Oops"), /own agency cannot be suspended/);
  await assert.rejects(() => api.setAgencyAccess(admin.agencyId, "active", "Again"), /already active/);
});

test("the hosted switch is one database call", async () => {
  const calls: unknown[] = [];
  const api = new HostedApi({
    from: (table: string) => assert.fail(`touched ${table} directly`),
    rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: null, error: null }; },
  } as unknown as SupabaseClient);
  (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () =>
    ({ userId: "user-owner", platformAdmin: true }) as SessionUser;
  await api.setAgencyAccess("agency-1", "suspended", " Contract ended ");
  assert.deepEqual(calls, [["operator_set_agency_access", { p_agency_id: "agency-1", p_status: "suspended", p_reason: "Contract ended" }]]);
});

test("an open tab is told once when its agency is suspended, and once when it is reactivated", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  try {
    let answer: { data: unknown; error: { code: string } | null } = { data: true, error: null };
    const api = new HostedApi({
      rpc: async () => answer,
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        getSession: async () => ({ data: { session: { access_token: "t" } } }),
        signOut: async () => assert.fail("a suspended tab stays signed in"),
      },
    } as unknown as SupabaseClient);
    let changes = 0;
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    const pass = async () => { mock.timers.tick(10_000); await settle(); };
    const stop = api.watchSessionLoss(() => assert.fail("the session did not end"), () => { changes += 1; });
    await settle();
    assert.equal(changes, 0);
    answer = { data: null, error: { code: "PT403" } };
    await pass(); await pass();
    assert.equal(changes, 1);
    answer = { data: null, error: { code: "" } };
    await pass();
    assert.equal(changes, 1, "a dropped connection is not a reactivation");
    answer = { data: true, error: null };
    await pass(); await pass();
    assert.equal(changes, 2);
    stop();
  } finally {
    mock.timers.reset();
  }
});
