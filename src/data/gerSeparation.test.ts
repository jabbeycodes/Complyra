/**
 * Event reports (GER): the reporter cannot approve or close their own report,
 * overdue reports say who was told, and Critical reports say what is missing.
 * The database half is supabase/tests/ger_reviewer_separation.sql.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatGerDue, gerEventTime, gerMissingDetails, gerOverdueKinds, sortGerReports, type GerReport, type GerSeverity } from "./ger";
import { LocalApi, MemoryStore } from "./localApi";
import { gerHandoffFromRow, gerSomeoneElseText, gerToldText } from "./ownership";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { eventWorkItems } from "../features/dashboards/workItems";
import { gerTally } from "../features/roleHome/roleHome";
import { ANSWERED_MED } from "../testSupport/gerAnswers";

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
const HOURS = 3_600_000;

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const pm = store.db.memberships.find((m) => m.roleKey === "program_manager")!;
  return { store, api, hm, admin, pm, siteId: hm.siteId! };
}

async function submit(store: MemoryStore, api: LocalApi, siteId: string, severity: GerSeverity = "Critical", details = true) {
  const person = store.db.individuals.find((row) => row.siteId === siteId)!;
  const draft = await api.createGerReport({
    siteId, individualId: person.id, eventDate: "2026-12-20", eventTime: "09:15", location: "Kitchen",
    eventType: "Medication issue", typeDetails: ANSWERED_MED, severity, description: "Wrong dose.",
    immediateActions: details ? "Called the nurse." : " ", witnesses: details ? "None" : "",
    notificationsMade: [], reporterName: "Test", reporterSignature: "Test", reporterDate: "2026-12-20",
  });
  return api.submitGerReport(draft.id);
}

function makeOverdue(store: MemoryStore, id: string) {
  const past = new Date(Date.now() - 24 * HOURS).toISOString();
  Object.assign(store.db.gerReports.find((r) => r.id === id)!, { approveDueAt: past, followUpDueAt: past, closeDueAt: past });
}

/** Everyone but `keep` leaves, so only they can approve or close. */
function onlyManagerIs(store: MemoryStore, keep: string) {
  const managers = new Set(["administrator", "program_manager", "house_manager", "nurse"]);
  store.db.memberships = store.db.memberships.filter((m) => m.userId === keep || !managers.has(m.roleKey ?? ""));
}

test("the administrator who reported an event cannot approve or close it; someone else can", async () => {
  const { store, api, admin, pm, siteId } = await setup();
  const report = await submit(store, api, siteId);
  await assert.rejects(() => api.reviewGerReport(report.id, "approved"), /You reported this event, so someone else has to approve it\./);
  await assert.rejects(() => api.updateGerResolution(report.id, { resolutionStatus: "resolved", closureNote: "Done" }),
    /You reported this event, so someone else has to close it\./);
  assert.equal((await api.updateGerResolution(report.id, { resolutionStatus: "in_progress" })).resolutionStatus, "in_progress",
    "they can still work the follow-up");

  const { approvers, closers } = await api.getGerHandoff(report.id);
  assert.ok(approvers.some((p) => p.userId === pm.userId));
  assert.ok(![...approvers, ...closers].some((p) => p.userId === admin.userId), "the reporter is never offered");
  assert.ok(!approvers.some((p) => p.roleKey === "house_manager"), "house managers do not approve");

  store.db.gerReports.find((r) => r.id === report.id)!.createdByUserId = "someone-else";
  assert.equal((await api.reviewGerReport(report.id, "approved")).status, "approved");
  assert.equal((await api.updateGerResolution(report.id, { resolutionStatus: "resolved", closureNote: "Done" })).resolutionStatus, "resolved");
});

test("the reporter can take their report back to correct it", async () => {
  const { store, api, siteId } = await setup();
  const report = await submit(store, api, siteId);
  assert.equal((await api.reviewGerReport(report.id, "returned", "Adding details")).status, "returned");
});

test("a reporter cannot rewrite a closure someone else signed, but can reopen it", async () => {
  const { store, api, siteId } = await setup();
  const report = await submit(store, api, siteId);
  Object.assign(store.db.gerReports.find((r) => r.id === report.id)!, { resolutionStatus: "resolved", closureNote: "Signed", resolvedByUserId: "other" });
  await assert.rejects(() => api.updateGerResolution(report.id, { closureNote: "Rewritten" }), /someone else has to close it/);
  assert.equal((await api.updateGerResolution(report.id, { resolutionStatus: "in_progress" })).resolutionStatus, "in_progress");
});

test("a sole administrator is refused, told why, and told what to do", async () => {
  const { store, api, admin, siteId } = await setup();
  const report = await submit(store, api, siteId);
  onlyManagerIs(store, admin.userId);
  await assert.rejects(() => api.reviewGerReport(report.id, "approved"), /someone else has to approve it/);
  const { approvers } = await api.getGerHandoff(report.id);
  assert.deepEqual(approvers, []);
  assert.match(gerSomeoneElseText(approvers, "approve"),
    /^You reported this event, so someone else has to approve it\. No one else here can approve it yet\. .*administrator or program manager role/);
  makeOverdue(store, report.id);
  await api.listAgencyGerReports();
  const notice = store.db.notifications!.find((n) => n.dedupeKey === `incident.deadline:${report.id}:approve:${admin.userId}`);
  assert.equal(notice?.title, "Event approval overdue: nobody else can approve it");
});

