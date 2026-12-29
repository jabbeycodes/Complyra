import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

/**
 * PR #346 follow-up: a photo record the database refuses (consent, date or
 * permission) must not leave the uploaded file stored on its own. The double
 * is a small in-memory Supabase storage bucket plus an rpc switch.
 */

interface Faults {
  uploadError?: boolean;
  uploadRefused?: boolean;
  rpcError?: boolean;
  removeError?: boolean;
  /** Storage reports a delete its policy refused as success with nothing deleted. */
  removeRefused?: boolean;
  /** The record was written, but its reply never arrived. */
  replyLost?: boolean;
  lookupError?: boolean;
  auditError?: boolean;
}

const AGENCY = "agency-1";
const INDIVIDUAL = "individual-1";

function fakeSupabase(faults: Faults = {}) {
  const objects = new Set<string>();
  const calls: string[] = [];
  const records = new Set<string>();
  const audits: { action: string; target_type: string; target_id: string; detail: string }[] = [];
  const client = {
    from(table: string) {
      if (table === "audit_events") {
        return {
          async insert(row: (typeof audits)[number]) {
            if (faults.auditError) return { error: { message: "audit unavailable" } };
            audits.push(row);
            return { error: null };
          },
        };
      }
      assert.equal(table, "individual_photos");
      return {
        select: () => ({
          eq: (_column: string, id: string) => ({
            async maybeSingle() {
              if (faults.lookupError) return { data: null, error: { message: "offline" } };
              return { data: records.has(id) ? { id } : null, error: null };
            },
          }),
        }),
      };
    },
    storage: {
      from: () => ({
        async upload(key: string) {
          calls.push("upload");
          if (faults.uploadRefused) {
            // What the Storage API returns when the insert policy says no.
            return {
              data: null,
              error: { message: "new row violates row-level security policy", status: 400, statusCode: "403" },
            };
          }
          if (faults.uploadError) return { data: null, error: { message: "bucket unavailable" } };
          objects.add(key);
          return { data: { path: key }, error: null };
        },
        async remove(keys: string[]) {
          calls.push("remove");
          if (faults.removeError) return { data: null, error: { message: "storage unavailable" } };
          // The delete policy never lets go of a file that has a photo record.
          const recorded = (key: string) => [...records].some((id) => key.endsWith(`/${id}.jpg`));
          const removed = keys.filter((key) => !faults.removeRefused && !recorded(key) && objects.delete(key));
          return { data: removed.map((name) => ({ name })), error: null };
        },
      }),
    },
    async rpc(name: string, args: { p_photo_id: string }) {
      calls.push(`rpc ${name}`);
      if (faults.replyLost) {
        records.add(args.p_photo_id);
        return { data: null, error: { message: "Failed to fetch" } };
      }
      if (faults.rpcError) {
        return { data: null, error: { message: "Record photograph consent before adding a photo." } };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
  return { client, objects, calls, audits };
}

function hostedApi(faults: Faults = {}) {
  const fake = fakeSupabase(faults);
  const api = new HostedApi(fake.client);
  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({
      userId: "user-1",
      agencyId: AGENCY,
      roleKey: "house_manager",
      fullName: "Photo Manager",
    }) as SessionUser;
  return { api, ...fake };
}

const jpeg = () => new Blob([new Uint8Array([255, 216, 255])], { type: "image/jpeg" });

test("hosted: a refused photo record removes the uploaded file", async () => {
  const fake = hostedApi({ rpcError: true });
  await assert.rejects(
    () => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"),
    /Record photograph consent before adding a photo/,
  );
  assert.equal(fake.objects.size, 0, "the refused upload is not left stored");
  assert.deepEqual(fake.calls, ["upload", "rpc add_individual_photo", "remove"]);
});

test("hosted: a saved photo record keeps the uploaded file", async () => {
  const fake = hostedApi();
  await fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01");
  assert.equal(fake.objects.size, 1);
  const [stored] = [...fake.objects];
  assert.match(stored, new RegExp(`^${AGENCY}/${INDIVIDUAL}/[0-9a-f-]+\\.jpg$`));
  assert.deepEqual(fake.calls, ["upload", "rpc add_individual_photo"]);
});

test("hosted: a failed upload stores nothing and never reaches the record write", async () => {
  const fake = hostedApi({ uploadError: true });
  await assert.rejects(() => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"), /bucket unavailable/);
  assert.equal(fake.objects.size, 0);
  assert.deepEqual(fake.calls, ["upload"]);
});

test("hosted: an upload refused by the consent gate says what to check, never database text", async () => {
  const fake = hostedApi({ uploadRefused: true });
  await assert.rejects(
    () => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"),
    (error: Error) => {
      assert.match(error.message, /photograph consent/);
      assert.doesNotMatch(error.message, /row-level security|violates|policy/i);
      return true;
    },
  );
  assert.equal(fake.objects.size, 0);
  assert.deepEqual(fake.calls, ["upload"]);
});

for (const [how, fault] of [
  ["storage reports an error", { removeError: true }],
  ["storage deletes nothing", { removeRefused: true }],
] as const) {
  test(`hosted: a refused photo that stays stored is said and recorded (${how})`, async () => {
    const fake = hostedApi({ rpcError: true, ...fault });
    await assert.rejects(
      () => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"),
      (error: Error) => {
        assert.match(error.message, /^Record photograph consent before adding a photo\./, "the refusal still comes first");
        assert.match(error.message, /could not be deleted/);
        assert.match(error.message, /Activity/);
        return true;
      },
    );
    const [stored] = [...fake.objects];
    assert.equal(fake.audits.length, 1);
    assert.equal(fake.audits[0].action, "individual.photo_cleanup_pending");
    assert.equal(fake.audits[0].target_id, INDIVIDUAL);
    assert.ok(fake.audits[0].detail.includes(stored), "the entry names the stored file");
  });
}

test("hosted: when the leftover cannot be recorded either, the person is told to report it", async () => {
  const fake = hostedApi({ rpcError: true, removeError: true, auditError: true });
  await assert.rejects(
    () => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"),
    (error: Error) => {
      assert.match(error.message, /Tell your administrator/);
      assert.doesNotMatch(error.message, /Activity/);
      return true;
    },
  );
});

test("hosted: a photo whose record was written is saved, even if the reply was lost", async () => {
  const fake = hostedApi({ replyLost: true });
  await fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01");
  assert.equal(fake.objects.size, 1, "the recorded file is kept");
  assert.deepEqual(fake.audits, [], "a saved photo is never listed for deletion");
});

test("hosted: an unconfirmed record is recorded for checking, not reported as saved", async () => {
  const fake = hostedApi({ replyLost: true, lookupError: true });
  await assert.rejects(() => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"), /Failed to fetch/);
  assert.equal(fake.audits.length, 1);
});
