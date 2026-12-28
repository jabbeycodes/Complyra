/**
 * ISP workflow P1 — editable proposals → one-tap Add → distribution →
 * draft ISP Data configuration → publish → acknowledge, plus Stage 2b
 * (providers / medications) and grantable pipeline permissions.
 * Local-API parity with supabase/tests/isp_configuration_p1.sql.
 *
 * Run: node --import tsx --test src/data/ispConfiguration.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import {
  computeReadiness,
  distributionStatus,
  inferFrequency,
  inferScale,
  isRecurringOrder,
  ispEntryUnlocked,
  medicationsMatch,
  planIspTasks,
  providersMatch,
} from "./ispConfiguration";
import { normalizeProfile } from "./planStack";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

function usernameFor(s: MemoryStore, agencyId: string, roleKey: string, atSite?: string | null) {
  const m = s.db.memberships.find(
    (row) =>
      row.agencyId === agencyId &&
      (row.roleKey ?? row.role) === roleKey &&
      (atSite === undefined || (atSite === null ? row.siteId !== null : row.siteId === atSite)),
  );
  assert.ok(m, `no ${roleKey} membership`);
  const profile = s.db.profiles.find((p) => p.id === m.userId)!;
  return { userId: profile.id, username: profile.username };
}

async function as(api: LocalApi, username: string) {
  await api.signOut().catch(() => undefined);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
}

/**
 * Fixture PCSP extraction: the simulated extraction plus the proposals a real
 * PCSP carries that the simulation omits (independence-scale outcome,
 * numeric outcome, behavior support, recurring fluids order, informational
 * order, providers, medications — one of each overlapping the chart).
 */
async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await as(api, DEMO_ADMIN_USERNAME);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const pm = usernameFor(s, individual.agencyId, "program_manager");
  const dsp = usernameFor(s, individual.agencyId, "dsp", individual.siteId);
  const otherDsp = s.db.memberships.find(
    (m) =>
      m.agencyId === individual.agencyId &&
      (m.roleKey ?? m.role) === "dsp" &&
      m.siteId !== individual.siteId &&
      !s.db.assignments.some((a) => a.userId === m.userId && a.individualId === individual.id),
  );
  await as(api, pm.username);
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp.pdf",
  });
  const { extraction, items: simulated } = await api.simulatePcspExtraction(upload.id);
  const add = (itemType: Parameters<LocalApi["addTrackableItem"]>[0]["itemType"], title: string, detail: Record<string, unknown>) =>
    api.addTrackableItem({ extractionId: extraction.id, itemType, title, detail });
  const items = {
    simulatedGoal: simulated.find((i) => i.itemType === "isp_goal")!,
    seizure: simulated.find((i) => i.itemType === "protocol_needs_delegation" && /seizure/i.test(i.title))!,
    wheelchair: simulated.find((i) => i.title === "Wheelchair")!,
    dressing: await add("isp_goal", "Dressing independently", {
      description: "Choose clothes and dress for the day.",
      support_strategies: ["Lay out two outfits", "Prompt each step"],
      measurement: "Level of assistance: independent, verbal prompt, partial assist, full assist",
      tracking_frequency: "Daily",
    }),
    walking: await add("isp_goal", "Walk for exercise", {
      description: "Walk around the block with staff.",
      measurement: "3 times per week",
      tracking_frequency: "Weekly",
    }),
    behavior: await add("behavior_support", "Behavior support: Yelling", {
      behavior: "Yelling",
      strategies: ["Offer a quiet space", "Redirect to music"],
    }),
    fluids: await add("diet_order", "Diet: Fluids at least 64 oz per day", {
      description: "Fluids at least 64 oz per day",
      category: "diet",
    }),
    allergyNote: await add("physician_order", "Annual eye exam", {
      description: "Annual eye exam",
      category: "other",
    }),
    newProvider: await add("provider", "Provider: Dr. Ana Ruiz", {
      name: "Dr. Ana Ruiz, MD",
      role: "Neurology",
      organization: "Lakeside Neurology",
      phone: "555-0101",
    }),
    dupProvider: await add("provider", "Provider: Maya Chen", { name: "Maya Chen MD", role: "Primary care" }),
    newMed: await add("medication", "Medication: Metformin", {
      medication: "Metformin 500 mg tablet",
      dose: "500 mg",
      frequency: "Twice daily",
      times: ["08:00", "20:00"],
    }),
    dupMed: await add("medication", "Medication: Levetiracetam", { medication: "Levetiracetam 500 mg" }),
  };
  return { s, api, individual, upload, extraction, items, pm, dsp, otherDsp };
}