test("a missed deadline's notice gives the agency's own time, and names any zone but Central", async () => {
  for (const [zone, due] of [["America/Denver", "Dec 24, 11:30 PM Mountain time"], ["America/Chicago", "Dec 25, 12:30 AM"], ["", "Dec 25, 12:30 AM"]]) {
    const { store, api, siteId } = await setup();
    const report = await submit(store, api, siteId);
    const agency = store.db.agencies.find((row) => row.id === report.agencyId)!;
    agency.timezone = zone;
    const row = store.db.gerReports.find((r) => r.id === report.id)!;
    // Long past whenever this runs; only the approval is overdue.
    Object.assign(row, { approveDueAt: "2025-12-25T06:30:00Z", followUpDueAt: "2099-01-01T00:00:00Z", closeDueAt: "2099-01-01T00:00:00Z" });
    await api.listAgencyGerReports();
    const sent = store.db.notifications!.filter((n) => n.dedupeKey?.startsWith(`incident.deadline:${report.id}:`));
    assert.ok(sent.length > 0);
    for (const n of sent) assert.ok(n.body.replaceAll("\u202f", " ").includes(`was due ${due}.`), n.body);
  }
});

test("Mountain, then Central, then none: the wording follows the setting and no deadline moves", async () => {
  const { store, api, siteId } = await setup();
  const report = await submit(store, api, siteId);
  const row = store.db.gerReports.find((r) => r.id === report.id)!;
  Object.assign(row, { approveDueAt: "2025-12-25T06:30:00Z", followUpDueAt: "2099-01-01T00:00:00Z", closeDueAt: "2099-01-01T00:00:00Z" });
  const deadlines = () => [row.approveDueAt, row.followUpDueAt, row.closeDueAt];
  const [before, overdue] = [deadlines(), gerOverdueKinds(row)];
  for (const [zone, due] of [["America/Denver", "Dec 24, 11:30 PM Mountain time"], ["America/Chicago", "Dec 25, 12:30 AM"], ["", "Dec 25, 12:30 AM"]]) {
    const identity = (await api.getSession())!.agencyIdentity!;
    await api.updateAgencyIdentity({ ...identity, timezone: zone });
    const saved = (await api.getSession())!.agencyIdentity!.timezone;
    assert.equal(formatGerDue(row.approveDueAt!, saved).replaceAll("\u202f", " "), due);
    assert.deepEqual(deadlines(), before);
    assert.deepEqual(gerOverdueKinds(row), overdue);
  }
});

test("an event's time reads as a clock, and one stored another way stays as written", () => {
  assert.deepEqual(["09:15", "14:30", "00:05", "12:00", "", "about 3 PM"].map(gerEventTime),
    ["9:15 AM", "2:30 PM", "12:05 AM", "12:00 PM", "", "about 3 PM"]);
});

test("who can approve is named in a sentence", () => {
  const person = (name: string, roleKey: string) => ({ userId: name, name, roleKey });
  assert.equal(gerSomeoneElseText([person("Ann", "program_manager")], "approve"),
    "You reported this event, so someone else has to approve it. Ann (Program Manager) can.");
  assert.match(gerSomeoneElseText([person("Ann", "program_manager"), person("Bo", "administrator")], "close"),
    /someone else has to close it\. Ann \(Program Manager\) or Bo \(Agency administrator\) can\.$/);
});

test("a Critical report says what is missing and needs a reason to be approved", async () => {
  const { store, api, siteId } = await setup();
  assert.deepEqual(gerMissingDetails({ severity: "Critical", immediateActions: " ", witnesses: "" }), ["immediate actions", "witnesses"]);
  assert.deepEqual(gerMissingDetails({ severity: "Critical", immediateActions: "Called", witnesses: "None" }), []);
  assert.deepEqual(gerMissingDetails({ severity: "High", immediateActions: "", witnesses: "" }), []);

  const report = await submit(store, api, siteId, "Critical", false);
  store.db.gerReports.find((r) => r.id === report.id)!.createdByUserId = "someone-else";
  await assert.rejects(() => api.reviewGerReport(report.id, "approved", " "),
    /This Critical report is incomplete: immediate actions and witnesses are missing\. Return it, or say in the review note why/);
  assert.equal((await api.reviewGerReport(report.id, "approved", "Nobody saw it.")).status, "approved");
});

