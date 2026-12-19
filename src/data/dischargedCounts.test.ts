/**
 * T533 — a discharged person drops out of every active count, badge,
 * worklist and reminder, while their archived chart stays readable.
 * Shared rules + the local store mirror (parity with
 * supabase/tests/discharged_counts.sql). Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import {
  consentAlertPairs,
  consentGaps,
  consentRegisterPerson,
  scopeConsentRegister,
  splitConsentPeople,
  type ConsentRegister,
} from "./consents";
import { isNoticeAboutDischargedPerson, rowIdsForPerson } from "./individualDischarge";

function api() {
  return new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
}
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
const storeOf = (local: LocalApi) => (local as unknown as { store: MemoryStore }).store;

/** Sign in as the administrator and pick someone at the house manager's house. */
async function setUp() {
  const local = api();
  const store = storeOf(local);
  const hmApi = new LocalApi(store);
  const hm = await hmApi.signIn(login(DEMO_HM_USERNAME));
  const person = (await hmApi.loadWorkspace(hm)).individuals.find((row) => row.siteId === hm.siteId)!;
  assert.ok(person, "the house manager sees someone at their house");
  const admin = await local.signIn(login(DEMO_ADMIN_USERNAME));
  return { local, store, admin, person, siteId: person.siteId };
}

const discharge = (local: LocalApi, individualId: string) =>
  local.dischargeIndividual({ individualId, reasonKey: "chose_to_leave", note: "" });

/* ------------------------------------------------------------------ */
/* Shared rules                                                        */
/* ------------------------------------------------------------------ */

test("T533: the consent register splits active people from the discharged archive", () => {
  const split = splitConsentPeople([
    { id: "a" },
    { id: "b", status: "active" },
    { id: "c", status: "discharged" },
  ]);
  assert.deepEqual(split.active.map((p) => p.id), ["a", "b"]);
  assert.deepEqual(split.discharged.map((p) => p.id), ["c"]);

  const register: ConsentRegister = {
    types: [{ id: "medication", label: "Medication", required: true, medication: true }],
    records: [],
    revocations: [],
    individuals: [{ id: "a", agencyId: "g", siteId: "h", fullName: "Active Test Person" }],
    dischargedIndividuals: [{ id: "c", agencyId: "g", siteId: "h", fullName: "Archived Test Person" }],
  };
  // Only active people raise a gap, an alert pair or a count.
  assert.deepEqual(consentGaps(register).map((gap) => gap.person.id), ["a"]);
  assert.ok([...consentAlertPairs(register)].every((pair) => !pair.includes("c:")));
  // The archived chart still finds its person.
  assert.equal(consentRegisterPerson(register, "c")?.fullName, "Archived Test Person");
  assert.equal(consentRegisterPerson(register, "a")?.fullName, "Active Test Person");
  // Scoping narrows the archive too.
  assert.deepEqual(scopeConsentRegister(register, new Set(["a"])).dischargedIndividuals, []);
});

test("T533: which notices are about a discharged person (event reports exempt)", () => {
  const person = "p1";
  const related = new Set(["consent-row", "renewal-row"]);
  const about = (row: Parameters<typeof isNoticeAboutDischargedPerson>[0]) =>
    isNoticeAboutDischargedPerson(row, person, related);
  assert.equal(about({ type: "consent.missing", entityType: "consent", entityId: "p1:medication" }), true);
  assert.equal(about({ type: "consent.expiring", entityType: "consent", entityId: "consent-row" }), true);
  assert.equal(about({ type: "physician_order.overdue", entityId: "renewal-row" }), true);
  assert.equal(about({ type: "care.review_overdue", entityType: "individual", entityId: "p1" }), true);
  assert.equal(about({ type: "med.unrecorded", entityId: "other", deepLink: "/plans/p1#mar" }), true);
  assert.equal(about({ type: "ger.submitted", entityType: "ger_report", entityId: "r", deepLink: "/plans/p1" }), false);
  assert.equal(about({ type: "incident.followup", entityType: "incident", entityId: "p1" }), false);
  assert.equal(about({ type: "consent.missing", entityType: "consent", entityId: "p2:medication" }), false);
  assert.equal(about({ type: "training.due", entityId: "t", deepLink: "/training" }), false);
});

test("T533: rowIdsForPerson collects every local row tied to the person", () => {
  const ids = rowIdsForPerson(
    { medications: [{ id: "m1", individualId: "p1" }, { id: "m2", individualId: "p2" }], other: "x", consents: [{ id: "c1", individualId: "p1" }] },
    "p1",
  );
  assert.deepEqual([...ids].sort(), ["c1", "m1"]);
});

/* ------------------------------------------------------------------ */
/* Local store mirror                                                  */
/* ------------------------------------------------------------------ */

