/**
 * T269 — the training course catalog, end to end on the LocalApi (parity
 * with supabase/tests/training_course_catalog.sql on the fictional
 * Evergreen seed):
 *
 *   - catalog CRUD is a grant (training.manage_courses): a seat without it
 *     cannot add or publish; granting it to that seat's role opens it;
 *   - assignment (training.assign_courses) of published courses only;
 *   - a completion accrues its credit hours into the SAME profile total the
 *     readiness items and the MAR gate read; HM-led completions (recorded by
 *     the HM who led them) land in the "with the House Manager" subtotal;
 *   - a completion is a record, not a toggle: no double counting; void with a
 *     reason (hours drop), then it may be recorded again;
 *   - archived courses take no new completions but keep their hours;
 *   - D55 (founder decision 2026-12-14): hours are tracked, never enforced —
 *     the MAR gate is OPEN at 0 hours when lines and signatures are in place,
 *     a lock message never names hours, and a #456 waiver changes nothing;
 *   - every write is Activity-logged.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/trainingCourseCatalog.test.ts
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
import type { SaveTrainingCourseInput, TrainingCourse } from "./types";
import { centralTodayIso } from "./menuRecords";
import { MED_ADMIN_CLEARANCE_MESSAGE } from "./medClearance";
import { summarizeSheets } from "../features/training/inHomeSheet";
import { courseRowsFor } from "../features/training/courseCatalog";
import { defaultPermissions } from "./permissions";

const HR_USERNAME = "tanya.brooks";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

function plusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nowCentralHhmm(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Chicago",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

interface P2 {
  trainingRequirements: { id: string; userId: string }[];
  trainingSignoffs: { requirementId: string; hoursTotal: number; hoursWithHm: number }[];
  trainingSessions: { userId: string }[];
}

/**
 * The demo DSP (cleared in the seed: every line initialed, both signatures)
 * with every training hour removed — the T269 state, where hours were the
 * only thing short. Since D55 that staffer is cleared.
 */
async function zeroHourDsp() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const workspace = await api.loadWorkspace(dsp);
  // The training collections are created lazily on first read.
  await api.getStaffTrainingProfile(dsp.userId);
  const p2 = store.db as unknown as P2;
  const reqIds = new Set(p2.trainingRequirements.filter((r) => r.userId === dsp.userId).map((r) => r.id));
  for (const signoff of p2.trainingSignoffs) {
    if (reqIds.has(signoff.requirementId)) {
      signoff.hoursTotal = 0;
      signoff.hoursWithHm = 0;
    }
  }
  p2.trainingSessions = p2.trainingSessions.filter((row) => row.userId !== dsp.userId);
  // The seed's House Manager runs Willow House; the demo DSP (and Ellis)
  // are at Cedar House. Make the HM the DSP's own House Manager so the
  // roster scope (shared active site) holds, as it does in a real home.
  const dspSite = store.db.memberships.find((m) => m.userId === dsp.userId)!.siteId;
  const hmMembership = store.db.memberships.find(
    (m) => m.agencyId === dsp.agencyId && m.roleKey === "house_manager",
  )!;
  hmMembership.siteId = dspSite;
  const hmUserId = hmMembership.userId;
  const ellis = workspace.individuals.find((p) => p.name.includes("Ellis"))!;
  return { store, api, dsp, workspace, hmUserId, keppra: `${ellis.id}-med-keppra` };
}

const SELF_PACED: SaveTrainingCourseInput = {
  title: "Medication administration basics",
  description: "Rights of administration, MAR documentation, refusals.",
  category: "Medication",
  creditHours: 12,
  deliveryType: "self_paced",
};
const HM_LED: SaveTrainingCourseInput = {
  title: "House orientation with the House Manager",
  description: "Walk-through of the home, routines and each Individual's plan.",
  category: "Orientation",
  creditHours: 8,
  deliveryType: "hm_led",
};

async function publishedCourse(api: LocalApi, input: SaveTrainingCourseInput): Promise<TrainingCourse> {
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = await api.saveTrainingCourse(input);
  return api.setTrainingCourseStatus(draft.id, "published");
}

