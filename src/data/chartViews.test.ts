import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHART_VIEW_WINDOW_MINUTES, canReadChartViews, chartViewActivity } from "./chartViews";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import type { SessionUser } from "./types";

/**
 * Who opened a chart. The database is the authority
 * (supabase/tests/chart_view_audit.sql); this pins the demo store to the same
 * rule and the hosted client to the two functions it may call.
 */
const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function demo() {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const as = async (username: string) => {
    await api.signOut();
    return api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  };
  return { store, api, as };
}
const roleUser = (store: MemoryStore, roleKey: string) => {
  const membership = store.db.memberships.find((row) => row.roleKey === roleKey)!;
  return store.db.profiles.find((row) => row.id === membership.userId)!.username;
};

describe("chart views in the demo store", () => {
  it("records the signed-in viewer once per 15 minutes", async () => {
    const { store, api, as } = await demo();
    const session = await as(roleUser(store, "administrator"));
    const person = store.db.individuals.find((row) => row.agencyId === session.agencyId)!;
    await api.recordChartView(person.id);
    await api.recordChartView(person.id);
    assert.equal(store.db.chartViews?.length, 1);
    assert.equal(store.db.chartViews?.[0].viewerId, session.userId);
    store.db.chartViews![0].viewedAt = new Date(Date.now() - (CHART_VIEW_WINDOW_MINUTES + 1) * 60_000).toISOString();
    await api.recordChartView(person.id);
    assert.equal(store.db.chartViews?.length, 2);
    const views = await api.listChartViews(session);
    assert.equal(views.length, 2);
    assert.equal(views[0].individualName, person.fullName);
    assert.equal((await api.listChartViews(session, "zzzz")).length, 0);
    assert.equal((await api.listChartViews(session, person.fullName)).length, 2);
  });

  it("keeps a DSP out of the history and off charts they cannot open", async () => {
    const { store, api, as } = await demo();
    const session = await as(roleUser(store, "dsp"));
    await assert.rejects(api.listChartViews(session), /administrators and auditors/);
    await assert.rejects(api.recordChartView("not-a-person"), /not found in your access/);
    assert.equal(store.db.chartViews?.length ?? 0, 0);
  });
});

describe("chart views on hosted", () => {
  it("sends only the person and the surface, and reads through the gated list", async () => {
    const calls: [string, unknown][] = [];
    const client = {
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
      rpc: async (name: string, args: unknown) => {
        calls.push([name, args]);
        return name === "list_chart_views"
          ? { data: [{ id: "v1", viewed_at: "2026-12-24T12:00:00Z", viewer_name: "Staff Alpha", individual_name: "Person One", surface: "ios" }], error: null }
          : { data: true, error: null };
      },
    } as unknown as SupabaseClient;
    const api = new HostedApi(client);
    await api.recordChartView("person-1");
    const views = await api.listChartViews({ agencyId: "agency-1" } as SessionUser, "Alpha  one%");
    assert.deepEqual(calls, [
      ["record_chart_view", { p_individual_id: "person-1", p_surface: "web" }],
      ["list_chart_views", { p_agency_id: "agency-1", p_terms: ["alpha", "one"], p_limit: 100 }],
    ]);
    assert.deepEqual(chartViewActivity(views[0]), {
      id: "v1", text: "Viewed chart", detail: "Staff Alpha opened Person One's chart (iPhone app).",
      time: "2026-12-24T12:00:00Z", kind: "document",
    });
  });
});

it("only administrators and auditors with audit.read see the history", () => {
  const session = (roleKey: string, read = true) => ({ roleKey, permissions: { "audit.read": read } }) as unknown as SessionUser;
  assert.equal(canReadChartViews(session("administrator")), true);
  assert.equal(canReadChartViews(session("auditor")), true);
  assert.equal(canReadChartViews(session("auditor", false)), false);
  for (const role of ["dsp", "house_manager", "program_manager", "hr", "registered_nurse"]) {
    assert.equal(canReadChartViews(session(role)), false, role);
  }
});

it("the page and the database use the same 15 minutes", () => {
  const sql = readFileSync("supabase/migrations/20261224100000_chart_view_audit.sql", "utf8");
  assert.match(sql, new RegExp(`interval '${CHART_VIEW_WINDOW_MINUTES} minutes'`));
});
