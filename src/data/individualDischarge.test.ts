/**
 * T456 — discharge / archive an Individual, and re-admit them. Shared rules +
 * the local store mirror of public.discharge_individual /
 * public.readmit_individual (parity with
 * supabase/tests/individual_discharge.sql). Test people are generic.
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
import { defaultPermissions } from "./permissions";
import { canReadDischarged } from "./access";
import { countIndividualsAtSite } from "./siteCapacity";
import {
  DISCHARGE_REASONS,
  activeIndividuals,
  cleanDischargeNote,
  dischargeClosesLines,
  dischargeKeptLines,
  dischargeReasonLabel,
  dischargeReasonProblem,
  isDischarged,
  readmitNoteProblem,
  type DischargePreview,
} from "./individualDischarge";
import { PIPELINE_GRANTABLE_KEYS, PIPELINE_GRANT_LABELS } from "./ispConfiguration";

function api() {
  return new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
}
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
const storeOf = (local: LocalApi) => (local as unknown as { store: MemoryStore }).store;

/* ------------------------------------------------------------------ */
/* Shared rules                                                        */
/* ------------------------------------------------------------------ */

test("T456: the reason is a plain list; a note is required only for 'Other reason'", () => {
  assert.equal(DISCHARGE_REASONS.length, 7);
  assert.equal(dischargeReasonLabel("passed_away"), "Passed away");
  assert.equal(dischargeReasonLabel("nope"), null);
  assert.match(dischargeReasonProblem("", "") ?? "", /Choose why this person is leaving/);
  assert.equal(dischargeReasonProblem("moved_to_another_provider", ""), null);
  assert.match(dischargeReasonProblem("other", " ok ") ?? "", /at least 5 characters/);
  assert.equal(dischargeReasonProblem("other", "Moved out of state"), null);
  assert.match(dischargeReasonProblem("chose_to_leave", "x".repeat(1001)) ?? "", /under 1000 characters/);
  assert.equal(cleanDischargeNote("  Moved   to\nfamily "), "Moved to family");
  assert.match(readmitNoteProblem("  ") ?? "", /coming back/);
  assert.equal(readmitNoteProblem("Returned from hospital"), null);
});

test("T456: a record with no status is active; discharged people hold no seat", () => {
  assert.equal(isDischarged({}), false);
  assert.equal(isDischarged({ status: "discharged" }), true);
  const people = [
    { siteId: "a" },
    { siteId: "a", status: "active" as const },
    { siteId: "a", status: "discharged" as const },
  ];
  assert.equal(countIndividualsAtSite(people, "a"), 2);
  assert.equal(activeIndividuals(people).length, 2);
});

const preview: DischargePreview = {
  individualId: "p",
  siteId: "h",
  siteName: "Test House",
  sitePeople: 3,
  siteCap: 3,
  closes: { medications: 2, personAssignments: 1, delegations: 1 },
  kept: { documents: 4, notes: 10 },
  openItems: [],
};

test("T456: the confirm step says what closes and what is kept — no dates (D68)", () => {
  const closes = dischargeClosesLines(preview);
  assert.match(closes[0], /place at Test House frees up \(2 of 3 places taken after this\)/);
  assert.match(closes[1], /The MAR stops: 2 medicines/);
  assert.ok(closes.some((line) => /Shift notes, event reports/.test(line)));
  assert.ok(closes.some((line) => /1 staff assignment to this person will be turned off/.test(line)));
  assert.ok(closes.some((line) => /1 nurse delegation will end/.test(line)));
  const kept = dischargeKeptLines(preview);
  assert.match(kept[0], /Nothing is deleted/);
  assert.match(kept[1], /4 documents and 10 shift notes/);
  for (const line of [...closes, ...kept]) {
    assert.doesNotMatch(line, /\b(date|start|last day|effective)\b/i, `no date wording: ${line}`);
  }
});

