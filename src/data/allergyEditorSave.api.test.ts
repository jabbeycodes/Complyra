/**
 * T167 / F-T121-1 — the data side of the allergy-editor fix. Saving the
 * editor unchanged must record nothing new: no allergy appears, the
 * who/when stamp is not bumped, and no "allergies.updated" audit row is
 * written. A real change still saves and logs. Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import { allergyEditorRows, allergiesUnchanged, type Allergy } from "./planStack";

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_NURSE_USERNAME,
    password: DEMO_PASSWORD,
  });
  const workspace = await api.loadWorkspace(session);
  const withAllergies = workspace.planStacks.find((s) => s.profile.allergies.length > 0);
  assert.ok(withAllergies, "seed has an Individual with recorded allergies");
  // A second readable Individual, cleared to "No allergies on file" — the
  // state the QA finding was raised on.
  const other = workspace.planStacks.find((s) => s.individualId !== withAllergies.individualId);
  assert.ok(other, "seed has a second readable Individual");
  const row = store.db.individuals.find((p) => p.id === other.individualId)!;
  row.profile = { ...(row.profile ?? {}), allergies: [], allergiesStamp: null } as typeof row.profile;
  const empty = { individualId: other.individualId };
  return { store, api, session, empty, withAllergies };
}

function allergyAudit(store: MemoryStore, individualId: string) {
  return store.db.audit.filter(
    (e) => e.targetId === individualId && e.action === "allergies.updated",
  );
}

function profileOf(store: MemoryStore, individualId: string) {
  return store.db.individuals.find((p) => p.id === individualId)?.profile;
}

test("editor rows: empty chart opens with no rows; recorded chart opens with exactly its rows", () => {
  assert.deepEqual(allergyEditorRows([]), []);
  assert.deepEqual(allergyEditorRows(null), []);
  const recorded: Allergy[] = [
    { allergen: "Penicillin", reaction: "Hives", status: "active" },
    { allergen: "Latex", reaction: "", status: "resolved" },
  ];
  const rows = allergyEditorRows(recorded);
  assert.deepEqual(rows, recorded);
  assert.notEqual(rows[0], recorded[0], "copies, so editing never mutates the chart's list");
  assert.equal(allergiesUnchanged([], [{ allergen: " ", reaction: "", status: "active" }]), true);
  assert.equal(allergiesUnchanged([], [{ allergen: "Sulfa", reaction: "", status: "active" }]), false);
});

test("saving an untouched editor on an empty chart records nothing", async () => {
  const { store, api, empty } = await setup();
  const id = empty.individualId;
  const stampBefore = structuredClone(profileOf(store, id)?.allergiesStamp ?? null);
  const auditBefore = allergyAudit(store, id).length;

  // What the old editor sent for an empty chart: its pre-seeded blank row.
  await api.updateIndividualAllergies(id, [{ allergen: "", reaction: "", status: "active" }]);
  // And what the fixed editor would send if it ever saved unchanged.
  await api.updateIndividualAllergies(id, []);

  assert.deepEqual(profileOf(store, id)?.allergies ?? [], []);
  assert.deepEqual(profileOf(store, id)?.allergiesStamp ?? null, stampBefore, "stamp not bumped");
  assert.equal(allergyAudit(store, id).length, auditBefore, "no audit row");
});

test("saving an untouched editor on a chart with allergies records nothing", async () => {
  const { store, api, withAllergies } = await setup();
  const id = withAllergies.individualId;
  const recorded = withAllergies.profile.allergies;
  const stampBefore = structuredClone(profileOf(store, id)?.allergiesStamp ?? null);
  const auditBefore = allergyAudit(store, id).length;

  await api.updateIndividualAllergies(id, allergyEditorRows(recorded));

  assert.deepEqual(profileOf(store, id)?.allergies, recorded);
  assert.deepEqual(profileOf(store, id)?.allergiesStamp ?? null, stampBefore);
  assert.equal(allergyAudit(store, id).length, auditBefore);
});

test("a real change still saves, stamps and logs", async () => {
  const { store, api, empty, session } = await setup();
  const id = empty.individualId;
  await api.updateIndividualAllergies(id, [{ allergen: "Sulfa", reaction: "Rash", status: "active" }]);
  assert.deepEqual(profileOf(store, id)?.allergies, [
    { allergen: "Sulfa", reaction: "Rash", status: "active" },
  ]);
  assert.ok(profileOf(store, id)?.allergiesStamp, "stamped");
  const entries = allergyAudit(store, id);
  assert.equal(entries.length, 1);
  assert.match(entries[0].detail, /\(none\) → Sulfa \(active\) — Rash/);
  void session;
});

test("a save answers with what is now on file, so the chart shows it without a reload", async () => {
  const { store, api, empty } = await setup();
  const id = empty.individualId;
  const rows: Allergy[] = [{ allergen: " Sulfa ", reaction: "Rash", status: "active" }];
  const saved = await api.updateIndividualAllergies(id, rows);
  assert.deepEqual(saved, {
    allergies: profileOf(store, id)?.allergies,
    allergiesStamp: profileOf(store, id)?.allergiesStamp,
  });
  assert.equal(saved.allergies[0].allergen, "Sulfa", "as stored, not as typed");
  assert.deepEqual(await api.updateIndividualAllergies(id, rows), saved, "an unchanged save answers the same");
  const removed = await api.updateIndividualAllergies(id, []);
  assert.deepEqual(removed.allergies, []);
  assert.ok(removed.allergiesStamp?.updatedAt, "reviewed: none on file, with who and when");
});

test("hosted: a save answers with the row it stored, without the one-time confirmation", async () => {
  let stored: Record<string, unknown> = { allergies: [] };
  const tables: Record<string, () => unknown> = {
    individuals: () => ({ id: "person-1", agency_id: "agency-1", full_name: "Person One" }),
    individual_profiles: () => ({ profile: stored }),
    medications: () => [{
      id: "med-1", agency_id: "agency-1", individual_id: "person-1", name: "Amoxicillin", strength: "500 mg",
      kind: "scheduled", pills_per_day: 1, remaining_pills: 5, source_order_id: "order-1",
    }],
  };
  const from = (table: string) => {
    const data = () => tables[table]?.() ?? null;
    const query: Record<string, unknown> = {
      upsert: async (row: { profile: Record<string, unknown> }) => {
        stored = row.profile;
        return { error: null };
      },
      insert: async () => ({ error: null }),
    };
    for (const step of ["select", "eq", "in", "order", "limit"]) query[step] = () => query;
    const single = async () => ({ data: data(), error: null });
    return Object.assign(query, {
      single, maybeSingle: single,
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: data() ?? [], error: null }).then(done),
    });
  };
  const rpc = async (name: string) =>
    ({ data: name === "medication_mar_status" ? [{ medication_id: "med-1", on_mar: true }] : null, error: null });
  const api = new HostedApi({ from, rpc } as unknown as SupabaseClient);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "rn-1", agencyId: "agency-1", roleKey: "nurse", fullName: "Nurse One" }) as SessionUser;

  const saved = await api.updateIndividualAllergies(
    "person-1",
    [{ allergen: "Amoxicillin", reaction: "Hives", status: "active" }],
    { confirmedMedicationIds: ["med-1"] },
  );
  assert.deepEqual(stored.allergyConflictConfirmed, ["med-1"], "the database guard still gets the confirmation");
  assert.deepEqual(saved, { allergies: stored.allergies, allergiesStamp: stored.allergiesStamp });
  assert.equal(saved.allergiesStamp?.createdByName, "Nurse One");
});
