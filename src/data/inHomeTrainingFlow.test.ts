/**
 * In-home training sheet, end to end on the local API with the fictional
 * Evergreen seed: assign → sessions → staff N/A → staff sign → HM return →
 * re-sign → HM countersign → frozen record; plus template versions.
 *
 * Run: node --import tsx --test src/data/inHomeTrainingFlow.test.ts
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
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { recordIsIntact } from "../features/training/inHomeSheet";
import { DEFAULT_ACKNOWLEDGMENT_TEXT } from "../features/training/inHomeTemplate";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

test("local: full in-home sheet flow with return, approval and frozen record", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await api.loadWorkspace(admin);
  const hm = workspace.staff.find((p) => p.username === DEMO_HM_USERNAME);
  assert.ok(hm);
  const siteId = hm.siteId ?? workspace.sites[0].id;
  // A staff member at the HM's site with no training on file yet.
  let dsp: (typeof workspace.staff)[number] | undefined;
  for (const person of workspace.staff) {
    if (person.siteId !== siteId || person.id === hm.id || !person.username) continue;
    const existing = await api.getStaffTrainingProfile(person.id);
    if (existing.requirements.length === 0 && existing.countersignatures.length === 0) {
      dsp = person;
      break;
    }
  }
  assert.ok(dsp, "a fictional staff member with no training yet");
  const individual = workspace.individuals.find((p) => p.siteId === siteId);
  assert.ok(individual, "a fictional Individual lives at the HM's site");

  // Template v1 with an agency policy ref; new lines take the agency wording.
  const saved = await api.saveTrainingTemplate({
    policyRefs: { call_in: "OPS-12" },
    itemWording: {},
    acknowledgmentText: "I was trained on every item on this sheet and had my questions answered.",
  });
  assert.equal(saved.version, 1);

  await api.assignTraining({ userId: dsp.id, siteId, individualId: individual.id, source: "checklist" });
  // Assigning again never duplicates.
  const before = (await api.getStaffTrainingProfile(dsp.id)).requirements.length;
  await api.assignTraining({ userId: dsp.id, siteId, individualId: individual.id, source: "checklist" });
  let profile = await api.getStaffTrainingProfile(dsp.id);
  assert.equal(profile.requirements.length, before);
  assert.ok(profile.requirements.some((row) => row.dueOn), "due date from the completion-window rule");
  assert.ok(profile.requirements.some((row) => row.topicTitle.endsWith("(OPS-12)")));

  // HM logs training sessions: 20h total, 8h with the HM.
  await api.signIn(login(DEMO_HM_USERNAME));
  await api.recordTrainingSession({ userId: dsp.id, siteId, sessionDate: "2026-12-01", hours: 10, hoursWithHm: 4, trainerUserId: hm.id, sessionType: "orientation" });
  await api.recordTrainingSession({ userId: dsp.id, siteId, sessionDate: "2026-12-02", hours: 10, hoursWithHm: 4, trainerUserId: hm.id, sessionType: "hands-on" });

  // The DSP acknowledges every line, proposing one N/A with a reason.
  const dspSession = await api.signIn(login(dsp.username));
  profile = await api.getStaffTrainingProfile(dsp.id);
  const [naLine, ...rest] = profile.requirements;
  await api.waiveRequirementLine(naLine.id, "Not used at this home");
  for (const line of rest) {
    await api.initialRequirementLine(line.id, { initials: "DS", trainerUserId: hm.id, hoursTotal: 0, hoursWithHm: 0 });
  }
  await api.signStaffChecklist({ userId: dsp.id, siteId, role: "staff", signatureName: dspSession.fullName });
  profile = await api.getStaffTrainingProfile(dsp.id);
  const submitted = profile.countersignatures.find((row) => row.siteId === siteId);
  assert.ok(submitted?.staffSignedAt);
  assert.equal(submitted?.acknowledgmentText, saved.acknowledgmentText, "the statement signed is kept");

  // The HM is notified, then returns the sheet with one flagged line.
  await api.signIn(login(DEMO_HM_USERNAME));
  const hmNotes = await api.listNotifications();
  assert.ok(hmNotes.some((n) => n.type === "training.submitted"));
  await api.returnTrainingSheet({ userId: dsp.id, siteId, reason: "Redo the first item", requirementIds: [rest[0].id] });
  profile = await api.getStaffTrainingProfile(dsp.id);
  assert.equal(profile.countersignatures.find((row) => row.siteId === siteId)?.staffSignedAt ?? null, null);
  assert.equal(profile.requirements.find((row) => row.id === rest[0].id)?.signoff, null);
  assert.ok(profile.returns?.some((row) => !row.resolvedAt));

  // The DSP fixes it and signs again; the return resolves.
  await api.signIn(login(dsp.username));
  const dspNotes = await api.listNotifications();
  assert.ok(dspNotes.some((n) => n.type === "training.returned"));
  await api.initialRequirementLine(rest[0].id, { initials: "DS", trainerUserId: hm.id, hoursTotal: 0, hoursWithHm: 0 });
  await api.signStaffChecklist({ userId: dsp.id, siteId, role: "staff", signatureName: dspSession.fullName });
  profile = await api.getStaffTrainingProfile(dsp.id);
  assert.ok(profile.returns?.every((row) => row.resolvedAt));

  // The HM approves; a frozen, hash-checked record is written once.
  await api.signIn(login(DEMO_HM_USERNAME));
  await api.signStaffChecklist({ userId: dsp.id, siteId, role: "hm", signatureName: "House Manager" });
  const record = await api.finalizeTrainingSheet(dsp.id, siteId);
  assert.ok(record);
  assert.equal(record!.version, 1);
  assert.equal(await recordIsIntact(record!), true);
  assert.equal(record!.snapshot.lines.find((l) => l.requirementId === naLine.id)?.na, true);
  const again = await api.finalizeTrainingSheet(dsp.id, siteId);
  assert.equal(again?.id, record!.id, "finalizing twice does not write a second record");
  profile = await api.getStaffTrainingProfile(dsp.id);
  assert.equal(profile.records?.length, 1);

  // A later template edit never rewrites the signed sheet's wording.
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const v2 = await api.saveTrainingTemplate({ policyRefs: { call_in: "OPS-99" }, itemWording: {}, acknowledgmentText: DEFAULT_ACKNOWLEDGMENT_TEXT });
  assert.equal(v2.version, 2);
  profile = await api.getStaffTrainingProfile(dsp.id);
  assert.ok(profile.requirements.some((row) => row.topicTitle.endsWith("(OPS-12)")));
  assert.ok(!profile.requirements.some((row) => row.topicTitle.includes("OPS-99")));
  assert.equal((await api.listTrainingTemplateVersions()).length, 2);
});

test("local: a DSP cannot save the agency template or return a sheet", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() =>
    api.saveTrainingTemplate({ policyRefs: {}, itemWording: {}, acknowledgmentText: DEFAULT_ACKNOWLEDGMENT_TEXT }),
  );
  await assert.rejects(() => api.returnTrainingSheet({ userId: dsp.userId, siteId: "x", reason: "no" }));
});