test("D55: a DSP at 0.0 hours with lines and signatures in place is cleared — the MAR opens", async () => {
  const { api, dsp, keppra } = await zeroHourDsp();
  const profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 0, "fixture: no hours recorded");
  assert.equal(profile.hoursWithHm, 0);
  assert.equal(profile.clearedForInRatio, true, "hours are the only shortfall → cleared");
  assert.deepEqual(profile.gateReasons, []);
  await api.markMedDose({ medicationId: keppra, doseDate: centralTodayIso(), doseTime: nowCentralHhmm(), status: "given" });
});

test("D55: when the MAR is locked, the message names what still gates — never hours", async () => {
  const { store, api, dsp, keppra } = await zeroHourDsp();
  // Take away the House Manager countersignature: a real gating leg.
  const p2 = store.db as unknown as { trainingCountersignatures: { userId: string; hmSignedAt: string | null }[] };
  for (const row of p2.trainingCountersignatures) if (row.userId === dsp.userId) row.hmSignedAt = null;
  const profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.clearedForInRatio, false);
  assert.ok(!profile.gateReasons.some((r) => /hour/i.test(r)), "no hours reason");
  await assert.rejects(
    () => api.markMedDose({ medicationId: keppra, doseDate: centralTodayIso(), doseTime: nowCentralHhmm(), status: "given" }),
    (err: Error) => {
      assert.ok(err.message.startsWith(MED_ADMIN_CLEARANCE_MESSAGE), err.message);
      assert.match(err.message, /House manager countersignature missing/);
      assert.doesNotMatch(err.message, /hour|Earn|Course catalog/i);
      return true;
    },
  );
});

test("T269: catalog CRUD is a grant — DSP and HM seats cannot add or publish; admin and HR can", async () => {
  const { store, api } = await zeroHourDsp();
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.saveTrainingCourse(SELF_PACED), /permission to manage the course catalog/);

  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = await api.saveTrainingCourse(SELF_PACED);
  assert.equal(draft.status, "draft");

  await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(() => api.setTrainingCourseStatus(draft.id, "published"), /permission to manage the course catalog/);
  await assert.rejects(() => api.saveTrainingCourse(HM_LED), /permission to manage the course catalog/);
  const hmView = await api.getTrainingCatalog();
  assert.equal(hmView.courses.some((c) => c.id === draft.id), false, "drafts are hidden from non-managers");

  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const published = await api.setTrainingCourseStatus(draft.id, "published");
  assert.equal(published.status, "published");
  await assert.rejects(() => api.setTrainingCourseStatus(draft.id, "published"), /Only a draft course can be published/);
  await assert.rejects(() => api.saveTrainingCourse({ ...HM_LED, title: " medication ADMINISTRATION basics " }), /already in the catalog/);
  await assert.rejects(() => api.saveTrainingCourse({ ...HM_LED, creditHours: 0 }), /between 0\.25 and 40/);
  await assert.rejects(() => api.saveTrainingCourse({ ...HM_LED, creditHours: 1.3 }), /quarter hours/);

  // HR holds training.manage_courses by default too (seed Tanya Brooks).
  await api.signIn(login("tanya.brooks"));
  const hrDraft = await api.saveTrainingCourse({ ...HM_LED, title: "CPR and first aid", creditHours: 4, deliveryType: "in_person" });
  assert.equal((await api.setTrainingCourseStatus(hrDraft.id, "published")).status, "published");

  const actions = store.db.audit.filter((e) => e.agencyId === admin.agencyId).map((e) => e.action);
  assert.ok(actions.includes("training.course_created"));
  assert.ok(actions.includes("training.course_published"));
});

test("T269: the grant, not the role — giving the HM role training.manage_courses lets that seat publish", async () => {
  const { api } = await zeroHourDsp();
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.updateAgencyRole("house_manager", {
    ...defaultPermissions("house_manager"),
    "training.manage_courses": true,
  });
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  assert.equal(hm.permissions?.["training.manage_courses"], true);
  const draft = await api.saveTrainingCourse(HM_LED);
  const published = await api.setTrainingCourseStatus(draft.id, "published");
  assert.equal(published.status, "published");
});

