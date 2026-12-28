/**
 * T664: a leaver's sign-in can be turned off, and turned back on, without
 * losing a record. The database is the enforcement of record
 * (20261222060000, supabase/tests/t664_staff_deactivation.sql); this pins the
 * local mirror, the shared rules, and the roster split every screen reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { createHrStore, type HrShiftInput } from "./hrStore";
import { LocalApi, MemoryStore } from "./localApi";
import { centralTodayIso } from "./menuRecords";
import { defaultPermissions } from "./permissions";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import {
  canDeactivateStaff,
  deactivationPoints,
  everyStaff,
  noDeactivatedText,
  reactivatedMessage,
  staffAccountStatus,
  staffForFilter,
} from "./staffDeactivation";
import { trainingRosterEntries } from "./trainingRosterScope";
import { DEMO_PASSWORD, LOGIN_FAILED_MESSAGE, type SessionUser } from "./types";

const login = (username: string, password = DEMO_PASSWORD) => ({ agencyCode: DEMO_AGENCY_CODE, username, password });

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const dsp = (await api.loadWorkspace(admin)).staff.find((row) => row.username === DEMO_DSP_USERNAME)!;
  return { store, api, admin, dsp };
}

async function invite(api: LocalApi, username: string, roleKey: string) {
  await api.inviteMember({ fullName: `Test ${username}`, username, tempPassword: "TempPass!1", roleKey });
  const session = (await api.signIn(login(DEMO_ADMIN_USERNAME)));
  return (await api.loadWorkspace(session)).staff.find((row) => row.username === username)!;
}

async function signInAs(api: LocalApi, username: string) {
  await api.signOut();
  await api.signIn(login(username, "TempPass!1"));
  await api.changePassword("TempPass!1", "OwnChoice!2");
}

test("Administrator and HR hold members.deactivate by default; no one else does", () => {
  for (const role of ["administrator", "hr"]) assert.equal(canDeactivateStaff(defaultPermissions(role)), true, role);
  for (const role of ["program_manager", "house_manager", "dsp", "nurse", "auditor"]) {
    assert.equal(canDeactivateStaff(defaultPermissions(role)), false, role);
  }
});

test("a deactivated person cannot sign in, reset their way back in, or stay on the active roster; their records keep their name", async () => {
  const { store, api, admin, dsp } = await setup();
  const { link } = await api.resetMemberPassword(dsp.id, "Before leaving", true);
  const recordsBefore = store.db.shiftNotes.filter((row) => row.staffUserId === dsp.id).length;
  assert.ok(recordsBefore > 0, "the fixture has notes by this person");
  await api.deactivateStaff(dsp.id, "Resigned", true);

  const workspace = await api.loadWorkspace(admin);
  assert.equal(workspace.staff.some((row) => row.id === dsp.id), false, "off every active list, picker and count");
  const leaver = workspace.deactivatedStaff!.find((row) => row.id === dsp.id)!;
  assert.equal(leaver.name, dsp.name);
  assert.equal(staffAccountStatus(leaver), "deactivated");
  assert.ok(everyStaff(workspace).some((row) => row.id === dsp.id), "names on old records still resolve");
  assert.equal(store.db.shiftNotes.filter((row) => row.staffUserId === dsp.id).length, recordsBefore);

  await assert.rejects(() => api.redeemPasswordRecovery(link.split("/").at(-1)!, "BackDoor!99"), /invalid, expired/);
  await assert.rejects(() => api.resetMemberPassword(dsp.id, "Try", true), /not found/);
  await api.signOut();
  await assert.rejects(() => api.signIn(login(DEMO_DSP_USERNAME)), (err: Error) => err.message === LOGIN_FAILED_MESSAGE,
    "the same answer as an unknown account");
});

test("the demo's leave carryover leaves a leaver out, as hosted does", async () => {
  const { api, admin, dsp } = await setup();
  const listed = async () => {
    const hub = createHrStore({ agencyId: admin.agencyId, userId: admin.userId, staffAccess: everyStaff(await api.loadWorkspace(admin)) });
    const year = Number(centralTodayIso().slice(0, 4));
    await hub.postLedgerEntry({ staffId: dsp.id, leaveType: "pto", periodStart: `${year - 1}-06-01`, accrued: 100 });
    return (await hub.previewLeaveCarryover("calendar_year", year)).lines.some((line) => line.staffId === dsp.id);
  };
  assert.equal(await listed(), true);
  await api.deactivateStaff(dsp.id, "Resigned", true);
  assert.equal(await listed(), false);
});

test("a session already open ends", async () => {
  const { store, api, dsp } = await setup();
  await api.deactivateStaff(dsp.id, "Resigned", true);
  store.sessionUserId = dsp.id;
  assert.equal(await api.getSession(), null);
});

test("reactivating restores sign-in and the person's own access end date, and both steps are in Activity without the reason", async () => {
  const { store, api, admin, dsp } = await setup();
  const membership = store.db.memberships.find((row) => row.userId === dsp.id)!;
  membership.expiresOn = "2099-01-01";
  await api.deactivateStaff(dsp.id, "Walked out", true);
  await assert.rejects(() => api.deactivateStaff(dsp.id, "Again", true), /already deactivated/);
  await api.reactivateStaff(dsp.id, "Rehired", true);
  assert.equal(membership.expiresOn, "2099-01-01");
  const status = await api.getStaffAccountStatus(dsp.id);
  assert.equal(status.status, "active");
  assert.equal(status.history.length, 1);
  assert.equal(status.history[0].reason, "Walked out");
  assert.equal(status.history[0].deactivatedBy, admin.fullName);
  assert.equal(status.history[0].reactivatedReason, "Rehired");
  const activity = await api.listActivity!(admin);
  const details = activity.map((row) => row.detail ?? "");
  assert.ok(details.some((row) => row.startsWith(`${admin.fullName} deactivated ${dsp.name}'s account. Sign-in is off.`)));
  assert.ok(details.some((row) => row === `${admin.fullName} reactivated ${dsp.name}'s account.`));
  assert.equal(details.some((row) => row.includes("Walked out")), false);
  await api.signOut();
  assert.equal((await api.signIn(login(DEMO_DSP_USERNAME))).userId, dsp.id);
});

test("guards: a reason, never yourself, HR never an administrator, no permission means no", async () => {
  const { api, admin, dsp } = await setup();
  await assert.rejects(() => api.deactivateStaff(dsp.id, "  ", true), /reason/);
  await assert.rejects(() => api.deactivateStaff(dsp.id, "Left", false), /confirm/);
  await assert.rejects(() => api.deactivateStaff(admin.userId, "Me", true), /your own account/);
  assert.match((await api.getStaffAccountStatus(admin.userId)).blocked ?? "", /your own account/);
  const hr = await invite(api, "t664hr", "hr");
  const pm = await invite(api, "t664pm", "program_manager");
  await signInAs(api, "t664hr");
  await assert.rejects(() => api.deactivateStaff(admin.userId, "Left", true), /Only an administrator/);
  await api.deactivateStaff(dsp.id, "Left", true);
  await api.reactivateStaff(dsp.id, "Back", true);
  await signInAs(api, "t664pm");
  await assert.rejects(() => api.deactivateStaff(hr.id, "Left", true), /permission/);
  await assert.rejects(() => api.getStaffAccountStatus(hr.id), /permission/);
  assert.ok(pm);
});

test("guards: work still in effect at another agency blocks both changes, ended work does not; the platform owner is never changed", async () => {
  const { store, api, dsp } = await setup();
  const mine = store.db.memberships.find((row) => row.userId === dsp.id)!;
  const other = { ...mine, id: "t664-other", agencyId: "t664-other-agency", expiresOn: null as string | null };
  store.db.memberships.push(other);
  await assert.rejects(() => api.deactivateStaff(dsp.id, "Left", true), /works for another agency/);
  other.expiresOn = centralTodayIso();
  await assert.rejects(() => api.deactivateStaff(dsp.id, "Left", true), /works for another agency/, "the last day there still counts");
  other.expiresOn = "2020-01-01";
  assert.equal((await api.getStaffAccountStatus(dsp.id)).blocked, null);
  await api.deactivateStaff(dsp.id, "Left", true);
  other.expiresOn = null;
  await assert.rejects(() => api.reactivateStaff(dsp.id, "Back", true), /works for another agency/);
  other.expiresOn = "2020-01-01";
  await api.reactivateStaff(dsp.id, "Back", true);
  store.db.profiles.find((row) => row.id === dsp.id)!.platformAdmin = true;
  await assert.rejects(() => api.deactivateStaff(dsp.id, "Left", true), /platform owner/);
});

test("the account view says when the person is at work now", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  } });
  try {
    const { api, admin, dsp } = await setup();
    const hub = createHrStore({ agencyId: admin.agencyId, userId: admin.userId, roleKey: admin.roleKey });
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    // The demo week gives this person day shifts. Left in, this test's result
    // depended on the hour it ran: they overlap "now" for most of a workday.
    for (const shift of await hub.listShifts(at(-24 * 14), at(24 * 28))) {
      if (shift.staffId === dsp.id) await hub.updateShift(shift.id, { status: "cancelled", correctionReason: "Clearing the demo week" });
    }
    const before = await api.getStaffAccountStatus(dsp.id);
    assert.deepEqual([before.clockedIn, before.shiftInProgress], [false, false]);
    await hub.addPunchForStaff({ staffId: dsp.id, siteId: dsp.siteId, kind: "in", punchedAt: at(-1), reason: "Tablet was down" });
    await hub.createShift({ staffId: dsp.id, siteId: dsp.siteId!, title: "Now", startsAt: at(-1), endsAt: at(5), status: "published" } as HrShiftInput);
    const during = await api.getStaffAccountStatus(dsp.id);
    assert.deepEqual([during.clockedIn, during.shiftInProgress, during.upcomingShifts], [true, true, before.upcomingShifts]);
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("a deactivated administrator does not count as the agency's administrator", async () => {
  const { store, api, admin } = await setup();
  for (const row of store.db.memberships) {
    if (row.roleKey === "administrator" && row.userId !== admin.userId) row.roleKey = "program_manager";
  }
  const second = await invite(api, "t664admin", "administrator");
  await api.deactivateStaff(second.id, "Left", true);
  await assert.rejects(() => api.assignMemberRole(admin.userId, "program_manager"), /at least one agency administrator/);
});

test("ended access drops a person from the training roster", () => {
  const session = { userId: "a", roleKey: "administrator", siteId: null, platformAdmin: false };
  const rows = trainingRosterEntries({
    session, assignments: [], individualSiteById: new Map(), today: "2026-12-22",
    memberships: [
      { userId: "here", siteId: "s", expiresOn: null },
      { userId: "last-day", siteId: "s", expiresOn: "2026-12-22" },
      { userId: "left", siteId: "s", expiresOn: "2026-12-21" },
    ],
  });
  assert.deepEqual(rows.map((row) => row.userId).sort(), ["here", "last-day"]);
});

test("status wording inputs and the status filter", () => {
  const row = { name: "A", expiresOn: null as string | null };
  assert.equal(staffAccountStatus({ ...row }, "2026-12-22"), "active");
  assert.equal(staffAccountStatus({ ...row, accountStatus: "not_started" as const }, "2026-12-22"), "not_started");
  assert.equal(staffAccountStatus({ ...row, expiresOn: "2026-12-21" }, "2026-12-22"), "ended");
  assert.equal(staffAccountStatus({ ...row, accountStatus: "deactivated" as const, expiresOn: "2026-12-21" }, "2026-12-22"), "deactivated");
  assert.deepEqual(staffForFilter("current", ["a"], ["b"]), ["a"]);
  assert.deepEqual(staffForFilter("deactivated", ["a"], ["b"]), ["b"]);
  assert.deepEqual(staffForFilter("all", ["a"], ["b"]), ["a", "b"]);
});

test("the confirmation names the consequences, and the shifts only when there are any", () => {
  const points = (upcomingShifts: number, atWork = {}) =>
    deactivationPoints("Test Worker", { upcomingShifts, clockedIn: false, shiftInProgress: false, ...atWork });
  assert.equal(points(0).some((point) => /shift|clock out/.test(point)), false);
  assert.ok(points(1).some((point) => /^1 upcoming shift becomes an open shift/.test(point)));
  assert.ok(points(3).some((point) => /^3 upcoming shifts become open shifts/.test(point)));
  assert.ok(points(0, { clockedIn: true }).some((point) =>
    /is clocked in now and will not be able to clock out\. A manager must add the clock-out/.test(point)));
  assert.ok(points(0, { shiftInProgress: true }).some((point) => /^The shift happening now stays under their name/.test(point)));
});

test("the reactivated message says when the person still cannot sign in", () => {
  assert.equal(reactivatedMessage("Test Worker", { accessEnded: false, signInHeld: false }), "Test Worker's account is reactivated.");
  assert.match(reactivatedMessage("Test Worker", { accessEnded: true, signInHeld: false }), /access end date has passed/);
  assert.match(reactivatedMessage("Test Worker", { accessEnded: true, signInHeld: true }), /on a separate hold/);
});

/** Hosted: the rules live in the database functions; the client passes through and surfaces their words. */
function hosted(rpc: (name: string, args: unknown) => { data: unknown; error: { message: string } | null }) {
  const api = new HostedApi({ rpc: async (name: string, args: unknown) => rpc(name, args) } as unknown as SupabaseClient);
  const session = { userId: "admin", agencyId: "agency", roleKey: "administrator", permissions: defaultPermissions("administrator") };
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => session as unknown as SessionUser;
  return api;
}

