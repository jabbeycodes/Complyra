import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

/** The database decides lateness, posts the point and sends the notices. */
test("a late clock-in is posted by the database, not by the browser", async () => {
  const calls: { name: string; args: unknown }[] = [];
  const client = {
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args });
      return { data: true, error: null };
    },
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  api.getSession = async () => ({ userId: "u1", agencyId: "a1" }) as SessionUser;
  await api.noteLateClockIn({
    staffId: "u1",
    scheduledStart: "2026-11-01T14:00:00Z",
    punchedAt: "2026-11-01T14:16:00Z",
    sourceKey: " late-1 ",
  });
  assert.deepEqual(calls, [{
    name: "note_late_clock_in",
    args: {
      p_agency_id: "a1",
      p_staff_id: "u1",
      p_scheduled_start: "2026-11-01T14:00:00Z",
      p_punched_at: "2026-11-01T14:16:00Z",
      p_source_key: "late-1",
    },
  }]);
});