test("T269: assignment — managers with the grant assign published courses; DSPs cannot", async () => {
  const { store, api, dsp } = await zeroHourDsp();
  const course = await publishedCourse(api, SELF_PACED);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = await api.saveTrainingCourse(HM_LED);

  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () => api.assignTrainingCourse({ courseId: course.id, userId: dsp.userId }),
    /permission to assign courses/,
  );

  await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(
    () => api.assignTrainingCourse({ courseId: draft.id, userId: dsp.userId }),
    /Course not found|Only a published course/,
  );
  await assert.rejects(
    () => api.assignTrainingCourse({ courseId: course.id, userId: dsp.userId, dueOn: plusDays(centralTodayIso(), -1) }),
    /due date cannot be in the past/,
  );
  const due = plusDays(centralTodayIso(), 7);
  const assignment = await api.assignTrainingCourse({ courseId: course.id, userId: dsp.userId, dueOn: due });
  assert.equal(assignment.dueOn, due);
  await assert.rejects(
    () => api.assignTrainingCourse({ courseId: course.id, userId: dsp.userId }),
    /already assigned/,
  );

  await api.signIn(login(DEMO_DSP_USERNAME));
  const mine = await api.getTrainingCatalog();
  assert.equal(mine.assignments.length, 1);
  assert.equal(mine.assignments[0].courseId, course.id);
  assert.ok(store.db.audit.some((e) => e.action === "training.course_assigned" && e.targetId === assignment.id));
});

test("T269: completions accrue hours into the profile total; HM-led hours land in the HM subtotal (D55: recorded, never gating)", async () => {
  const { store, api, dsp, keppra } = await zeroHourDsp();
  const selfPaced = await publishedCourse(api, SELF_PACED);
  const hmLed = await publishedCourse(api, HM_LED);

  // Self-paced: the staff member, with a confirmation.
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () => api.recordTrainingCourseCompletion({ courseId: selfPaced.id, userId: dsp.userId, completedOn: centralTodayIso() }),
    /Confirm you completed the whole course/,
  );
  await assert.rejects(
    () =>
      api.recordTrainingCourseCompletion({
        courseId: selfPaced.id,
        userId: dsp.userId,
        completedOn: plusDays(centralTodayIso(), 1),
        attestation: "I completed it",
      }),
    /cannot be in the future/,
  );
  const done = await api.recordTrainingCourseCompletion({
    courseId: selfPaced.id,
    userId: dsp.userId,
    completedOn: centralTodayIso(),
    attestation: "I completed the whole course myself.",
  });
  assert.equal(done.hoursCredited, 12);
  assert.equal(done.hoursWithHm, 0);
  let profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 12, "12 course hours in the total");
  assert.equal(profile.hoursWithHm, 0);
  assert.deepEqual(profile.courseHours, { hoursTotal: 12, hoursWithHm: 0 });
  assert.equal(profile.clearedForInRatio, true, "D55: cleared at any hours figure");

  // Not a toggle: a second completion of the same course is refused.
  await assert.rejects(
    () =>
      api.recordTrainingCourseCompletion({
        courseId: selfPaced.id,
        userId: dsp.userId,
        completedOn: centralTodayIso(),
        attestation: "Again",
      }),
    /already recorded as completed/,
  );
  profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 12, "no double counting");

  // HM-led: a DSP cannot record their own attendance; an RN cannot record an
  // HM-led course; the House Manager who led it can.
  await assert.rejects(
    () => api.recordTrainingCourseCompletion({ courseId: hmLed.id, userId: dsp.userId, completedOn: centralTodayIso() }),
    /Only the person who led the session/,
  );
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(
    () => api.recordTrainingCourseCompletion({ courseId: hmLed.id, userId: dsp.userId, completedOn: centralTodayIso() }),
    /Only a House Manager can record an HM-led course/,
  );
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const attended = await api.recordTrainingCourseCompletion({
    courseId: hmLed.id,
    userId: dsp.userId,
    completedOn: plusDays(centralTodayIso(), -1),
  });
  assert.equal(attended.hoursWithHm, 8, "HM-led hours are hours with the House Manager");
  assert.equal(attended.trainerUserId, hm.userId);

  profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 20);
  assert.equal(profile.hoursWithHm, 8);
  assert.equal(profile.clearedForInRatio, true);
  assert.deepEqual(profile.gateReasons, []);

  // Site sheets carry the course hours for display; no readiness reason names hours.
  const sheets = summarizeSheets(profile, () => "Home", centralTodayIso());
  for (const sheet of sheets) {
    assert.deepEqual(sheet.courseHours, { hoursTotal: 20, hoursWithHm: 8 });
    assert.equal(sheet.readinessReasons.some((r) => /hour/i.test(r)), false, `${sheet.siteName}: no hours reason`);
  }

  // And the MAR stays open for the DSP.
  await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({ medicationId: keppra, doseDate: centralTodayIso(), doseTime: nowCentralHhmm(), status: "given" });

  const completed = store.db.audit.filter((e) => e.action === "training.course_completed");
  assert.equal(completed.length, 2);
  assert.ok(completed.some((e) => /8\.00 with the House Manager/.test(e.detail)));
});

