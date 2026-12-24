/**
 * Delete my account (Apple 5.1.1(v)) in the browser demo store, matching
 * prepare_account_deletion() + the delete-account function.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

/** The Evergreen seed under a non-demo provider code, so deletion is allowed. */
function agency(code = "CEDARCARE-MO") {
  const seed = createEvergreenSeed();
  for (const a of seed.agencies) if (a.agencyCode === DEMO_AGENCY_CODE) a.agencyCode = code;
  const api = new LocalApi(new MemoryStore(seed));
  const signIn = (username: string) =>
    api.signIn({ agencyCode: code, username, password: PASSWORD });
  return { seed, api, signIn, code };
}

test("a staff member deletes their account: signed out, sign-in gone, records kept", async () => {
  const { seed, api, signIn, code } = agency();
  const me = await signIn("jordan.lee");
  seed.audit.push({
    id: "signed-1", agencyId: me.agencyId, actorId: me.userId, action: "mar.given",
    targetType: "mar", targetId: null, detail: "Given 8:00 AM", createdAt: new Date().toISOString(),
  });
  await api.deleteMyAccount();

  assert.equal(await api.getSession(), null, "signed out");
  const profile = seed.profiles.find((p) => p.id === me.userId)!;
  assert.ok(profile.deletedAt, "profile marked deleted");
  assert.equal(profile.email, `deleted-${me.userId}@deleted.invalid`);
  assert.equal(profile.fullName, me.fullName, "name stays for signed records");
  assert.equal(seed.memberships.filter((m) => m.userId === me.userId).length, 0);
  assert.equal(seed.assignments.filter((a) => a.userId === me.userId).length, 0, "assignments are removed");
  assert.ok(
    seed.staffAssignmentHistory?.some((h) => h.userId === me.userId && h.reason === "account_deleted"),
    "removed assignments are archived as account_deleted",
  );
  assert.ok(seed.audit.some((a) => a.id === "signed-1"), "signed records stay");
  assert.ok(seed.audit.some((a) => a.action === "account.deleted" && a.targetId === me.userId));
  await assert.rejects(() => api.signIn({ agencyCode: code, username: "jordan.lee", password: PASSWORD }));
});

test("the shared demo account cannot be deleted", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: "jordan.lee", password: PASSWORD });
  await assert.rejects(() => api.deleteMyAccount(), /shared demo account/);
  assert.ok(await api.getSession(), "still signed in");
});

test("an agency's only administrator is asked to hand the role over first", async () => {
  const { seed, api, signIn } = agency();
  const me = await signIn("sarah.mitchell");
  for (const m of seed.memberships) {
    if (m.agencyId === me.agencyId && m.roleKey === "administrator" && m.userId !== me.userId) {
      m.roleKey = "program_manager";
    }
  }
  await assert.rejects(() => api.deleteMyAccount(), /only administrator/);
});

test("an administrator can delete their account when another administrator remains", async () => {
  const { api, signIn } = agency();
  await signIn("sarah.mitchell");
  await api.deleteMyAccount();
  assert.equal(await api.getSession(), null);
});

test("the platform owner cannot delete their account in the app", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  await api.signIn({ agencyCode: "COMPLYRER-MO", username: "platform.owner", password: PASSWORD });
  await assert.rejects(() => api.deleteMyAccount(), /platform owner/);
});
