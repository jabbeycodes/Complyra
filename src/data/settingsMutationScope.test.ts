/**
 * T815: who may change a home's phone clock-in and GPS pin, and who may add
 * members. The API decides from the signed-in person's permissions, whatever
 * the screen shows. HR holds all three by founder ruling: D64 (2026-12-17,
 * phone clock-in), D71 (the pin, on the same permission) and HR-ROLES
 * (2026-09-13, adding members); an administrator can take the time-clock
 * permission off the HR role in Roles & access.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const DEMO_PASSWORD_VALUE: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const PIN = { latitude: 38.627, longitude: -90.1994, radiusM: 150, gpsRequired: true, source: "manual" as const };

async function as(roleKey: string, change: (seed: ReturnType<typeof createEvergreenSeed>) => void = () => {}) {
  const seed = createEvergreenSeed();
  change(seed);
  const agencyId = seed.agencies.find((a) => a.agencyCode === DEMO_AGENCY_CODE)!.id;
  const member = seed.memberships.find((m) => m.agencyId === agencyId && m.roleKey === roleKey);
  assert.ok(member, `the demo agency has a ${roleKey}`);
  const api = new LocalApi(new MemoryStore(seed));
  await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: seed.profiles.find((p) => p.id === member.userId)!.username,
    password: DEMO_PASSWORD_VALUE,
  });
  const home = seed.sites.find((s) => s.agencyId === agencyId)!;
  const invite = () =>
    api.inviteMember({
      fullName: "Test Person", username: "test.person", tempPassword: "Temporary!1",
      roleKey: "dsp", jobTitle: "DSP", siteId: home.id,
    } as Parameters<typeof api.inviteMember>[0]);
  return { api, home, invite };
}

for (const role of ["dsp", "house_manager", "program_manager", "nurse", "auditor"]) {
  test(`T815: ${role} is offered no home controls, and every one is refused`, async () => {
    const { api, home, invite } = await as(role);
    assert.deepEqual(await api.listHousePhoneClock(), []);
    assert.deepEqual(await api.listHouseGpsPins(), []);
    await assert.rejects(() => api.setHousePhoneClock(home.id, false), /permission/);
    await assert.rejects(() => api.setHouseGpsPin(home.id, PIN), /permission/);
    await assert.rejects(invite, /permission/);
    assert.notEqual(home.phoneClockEnabled, false);
    assert.equal(home.latitude ?? null, null);
  });
}

for (const role of ["administrator", "hr"]) {
  test(`T815: ${role} changes a home's phone clock-in and pin, and adds a member`, async () => {
    const { api, home, invite } = await as(role);
    await api.setHousePhoneClock(home.id, false);
    await api.setHouseGpsPin(home.id, PIN);
    await invite();
    assert.equal((await api.listHousePhoneClock()).find((h) => h.siteId === home.id)!.enabled, false);
    assert.equal((await api.listHouseGpsPins()).find((h) => h.siteId === home.id)!.latitude, PIN.latitude);
  });
}

test("T815: an agency that takes the permission off its HR role gets an HR that cannot touch either control", async () => {
  const { api, home } = await as("hr", (seed) => {
    for (const role of seed.agencyRoles.filter((r) => r.key === "hr")) {
      role.permissions = { ...role.permissions, "timeclock.manage_remote_punch": false };
    }
  });
  assert.deepEqual(await api.listHousePhoneClock(), []);
  assert.deepEqual(await api.listHouseGpsPins(), []);
  await assert.rejects(() => api.setHousePhoneClock(home.id, false), /permission/);
  await assert.rejects(() => api.setHouseGpsPin(home.id, PIN), /permission/);
});