test("T269 + D56: HR voids a completion (reason required); its hours drop; it can then be recorded again", async () => {
  const { store, api, dsp } = await zeroHourDsp();
  const course = await publishedCourse(api, SELF_PACED);
  await api.signIn(login(DEMO_DSP_USERNAME));
  const row = await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: dsp.userId,
    completedOn: centralTodayIso(),
    attestation: "Done",
  });

  await api.signIn(login(HR_USERNAME));
  await assert.rejects(() => api.voidTrainingCourseCompletion(row.id, "  "), /Write why/);
  await api.voidTrainingCourseCompletion(row.id, "Completed the wrong module");
  await assert.rejects(() => api.voidTrainingCourseCompletion(row.id, "again"), /already voided/);

  await api.signIn(login(DEMO_DSP_USERNAME));
  let profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 0, "voided hours no longer count");
  assert.equal(profile.courseCompletions?.length, 1, "the voided record is kept");

  await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: dsp.userId,
    completedOn: centralTodayIso(),
    attestation: "Done properly",
  });
  profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 12);
  assert.ok(store.db.audit.some((e) => e.action === "training.course_completion_voided" && e.targetId === row.id));
});

test("T280 / D56: voiding is HR/Admin-only and never your own — DSP, HM (even with the catalog grant) and self-void refused", async () => {
  const { api, dsp } = await zeroHourDsp();
  const course = await publishedCourse(api, SELF_PACED);
  // The seat is pinned, not the grant: give the House Manager role the catalog grant.
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.updateAgencyRole("house_manager", {
    ...defaultPermissions("house_manager"),
    "training.manage_courses": true,
  });
  await api.assignTrainingCourse({ courseId: course.id, userId: dsp.userId });
  const adminRow = await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: admin.userId,
    completedOn: centralTodayIso(),
    attestation: "Done",
  });
  const hr = await api.signIn(login(HR_USERNAME));
  const hrRow = await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: hr.userId,
    completedOn: centralTodayIso(),
    attestation: "Done",
  });
  await api.signIn(login(DEMO_DSP_USERNAME));
  const dspRow = await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: dsp.userId,
    completedOn: centralTodayIso(),
    attestation: "Done",
  });

  // 1. A DSP cannot void — not even the completion they recorded and attested.
  await assert.rejects(
    () => api.voidTrainingCourseCompletion(dspRow.id, "Completed the wrong module"),
    /Only HR or an administrator can void a course completion/,
  );
  // A House Manager holding training.manage_courses cannot either.
  await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(
    () => api.voidTrainingCourseCompletion(dspRow.id, "Wrong staff member"),
    /Only HR or an administrator can void a course completion/,
  );

  // 4. Nobody voids their own — HR and the administrator included.
  await api.signIn(login(HR_USERNAME));
  await assert.rejects(
    () => api.voidTrainingCourseCompletion(hrRow.id, "Mine"),
    /Nobody can void their own course completion/,
  );
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await assert.rejects(
    () => api.voidTrainingCourseCompletion(adminRow.id, "Mine"),
    /Nobody can void their own course completion/,
  );

  // 2 + 3. HR voids the DSP's with a reason: kept, attributed, hours back, assignment open.
  await api.signIn(login(HR_USERNAME));
  await assert.rejects(() => api.voidTrainingCourseCompletion(dspRow.id, ""), /Write why/);
  await api.voidTrainingCourseCompletion(dspRow.id, "Completed the wrong module");
  await api.signIn(login(DEMO_DSP_USERNAME));
  const profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 0, "earned hours roll back");
  const kept = profile.courseCompletions?.find((c) => c.id === dspRow.id);
  assert.ok(kept, "the voided record stays visible");
  assert.equal(kept.voidedByUserId, hr.userId, "voided-by is recorded");
  assert.ok(kept.voidedAt, "voided-on is recorded");
  assert.equal(kept.voidReason, "Completed the wrong module");
  const catalog = await api.getTrainingCatalog();
  const rows = courseRowsFor({ ...catalog, userId: dsp.userId }, centralTodayIso());
  const state = rows.find((r) => r.course.id === course.id)?.state;
  assert.equal(state, "assigned", "the assignment reopens");
});