test("T456: individuals.discharge defaults to administrator and program manager, and is grantable", () => {
  const holders = ["administrator", "house_manager", "program_manager", "dsp", "nurse", "hr", "auditor"]
    .filter((role) => defaultPermissions(role)["individuals.discharge"]);
  assert.deepEqual(holders, ["administrator", "program_manager"]);
  assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes("individuals.discharge"));
  assert.equal(PIPELINE_GRANT_LABELS["individuals.discharge"].title, "Discharge and re-admit people");
});

test("T456: the archive is readable by agency-wide readers and discharge holders, never house staff", () => {
  const base = { permissions: {}, role: "dsp" as const };
  assert.equal(canReadDischarged({ ...base, roleKey: "administrator" }), true);
  assert.equal(canReadDischarged({ ...base, roleKey: "program_manager" }), true);
  assert.equal(canReadDischarged({ ...base, roleKey: "auditor" }), true);
  assert.equal(canReadDischarged({ ...base, roleKey: "dsp" }), false);
  assert.equal(canReadDischarged({ ...base, roleKey: "house_manager" }), false);
  assert.equal(canReadDischarged({ ...base, roleKey: "nurse" }), false);
  assert.equal(
    canReadDischarged({ ...base, roleKey: "house_manager", permissions: { "individuals.discharge": true } }),
    true,
  );
});

/* ------------------------------------------------------------------ */
/* Local store mirror                                                  */
/* ------------------------------------------------------------------ */

test("T456: a DSP and a house manager (no grant) cannot preview or discharge", async () => {
  for (const username of [DEMO_DSP_USERNAME, DEMO_HM_USERNAME]) {
    const local = api();
    const session = await local.signIn(login(username));
    const person = (await local.loadWorkspace(session)).individuals[0];
    assert.ok(person, "the role sees at least one person");
    await assert.rejects(() => local.previewIndividualDischarge(person.id), /permission to discharge/);
    await assert.rejects(
      () => local.dischargeIndividual({ individualId: person.id, reasonKey: "chose_to_leave", note: "" }),
      /permission to discharge/,
    );
  }
});