test("T533: after a discharge the consent register counts only active people; the archive keeps the records", async () => {
  const { local, person } = await setUp();
  const before = await local.getConsents();
  assert.ok(before.individuals.some((p) => p.id === person.id));
  const recordsBefore = before.records.filter((r) => r.individualId === person.id).length;

  await discharge(local, person.id);

  const after = await local.getConsents();
  assert.ok(!after.individuals.some((p) => p.id === person.id), "not in the counted list");
  assert.ok(after.dischargedIndividuals?.some((p) => p.id === person.id), "in the archive list");
  assert.equal(after.records.filter((r) => r.individualId === person.id).length, recordsBefore,
    "their consent history stays for the archived chart");
  assert.ok(!consentGaps(after).some((gap) => gap.person.id === person.id), "no consent gap counts them");
  assert.ok(![...consentAlertPairs(after)].some((pair) => pair.includes(person.id)), "no consent alert stays live");
});

test("T533: the house due list, medication order worklist and letter follow-ups drop a discharged person", async () => {
  const { local, store, admin, person, siteId } = await setUp();
  // An unsigned physician-order letter for the person (printed, waiting).
  const db = store.db as unknown as { physicianOrderRequests?: Record<string, unknown>[] };
  await local.listOpenPhysicianOrderLetters(); // initialises the collection
  db.physicianOrderRequests!.push({
    id: crypto.randomUUID(),
    agencyId: admin.agencyId,
    individualId: person.id,
    status: "awaiting_signature",
    physician: {},
    letter: {},
    items: [],
    printedAt: new Date(Date.now() - 20 * 86400000).toISOString(),
    createdAt: new Date().toISOString(),
  });
  assert.ok((await local.listOpenPhysicianOrderLetters()).some((l) => l.individualId === person.id),
    "before: the letter is followed up");

  await discharge(local, person.id);

  const due = await local.getSiteDueItems(siteId);
  assert.ok(!due.items.some((item) => item.individualId === person.id), "nothing is due for them at the house");
  const orders = await local.listMedicationOrderWorklist();
  assert.ok(!orders.some((order) => order.individualId === person.id), "their orders leave the worklist");
  assert.ok(!(await local.listOpenPhysicianOrderLetters()).some((l) => l.individualId === person.id),
    "their letter is no longer followed up");
});

test("T533: a discharge retires the person's unread notices; read ones, event reports and others stay", async () => {
  const { local, store, admin, person } = await setUp();
  const other = store.db.individuals.find((row) => row.id !== person.id && row.agencyId === admin.agencyId)!;
  const medication = store.db.medications.find((row) => row.individualId === person.id);
  const base = {
    agencyId: admin.agencyId,
    userId: admin.userId,
    roleKey: null,
    title: "t",
    body: "b",
    deepLink: "/consents",
    createdAt: new Date().toISOString(),
  };
  const rows = [
    { ...base, id: "n-gap", type: "consent.missing", entityType: "consent", entityId: `${person.id}:medication`, dedupeKey: "n1", readAt: null },
    { ...base, id: "n-chart", type: "screening.overdue", entityType: "individual", entityId: "x", deepLink: `/plans/${person.id}#care`, dedupeKey: "n2", readAt: null },
    { ...base, id: "n-read", type: "consent.expiring", entityType: "consent", entityId: `${person.id}:photo`, dedupeKey: "n3", readAt: "2026-12-01T00:00:00.000Z" },
    { ...base, id: "n-ger", type: "ger.submitted", entityType: "ger_report", entityId: "r", deepLink: `/plans/${person.id}#ger`, dedupeKey: "n4", readAt: null },
    { ...base, id: "n-other", type: "consent.missing", entityType: "consent", entityId: `${other.id}:medication`, dedupeKey: "n5", readAt: null },
    ...(medication
      ? [{ ...base, id: "n-med", type: "med.reorder", entityType: "medication", entityId: medication.id, dedupeKey: "n6", readAt: null }]
      : []),
  ];
  store.db.notifications = [...(store.db.notifications ?? []), ...rows];

  await discharge(local, person.id);

  const readAt = (id: string) => store.db.notifications!.find((row) => row.id === id)!.readAt;
  assert.ok(readAt("n-gap"), "the consent gap notice stops counting");
  assert.ok(readAt("n-chart"), "a notice linking into the chart stops counting");
  if (medication) assert.ok(readAt("n-med"), "a notice about their medicine stops counting");
  assert.equal(readAt("n-read"), "2026-12-01T00:00:00.000Z", "a read notice keeps its history");
  assert.equal(readAt("n-ger"), null, "an event report notice stays until the report is closed");
  assert.equal(readAt("n-other"), null, "another person's notice is untouched");
});