test("hosted: deactivate and reactivate call the server functions and return what changed", async () => {
  const calls: unknown[] = [];
  const api = hosted((name, args) => {
    calls.push([name, args]);
    return { data: name === "deactivate_staff" ? { releasedShifts: 2 } : { accessEnded: true, signInHeld: true }, error: null };
  });
  assert.deepEqual(await api.deactivateStaff("u1", "Left", true), { releasedShifts: 2 });
  assert.deepEqual(await api.reactivateStaff("u1", "Back", true), { accessEnded: true, signInHeld: true });
  assert.deepEqual(calls, [
    ["deactivate_staff", { p_target: "u1", p_reason: "Left", p_confirmed: true }],
    ["reactivate_staff", { p_target: "u1", p_reason: "Back", p_confirmed: true }],
  ]);
});

test("hosted: a refusal shows the database's own words", async () => {
  const api = hosted(() => ({ data: null, error: { message: "This is the agency's only administrator." } }));
  await assert.rejects(() => api.deactivateStaff("u1", "Left", true), /only administrator/);
});

test("T717: a program manager reads who is deactivated and can change nothing", async () => {
  const { api, dsp } = await setup();
  await invite(api, "t717pm", "program_manager");
  await api.deactivateStaff(dsp.id, "Left", true);
  await signInAs(api, "t717pm");
  const pm = (await api.getSession())!;
  assert.equal(canDeactivateStaff(pm.permissions), false);
  const workspace = await api.loadWorkspace(pm);
  assert.deepEqual(workspace.deactivatedStaff!.map((row) => [row.id, staffAccountStatus(row)]), [[dsp.id, "deactivated"]]);
  await assert.rejects(() => api.reactivateStaff(dsp.id, "Back", true), /permission/);
  await assert.rejects(() => api.getStaffAccountStatus(dsp.id), /permission/, "nor read the reason");
});

test("T717: with nobody deactivated, only someone who can deactivate is told how", () => {
  assert.match(noDeactivatedText(true), /open Manage access/);
  assert.doesNotMatch(noDeactivatedText(false), /Manage access/);
  assert.match(noDeactivatedText(false), /administrator or HR/);
});
