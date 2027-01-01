/**
 * T697 / T699: what a PCSP review adds reaches the chart.
 * Local-API parity with supabase/tests/t697_plan_reaches_chart.sql.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pcspTaskSummary } from "./chart";
import { distributionStatus } from "./ispConfiguration";
import { LocalApi, MemoryStore } from "./localApi";
import { addDiagnosis, allergyEntry, blankCoverDates, diagnosisEntry, isoDay, planDates, planRangeReads, removeDiagnosis } from "./planPlacement";
import { normalizeProfile, type IndividualProfile } from "./planStack";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import type { IspProgramView } from "./shiftNotes";
import * as appTypes from "./types";

const PASSWORD = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function setup(profile: Partial<IndividualProfile> = {}) {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const as = async (username: string) => {
    await api.signOut().catch(() => undefined);
    await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  };
  await as(DEMO_ADMIN_USERNAME);
  const person = s.db.individuals.find((row) => row.fullName === "Ellis Hart")!;
  person.profile = { ...normalizeProfile(person, person.profile), diagnosis: "", allergies: [], ...profile };
  const username = (role: string) => {
    const member = s.db.memberships.find(
      (row) => row.agencyId === person.agencyId && (row.roleKey ?? row.role) === role && (role !== "dsp" || row.siteId === person.siteId),
    )!;
    return s.db.profiles.find((row) => row.id === member.userId)!.username;
  };
  await as(username("program_manager"));
  const upload = await api.registerDocumentUpload({
    individualId: person.id, siteId: person.siteId, documentType: "pcsp", originalFilename: "pcsp.pdf",
  });
  const { extraction } = await api.simulatePcspExtraction(upload.id);
  const item = (itemType: "diagnosis" | "allergy" | "training_requirement", title: string, detail: Record<string, unknown>) =>
    api.addTrackableItem({ extractionId: extraction.id, itemType, title, detail });
  const chart = () => normalizeProfile(person, s.db.individuals.find((row) => row.id === person.id)!.profile);
  return { s, api, person, upload, extraction, item, chart, as, username };
}

test("Add on a diagnosis writes the chart once, and undo takes only that one off", async () => {
  const { api, item, chart, s } = await setup({ diagnosis: "Epilepsy" });
  const added = await api.acceptTrackableItem((await item("diagnosis", "Diagnosis: Autism (F84.0)", { diagnosis: "Autism", icd_code: "F84.0" })).id);
  assert.equal(chart().diagnosis, "Epilepsy; Autism (F84.0)");
  assert.equal(distributionStatus(added)?.state, "placed");
  const again = await api.acceptTrackableItem((await item("diagnosis", "Diagnosis: Epilepsy", { diagnosis: "epilepsy", icd_code: "G40.909" })).id);
  assert.equal(distributionStatus(again)?.state, "already_on_chart");
  assert.equal(chart().diagnosis, "Epilepsy; Autism (F84.0)");
  assert.ok(s.db.audit.some((row) => row.action === "pcsp.diagnosis_added"));
  await api.removePlacedRecord(added.id);
  assert.equal(chart().diagnosis, "Epilepsy");
});

test("Add on an allergy writes an active allergy with its severity; a resolved one is reported, not reopened", async () => {
  const { api, person, item, chart } = await setup({ allergies: [{ allergen: "Latex", reaction: "Hives", status: "resolved" }] });
  const added = await api.acceptTrackableItem((await item("allergy", "Allergy: Penicillin", { allergen: "Penicillin", reaction: "Rash", severity: "Severe" })).id);
  assert.deepEqual(chart().allergies[1], { allergen: "Penicillin", reaction: "Rash", status: "active", severity: "severe" });
  assert.ok(chart().allergiesStamp?.createdAt);
  const latex = await api.acceptTrackableItem((await item("allergy", "Allergy: Latex", { allergen: "latex" })).id);
  assert.match(distributionStatus(latex)!.label, /resolved/);
  assert.equal(chart().allergies[0].status, "resolved");
  const none = await item("allergy", "Allergy: NKDA", {});
  await assert.rejects(() => api.acceptTrackableItem(none.id), /not an allergy/);

  const row = chart().allergies;
  await api.updateIndividualAllergies(person.id, row.map((entry) => (entry.allergen === "Penicillin" ? { ...entry, reaction: "Swelling" } : entry)));
  await assert.rejects(() => api.removePlacedRecord(added.id), /changed on the chart/);
  assert.equal(chart().allergies.length, 2);
});

test("undo leaves an allergy whose severity was changed or first recorded on the chart", async () => {
  const { api, person, item, chart } = await setup();
  const bee = await api.acceptTrackableItem((await item("allergy", "Allergy: Bee sting", { allergen: "Bee sting", reaction: "Swelling", severity: "Moderate" })).id);
  const dust = await api.acceptTrackableItem((await item("allergy", "Allergy: Dust", { allergen: "Dust" })).id);
  assert.equal(bee.detail.chart_severity, "moderate");
  const placed = chart().allergies;
  await api.updateIndividualAllergies(person.id, placed.map((row) => ({ ...row, severity: "severe" as const })));
  await assert.rejects(() => api.removePlacedRecord(bee.id), /changed on the chart/);
  await assert.rejects(() => api.removePlacedRecord(dust.id), /changed on the chart/);
  assert.equal(chart().allergies.length, 2);
  await api.updateIndividualAllergies(person.id, placed);
  await api.removePlacedRecord(bee.id);
  await api.removePlacedRecord(dust.id);
  assert.deepEqual(chart().allergies, []);
});

test("a nurse for another house cannot add to this person's chart", async () => {
  const { s, api, person, item, chart, as, username } = await setup();
  const gout = await item("diagnosis", "Diagnosis: Gout", { diagnosis: "Gout" });
  s.db.documentTrackableItems.find((row) => row.id === gout.id)!.status = "approved";
  const nurse = s.db.memberships.find((row) => row.agencyId === person.agencyId && (row.roleKey ?? row.role) === "nurse")!;
  nurse.siteId = s.db.sites.find((row) => row.agencyId === person.agencyId && row.id !== person.siteId)!.id;
  s.db.assignments = s.db.assignments.filter((row) => row.userId !== nurse.userId);
  await as(username("nurse"));
  await assert.rejects(() => api.activateTrackableItem(gout.id));
  await assert.rejects(() => api.acceptTrackableItem(gout.id));
  assert.equal(chart().diagnosis, "");
});

test("an item added before this reaches the chart on request, once, and never for a DSP", async () => {
  const { s, api, item, chart, as, username } = await setup();
  const old = await item("diagnosis", "Diagnosis: Asthma", { diagnosis: "Asthma" });
  const stored = s.db.documentTrackableItems.find((row) => row.id === old.id)!;
  stored.status = "activated";
  assert.equal(distributionStatus(stored)?.state, "confirmed_only");
  await as(username("dsp"));
  await assert.rejects(() => api.placeTrackableItemOnChart(old.id));
  assert.equal(chart().diagnosis, "");
  await as(username("program_manager"));
  await api.placeTrackableItemOnChart(old.id);
  assert.equal(chart().diagnosis, "Asthma");
  await assert.rejects(() => api.placeTrackableItemOnChart(old.id), /nothing left/);
});

test("training is never reported as added", async () => {
  const { api, item } = await setup();
  const added = await api.acceptTrackableItem((await item("training_requirement", "Seizure training", { topic: "Seizures" })).id);
  assert.equal(distributionStatus(added)?.state, "pending_phase");
});

test("plan dates fill blanks only, and only after approval", async () => {
  const { s, api, upload, chart } = await setup({ implementationStart: "2026-01-15", implementationEnd: "" });
  s.db.documentExtractions.find((row) => row.uploadId === upload.id)!.extractedData = {
    plan: { effective_date: "2026-12-01", expiry_date: "2027-11-30" },
  } as never;
  await assert.rejects(() => api.placePlanDates(upload.id), /Approve the PCSP/);
  await api.approveDocumentExtraction(upload.id);
  assert.deepEqual(await api.placePlanDates(upload.id), { implementationEnd: "2027-11-30" });
  assert.equal(chart().implementationStart, "2026-01-15");
});

test("a plan that ends before it starts, or does not fit the cover page, fills nothing", async () => {
  for (const [cover, plan] of [
    [{ implementationStart: "", implementationEnd: "" }, { effective_date: "2027-12-01", expiry_date: "2026-11-30" }],
    [{ implementationStart: "2028-01-01", implementationEnd: "" }, { effective_date: "2026-12-01", expiry_date: "2027-11-30" }],
    [{ implementationStart: "", implementationEnd: "2026-01-01" }, { effective_date: "2026-12-01", expiry_date: "2027-11-30" }],
  ]) {
    const { s, api, upload, chart } = await setup(cover);
    s.db.documentExtractions.find((row) => row.uploadId === upload.id)!.extractedData = { plan } as never;
    await api.approveDocumentExtraction(upload.id);
    assert.deepEqual(await api.placePlanDates(upload.id), {});
    assert.equal(chart().implementationStart, cover.implementationStart);
    assert.equal(chart().implementationEnd, cover.implementationEnd);
    assert.ok(!s.db.audit.some((row) => row.action === "pcsp.plan_dates_added"));
  }
});

test("T699: staff assigned to the house are on the signature sheet; another house's staff are not", async () => {
  const { s, api, person } = await setup();
  const packet = s.db.packets.find((row) => row.individualId === person.id && row.status === "open")
    ?? assert.fail("the demo has no open sheet");
  const [here, there] = [true, false].map((same) => s.db.memberships.find(
    (row) => row.agencyId === person.agencyId && (row.roleKey ?? row.role) === "dsp" && (row.siteId === person.siteId) === same && row.siteId,
  )!);
  s.db.assignments = s.db.assignments.filter((row) => row.userId !== here.userId && row.userId !== there.userId);
  s.db.rows = s.db.rows.filter((row) => row.packetId !== packet.id);
  const base = { agencyId: person.agencyId, individualId: null, startsOn: "2026-01-01", endsOn: null };
  s.db.assignments.push(
    { ...base, id: "t699-here", userId: here.userId, siteId: person.siteId } as never,
    { ...base, id: "t699-there", userId: there.userId, siteId: there.siteId } as never,
  );
  await api.updatePacketRoster(packet.id);
  const on = s.db.rows.filter((row) => row.packetId === packet.id).map((row) => row.userId);
  assert.ok(on.includes(here.userId));
  assert.ok(!on.includes(there.userId));
  assert.equal(s.db.audit.filter((row) => row.action === "acknowledgment.roster_updated").length, 1);

  // An account that is off is never added; nothing to add writes nothing.
  s.db.rows = s.db.rows.filter((row) => !(row.packetId === packet.id && row.userId === here.userId));
  s.db.profiles.find((row) => row.id === here.userId)!.deactivatedAt = "2026-12-20T00:00:00Z";
  await api.updatePacketRoster(packet.id);
  assert.ok(!s.db.rows.some((row) => row.packetId === packet.id && row.userId === here.userId));
  assert.equal(s.db.audit.filter((row) => row.action === "acknowledgment.roster_updated").length, 1);

  // A closed sheet never changes.
  s.db.profiles.find((row) => row.id === here.userId)!.deactivatedAt = null;
  packet.status = "archived";
  const before = s.db.rows.length;
  await assert.rejects(() => api.updatePacketRoster(packet.id), /locked/);
  assert.equal(s.db.rows.length, before);
});

test("the chart's PCSP task list counts published plan tasks, never a draft or an ended plan", () => {
  const program = (status: string, expiresOn: string | null) =>
    ({ status, expiresOn, tasks: [{ id: `${status}-${expiresOn}`, title: "Dressing", frequency: "daily" }] }) as unknown as IspProgramView;
  const summary = pcspTaskSummary([], [program("approved", null), program("draft", null), program("approved", "2026-01-01")], "2026-12-22");
  assert.equal(summary.active, 1);
  assert.equal(summary.tasks[0].title, "Dressing");
});

test("pure rules: list text, codes, odd severities and dates", () => {
  assert.equal(diagnosisEntry({ title: "Diagnosis: Diabetes; type 2", detail: {} }), "Diabetes, type 2");
  assert.equal(addDiagnosis("", "Asthma").text, "Asthma");
  assert.equal(removeDiagnosis("Epilepsy; Asthma (edited)", "Asthma"), null);
  assert.deepEqual(allergyEntry({ title: "Allergy: Bees", detail: { reaction: "Swelling", severity: "Life threatening" } }), {
    allergen: "Bees", reaction: "Swelling (Life threatening)", status: "active",
  });
  for (const title of ["Allergy: None", "Allergy: No known allergies", "Allergy: NKDA"]) assert.equal(allergyEntry({ title, detail: {} }), null);
  assert.deepEqual(planDates({ plan: { effective_date: "2026-12-01", expiry_date: "soon" } }), { start: "2026-12-01", end: "" });
  assert.equal(isoDay("2026-02-31"), "");
  assert.equal(isoDay("2028-02-29"), "2028-02-29");
  assert.deepEqual(planDates({ plan: { effective_date: "2026-02-31", expiry_date: "2027-02-28" } }), { start: "", end: "2027-02-28" });
  assert.ok(planRangeReads("2026-12-01", "2026-12-01"));
  assert.ok(!planRangeReads("2026-12-01", "next fall"));
  assert.deepEqual(blankCoverDates({ implementationStart: "", implementationEnd: "" }, { start: "2026-12-01", end: "" }), { implementationStart: "2026-12-01" });
});