test("T456: a discharge is one step — status, assignments off, Activity — and the person leaves the active lists", async () => {
  const local = api();
  const store = storeOf(local);
  const hmApi = new LocalApi(store);
  const hm = await hmApi.signIn(login(DEMO_HM_USERNAME));
  const person = (await hmApi.loadWorkspace(hm)).individuals.find((row) => row.siteId === hm.siteId)!;
  assert.ok(person, "the house manager sees someone at their house");
  const siteName = (await hmApi.loadWorkspace(hm)).sites.find((row) => row.id === person.siteId)!.name;
  // Make sure at least one person-level assignment exists to be turned off.
  const nurseId = store.db.memberships.find((m) => m.roleKey === "nurse" && m.agencyId === hm.agencyId)!.userId;
  store.db.assignments.push({
    id: crypto.randomUUID(),
    agencyId: hm.agencyId,
    userId: nurseId,
    individualId: person.id,
    siteId: person.siteId,
    startsOn: "2026-01-01",
    endsOn: null,
  } as (typeof store.db.assignments)[number]);
  const assignmentsBefore = store.db.assignments.filter((a) => a.individualId === person.id).length;

  const admin = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const before = await local.loadWorkspace(admin);
  const seatsBefore = countIndividualsAtSite(store.db.individuals, person.siteId);

  const shown = await local.previewIndividualDischarge(person.id);
  assert.equal(shown.siteName, siteName);
  assert.equal(shown.sitePeople, seatsBefore);
  assert.equal(shown.closes.personAssignments, assignmentsBefore);

  await assert.rejects(
    () => local.dischargeIndividual({ individualId: person.id, reasonKey: "other", note: "no" }),
    /at least 5 characters/,
  );

  const saved = await local.dischargeIndividual({
    individualId: person.id,
    reasonKey: "moved_to_another_provider",
    note: "  Moving   closer to family ",
  });
  assert.equal(saved.reason, "Moved to another provider");
  assert.equal(saved.note, "Moving closer to family");
  assert.equal(saved.closed.personAssignments, assignmentsBefore);

  assert.equal(store.db.individuals.find((row) => row.id === person.id)!.status, "discharged");
  assert.equal(store.db.assignments.filter((a) => a.individualId === person.id).length, 0, "assignments are off");
  assert.ok(
    (store.db.staffAssignmentHistory ?? []).some((h) => h.individualId === person.id && h.reason === "discharged"),
    "removed assignments are archived with why",
  );
  assert.equal(countIndividualsAtSite(store.db.individuals, person.siteId), seatsBefore - 1, "the seat frees up");

  const entry = store.db.audit.find((row) => row.action === "individual.discharged");
  assert.ok(entry, "an Activity entry is written");
  assert.equal(entry.actorId, admin.userId);
  assert.equal(entry.targetId, person.id);
  assert.match(
    entry.detail,
    new RegExp(`discharged a person from ${siteName}\\. Reason: Moved to another provider$`),
  );
  assert.ok(!entry.detail.includes(person.name), "the Activity line never names the person");
  assert.ok(!entry.detail.includes("closer to family"), "the free-text note never reaches Activity");
  assert.ok(!JSON.stringify(entry.metadata ?? {}).includes("closer to family"), "nor its metadata");
  const noteHistory = await local.listDischargeHistory(person.id);
  assert.equal(noteHistory[0].note, "Moving closer to family", "the note stays on the discharge record");

  const after = await local.loadWorkspace(admin);
  assert.ok(!after.individuals.some((row) => row.id === person.id), "gone from the active list");
  assert.ok(!after.planStacks.some((row) => row.individualId === person.id), "gone from readiness");
  assert.ok(
    !after.requirements.some((row) => row.individualId === person.id),
    "their tasks leave the requirement list and score",
  );
  assert.equal(after.individuals.length, before.individuals.length - 1);
  const archived = after.dischargedIndividuals?.find((row) => row.id === person.id);
  assert.ok(archived, "the administrator reads the archive");
  assert.equal(archived.reasonLabel, "Moved to another provider");
  assert.ok(after.dischargedPlanStacks?.some((row) => row.individualId === person.id), "the chart still opens");

  const hmAgain = await hmApi.signIn(login(DEMO_HM_USERNAME));
  const hmView = await hmApi.loadWorkspace(hmAgain);
  assert.ok(!hmView.individuals.some((row) => row.id === person.id), "house staff no longer see the person");
  assert.equal(hmView.dischargedIndividuals?.length ?? 0, 0, "house staff do not see the archive");

  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await assert.rejects(
    () => local.dischargeIndividual({ individualId: person.id, reasonKey: "chose_to_leave", note: "" }),
    /already been discharged/,
  );
  await assert.rejects(
    () => local.transferIndividual({ individualId: person.id, toSiteId: person.siteId, reason: "Closer to family" }),
    /discharged\. Re-admit them/,
  );
  const history = await local.listDischargeHistory(person.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].kind, "discharged");
});

