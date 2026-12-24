/**
 * D41 (founder decision 2026-12-05) recorded training-hours waivers; D55
 * (founder decision 2026-12-14) made training hours tracked, never enforced.
 * Local-API parity with supabase/tests/training_hours_waiver.sql, on the
 * fictional Evergreen seed.
 *
 *   GATING (D55): a staff member whose ONLY shortfall is hours is cleared —
 *   with or without a waiver, before and after a revocation. No surface
 *   (profile reasons, roster row, site sheet, binder note) names hours as a
 *   blocker; the recorded hours still compute and display.
 *
 *   RECORDS (D41, unchanged): the waiver rows, their rules (reason required,
 *   a DSP cannot waive, nobody waives their own hours, RN scope, overlap),
 *   revocation history and Activity entries stay intact.
 *
 * Run: node --import tsx --test src/data/trainingHoursWaiver.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { centralTodayIso } from "./menuRecords";
import { summarizeSheets } from "../features/training/inHomeSheet";
import { DEFAULT_BINDER_TEMPLATE, deriveBinderItem, trainingHoursPhrase } from "./newHireBinder";
import type { StaffTrainingProfile } from "./types";

/** The binder's training item note, through the real derivation. */
function trainingBinderNote(profile: StaffTrainingProfile): string {
  const item = DEFAULT_BINDER_TEMPLATE.sections
    .flatMap((section) => section.items)
    .find((row) => row.key === "staff-training-checklist");
  assert.ok(item, "the default binder has the training checklist item");
  return deriveBinderItem(
    item!,
    profile.userId,
    { certificates: [], trainingProfile: profile, documentAcks: [], walletDocuments: [], emergencyContact: null },
    centralTodayIso(),
  ).note;
}

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

function plusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Two staff at the HM's home, each with a fully initialed, signed and
 * countersigned checklist but only 10 hours (4 with the HM): under the old
 * D41 rule the hours were the ONLY thing holding them back.
 */
async function shortStaff(hours = 10, hoursWithHm = 4) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await api.loadWorkspace(admin);
  const hm = workspace.staff.find((p) => p.username === DEMO_HM_USERNAME)!;
  const siteId = hm.siteId ?? workspace.sites[0].id;
  const individual = workspace.individuals.find((p) => p.siteId === siteId)!;
  const fresh: (typeof workspace.staff)[number][] = [];
  for (const person of workspace.staff) {
    if (person.siteId !== siteId || person.id === hm.id || !person.username) continue;
    if (person.username === DEMO_NURSE_USERNAME) continue;
    const existing = await api.getStaffTrainingProfile(person.id);
    if (existing.requirements.length === 0 && existing.countersignatures.length === 0) fresh.push(person);
    if (fresh.length === 2) break;
  }
  assert.equal(fresh.length, 2, "fixture: two fictional staff with no training yet at the HM's home");
  for (const person of fresh) {
    await api.signIn(login(DEMO_ADMIN_USERNAME));
    await api.assignTraining({ userId: person.id, siteId, individualId: individual.id, source: "checklist" });
    await api.signIn(login(DEMO_HM_USERNAME));
    for (const day of [-4, -3]) {
      await api.recordTrainingSession({
        userId: person.id,
        siteId,
        sessionDate: plusDays(centralTodayIso(), day),
        hours: hours / 2,
        hoursWithHm: hoursWithHm / 2,
        trainerUserId: hm.id,
        sessionType: "orientation",
      });
    }
    const own = await api.signIn(login(person.username!));
    const profile = await api.getStaffTrainingProfile(person.id);
    for (const line of profile.requirements) {
      await api.initialRequirementLine(line.id, { initials: "ST", trainerUserId: hm.id, hoursTotal: 0, hoursWithHm: 0 });
    }
    await api.signStaffChecklist({ userId: person.id, siteId, role: "staff", signatureName: own.fullName });
    await api.signIn(login(DEMO_HM_USERNAME));
    await api.signStaffChecklist({ userId: person.id, siteId, role: "hm", signatureName: "House Manager" });
  }
  const hmSession = await api.signIn(login(DEMO_HM_USERNAME));
  return { store, api, hm, hmSession, siteId, staff: fresh[0], other: fresh[1] };
}