/* ------------------------------------------------------------------ */
/* Pure rules                                                          */
/* ------------------------------------------------------------------ */

test("the plan's OWN scoring method and frequency are read from its wording", () => {
  assert.equal(inferScale("Level of assistance: verbal prompt to full assist"), "independence");
  assert.equal(inferScale("3 times per week"), "numeric");
  assert.equal(inferScale("Fluids at least 64 oz"), "numeric");
  assert.equal(inferScale("Completes the task"), "yes_no_refused");
  assert.equal(inferFrequency("Each shift"), "per_shift");
  assert.equal(inferFrequency("Weekly"), "weekly");
  assert.equal(inferFrequency("every day"), "daily");
  assert.equal(isRecurringOrder("Fluids at least 64 oz per day"), true);
  assert.equal(isRecurringOrder("Annual eye exam"), false);
});

test("reviewer edits win over inference in the materialization plan", () => {
  const tasks = planIspTasks({
    id: "i1",
    itemType: "isp_goal",
    title: "Walk",
    detail: { measurement: "3 times per week", scoring_scale: "yes_no_refused", frequency_key: "daily" },
  });
  assert.equal(tasks[0].scaleKey, "yes_no_refused");
  assert.equal(tasks[0].frequency, "daily");
  assert.deepEqual(
    planIspTasks({ id: "i2", itemType: "physician_order", title: "Eye exam", detail: { description: "Annual eye exam" } }),
    [],
  );
});

test("dedupe keys match the same drug / provider across wording", () => {
  assert.ok(medicationsMatch("Levetiracetam 500 mg tablet", "Levetiracetam"));
  assert.ok(!medicationsMatch("Metformin", "Levetiracetam"));
  assert.ok(providersMatch("Dr. Maya Chen", "Maya Chen MD"));
  assert.ok(!providersMatch("Dr. Maya Chen", "Dr. Ana Ruiz"));
});

/* ------------------------------------------------------------------ */
/* Stage 2 — editable proposals                                        */
/* ------------------------------------------------------------------ */

test("an edit before Add persists and drives what is placed", async () => {
  const { api, upload, items } = await setup();
  await api.updateTrackableItem(items.walking.id, {
    title: "Walk for exercise",
    detail: { ...items.walking.detail, frequency_key: "per_shift", measure_target: "4 times per week" },
    dueDate: null,
  });
  const payload = await api.getDocumentExtraction(upload.id);
  const stored = payload!.items.find((i) => i.id === items.walking.id)!;
  assert.equal(stored.status, "edited");
  assert.equal(stored.detail.frequency_key, "per_shift");

  await api.acceptTrackableItem(items.walking.id);
  const config = (await api.getIspConfiguration(upload.id))!;
  const task = config.program.tasks.find((t) => t.sourceItemId === items.walking.id)!;
  assert.equal(task.frequency, "per_shift");
  assert.equal(task.measureTarget, "4 times per week");
});

/* ------------------------------------------------------------------ */
/* Stage 3 — materialization into a DRAFT configuration                */
/* ------------------------------------------------------------------ */

test("accepted items land as a DRAFT configuration with the plan's scoring scales", async () => {
  const { s, api, upload, items } = await setup();
  for (const item of [items.dressing, items.walking, items.behavior, items.fluids, items.allergyNote, items.seizure]) {
    await api.acceptTrackableItem(item.id);
  }
  const config = (await api.getIspConfiguration(upload.id))!;
  assert.equal(config.isDraft, true);
  assert.equal(config.program.status, "draft");
  const scaleOf = (methodId: string | null | undefined) =>
    s.db.ispScoringMethods.find((m) => m.id === methodId)?.scaleKey;
  const tasks = config.program.tasks;

  const dressing = tasks.filter((t) => t.sourceItemId === items.dressing.id);
  assert.equal(dressing.length, 2, "one task per action step");
  assert.ok(dressing.every((t) => t.section === "outcome" && t.groupTitle === "Dressing independently"));
  assert.ok(dressing.every((t) => scaleOf(t.scoringMethodId) === "independence"));
  assert.ok(dressing.every((t) => t.frequency === "daily"));

  const walking = tasks.find((t) => t.sourceItemId === items.walking.id)!;
  assert.equal(scaleOf(walking.scoringMethodId), "numeric");
  assert.equal(walking.frequency, "weekly");
  assert.match(walking.measureTarget ?? "", /3 times per week/);

  const behavior = tasks.find((t) => t.sourceItemId === items.behavior.id)!;
  assert.equal(behavior.section, "behavior");
  assert.equal(scaleOf(behavior.scoringMethodId), "yes_no_refused");

  const protocol = tasks.find((t) => t.sourceItemId === items.seizure.id)!;
  assert.equal(protocol.section, "protocol");

  const fluids = tasks.find((t) => t.sourceItemId === items.fluids.id)!;
  assert.equal(fluids.section, "standing_order");
  assert.equal(fluids.frequency, "per_shift");

  assert.equal(
    tasks.filter((t) => t.sourceItemId === items.allergyNote.id).length,
    0,
    "informational orders stay chart orders only",
  );
  // Every placement logs, naming the accepter.
  assert.ok(s.db.audit.some((e) => e.action === "pcsp.isp_tasks_added" && /accepted by/.test(e.detail)));
});