test("T456: re-admission checks capacity and brings the person back to a house with room", async () => {
  const local = api();
  const store = storeOf(local);
  const admin = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await local.loadWorkspace(admin);
  const cedar = workspace.sites.find((row) => row.name === "Cedar House")!;
  const person = workspace.individuals.find((row) => row.siteId === cedar.id)!;
  await local.dischargeIndividual({ individualId: person.id, reasonKey: "needs_more_care", note: "" });

  // Cedar House has a free place now; fill it so a re-admission there is refused.
  const shown = await local.previewIndividualReadmission(person.id);
  assert.equal(shown.lastSiteName, "Cedar House");
  const cedarOption = shown.sites.find((site) => site.id === cedar.id)!;
  assert.equal(cedarOption.full, false, "the discharge freed a place");
  const placeholder = { ...store.db.individuals.find((row) => row.id === person.id)!, id: crypto.randomUUID(), status: "active" as const };
  store.db.individuals.push(placeholder);
  await assert.rejects(
    () => local.readmitIndividual({ individualId: person.id, siteId: cedar.id, note: "Back from the hospital" }),
    /Cedar House is full\. 2 of 2 places are taken\. Choose another house\./,
  );
  await assert.rejects(
    () => local.readmitIndividual({ individualId: person.id, siteId: cedar.id, note: "" }),
    /coming back/,
  );

  const birch = await local.createSite({ name: "Birch House", address: "4 Birch Street", programName: "Residential services" });
  const back = await local.readmitIndividual({ individualId: person.id, siteId: birch.id, note: "Back from the hospital" });
  assert.equal(back.siteName, "Birch House");
  const row = store.db.individuals.find((item) => item.id === person.id)!;
  assert.equal(row.status, "active");
  assert.equal(row.siteId, birch.id);
  for (const req of store.db.requirements.filter((r) => r.individualId === person.id)) {
    assert.equal(req.siteId, birch.id, "requirements follow the person to the new house");
  }
  const entry = store.db.audit.find((item) => item.action === "individual.readmitted");
  assert.ok(entry);
  assert.match(entry.detail, /re-admitted a person to Birch House\.$/);
  assert.ok(!entry.detail.includes(person.name));
  assert.ok(!entry.detail.includes("hospital"), "the re-admit note never reaches Activity");
  assert.ok(!JSON.stringify(entry.metadata ?? {}).includes("hospital"), "nor its metadata");

  const after = await local.loadWorkspace(admin);
  assert.ok(after.individuals.some((item) => item.id === person.id), "active again");
  assert.ok(!after.dischargedIndividuals?.some((item) => item.id === person.id));
  assert.equal((await local.listDischargeHistory(person.id)).length, 2);
});

test("T456: an administrator's per-person grant lets a house manager discharge; revoking takes it away", async () => {
  const local = api();
  const hmFirst = await local.signIn(login(DEMO_HM_USERNAME));
  const hmId = hmFirst.userId;
  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await local.setPipelinePermissionGrant(hmId, "individuals.discharge", true);

  const hm = await local.signIn(login(DEMO_HM_USERNAME));
  const person = (await local.loadWorkspace(hm)).individuals[0];
  const shown = await local.previewIndividualDischarge(person.id);
  assert.equal(shown.individualId, person.id);

  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await local.setPipelinePermissionGrant(hmId, "individuals.discharge", false);
  await local.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(() => local.previewIndividualDischarge(person.id), /permission to discharge/);
});

test("T456: the per-load setup adds no renewals, checklists, equipment or month logs for a discharged person", async () => {
  const local = api();
  const store = storeOf(local);
  const admin = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const person = (await local.loadWorkspace(admin)).individuals[0];
  await local.dischargeIndividual({ individualId: person.id, reasonKey: "chose_to_leave", note: "" });

  // Clear what the setup would (re)create, plus give them active equipment
  // and an adaptive-equipment plan line, then load again.
  store.db.clinicalRenewals = store.db.clinicalRenewals.filter((row) => row.individualId !== person.id);
  store.db.trainingChecklists = store.db.trainingChecklists.filter((row) => row.individualId !== person.id);
  const equipmentId = crypto.randomUUID();
  store.db.adaptiveEquipment.push({
    id: equipmentId,
    agencyId: admin.agencyId,
    individualId: person.id,
    name: "Test walker",
    source: "manual",
    active: true,
  });
  store.db.equipmentMonthLogs = store.db.equipmentMonthLogs.filter((log) => log.equipmentId !== equipmentId);
  const equipmentBefore = store.db.adaptiveEquipment.filter((row) => row.individualId === person.id).length;

  const after = await local.loadWorkspace(admin);
  assert.equal(store.db.clinicalRenewals.filter((row) => row.individualId === person.id).length, 0, "no renewal rows");
  assert.equal(store.db.trainingChecklists.filter((row) => row.individualId === person.id).length, 0, "no checklists");
  assert.equal(store.db.adaptiveEquipment.filter((row) => row.individualId === person.id).length, equipmentBefore, "no equipment from plans");
  assert.equal(store.db.equipmentMonthLogs.filter((log) => log.equipmentId === equipmentId).length, 0, "no month log");
  // The active people still get theirs.
  const other = after.individuals[0];
  assert.ok(store.db.clinicalRenewals.some((row) => row.individualId === other.id), "active people keep their renewals");
});
