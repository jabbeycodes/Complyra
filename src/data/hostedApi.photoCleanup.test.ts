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
}

const AGENCY = "agency-1";
const INDIVIDUAL = "individual-1";

function fakeSupabase(faults: Faults = {}) {
  const objects = new Set<string>();
  const calls: string[] = [];
  const client = {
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
          const removed = keys.filter((key) => objects.delete(key));
          return { data: removed.map((name) => ({ name })), error: null };
        },
      }),
    },
    async rpc(name: string) {
      calls.push(`rpc ${name}`);
      if (faults.rpcError) {
        return { data: null, error: { message: "Record photograph consent before adding a photo." } };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
  return { client, objects, calls };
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

test("hosted: a cleanup failure does not mask the refusal", async () => {
  const fake = hostedApi({ rpcError: true, removeError: true });
  await assert.rejects(
    () => fake.api.addIndividualPhoto(INDIVIDUAL, jpeg(), "2026-01-01"),
    /Record photograph consent before adding a photo/,
  );
  assert.deepEqual(fake.calls, ["upload", "rpc add_individual_photo", "remove"]);
});