test("D55: hours as the only shortfall → cleared, no waiver needed, hours still recorded", async () => {
  const { api, staff, siteId } = await shortStaff();
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true);
  assert.deepEqual(profile.gateReasons, []);
  assert.equal(profile.hoursTotal, 10, "recorded hours still compute");
  assert.equal(profile.hoursWithHm, 4);
  assert.deepEqual(profile.hoursWaivers, [], "no waiver was needed");
  const rows = await api.listStaffNeedingClearance();
  const row = rows.find((r) => r.userId === staff.id)!;
  assert.equal(row.clearedForInRatio, true);
  assert.equal(row.hoursTotal, 10);
  const [sheet] = summarizeSheets(profile, () => "Home", centralTodayIso()).filter((s) => s.siteId === siteId);
  assert.equal(sheet.ready, true);
  assert.ok(!sheet.readinessReasons.some((r) => /hour/i.test(r)));
});

test("D41 record / D55 gating: an HM's waiver is recorded and Activity-logged; it changes no verdict", async () => {
  const { store, api, hmSession, siteId, staff, other } = await shortStaff();
  const today = centralTodayIso();
  const waiver = await api.waiveTrainingHours({
    userId: staff.id,
    periodStart: today,
    periodEnd: plusDays(today, 30),
    reason: "  Transferred from a sister agency with years of in-home experience  ",
  });
  assert.equal(waiver.reason, "Transferred from a sister agency with years of in-home experience");
  assert.equal(waiver.hoursTotalAtWaiver, 10);
  assert.equal(waiver.hoursWithHmAtWaiver, 4);
  assert.equal(waiver.minHoursAtWaiver, 20);
  assert.equal(waiver.waivedByUserId, hmSession.userId);

  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true, "cleared — as it was before the waiver");
  assert.deepEqual(profile.gateReasons, []);
  assert.equal(profile.hoursTotal, 10, "the real hours are still reported");
  assert.equal(profile.hoursWaivers?.[0]?.id, waiver.id, "the waiver is on the record");

  const rows = await api.listStaffNeedingClearance();
  const row = rows.find((r) => r.userId === staff.id)!;
  assert.equal(row.clearedForInRatio, true);
  assert.ok(!row.gateReasons.some((r) => /hour/i.test(r)));

  const [sheet] = summarizeSheets(profile, () => "Home", today).filter((s) => s.siteId === siteId);
  assert.equal(sheet.ready, true);
  assert.ok(!sheet.readinessReasons.some((r) => /hour/i.test(r)));

  // Activity log.
  const entry = store.db.audit.find((e) => e.action === "training.hours_waived" && e.targetId === waiver.id);
  assert.ok(entry, "the waiver is Activity-logged");
  assert.equal(entry!.actorId, hmSession.userId);
  assert.match(entry!.detail, /10\.0 of 20 hours, 4\.0 of 8 with the House Manager/);
  assert.match(entry!.detail, /Transferred from a sister agency/);

  // A member with no waiver reads exactly the same: waiver presence changes nothing.
  const otherProfile = await api.getStaffTrainingProfile(other.id);
  assert.equal(otherProfile.clearedForInRatio, true);
  assert.deepEqual(otherProfile.gateReasons, []);
  assert.deepEqual(otherProfile.hoursWaivers, []);
});

test("D55: binder notes show recorded hours as information, never as a shortfall", async () => {
  const { api, staff } = await shortStaff();
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(trainingHoursPhrase(profile), "10.0 hours recorded (4.0 with the House Manager)");
  const note = trainingBinderNote(profile);
  assert.match(note, /^Checklist complete — \d+ of \d+ topics, 10\.0 hours recorded \(4\.0 with the House Manager\), countersigned$/);
  assert.doesNotMatch(note, /required|short|of 20|waived/i);
});

test("D41: a waiver needs a reason (nothing written without one)", async () => {
  const { store, api, staff } = await shortStaff();
  const today = centralTodayIso();
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "   " }),
    /Give a reason/,
  );
  const waivers = (store.db as unknown as { trainingHoursWaivers?: unknown[] }).trainingHoursWaivers ?? [];
  assert.equal(waivers.length, 0);
  assert.equal((await api.getStaffTrainingProfile(staff.id)).clearedForInRatio, true, "D55: cleared without one");
  assert.ok(!store.db.audit.some((e) => e.action === "training.hours_waived"));
});

test("D41: a DSP cannot waive, and nobody waives their own hours", async () => {
  const { api, staff, other } = await shortStaff();
  const today = centralTodayIso();
  await api.signIn(login(other.username!));
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Friend" }),
    /Only a House Manager or RN/,
  );
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Friend" }),
    /Only a House Manager or RN/,
  );
  await api.signIn(login(staff.username!));
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Me" }),
    /Only a House Manager or RN|your own/,
  );
  await api.signIn(login(DEMO_HM_USERNAME));
  assert.equal((await api.getStaffTrainingProfile(staff.id)).clearedForInRatio, true, "D55: cleared without one");
});

