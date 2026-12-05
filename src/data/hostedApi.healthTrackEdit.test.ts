import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

/**
 * X8: health tracker entries are editable in the hosted app. The edit is
 * an in-place UPDATE of the clinical fields only (the RLS update policy
 * already allows the author with health.record, or a manager/nurse role,
 * within home scope; the keep-history trigger preserves the replaced
 * version). The stub records writes so a refusal is proven to happen
 * before anything is sent, and an allowed edit is proven to send only the
 * clinical columns.
 */

const entryRow = {
  id: "entry-1",
  agency_id: "agency-1",
  individual_id: "individual-1",
  kind: "vitals",
  occurred_on: "2026-10-26",
  title: "Pulse 72",
  details: { pulse: "72", respirations: "16" },
  flagged_abnormal: false,
  note: "",
  recorded_by_user_id: "user-author",
  created_at: "2026-10-26T12:00:00Z",
};

function stubClient() {
  const writes: Array<{ table: string; op: string; payload: unknown }> = [];
  let current: Record<string, unknown> = { ...entryRow };
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "in", "limit"]) {
      builder[method] = () => builder;
    }
    builder.maybeSingle = async () => ({ data: current, error: null });
    builder.single = async () => ({ data: current, error: null });
    builder.then = (resolve: (value: unknown) => void) =>
      resolve({ data: [current], error: null });
    builder.update = (payload: Record<string, unknown>) => {
      writes.push({ table, op: "update", payload });
      current = { ...current, ...payload };
      return builder;
    };
    builder.insert = (payload: unknown) => {
      writes.push({ table, op: "insert", payload });
      return builder;
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, writes };
}

function hostedApi(roleKey: string, userId: string) {
  const { client, writes } = stubClient();
  const api = new HostedApi(client);
  const internals = api as unknown as {
    requireSession(): Promise<SessionUser>;
    assertBehaviorIndividual(): Promise<unknown>;
    emitHealthAlert(): Promise<void>;
  };
  internals.requireSession = async () =>
    ({
      userId,
      agencyId: "agency-1",
      roleKey,
      fullName: "Staff",
      permissions: { "health.record": true, "individuals.view": true },
    }) as unknown as SessionUser;
  internals.assertBehaviorIndividual = async () => ({
    id: "individual-1",
    siteId: "site-1",
    agencyId: "agency-1",
  });
  internals.emitHealthAlert = async () => {};
  return { api, writes };
}

const editedDraft = {
  kind: "vitals" as const,
  occurredOn: "2026-10-26",
  details: { pulse: "74", respirations: "16", weightLb: "150" },
  note: "Rechecked",
};

test("hosted X8: the author edits their entry — only clinical columns are sent", async () => {
  const { api, writes } = hostedApi("dsp", "user-author");
  const edited = await api.updateHealthTrackEntry("entry-1", editedDraft);
  assert.equal(edited.details.weightLb, "150");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].table, "health_track_entries");
  assert.equal(writes[0].op, "update");
  assert.deepEqual(Object.keys(writes[0].payload as object).sort(), [
    "details",
    "flagged_abnormal",
    "note",
    "occurred_on",
    "title",
  ]);
});

test("hosted X8: a DSP cannot edit another recorder's entry, and nothing is sent", async () => {
  const { api, writes } = hostedApi("dsp", "user-other");
  await assert.rejects(
    () => api.updateHealthTrackEntry("entry-1", editedDraft),
    /only edit health records you recorded/,
  );
  assert.deepEqual(writes, []);
});

test("hosted X8: a house manager may edit any entry at the home", async () => {
  const { api, writes } = hostedApi("house_manager", "user-hm");
  await api.updateHealthTrackEntry("entry-1", editedDraft);
  assert.equal(writes.length, 1);
});

test("hosted X8: an edit cannot move an entry to another tracker", async () => {
  const { api, writes } = hostedApi("dsp", "user-author");
  await assert.rejects(
    () =>
      api.updateHealthTrackEntry("entry-1", {
        kind: "weight",
        occurredOn: "2026-10-26",
        details: { weightLb: "150" },
      }),
    /cannot be moved to another tracker/,
  );
  assert.deepEqual(writes, []);
});
