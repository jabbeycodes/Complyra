/**
 * D63 review item 1 (local backend): a Not-applicable readiness exclusion is
 * written only by a PM or administrator, only with a reason, only for a key
 * in the required set, and every add / clear is in the Activity log with
 * the actor and the reason. The hosted enforcement is the trigger in
 * 20261217230000_d63_readiness_exclusion_guard.sql, pinned by
 * supabase/tests/d63_readiness_exclusion_guard.sql.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed } from "./seed";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_HM_USERNAME, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { assertReadinessItemKey, healthItemKey } from "./individualReadiness";

function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  return { store, api: new LocalApi(store) };
}

async function signIn(api: LocalApi, username: string) {
  return api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
}

async function exclusionsOf(api: LocalApi, session: Awaited<ReturnType<typeof signIn>>, individualId: string) {
  const stack = (await api.loadWorkspace(session)).planStacks.find((s) => s.individualId === individualId);
  return stack?.profile.readinessExclusions ?? [];
}

test("an administrator marks an item N/A with a reason; it is stamped and Activity-logged", async () => {
  const { store, api } = setup();
  const admin = await signIn(api, DEMO_ADMIN_USERNAME);
  const person = (await api.loadWorkspace(admin)).individuals[0];
  assert.ok(person);
  await api.setReadinessExclusion(person.id, healthItemKey("flu_shot"), "Physician-documented allergy");
  const [row] = await exclusionsOf(api, admin, person.id);
  assert.equal(row.itemKey, "health:flu_shot");
  assert.equal(row.reason, "Physician-documented allergy");
  assert.equal(row.recordedBy, admin.userId);
  const entry = store.db.audit.find((a) => a.action === "readiness.exclusion_marked");
  assert.ok(entry, "the N/A is in the Activity log");
  assert.equal(entry.actorId, admin.userId);
  assert.equal(entry.targetId, person.id);
  assert.match(entry.detail, /marked Flu immunization not applicable .* Reason: Physician-documented allergy/);

  await api.setReadinessExclusion(person.id, healthItemKey("flu_shot"), null);
  assert.deepEqual(await exclusionsOf(api, admin, person.id), []);
  const cleared = store.db.audit.find((a) => a.action === "readiness.exclusion_cleared");
  assert.ok(cleared, "counting it again is in the Activity log");
  assert.match(cleared.detail, /counted Flu immunization again .*was: Physician-documented allergy/);
});

test("an N/A without a reason is refused and nothing is logged", async () => {
  const { store, api } = setup();
  const admin = await signIn(api, DEMO_ADMIN_USERNAME);
  const person = (await api.loadWorkspace(admin)).individuals[0];
  await assert.rejects(() => api.setReadinessExclusion(person.id, "care-plan", "  "), /reason/);
  assert.deepEqual(await exclusionsOf(api, admin, person.id), []);
  assert.equal(store.db.audit.some((a) => a.action.startsWith("readiness.")), false);
});

test("a house manager or nurse cannot mark an item N/A", async () => {
  for (const username of [DEMO_HM_USERNAME, DEMO_NURSE_USERNAME]) {
    const { store, api } = setup();
    const seat = await signIn(api, username);
    const person = (await api.loadWorkspace(seat)).individuals[0];
    assert.ok(person, `${username} sees an Individual`);
    await assert.rejects(
      () => api.setReadinessExclusion(person.id, "care-plan", "Not served by this program"),
      /Only a PM or administrator/,
    );
    assert.equal(store.db.audit.some((a) => a.action.startsWith("readiness.")), false);
  }
});

test("an unknown item key is refused in both backends' check", async () => {
  const { api } = setup();
  const admin = await signIn(api, DEMO_ADMIN_USERNAME);
  const person = (await api.loadWorkspace(admin)).individuals[0];
  await assert.rejects(() => api.setReadinessExclusion(person.id, "health:made_up", "Some long reason"), /not a required readiness item/);
  // "other" is an optional consent type, never in the required set.
  await assert.rejects(() => api.setReadinessExclusion(person.id, "consent:other", "Some long reason"), /not a required readiness item/);
  await api.setReadinessExclusion(person.id, "consent:media", "Guardian handles media separately");
  // The hosted client's shape check (the database checks the exact consent set).
  assert.doesNotThrow(() => assertReadinessItemKey("consent:service", null));
  assert.doesNotThrow(() => assertReadinessItemKey("health:vision", null));
  assert.throws(() => assertReadinessItemKey("bogus", null), /not a required readiness item/);
  assert.throws(() => assertReadinessItemKey("consent:", null), /not a required readiness item/);
});