test("D41: an RN can waive (training.waive_hours) staff of their house — and only theirs", async () => {
  const { store, api, siteId, staff } = await shortStaff();
  const today = centralTodayIso();
  const rn = await api.signIn(login(DEMO_NURSE_USERNAME));
  const input = { userId: staff.id, periodStart: today, periodEnd: today, reason: "Covered by RN skills check" };
  // The seed nurse works at another house: out of scope, refused at the data layer.
  await assert.rejects(() => api.waiveTrainingHours(input), /not in your scope/);
  // Assigned to the staff member's house, the nurse reaches the roster and waives.
  store.db.assignments.push({
    id: crypto.randomUUID(),
    agencyId: rn.agencyId,
    userId: rn.userId,
    individualId: null,
    siteId,
    startsOn: "2026-01-01",
    endsOn: null,
  } as (typeof store.db.assignments)[number]);
  const rows = await api.listStaffNeedingClearance();
  assert.ok(rows.some((r) => r.userId === staff.id), "the RN reads the training roster of their house");
  const waiver = await api.waiveTrainingHours(input);
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.ok(profile.hoursWaivers?.some((w) => w.id === waiver.id), "recorded");
  assert.equal(profile.clearedForInRatio, true);
  assert.equal(waiver.waivedByUserId, rn.userId);
});

test("D41 record: revocation (reason required, Activity-logged) is kept as history; D55: the verdict never moves", async () => {
  const { store, api, staff } = await shortStaff();
  const today = centralTodayIso();
  const waiver = await api.waiveTrainingHours({
    userId: staff.id,
    periodStart: today,
    periodEnd: plusDays(today, 10),
    reason: "Prior experience",
  });
  await assert.rejects(() => api.revokeTrainingHoursWaiver(waiver.id, " "), /reason for revoking/);
  assert.equal((await api.getStaffTrainingProfile(staff.id)).clearedForInRatio, true, "still waived");

  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.revokeTrainingHoursWaiver(waiver.id, "No"), /Only a House Manager or RN/);

  await api.signIn(login(DEMO_HM_USERNAME));
  await api.revokeTrainingHoursWaiver(waiver.id, "Waived in error");
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true, "D55: revoking a waiver blocks nobody");
  assert.deepEqual(profile.gateReasons, []);
  const kept = profile.hoursWaivers?.find((w) => w.id === waiver.id);
  assert.equal(kept?.revokeReason, "Waived in error", "the revoked waiver stays as history");
  assert.ok(
    store.db.audit.some((e) => e.action === "training.hours_waiver_revoked" && e.targetId === waiver.id),
    "the revocation is Activity-logged",
  );
  await assert.rejects(() => api.revokeTrainingHoursWaiver(waiver.id, "Again"), /already revoked/);
});

test("D41 record: overlapping and backwards periods are refused; D55: no period changes the verdict", async () => {
  const { api, staff } = await shortStaff();
  const today = centralTodayIso();
  // A future period does not clear today.
  await api.waiveTrainingHours({
    userId: staff.id,
    periodStart: plusDays(today, 5),
    periodEnd: plusDays(today, 10),
    reason: "Covering a planned transfer",
  });
  let profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true, "D55: cleared regardless of waiver periods");
  await assert.rejects(
    () =>
      api.waiveTrainingHours({
        userId: staff.id,
        periodStart: plusDays(today, 8),
        periodEnd: plusDays(today, 12),
        reason: "Overlap",
      }),
    /already covers part of that period/,
  );
  await assert.rejects(
    () =>
      api.waiveTrainingHours({
        userId: staff.id,
        periodStart: today,
        periodEnd: plusDays(today, -1),
        reason: "Backwards",
      }),
    /cannot end before it starts/,
  );
  // A past period does not clear today either.
  await api.waiveTrainingHours({
    userId: staff.id,
    periodStart: plusDays(today, -20),
    periodEnd: plusDays(today, -1),
    reason: "Last month's cover",
  });
  profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true, "D55: cleared regardless of waiver periods");
  assert.equal(profile.hoursWaivers?.length, 2, "both waivers on the record");

});

test("D41: hours that are not short cannot be waived", async () => {
  const { api, staff } = await shortStaff(20, 8);
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true);
  const today = centralTodayIso();
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Not needed" }),
    /not short/,
  );
});
