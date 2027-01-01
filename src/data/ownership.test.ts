/**
 * T777: the event report (GER) to ISP admission owner handoff through the
 * local API and the shared wording. The database half is
 * supabase/tests/t777_ger_admission_owner.sql.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeIndividualReadiness } from "./individualReadiness";
import { LocalApi, MemoryStore } from "./localApi";
import {
  admissionOwnerFromRow,
  canOwnGer,
  defaultAdmissionOwner,
  gerHandoffFromRow,
  gerNoticeLines,
  gerOwnerText,
} from "./ownership";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { carePlanOwnerText } from "../features/ownership/AdmissionOwnerCard";
import { IndividualReadinessPanel } from "../features/readiness/IndividualReadinessSummary";
import { ANSWERED_FALL } from "../testSupport/gerAnswers";

const TODAY = "2026-12-24";
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const idOf = (name: string) => store.db.profiles.find((p) => p.fullName === name)!.id;
  const pm = store.db.memberships.find((m) => m.roleKey === "program_manager")!;
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  return { store, api, pm, hm, admin, idOf, siteId: hm.siteId! };
}

/** A second agency-wide program manager, so the choice is ambiguous. */
function addSecondManager(store: MemoryStore, siteId: string | null = null) {
  const first = store.db.memberships.find((m) => m.roleKey === "program_manager")!;
  const profile = store.db.profiles.find((p) => p.id === first.userId)!;
  store.db.profiles.push({ ...profile, id: "pm-2", fullName: "Second Manager", username: "second.manager", email: "second@example.invalid" });
  store.db.memberships.push({ ...first, id: "m-pm-2", userId: "pm-2", siteId });
}

/** Demo homes are full, so one resident moves out to make room first. */
function admit(store: MemoryStore, api: LocalApi, siteId: string, fullName: string) {
  store.db.individuals.filter((p) => p.siteId === siteId).at(-1)!.siteId = store.db.sites.find((s) => s.id !== siteId)!.id;
  return api.createIndividual({ fullName, dateOfBirth: "1980-01-01", siteId });
}

const newPerson = (store: MemoryStore, name: string) => store.db.individuals.find((p) => p.fullName === name)!;

async function submittedReport(store: MemoryStore, api: LocalApi, siteId: string) {
  const person = store.db.individuals.find((row) => row.siteId === siteId)!;
  const draft = await api.createGerReport({
    siteId, individualId: person.id, eventDate: TODAY, eventTime: "09:15", location: "Kitchen",
    eventType: "Fall", typeDetails: ANSWERED_FALL, severity: "Low", description: "Slipped.", immediateActions: "Checked.",
    notificationsMade: [], reporterName: "Test", reporterSignature: "Test", reporterDate: TODAY,
  });
  return api.submitGerReport(draft.id);
}

test("the default owner is the home's program manager, or the only one, and never a guess", () => {
  const pm = (userId: string, siteId: string | null = null, expiresOn: string | null = null) =>
    ({ agencyId: "a", userId, roleKey: "program_manager", siteId, expiresOn });
  assert.equal(defaultAdmissionOwner([pm("1")], "home", [], TODAY), "1");
  assert.equal(defaultAdmissionOwner([pm("1"), pm("2")], "home", [], TODAY), null);
  assert.equal(defaultAdmissionOwner([pm("1"), pm("2", "home")], "home", [], TODAY), "2");
  assert.equal(defaultAdmissionOwner([pm("1", "home"), pm("2", "home")], "home", [], TODAY), null);
  assert.equal(defaultAdmissionOwner([pm("1"), pm("2", null, "2026-01-01")], "home", [], TODAY), "1");
  assert.equal(defaultAdmissionOwner([], "home", [], TODAY), null);
});