test("T269: archived courses take no new completions or assignments but keep their history and hours", async () => {
  const { store, api, dsp } = await zeroHourDsp();
  const course = await publishedCourse(api, SELF_PACED);
  await api.signIn(login(DEMO_DSP_USERNAME));
  await api.recordTrainingCourseCompletion({
    courseId: course.id,
    userId: dsp.userId,
    completedOn: centralTodayIso(),
    attestation: "Done",
  });
  const other = await publishedCourse(api, { ...SELF_PACED, title: "Abuse and neglect reporting", creditHours: 2 });

  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.setTrainingCourseStatus(course.id, "archived");
  await api.setTrainingCourseStatus(other.id, "archived");
  await assert.rejects(() => api.saveTrainingCourse({ ...SELF_PACED, id: course.id }), /archived courses cannot be edited/);
  await assert.rejects(() => api.assignTrainingCourse({ courseId: other.id, userId: dsp.userId }), /Only a published course/);

  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () =>
      api.recordTrainingCourseCompletion({
        courseId: other.id,
        userId: dsp.userId,
        completedOn: centralTodayIso(),
        attestation: "Done",
      }),
    /archived — it no longer takes new completions/,
  );
  const profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.hoursTotal, 12, "hours earned before archiving keep counting");
  const catalog = await api.getTrainingCatalog();
  assert.ok(catalog.courses.some((c) => c.id === course.id && c.status === "archived"), "history keeps the course");
  assert.ok(store.db.audit.some((e) => e.action === "training.course_archived" && e.targetId === course.id));
});

test("D55: a #456 waiver changes nothing — cleared with it, without it, and after revocation; the record stays", async () => {
  const { api, dsp, keppra } = await zeroHourDsp();
  const today = centralTodayIso();
  assert.equal((await api.getStaffTrainingProfile(dsp.userId)).clearedForInRatio, true, "no waiver");
  await api.signIn(login(DEMO_HM_USERNAME));
  const waiver = await api.waiveTrainingHours({
    userId: dsp.userId,
    periodStart: today,
    periodEnd: plusDays(today, 30),
    reason: "Transferred with years of in-home experience",
  });
  assert.equal(waiver.hoursTotalAtWaiver, 0);
  assert.equal((await api.getStaffTrainingProfile(dsp.userId)).clearedForInRatio, true, "with a waiver");
  await api.revokeTrainingHoursWaiver(waiver.id, "Training scheduled instead");
  const profile = await api.getStaffTrainingProfile(dsp.userId);
  assert.equal(profile.clearedForInRatio, true, "after revocation");
  assert.equal(profile.hoursWaivers?.find((w) => w.id === waiver.id)?.revokeReason, "Training scheduled instead");
  await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({ medicationId: keppra, doseDate: today, doseTime: nowCentralHhmm(), status: "given" });
});

test("T269: a staff member's catalog shows published courses, not drafts; another's records follow the roster rule", async () => {
  const { api, hmUserId } = await zeroHourDsp();
  const course = await publishedCourse(api, SELF_PACED);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = await api.saveTrainingCourse(HM_LED);
  const adminView = await api.getTrainingCatalog();
  assert.ok(adminView.courses.some((c) => c.id === draft.id), "the catalog manager sees drafts");

  await api.signIn(login(DEMO_DSP_USERNAME));
  const view = await api.getTrainingCatalog();
  assert.ok(view.courses.some((c) => c.id === course.id));
  assert.equal(view.courses.some((c) => c.id === draft.id), false);
  await assert.rejects(() => api.getTrainingCatalog(hmUserId), "a DSP cannot read another staff member's records");
});