test("the configurer edits the draft freely: change scale / frequency, add and remove tasks", async () => {
  const { s, api, upload, items } = await setup();
  await api.acceptTrackableItem(items.dressing.id);
  const config = (await api.getIspConfiguration(upload.id))!;
  const [first] = config.program.tasks;
  await api.saveIspConfigurationTasks(config.program.id, [
    {
      id: first.id,
      section: "outcome",
      groupTitle: "Dressing independently",
      title: first.title,
      instructions: first.instructions,
      scaleKey: "yes_no_refused",
      frequency: "weekly",
      measureTarget: "",
      checkSchedule: "",
      sourceItemId: first.sourceItemId,
    },
    {
      section: "protocol",
      groupTitle: "Bowel protocol",
      title: "Record bowel movement",
      instructions: "",
      scaleKey: "yes_no_refused",
      frequency: "per_shift",
      measureTarget: "",
      checkSchedule: "Each shift",
    },
  ]);
  const after = (await api.getIspConfiguration(upload.id))!;
  assert.equal(after.program.tasks.length, 2);
  assert.equal(after.program.tasks[0].frequency, "weekly");
  assert.equal(
    s.db.ispScoringMethods.find((m) => m.id === after.program.tasks[0].scoringMethodId)?.scaleKey,
    "yes_no_refused",
  );
  assert.equal(after.program.tasks[1].title, "Record bowel movement");
});

/* ------------------------------------------------------------------ */
/* Draft invisibility, publish, acknowledge, readiness                 */
/* ------------------------------------------------------------------ */

test("a draft is invisible to staff data entry; publish needs acknowledgement before entry unlocks", async () => {
  const { s, api, individual, upload, items, pm, dsp } = await setup();
  await api.acceptTrackableItem(items.dressing.id);
  const config = (await api.getIspConfiguration(upload.id))!;

  await as(api, dsp.username);
  const draftView = await api.getIspData(individual.id);
  assert.ok(!draftView.programs.some((p) => p.id === config.program.id), "draft hidden from DSP");
  await assert.rejects(() => api.getIspConfiguration(upload.id));
  await assert.rejects(() => api.acknowledgeIspProgram(config.program.id), /published/);

  await as(api, pm.username);
  await api.publishIspConfiguration(config.program.id);
  assert.ok(s.db.audit.some((e) => e.action === "isp.configuration_published"));
  const readinessBefore = await api.getIspReadiness(config.program.id);
  const dspRowBefore = readinessBefore.rows.find((r) => r.userId === dsp.userId)!;
  assert.equal(dspRowBefore.state, "pending");
  assert.ok(dspRowBefore.blocking.length > 0);

  await as(api, dsp.username);
  const published = (await api.getIspData(individual.id)).programs.find((p) => p.id === config.program.id)!;
  assert.ok(published, "published configuration visible to staff");
  assert.equal(ispEntryUnlocked(published, published.acknowledgements ?? [], dsp.userId), false);
  await assert.rejects(
    () =>
      api.saveShiftNote({
        individualId: individual.id,
        programId: published.id,
        noteDate: "2026-12-07",
        shift: "Day",
        beginTime: "08:00",
        endTime: "09:00",
        location: "Home",
        summary: "Note",
        scores: [],
      } as unknown as Parameters<LocalApi["saveShiftNote"]>[0]),
    /Acknowledge this Individual's plan and tasks/,
  );

  await api.acknowledgeIspProgram(config.program.id);
  const acked = (await api.getIspData(individual.id)).programs.find((p) => p.id === config.program.id)!;
  assert.equal(ispEntryUnlocked(acked, acked.acknowledgements ?? [], dsp.userId), true);
  assert.ok(s.db.audit.some((e) => e.action === "isp.plan_acknowledged" && e.actorId === dsp.userId));

  await as(api, pm.username);
  const readiness = await api.getIspReadiness(config.program.id);
  const dspRow = readiness.rows.find((r) => r.userId === dsp.userId)!;
  assert.equal(dspRow.state, "acknowledged");
  assert.ok(dspRow.acknowledgedAt);
  assert.equal(readiness.acknowledgedCount + readiness.pendingCount, readiness.rows.length);
});