test("follow-up owners: agency-wide roles anywhere, house managers only at their homes, never without the permission", () => {
  const member = (roleKey: string, siteId: string | null) => ({ agencyId: "a", userId: "u", roleKey, siteId, expiresOn: null });
  assert.equal(canOwnGer(member("program_manager", null), "home", true, [], TODAY), true);
  assert.equal(canOwnGer(member("house_manager", "home"), "home", true, [], TODAY), true);
  assert.equal(canOwnGer(member("house_manager", "other"), "home", true, [], TODAY), false);
  const cover = { agencyId: "a", userId: "u", individualId: null, siteId: "home", startsOn: "2026-12-01", endsOn: null };
  assert.equal(canOwnGer(member("house_manager", "other"), "home", true, [cover], TODAY), true);
  assert.equal(canOwnGer(member("house_manager", "other"), "home", true, [{ ...cover, endsOn: "2026-12-02" }], TODAY), false);
  assert.equal(canOwnGer(member("dsp", "home"), "home", false, [], TODAY), false);
});

test("admitting with one program manager names, notifies and logs them", async () => {
  const { store, api, pm, siteId } = await setup();
  await admit(store, api, siteId, "Test Person One");
  const person = newPerson(store, "Test Person One");
  const view = await api.getAdmissionOwner(person.id);
  assert.equal(view.owner?.userId, pm.userId);
  assert.equal(view.owner?.source, "default");
  assert.ok(view.owner?.notifiedAt);
  const notices = store.db.notifications!.filter((n) => n.type === "admission.owner_assigned" && n.entityId === person.id);
  assert.deepEqual(notices.map((n) => n.userId), [pm.userId]);
  assert.match(carePlanOwnerText(view)!, /^Melissa Grant, /);
});

test("two program managers: needs an owner until a manager picks; the change is logged with who it was before", async () => {
  const { store, api, pm, siteId } = await setup();
  addSecondManager(store);
  await admit(store, api, siteId, "Test Person Two");
  const { id } = newPerson(store, "Test Person Two");
  const before = await api.getAdmissionOwner(id);
  assert.equal(before.owner, null);
  assert.equal(before.suggestedUserId, null);
  assert.equal(carePlanOwnerText(before), "No one named yet");
  assert.ok(before.candidates.some((c) => c.userId === "pm-2") && before.candidates.some((c) => c.userId === pm.userId));

  assert.equal((await api.setAdmissionOwner(id, "pm-2")).owner?.name, "Second Manager");
  await api.setAdmissionOwner(id, "pm-2");
  await api.setAdmissionOwner(id, pm.userId);
  const log = store.db.audit.filter((row) => row.action === "individual.admission_owner_set" && row.targetId === id);
  assert.equal(log.length, 2, "saving the same owner again records nothing");
  assert.ok(log.some((row) => /Before: Second Manager/.test(row.detail)));
});

test("people admitted before this read as needing an owner, and wrong roles are refused", async () => {
  const { store, api, hm, pm, siteId } = await setup();
  const person = store.db.individuals.find((row) => row.siteId === siteId)!;
  assert.equal((await api.getAdmissionOwner(person.id)).owner, null);
  await assert.rejects(() => api.setAdmissionOwner(person.id, hm.userId), /program manager or administrator/);
  store.db.memberships.push({ ...pm, id: "m-x", agencyId: "other-agency", userId: "outsider" });
  await assert.rejects(() => api.setAdmissionOwner(person.id, "outsider"), /in this agency/);
  await api.signIn(login(DEMO_HM_USERNAME));
  assert.equal((await api.getAdmissionOwner(person.id)).canAssign, false);
  await assert.rejects(() => api.setAdmissionOwner(person.id, pm.userId), /Only a program manager or administrator/);
});

test("an owner who left stops counting and the chart asks for a new one", async () => {
  const { store, api, pm, siteId } = await setup();
  await admit(store, api, siteId, "Test Person Three");
  const { id } = newPerson(store, "Test Person Three");
  store.db.profiles.find((p) => p.id === pm.userId)!.deactivatedAt = "2026-12-01T00:00:00Z";
  const view = await api.getAdmissionOwner(id);
  assert.equal(view.owner?.canAct, false);
  assert.equal(carePlanOwnerText(view), "No one named yet");
});

