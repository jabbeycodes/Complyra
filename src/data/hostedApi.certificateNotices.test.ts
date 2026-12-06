import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildNotificationRow } from "../features/notifications/notify";
import { latestCertificateReminders } from "./certificateReminders";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

test("hosted holder feed awaits the certificate sweep and reload keeps one notice per key", async (t) => {
  const agencyId = "agency";
  const userId = "holder";
  const notices = new Map();
  const certificateFacts = [
    { userId, certificateId: "cpr", certName: "CPR", expiresOn: "2026-12-31" },
    { userId, certificateId: "first-aid", certName: "First Aid", expiresOn: "2026-12-04" },
  ];
  const sweep = t.mock.fn(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    // Model the RPC's persistent unique key using the scheduled sweep's payloads.
    // The pgTAP test exercises the actual SQL and RLS.
    for (const reminder of latestCertificateReminders(agencyId, certificateFacts, [60, 30, 7], "2026-12-05")) {
      const row = buildNotificationRow(reminder);
      if (!notices.has(row.dedupe_key)) {
        notices.set(row.dedupe_key, { ...row, id: row.dedupe_key, created_at: "2026-12-05T12:00:00Z" });
      }
    }
    return { error: null };
  });
  const client = {
    async rpc(name: string, args: { p_agency_id: string }) {
      if (name === "effective_rules") return { data: [] };
      assert.equal(name, "sweep_my_certificate_reminders");
      assert.equal(args.p_agency_id, agencyId);
      return sweep();
    },
    from(table: string) {
      if (table === "sites") return { select: () => ({ eq: async () => ({ data: null }) }) };
      assert.equal(table, "notifications");
      return { select: () => ({ eq: () => ({ order: () => ({
        limit: async () => ({ data: [...notices.values()], error: null }),
      }) }) }) };
    },
  };
  const api = new HostedApi(client as unknown as SupabaseClient);
  t.mock.method(api, "getSession", async () => ({ agencyId, userId, roleKey: "dsp" }) as SessionUser);

  const firstLoad = await api.listNotifications();
  assert.deepEqual(firstLoad.map((row) => row.type).sort(), ["certificate.expired", "certificate.expiring"]);
  const secondLoad = await api.listNotifications();
  assert.deepEqual(secondLoad, firstLoad);
  assert.equal(sweep.mock.callCount(), 2);
});