test("a published configuration is locked; a new Add opens a draft revision that needs re-acknowledgement", async () => {
  const { api, upload, items } = await setup();
  await api.acceptTrackableItem(items.dressing.id);
  const v1 = (await api.getIspConfiguration(upload.id))!;
  await api.publishIspConfiguration(v1.program.id);
  await assert.rejects(() => api.saveIspConfigurationTasks(v1.program.id, []), /locked/);
  await api.acceptTrackableItem(items.walking.id);
  const v2 = (await api.getIspConfiguration(upload.id))!;
  assert.equal(v2.isDraft, true);
  assert.notEqual(v2.program.id, v1.program.id);
  assert.ok(v2.program.tasks.some((t) => t.sourceItemId === items.dressing.id), "revision carries published tasks");
  assert.ok(v2.program.tasks.some((t) => t.sourceItemId === items.walking.id));
});

test("readiness is computed per publish", () => {
  const program = { id: "p", status: "approved" as const, approvedAt: "T2", requiresAcknowledgement: true };
  const staff = [{ userId: "a", name: "Staff A", roleKey: "dsp" }];
  const stale = [{ id: "x", agencyId: "g", programId: "p", staffUserId: "a", staffName: "", acknowledgedAt: "T1", publishedAt: "T1" }];
  assert.equal(computeReadiness(program, staff, stale).rows[0].state, "pending", "an older publish does not count");
});

/* ------------------------------------------------------------------ */
/* Stage 2b — providers and medications                                */
/* ------------------------------------------------------------------ */

test("Add on a provider places them on the care team with provenance and a log entry", async () => {
  const { s, api, individual, items, pm } = await setup();
  const added = await api.acceptTrackableItem(items.newProvider.id);
  assert.equal(added.status, "activated");
  const profile = normalizeProfile(individual, s.db.individuals.find((p) => p.id === individual.id)!.profile);
  const contact = profile.providerContacts.find((c) => providersMatch(c.name, "Ana Ruiz"))!;
  assert.ok(contact);
  assert.equal(contact.role, "Neurology");
  assert.equal(contact.phone, "555-0101");
  assert.equal(contact.organization, "Lakeside Neurology");
  assert.equal(contact.source, "pcsp");
  assert.match(contact.notes, /From PCSP extraction, accepted by/);
  const entry = s.db.audit.find((e) => e.action === "pcsp.provider_added")!;
  assert.equal(entry.actorId, pm.userId);
  assert.match(entry.detail, /accepted by/);
  assert.equal(distributionStatus(added)?.state, "placed");
});

test("Add on a medication creates a DRAFT order, never active, with provenance", async () => {
  const { s, api, individual, items } = await setup();
  const added = await api.acceptTrackableItem(items.newMed.id);
  const orders = (s.db as unknown as { medicationOrders: appTypes.MedicationOrder[] }).medicationOrders;
  const order = orders.find((o) => o.id === added.detail.medication_order_id)!;
  assert.equal(order.status, "draft");
  assert.equal(order.individualId, individual.id);
  assert.equal(order.source, "pcsp");
  assert.equal(order.sourceItemId, items.newMed.id);
  assert.deepEqual(order.scheduleTimes, ["08:00", "20:00"]);
  assert.ok(s.db.audit.some((e) => e.action === "pcsp.medication_draft_created" && e.targetId === order.id));
});

test("a proposal already on the chart is flagged and NOT duplicated", async () => {
  const { s, api, individual, items } = await setup();
  const before = normalizeProfile(individual, individual.profile).providerContacts.length;
  const ordersBefore = ((s.db as unknown as { medicationOrders?: unknown[] }).medicationOrders ?? []).length;
  const provider = await api.acceptTrackableItem(items.dupProvider.id);
  const med = await api.acceptTrackableItem(items.dupMed.id);
  assert.equal(provider.detail.already_on_chart, true);
  assert.equal(med.detail.already_on_chart, true);
  assert.equal(distributionStatus(med)?.state, "already_on_chart");
  const after = normalizeProfile(individual, s.db.individuals.find((p) => p.id === individual.id)!.profile);
  assert.equal(after.providerContacts.length, before);
  assert.equal(((s.db as unknown as { medicationOrders?: unknown[] }).medicationOrders ?? []).length, ordersBefore);
  assert.equal(s.db.audit.filter((e) => e.action === "pcsp.duplicate_skipped").length, 2);
});