test("the report offers program managers, records who was told, and refuses people who cannot own it", async () => {
  const { store, api, pm, siteId } = await setup();
  const report = await submittedReport(store, api, siteId);
  const offered = (await api.getGerHandoff(report.id)).candidates;
  assert.ok(offered.some((c) => c.userId === pm.userId), "the program manager is offered");
  assert.ok(!offered.some((c) => c.roleKey === "dsp" || c.roleKey === "auditor" || c.roleKey === "hr"));

  const dsp = store.db.memberships.find((m) => m.roleKey === "dsp" && m.siteId === siteId)!;
  await assert.rejects(() => api.updateGerResolution(report.id, { assignedManagerUserId: dsp.userId }), /cannot own this follow-up/);
  const elsewhere = store.db.memberships.find((m) => m.roleKey === "house_manager" && m.siteId !== siteId);
  if (elsewhere) {
    store.db.assignments = store.db.assignments.filter((a) => a.userId !== elsewhere.userId);
    await assert.rejects(() => api.updateGerResolution(report.id, { assignedManagerUserId: elsewhere.userId }), /cannot own this follow-up/);
  }

  await api.updateGerResolution(report.id, { assignedManagerUserId: pm.userId });
  await api.updateGerResolution(report.id, { assignedManagerUserId: pm.userId, investigationNotes: "Started." });
  const told = store.db.notifications!.filter((n) => n.entityId === report.id && n.title === "Event follow-up assigned to you");
  assert.deepEqual(told.map((n) => n.userId), [pm.userId], "told once, not on every save");
  const lines = gerNoticeLines(await api.getGerHandoff(report.id), null);
  assert.ok(lines.some((line) => /^Assigned by .+: Melissa Grant told /.test(line)), lines.join(" | "));

  await api.updateGerResolution(report.id, { assignedManagerUserId: null });
  assert.ok(gerNoticeLines(await api.getGerHandoff(report.id), null).some((line) => /^Put back to unassigned/.test(line)));
});

test("a DSP who did not write the report cannot read its handoff", async () => {
  const { store, api, siteId } = await setup();
  const report = await submittedReport(store, api, siteId);
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.getGerHandoff(report.id), /not found/);
});

test("a list row says who has the report, and a person who left counts as nobody", () => {
  const workspace = { staff: [{ id: "1", name: "Manager One" }], deactivatedStaff: [{ id: "2", name: "Manager Two" }] };
  assert.deepEqual(gerOwnerText({ assignedManagerUserId: null }, workspace), { assigned: false, text: "Not assigned to anyone" });
  assert.equal(gerOwnerText({ assignedManagerUserId: "1" }, workspace).text, "Assigned to Manager One");
  assert.deepEqual(gerOwnerText({ assignedManagerUserId: "2" }, workspace),
    { assigned: false, text: "Not assigned: Manager Two no longer works here" });
});

test("hosted rows with nothing on file read as empty, not as errors", () => {
  assert.deepEqual(admissionOwnerFromRow({ owner: null, can_assign: true, suggested_user_id: null, candidates: [] }),
    { owner: null, canAssign: true, suggestedUserId: null, candidates: [] });
  assert.deepEqual(gerHandoffFromRow({}), { candidates: [], admissionOwner: null, assignments: [], notices: [], approvers: [], closers: [], canNotify: false });
});

test("the readiness list names the owner on the missing care plan, and only there", () => {
  const readiness = computeIndividualReadiness({
    consents: { types: [{ id: "service", label: "Service consent", required: true }], statusOf: () => "Missing" },
    rights: { kind: "never_signed", text: "Not yet signed", packet: null, renewal: null }, carePlan: false, renewals: [], exclusions: [],
  });
  const render = (planOwner?: string) => renderToStaticMarkup(
    React.createElement(IndividualReadinessPanel, { readiness, planOwner, canExclude: false, onExclude: async () => {} }));
  const planItems = readiness.missing.filter((item) => item.group === "plan").length;
  assert.ok(planItems > 0 && readiness.missing.length > planItems);
  assert.equal(render("Melissa Grant, Program Manager").split("Owner: Melissa Grant, Program Manager").length - 1, planItems);
  assert.match(render("No one named yet"), /Owner: No one named yet/);
  assert.doesNotMatch(render(), /Melissa Grant/);
});
