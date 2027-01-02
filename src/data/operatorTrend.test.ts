import { mock, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { addedWithin, agencyTrend, presetRanges, rangeProblem } from "./operatorTrend";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, PLATFORM_USER_ID } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";

const at = (createdAt: string | null) => ({ createdAt });

test("a day is a Central day, as on the Agencies page", () => {
  const late = at("2026-09-02T03:30:00Z"); // 10:30 PM on September 1.
  assert.equal(addedWithin(late, { from: "2026-09-01", to: "2026-09-01" }), true);
  assert.equal(addedWithin(late, { from: "2026-09-02", to: "2026-09-02" }), false);
  assert.equal(addedWithin(at(null), { from: "2026-09-01", to: "2026-09-02" }), false);
});

test("short periods go day by day, with empty days and everyone who joined before", () => {
  const trend = agencyTrend(
    [at("2026-08-01T15:00:00Z"), at("2026-09-02T03:30:00Z"), at("2026-09-03T15:00:00Z"), at("2026-10-01T15:00:00Z"), at(null)],
    { from: "2026-09-01", to: "2026-09-03" },
  );
  assert.deepEqual(trend.steps.map((s) => [s.label, s.added, s.total]), [["Sep 1, 2026", 1, 2], ["Sep 2, 2026", 0, 2], ["Sep 3, 2026", 1, 3]]);
  assert.deepEqual([trend.added, trend.total, trend.undated], [2, 3, 1]);
});

test("longer periods go by month, and the first and last month stop at the chosen dates", () => {
  const trend = agencyTrend([at("2026-11-10T15:00:00Z"), at("2026-12-31T15:00:00Z")], { from: "2026-11-15", to: "2027-01-02" });
  assert.deepEqual(trend.steps.map((s) => [s.label, s.from, s.to, s.added, s.total]), [
    ["Nov 2026", "2026-11-15", "2026-11-30", 0, 1],
    ["Dec 2026", "2026-12-01", "2026-12-31", 1, 2],
    ["Jan 2027", "2027-01-01", "2027-01-02", 0, 2],
  ]);
});

test("the ready-made periods end today, and a year is twelve months", () => {
  const ranges = Object.fromEntries(presetRanges("2027-01-02").map((p) => [p.label, p.range]));
  assert.deepEqual(ranges["30 days"], { from: "2026-12-04", to: "2027-01-02" });
  assert.deepEqual(ranges["12 months"], { from: "2026-02-01", to: "2027-01-02" });
  for (const today of ["2027-01-02", "2028-02-29", "2026-12-31"])
    for (const { range } of presetRanges(today)) assert.equal(rangeProblem(range), "");
  assert.equal(agencyTrend([], ranges["12 months"]).steps.length, 12);
});

test("dates the wrong way round, missing or too far apart are explained", () => {
  assert.match(rangeProblem({ from: "2026-09-02", to: "2026-09-01" }), /must not be after/);
  assert.match(rangeProblem({ from: "", to: "2026-09-01" }), /both dates/);
  assert.equal(rangeProblem({ from: "2026-01-01", to: "2027-01-01" }), "");
  assert.match(rangeProblem({ from: "2026-01-01", to: "2027-01-02" }), /366 days/);
  assert.deepEqual(agencyTrend([at("2026-09-01T15:00:00Z")], { from: "2026-09-02", to: "2026-09-01" }).steps, []);
});

test("only the operator reads activity; it counts the agency's own people", async () => {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const range = { from: "2026-09-01", to: "2026-09-02" };
  const admin = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  await assert.rejects(() => api.operatorAgencyActivity(range), /Only the Complyrer operator/);
  const row = (actorId: string, createdAt: string) => ({ ...store.db.audit[0], id: crypto.randomUUID(), agencyId: admin.agencyId, actorId, createdAt });
  store.db.audit = [
    row(admin.userId, "2026-09-01T04:59:59Z"), row(admin.userId, "2026-09-01T05:00:00Z"),
    row(admin.userId, "2026-09-03T04:59:59Z"), row(PLATFORM_USER_ID, "2026-09-02T12:00:00Z"),
  ];
  await api.signIn({ agencyCode: "COMPLYRER-MO", username: "platform.owner", password: DEMO_PASSWORD });
  assert.deepEqual(await api.operatorAgencyActivity(range), { [admin.agencyId]: 2 });
  await assert.rejects(() => api.operatorAgencyActivity({ from: "2026-09-02", to: "2026-09-01" }), /must not be after/);
});

test("the hosted app asks the database for the counts", async () => {
  const calls: unknown[] = [];
  const client = { rpc: async (...args: unknown[]) => (calls.push(args), { data: [{ agency_id: "a", actions: 7 }], error: null }) };
  const api = new HostedApi(client as unknown as SupabaseClient);
  const session = mock.method(api as unknown as { requireSession(): Promise<SessionUser> }, "requireSession", async () => ({ platformAdmin: true }) as SessionUser);
  assert.deepEqual(await api.operatorAgencyActivity({ from: "2026-09-01", to: "2026-09-02" }), { a: 7 });
  assert.deepEqual(calls, [["operator_agency_activity", { p_from: "2026-09-01", p_to: "2026-09-02" }]]);
  session.mock.mockImplementation(async () => ({ platformAdmin: false }) as SessionUser);
  await assert.rejects(() => api.operatorAgencyActivity({ from: "2026-09-01", to: "2026-09-02" }), /Only the Complyrer operator/);
});