test("a placement is removable: the provider and the DRAFT order leave, the item keeps its history", async () => {
  const { s, api, individual, items } = await setup();
  const provider = await api.acceptTrackableItem(items.newProvider.id);
  const med = await api.acceptTrackableItem(items.newMed.id);
  await api.removePlacedRecord(provider.id);
  const undone = await api.removePlacedRecord(med.id);
  const profile = normalizeProfile(individual, s.db.individuals.find((p) => p.id === individual.id)!.profile);
  assert.ok(!profile.providerContacts.some((c) => providersMatch(c.name, "Ana Ruiz")));
  const orders = (s.db as unknown as { medicationOrders: appTypes.MedicationOrder[] }).medicationOrders;
  assert.ok(!orders.some((o) => o.sourceItemId === items.newMed.id));
  assert.ok(undone.detail.placement_removed_at);
  assert.equal(distributionStatus(undone)?.state, "removed_after_placing");
  assert.equal(s.db.audit.filter((e) => e.action === "pcsp.placement_removed").length, 2);
});

test("Decline places nothing", async () => {
  const { s, api, individual, items } = await setup();
  const declined = await api.removeTrackableItem(items.newProvider.id);
  assert.equal(distributionStatus(declined)?.state, "declined");
  const profile = normalizeProfile(individual, s.db.individuals.find((p) => p.id === individual.id)!.profile);
  assert.ok(!profile.providerContacts.some((c) => providersMatch(c.name, "Ana Ruiz")));
  await assert.rejects(() => api.acceptTrackableItem(items.newProvider.id), /already added or declined/);
});

/* ------------------------------------------------------------------ */
/* Grantable, never role-locked                                        */
/* ------------------------------------------------------------------ */

test("a granted DSP can Add / Decline and configure; without the grant they cannot; revoking removes it; every change is logged", async () => {
  const { s, api, items, dsp, upload } = await setup();

  await as(api, dsp.username);
  await assert.rejects(() => api.acceptTrackableItem(items.dressing.id));
  await assert.rejects(() => api.listPipelinePermissionGrants(), /administrator/);
  await assert.rejects(() => api.setPipelinePermissionGrant(dsp.userId, "documents.review", true), /administrator/);

  await as(api, DEMO_ADMIN_USERNAME);
  const admin = (await api.getSession())!;
  await api.setPipelinePermissionGrant(dsp.userId, "documents.review", true);
  await api.setPipelinePermissionGrant(dsp.userId, "isp.configure", true);
  const grants = await api.listPipelinePermissionGrants();
  const reviewGrant = grants.find((g) => g.staffId === dsp.userId && g.permissionKey === "documents.review")!;
  assert.equal(reviewGrant.grantedBy, admin.userId);
  assert.ok(reviewGrant.grantedAt);
  const grantLog = s.db.audit.find((e) => e.action === "access.permission_granted")!;
  assert.equal(grantLog.actorId, admin.userId);
  assert.ok(grantLog.createdAt);

  await as(api, dsp.username);
  const granted = (await api.getSession())!;
  assert.equal(granted.permissions["documents.review"], true);
  await api.acceptTrackableItem(items.dressing.id);
  await api.removeTrackableItem(items.walking.id);
  const config = (await api.getIspConfiguration(upload.id))!;
  assert.equal(config.isDraft, true);

  await as(api, DEMO_ADMIN_USERNAME);
  await api.setPipelinePermissionGrant(dsp.userId, "documents.review", false);
  await api.setPipelinePermissionGrant(dsp.userId, "isp.configure", false);
  const revokeLog = s.db.audit.find((e) => e.action === "access.permission_revoked")!;
  assert.equal(revokeLog.actorId, admin.userId);

  await as(api, dsp.username);
  const revoked = (await api.getSession())!;
  assert.notEqual(revoked.permissions["documents.review"], true, "revoking removes the surface");
  await assert.rejects(() => api.acceptTrackableItem(items.behavior.id));
  await assert.rejects(() => api.getIspConfiguration(upload.id));
});

test("the Program Manager holds the pipeline permissions by role default", async () => {
  const { api, pm } = await setup();
  await as(api, pm.username);
  const session = (await api.getSession())!;
  assert.equal(session.permissions["documents.upload"], true);
  assert.equal(session.permissions["documents.review"], true);
  assert.equal(session.permissions["isp.configure"], true);
});
