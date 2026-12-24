/**
 * T665: the chart, its readiness score and Staff readiness each answered
 * "is there a plan / who works here" from a different record. These pin the
 * one answer. Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chartCarePlan, chartCarePlanWaiting, type CarePlanSources } from "./chartCarePlan";
import { planSignatureLine } from "./planSignatures";
import { individualReadinessFrom } from "./individualReadiness";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD, type DocumentRecord, type DocumentVersion } from "./types";

const doc = (id: string, kind: DocumentRecord["kind"] = "pcsp", individualId = "p1"): DocumentRecord => ({
  id, agencyId: "a1", individualId, title: `Test Person ${id}`, kind,
});
const version = (id: string, documentId: string, over: Partial<DocumentVersion> = {}): DocumentVersion => ({
  id, agencyId: "a1", documentId, versionLabel: "v1", status: "active", storagePath: null, contentHash: null,
  pageCount: 1, effectiveOn: "2026-10-01", expiresOn: null, createdBy: null, ...over,
});
const sources = (over: Partial<CarePlanSources> = {}): CarePlanSources => ({
  documents: [], versions: [], packets: [], rows: [], obligations: [], ...over,
});

test("an Active PCSP document IS the care plan, with no plan obligation (the hosted case)", () => {
  const plan = chartCarePlan("p1", sources({
    documents: [doc("d1")],
    versions: [version("v1", "d1")],
    packets: [{ id: "k1", documentVersionId: "v1" }],
    rows: [{ packetId: "k1", signedAt: "2026-10-02" }, { packetId: "k1", signedAt: null }],
  }));
  assert.equal(plan?.documentVersionId, "v1");
  assert.equal(plan?.signedCount, 1);
  assert.equal(plan?.assignedCount, 2);
});

test("only this person's PCSP counts: not another person's, not another kind, not one waiting or archived", () => {
  assert.equal(chartCarePlan("p1", sources({ documents: [doc("d1", "pcsp", "p2")], versions: [version("v1", "d1")] })), null);
  assert.equal(chartCarePlan("p1", sources({ documents: [doc("d1", "physician_orders")], versions: [version("v1", "d1")] })), null);
  for (const status of ["pending_review", "archived"] as const) {
    assert.equal(chartCarePlan("p1", sources({ documents: [doc("d1")], versions: [version("v1", "d1", { status })] })), null);
  }
});

test("the newest Active PCSP wins over an obligation for an earlier version", () => {
  const old = { kind: "pcsp", enabled: true, title: "Old", documentVersionId: "v1", signedCount: 3, assignedCount: 3 };
  const plan = chartCarePlan("p1", sources({
    documents: [doc("d1")],
    versions: [version("v1", "d1", { status: "archived" }), version("v2", "d1", { versionLabel: "v2" })],
    obligations: [old],
  }));
  assert.equal(plan?.documentVersionId, "v2");
  assert.equal(plan?.signedCount, 0, "signatures on the old plan are not signatures on this one");
});

test("an obligation for a plan the documents list shows as archived is not a current plan", () => {
  const stale = { kind: "pcsp", enabled: true, title: "Old", documentVersionId: "v1", signedCount: 1, assignedCount: 1 };
  assert.equal(chartCarePlan("p1", sources({
    documents: [doc("d1")], versions: [version("v1", "d1", { status: "archived" })], obligations: [stale],
  })), null);
  assert.equal(chartCarePlan("p1", sources({ obligations: [{ ...stale, documentVersionId: null }] }))?.title, "Old",
    "a plan entered without a document still counts");
});

test("a filed PCSP waiting for approval is named as waiting, only while there is no current plan", () => {
  const waiting = sources({ documents: [doc("d1")], versions: [version("v1", "d1", { status: "pending_review" })] });
  assert.equal(chartCarePlanWaiting("p1", waiting), true);
  assert.equal(chartCarePlanWaiting("p1", sources()), false);
  assert.equal(chartCarePlanWaiting("p1", { ...waiting, versions: [...waiting.versions, version("v2", "d1")] }), false);
});

test("readiness: current plan complete, waiting plan named, ended plan overdue, no plan missing", () => {
  const item = (planStack: object) =>
    individualReadinessFrom({
      individualId: "p1",
      register: { types: [], consents: [], individuals: [] } as never,
      rightsPackets: [],
      planStack: { renewals: [], carePlan: null, ...planStack } as never,
      exclusions: [],
      today: "2026-12-22",
    }).items.find((row) => row.key === "care-plan")!;
  assert.equal(item({ carePlan: { title: "PCSP", expiresOn: "2027-01-01" } }).state, "complete");
  assert.equal(item({ carePlan: { title: "PCSP", expiresOn: null } }).state, "complete");
  assert.equal(item({ carePlan: { title: "PCSP", expiresOn: "2026-12-01" } }).state, "overdue");
  assert.match(item({ carePlanWaiting: true }).detail, /waiting for approval/);
  assert.equal(item({ carePlanWaiting: true }).state, "missing");
  assert.equal(item({}).detail, "No PCSP on the chart");
  assert.equal(item({}).anchor, "chart-pcsp", "the link goes to the PCSP, not the nursing care plans");
});

test("hosted plan stack: an Active PCSP with no obligation row is on the chart", () => {
  const api = Object.create(HostedApi.prototype) as Record<string, (...args: unknown[]) => { carePlan: unknown }>;
  const stack = api.hostedPlanStack(
    { userId: "u1", roleKey: "administrator", role: "administrator", agencyId: "a1" },
    { id: "p1", agencyId: "a1", siteId: "s1", fullName: "Test Person", dateOfBirth: "1980-01-01" },
    {
      profileRow: null, obligations: [], signatures: [], submissions: [], renewals: [], chartFiles: [],
      medications: [], appointments: [], checklists: [],
      documents: [doc("d1")], versions: [version("v1", "d1")], packets: [], rows: [],
    },
  );
  assert.ok(stack.carePlan);
});

test("Staff readiness counts house-level staff, the same people whose training sheets the chart counts", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  const person = store.db.individuals.find((row) => row.agencyId === admin.agencyId)!;
  const member = store.db.memberships.find((row) => row.agencyId === admin.agencyId && (row.roleKey ?? row.role) === "dsp")!;
  // The only staff member reaches this house through a house-level assignment.
  for (const row of store.db.memberships) if (row.siteId === person.siteId) row.siteId = null;
  store.db.assignments = [{
    id: "as1", agencyId: admin.agencyId, userId: member.userId, individualId: null, siteId: person.siteId,
    startsOn: "2020-01-01", endsOn: null,
  } as never];
  store.db.ispPrograms.push({
    id: "prog1", agencyId: admin.agencyId, individualId: person.id, name: "ISP", status: "approved",
    approvedAt: "2026-12-01T00:00:00Z", requiresAcknowledgement: true,
  } as never);
  const readiness = await api.getIspReadiness("prog1");
  assert.deepEqual(readiness.rows.map((row) => row.userId), [member.userId]);
});

test("the database readiness function includes house-level assignments and keeps its checks", () => {
  const file = readdirSync("supabase/migrations").sort().filter((name) => /t665/.test(name)).at(-1)!;
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  assert.match(sql, /sa\.individual_id is null and sa\.site_id = v_site/);
  assert.match(sql, /private\.can_read_individual/);
  assert.match(sql, /isp\.configure/);
});

test("T742: a plan nobody was asked to sign never reads as 0 of 0 assigned staff", () => {
  assert.equal(planSignatureLine({ signedCount: 0, assignedCount: 0 }), "No staff have been asked to sign it yet");
  assert.equal(planSignatureLine({ signedCount: 1, assignedCount: 4 }), "1 of 4 staff asked to sign has signed");
  assert.equal(planSignatureLine({ signedCount: 0, assignedCount: 2 }), "0 of 2 staff asked to sign have signed");
});
