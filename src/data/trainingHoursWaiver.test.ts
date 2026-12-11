/**
 * D41 (founder decision 2026-12-05): a House Manager or RN waives a staff
 * member's in-ratio training-HOURS shortfall for a period, with a required
 * reason; revocable by the same roles. Local-API parity with
 * supabase/tests/training_hours_waiver.sql, on the fictional Evergreen seed.
 *
 *   - waived → the gate clears that member for that period, with the waiver
 *     and its reason shown (profile, roster row, site sheet, binder note);
 *   - no reason → refused, nothing written;
 *   - a DSP cannot waive; nobody waives their own hours;
 *   - revocation (reason required) restores the shortfall;
 *   - other members and other periods are unaffected;
 *   - both actions write Activity entries.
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
 * countersigned checklist but only 10 hours (4 with the HM): the hours are
 * the ONLY thing holding them back.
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

test("D41 fixture: hours are the only thing holding the staff member back", async () => {
  const { api, staff } = await shortStaff();
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, false);
  assert.equal(profile.hoursShort, true);
  assert.deepEqual(profile.gateReasons, [
    "Training hours: 10.0 of 20 required",
    "Hours with the house manager: 4.0 of 8 required",
  ]);
  assert.equal(profile.hoursWaiver, null);
});

test("D41: an HM waives with a reason — the member clears for the period, the waiver shows everywhere, Activity logged", async () => {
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
  assert.equal(profile.clearedForInRatio, true, "the waiver meets the hours requirement");
  assert.deepEqual(profile.gateReasons, [], "no blocking reason left");
  assert.equal(profile.hoursWaiver?.id, waiver.id);
  assert.equal(profile.hoursTotal, 10, "the real hours are still reported");
  assert.equal(profile.gateWaivedNotes?.length, 2, "both shortfalls shown as waived");
  for (const note of profile.gateWaivedNotes ?? []) {
    assert.match(note, /waived by .+ through \d{4}-\d{2}-\d{2}: Transferred from a sister agency/);
  }

  // Roster row: cleared, and the waiver note travels with it.
  const rows = await api.listStaffNeedingClearance();
  const row = rows.find((r) => r.userId === staff.id)!;
  assert.equal(row.clearedForInRatio, true);
  assert.match(row.hoursWaiverNote ?? "", /Training hours: 10\.0 of 20 required — waived by/);

  // Site sheet: ready, shortfall in waivedNotes (not readinessReasons), bucket not hours_short.
  const [sheet] = summarizeSheets(profile, () => "Home", today).filter((s) => s.siteId === siteId);
  assert.equal(sheet.ready, true);
  assert.equal(sheet.hoursWaiver?.id, waiver.id);
  assert.equal(sheet.waivedNotes.length, 2);
  assert.ok(!sheet.readinessReasons.some((r) => /Training hours/.test(r)));

  // Activity log.
  const entry = store.db.audit.find((e) => e.action === "training.hours_waived" && e.targetId === waiver.id);
  assert.ok(entry, "the waiver is Activity-logged");
  assert.equal(entry!.actorId, hmSession.userId);
  assert.match(entry!.detail, /10\.0 of 20 hours, 4\.0 of 8 with the House Manager/);
  assert.match(entry!.detail, /Transferred from a sister agency/);

  // Another member is unaffected.
  const otherProfile = await api.getStaffTrainingProfile(other.id);
  assert.equal(otherProfile.clearedForInRatio, false);
  assert.equal(otherProfile.hoursWaiver, null);
  assert.ok(otherProfile.gateReasons.includes("Training hours: 10.0 of 20 required"));
});

test("D41 (b): binder notes keep the hours visible — short, waived and cleared", async () => {
  const { api, staff } = await shortStaff();
  const short = await api.getStaffTrainingProfile(staff.id);
  assert.equal(trainingHoursPhrase(short), "10.0 of 20 hours (4.0 of 8 with the House Manager)");
  const today = centralTodayIso();
  await api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Prior experience" });
  const waived = await api.getStaffTrainingProfile(staff.id);
  assert.equal(waived.clearedForInRatio, true);
  const note = trainingBinderNote(waived);
  assert.match(note, /^Checklist complete — \d+ of \d+ topics, 10\.0 of 20 hours \(4\.0 of 8 with the House Manager\)/);
  assert.match(note, /hours shortfall waived by .+: Prior experience, countersigned$/);
  const shortNote = trainingBinderNote(short);
  assert.match(shortNote, /^Training hours: 10\.0 of 20 required · 10\.0 of 20 hours/);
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
  assert.equal((await api.getStaffTrainingProfile(staff.id)).clearedForInRatio, false);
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
  assert.equal((await api.getStaffTrainingProfile(staff.id)).clearedForInRatio, false);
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
  assert.equal(profile.hoursWaiver?.id, waiver.id);
  assert.equal(profile.clearedForInRatio, true);
  assert.equal(waiver.waivedByUserId, rn.userId);
});

test("D41: revocation (reason required, Activity-logged) restores the shortfall", async () => {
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
  assert.equal(profile.clearedForInRatio, false);
  assert.equal(profile.hoursWaiver, null);
  assert.ok(profile.gateReasons.includes("Training hours: 10.0 of 20 required"));
  const kept = profile.hoursWaivers?.find((w) => w.id === waiver.id);
  assert.equal(kept?.revokeReason, "Waived in error", "the revoked waiver stays as history");
  assert.ok(
    store.db.audit.some((e) => e.action === "training.hours_waiver_revoked" && e.targetId === waiver.id),
    "the revocation is Activity-logged",
  );
  await assert.rejects(() => api.revokeTrainingHoursWaiver(waiver.id, "Again"), /already revoked/);
});

test("D41: other periods are unaffected; overlapping and backwards periods are refused", async () => {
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
  assert.equal(profile.clearedForInRatio, false, "a waiver for a later period does not clear today");
  assert.equal(profile.hoursWaiver, null);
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
  assert.equal(profile.clearedForInRatio, false, "an ended waiver does not clear today");

});

test("D41: hours that are not short cannot be waived", async () => {
  const { api, staff } = await shortStaff(20, 8);
  const profile = await api.getStaffTrainingProfile(staff.id);
  assert.equal(profile.clearedForInRatio, true, "fixture: 20 h / 8 h meets the default minimums");
  assert.equal(profile.hoursShort, false);
  const today = centralTodayIso();
  await assert.rejects(
    () => api.waiveTrainingHours({ userId: staff.id, periodStart: today, periodEnd: today, reason: "Not needed" }),
    /not short/,
  );
});
