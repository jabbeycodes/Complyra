import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

/**
 * The hosted review goes through operator_transition_agency, which locks the
 * agency, refuses a second decision (F-2: a rejection is final) and records
 * who decided and why. Those rules are tested in the database:
 * supabase/tests/operator_agency_review.sql. Here: the app calls it, never
 * writes the table itself, and shows the database's own answer.
 */
function hosted(error: { message: string } | null = null, platformAdmin = true) {
  const calls: { name: string; args: unknown }[] = [];
  const client = {
    from: (table: string) => assert.fail(`touched ${table} directly`),
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args });
      return { data: null, error };
    },
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () =>
    ({ userId: "user-owner", platformAdmin }) as SessionUser;
  return { api, calls };
}

test("a review is one database call carrying the decision and the reason", async () => {
  const { api, calls } = hosted();
  await api.reviewAgency("agency-1", "active", " License checked ");
  assert.deepEqual(calls, [{
    name: "operator_transition_agency",
    args: { p_agency_id: "agency-1", p_status: "active", p_reason: "License checked" },
  }]);
});

test("the database's refusal is shown in its own words", async () => {
  const { api } = hosted({ message: "This agency has already been approved." });
  await assert.rejects(() => api.reviewAgency("agency-1", "rejected", "Second tab"), /already been approved/);
});

test("no reason, or no operator access, never reaches the database", async () => {
  const operator = hosted();
  await assert.rejects(() => operator.api.reviewAgency("agency-1", "active", "  "), /Add a reason/);
  await assert.rejects(() => operator.api.reviewAgency("agency-1", "active", "x".repeat(1001)), /Add a reason/);
  const staff = hosted(null, false);
  await assert.rejects(() => staff.api.reviewAgency("agency-1", "active", "Mine"), /Only the Complyrer operator/);
  assert.deepEqual([...operator.calls, ...staff.calls], []);
});