test("overdue kinds follow the clocks and the follow-up due date", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const base = { status: "submitted", resolutionStatus: "unaddressed", resolutionDueOn: null, reviewedAt: null, resolvedAt: null } as const;
  const past = "2026-12-24T00:00:00Z", later = "2026-12-30T00:00:00Z";
  assert.deepEqual(gerOverdueKinds({ ...base, approveDueAt: past, followUpDueAt: past, closeDueAt: later }, now), ["approve", "followUp"]);
  assert.deepEqual(gerOverdueKinds({ ...base, status: "approved", resolutionStatus: "in_progress", approveDueAt: past, followUpDueAt: past, closeDueAt: past }, now), ["close"]);
  assert.deepEqual(gerOverdueKinds({ ...base, resolutionStatus: "in_progress", resolutionDueOn: "2026-12-23" }, now), ["followUp"]);
  assert.deepEqual(gerOverdueKinds({ ...base, status: "approved", resolutionStatus: "resolved", resolutionDueOn: "2026-12-23" }, now), []);
  assert.deepEqual(gerOverdueKinds({ ...base, status: "draft", resolutionDueOn: "2026-12-23" }, now), []);
});

test("the told line names people and times, or says plainly that nobody was told", () => {
  const notice = (kind: "approve" | "followUp" | "close", name: string, sentAt = "2026-12-25T09:30:00Z") => ({ kind, name, roleKey: null, sentAt });
  assert.deepEqual(gerToldText(["approve"], [], null), { complete: false, text: "Nobody has been notified yet" });
  assert.deepEqual(gerToldText(["approve", "close"], [notice("approve", "Ann"), notice("approve", "Bo"), notice("close", "Ann")], null),
    { complete: true, text: "Notified: Ann, Bo, Dec 25, 3:30 AM" });
  assert.deepEqual(gerToldText(["approve", "close"], [notice("approve", "Ann")], null),
    { complete: false, text: "Notified: Ann, Dec 25, 3:30 AM. Nobody has been notified yet about closing" });
  assert.deepEqual(gerToldText(["close"], [notice("approve", "Ann")], null), { complete: false, text: "Nobody has been notified yet" },
    "a notice about something already done does not count");
  assert.deepEqual(gerToldText([], [], null), { complete: true, text: "" });
});

test("notifying now tells the people who can act, once, and records it", async () => {
  const { store, api, admin, pm, siteId } = await setup();
  const report = await submit(store, api, siteId);
  makeOverdue(store, report.id);
  assert.deepEqual(await api.getGerOverdueNotices([report.id]), []);
  assert.equal((await api.getGerHandoff(report.id)).canNotify, true);
  await api.notifyGerOverdue(report.id);
  await api.notifyGerOverdue(report.id);
  const sent = await api.getGerOverdueNotices([report.id]);
  const told = (kind: string) => sent.filter((n) => n.kind === kind);
  const nameOf = (id: string) => store.db.profiles.find((p) => p.id === id)!.fullName;
  assert.ok(told("approve").some((n) => n.name === nameOf(pm.userId)));
  assert.ok(!told("approve").some((n) => n.name === nameOf(admin.userId)), "the reporter cannot approve, so is not asked to");
  assert.ok(!told("close").some((n) => n.name === nameOf(admin.userId)));
  assert.equal(new Set(sent.map((n) => `${n.kind}:${n.name}`)).size, sent.length, "nobody is told twice");
  assert.equal(store.db.audit.filter((e) => e.action === "ger.overdue_notified" && e.targetId === report.id).length, 1);

  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.notifyGerOverdue(report.id));
  assert.deepEqual(await api.getGerOverdueNotices([report.id]), [], "a DSP reads only their own reports");
});

test("overdue reports come first and count as overdue on the home tile and the work list", () => {
  const row = (id: string, patch: Partial<GerReport>) => ({
    id, siteId: "s", individualId: "p", eventType: "Fall", eventDate: "2026-12-20", status: "submitted",
    resolutionStatus: "unaddressed", resolutionDueOn: null, ...patch,
  }) as GerReport;
  const late = row("late", { eventDate: "2026-12-01", approveDueAt: "2026-12-02T18:00:00Z" });
  const fresh = row("fresh", {});
  const now = new Date("2026-12-25T12:00:00Z");
  assert.deepEqual(sortGerReports([fresh, late], now).map((r) => r.id), ["late", "fresh"]);
  assert.equal(gerTally([fresh, late], new Set(["s"]), now).overdue, 1);
  const items = eventWorkItems({
    reports: [fresh, late], sites: [{ id: "s", name: "Home" }], people: [], now,
  });
  assert.deepEqual(items.map((i) => [i.id, i.status, i.dueOn]), [["ger:fresh", "dueSoon", null], ["ger:late", "overdue", "2026-12-02"]]);
  assert.match(items[1].detail, /Overdue: approval/);
  assert.ok(items[1].title.endsWith("· Dec 1"), items[1].title);
});

test("hosted rows read into the same shape", () => {
  const view = gerHandoffFromRow({ approvers: [{ user_id: "1", name: "Ann", role_key: "program_manager" }], can_notify: true,
    notices: [{ reason: "overdue", kind: "due_date", name: "Ann", role_key: null, sent_at: "2026-12-25T09:30:00Z" }] });
  assert.deepEqual(view.approvers, [{ userId: "1", name: "Ann", roleKey: "program_manager" }]);
  assert.equal(view.canNotify, true);
  assert.equal(view.notices[0].kind, "followUp");
});
