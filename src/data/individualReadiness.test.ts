/**
 * D63 (founder decision 2026-12-17, closes T18) — the Individual readiness
 * formula. One fixed required set for every Individual; score = completed
 * required ÷ all required, shown "x of y" with the missing items named;
 * empty chart 0%; N/A only with a recorded reason and shown as excluded;
 * never 100% while anything is missing or overdue; unweighted; D55 — no
 * training-hours item.
 *
 * The T18 defect: an essentially empty chart (0 of 9 consents, no care
 * plan, rights unsigned, orders overdue) read 100% on the Individuals
 * roster while a near-identical chart read 33%.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONSENT_TYPES, type ConsentRegister, type ConsentRecord } from "./consents";
import {
  READINESS_HEALTH_ITEMS,
  computeIndividualReadiness,
  consentItemKey,
  healthItemKey,
  individualReadinessFrom,
  normalizeReadinessExclusions,
  readinessTone,
  validateReadinessExclusion,
  withReadinessExclusion,
  type IndividualReadinessFacts,
} from "./individualReadiness";
import { normalizeProfile } from "./planStack";
import type { RightsPacket } from "./rightsPackets";

const TODAY = "2026-12-17";
const REQUIRED_CONSENTS = DEFAULT_CONSENT_TYPES.filter((t) => t.required);
// Admission upgrade: rights count ONCE (the packet item), so the required
// "Rights acknowledgement" consent is not a second row.
const COUNTED_CONSENTS = REQUIRED_CONSENTS.filter((t) => t.id !== "rights");
const SET_SIZE = 2 + COUNTED_CONSENTS.length + READINESS_HEALTH_ITEMS.length; // care plan + rights + consents + health

function register(individualIds: string[], records: ConsentRecord[] = []): ConsentRegister {
  return {
    types: DEFAULT_CONSENT_TYPES,
    records,
    revocations: [],
    individuals: individualIds.map((id) => ({ id, agencyId: "a1", siteId: "s1", fullName: `Person ${id}` })),
  };
}

function consent(individualId: string, typeId: string, reviewOn = "2027-06-01"): ConsentRecord {
  return {
    id: `c-${individualId}-${typeId}`,
    agencyId: "a1",
    individualId,
    typeId,
    covers: "",
    giver: "individual",
    giverName: "Test signer",
    relationship: "",
    outcome: "yes",
    signedOn: "2026-06-01",
    effectiveOn: "2026-06-01",
    reviewOn,
    supersedesId: null,
    createdBy: "u1",
    createdAt: "2026-06-01T12:00:00Z",
    activatedBy: "u1",
    activatedAt: "2026-06-01T12:00:00Z",
  };
}

function packet(individualId: string, packetOn: string): RightsPacket {
  return {
    id: `rp-${individualId}`,
    agencyId: "a1",
    individualId,
    createdBy: "u1",
    createdAt: `${packetOn}T12:00:00Z`,
    signerName: "Test signer",
    reviewedBy: "Test reviewer",
    packetOn,
    status: "signed",
    signer: null,
    signedAt: `${packetOn}T12:00:00Z`,
    filedAt: null,
    evidenceName: null,
    copyVersion: "v1",
  };
}

type Renewal = NonNullable<IndividualReadinessFacts["renewals"]>[number];
const renewal = (kind: Renewal["kind"], status: Renewal["status"], lastUploadedOn: string | null, nextDueOn = "2027-03-01"): Renewal => ({
  kind,
  status,
  lastUploadedOn,
  nextDueOn,
});
const allHealthCurrent = () => READINESS_HEALTH_ITEMS.map((d) => renewal(d.kind, "current", "2026-03-01"));

/** A chart with everything in place. */
function fullChart(id: string) {
  return {
    individualId: id,
    register: register([id], REQUIRED_CONSENTS.map((t) => consent(id, t.id))),
    rightsPackets: [packet(id, "2026-06-01")],
    planStack: { carePlan: { title: "PCSP 2026" } as { title: string } | null, renewals: allHealthCurrent() },
    exclusions: [],
    today: TODAY,
  };
}

/** The T18 chart: 0 of 9 consents, no care plan, rights unsigned, orders overdue. */
function emptyChart(id: string) {
  return {
    individualId: id,
    register: register([id]),
    rightsPackets: [] as RightsPacket[],
    planStack: {
      carePlan: null as { title: string } | null,
      renewals: [renewal("physician_orders", "overdue", null, "2026-10-01")],
    },
    exclusions: [],
    today: TODAY,
  };
}

test("empty chart reads 0%, never 100% — the T18 defect", () => {
  const r = individualReadinessFrom(emptyChart("p1"));
  assert.equal(r.status, "ready");
  assert.equal(r.percent, 0);
  assert.equal(r.completed, 0);
  assert.equal(r.required, SET_SIZE, "absence never shrinks the denominator");
  assert.equal(r.countText, `0 of ${SET_SIZE}`);
  assert.equal(r.missing.length, SET_SIZE, "every required item is named as missing");
  const labels = r.missing.map((i) => i.label);
  assert.ok(labels.includes("Care plan (PCSP)"));
  assert.ok(labels.includes("Rights packet signed"));
  for (const t of COUNTED_CONSENTS) assert.ok(labels.includes(t.label), `${t.label} named`);
  assert.ok(!labels.includes("Rights acknowledgement"), "rights are named once, as the packet item");
});

test("a chart with no records at all (no renewal rows either) still reads 0 of the full set", () => {
  const r = individualReadinessFrom({
    individualId: "p0",
    register: register([]), // not even listed in the register
    rightsPackets: [],
    planStack: { carePlan: null, renewals: [] },
    exclusions: [],
    today: TODAY,
  });
  assert.equal(r.percent, 0);
  assert.equal(r.required, SET_SIZE);
});

test("identical charts get identical scores", () => {
  const a = individualReadinessFrom(fullChart("pA"));
  const b = individualReadinessFrom(fullChart("pB"));
  assert.equal(a.percent, 100);
  assert.deepEqual(
    { percent: a.percent, countText: a.countText, missing: a.missing.map((i) => i.key) },
    { percent: b.percent, countText: b.countText, missing: b.missing.map((i) => i.key) },
  );
  const ea = individualReadinessFrom(emptyChart("pA"));
  const eb = individualReadinessFrom(emptyChart("pB"));
  assert.equal(ea.percent, eb.percent);
  assert.equal(ea.countText, eb.countText);
});

test("near-identical empty charts can no longer read 100% vs 33%", () => {
  // One has a single unrelated consent on file; the other nothing.
  const one = emptyChart("pX");
  one.register = register(["pX"], [consent("pX", "service")]);
  const a = individualReadinessFrom(one);
  const b = individualReadinessFrom(emptyChart("pY"));
  assert.equal(a.completed, 1);
  assert.equal(b.completed, 0);
  assert.equal(a.required, b.required, "same denominator for everyone");
  assert.ok(a.percent! < 10 && b.percent === 0);
});

test("one missing item caps the score below 100%", () => {
  const input = fullChart("p2");
  input.planStack = { ...input.planStack, carePlan: null };
  const r = individualReadinessFrom(input);
  assert.equal(r.completed, SET_SIZE - 1);
  assert.ok(r.percent! < 100);
  assert.deepEqual(r.missing.map((i) => i.key), ["care-plan"]);
});

test("floored, so a huge set with one gap is 99%, never rounded up to 100%", () => {
  const types = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, label: `Consent ${i}`, required: true }));
  const r = computeIndividualReadiness({
    consents: { types, statusOf: (id) => (id === "t0" ? "Missing" : "Active") },
    rights: { kind: "signed_current", text: "Renews in 200 days", packet: packet("p", "2026-06-01"), renewal: { renewalOn: "2027-06-01", daysRemaining: 200, state: "current", text: "" } },
    carePlan: { title: "PCSP" },
    renewals: allHealthCurrent(),
    exclusions: [],
  });
  assert.equal(r.missing.length, 1);
  assert.equal(r.percent, 99);
});

test("an overdue item is named in the missing list, overdue first", () => {
  const input = fullChart("p3");
  input.planStack = {
    ...input.planStack,
    renewals: allHealthCurrent().map((row) =>
      row.kind === "physician_orders" ? renewal("physician_orders", "overdue", "2025-09-01", "2026-09-01") : row,
    ),
  };
  input.register = register(["p3"], REQUIRED_CONSENTS.filter((t) => t.id !== "media").map((t) => consent("p3", t.id)));
  const r = individualReadinessFrom(input);
  assert.ok(r.percent! < 100);
  assert.equal(r.missing[0].key, healthItemKey("physician_orders"));
  assert.equal(r.missing[0].state, "overdue");
  assert.match(r.missing[0].detail, /Overdue since 2026-09-01/);
  assert.equal(r.missing[1].key, consentItemKey("media"));
  assert.match(r.summary, / Overdue: Medication & equipment orders \(annual\)\. Missing: Photo\/media release\./);
});

test("an expired consent and an overdue rights packet count as overdue, not complete", () => {
  const input = fullChart("p4");
  input.register = register(
    ["p4"],
    REQUIRED_CONSENTS.map((t) => consent("p4", t.id, t.id === "service" ? "2026-11-01" : "2027-06-01")),
  );
  input.rightsPackets = [packet("p4", "2025-06-01")];
  const r = individualReadinessFrom(input);
  const states = Object.fromEntries(r.missing.map((i) => [i.key, i.state]));
  assert.equal(states[consentItemKey("service")], "overdue");
  assert.equal(states["rights-packet"], "overdue");
});

test("an annual item that is not due yet is listed as not due, never missing, and never counted as done", () => {
  for (const status of ["current", "due_soon"] as const) {
    const input = fullChart("p5");
    input.planStack = {
      ...input.planStack,
      renewals: allHealthCurrent().map((row) => (row.kind === "dental" ? renewal("dental", status, null, "2027-01-20") : row)),
    };
    const r = individualReadinessFrom(input);
    assert.deepEqual(r.missing, []);
    assert.deepEqual(r.notDue.map((i) => [i.key, i.state, i.dueOn]), [[healthItemKey("dental"), "not_due", "2027-01-20"]]);
    assert.equal(r.required, SET_SIZE - 1, "it joins the count on its due date");
    assert.equal(r.completed, SET_SIZE - 1, "nothing on file is never counted as done");
    assert.match(r.notDue[0].detail, status === "due_soon" ? /^Due soon/ : /^Nothing on file yet/);
    assert.match(r.summary, /Not due yet: Annual dental exam/);
  }
});

test("once the due date passes with nothing on file, the item is overdue and counted", () => {
  const input = fullChart("p5b");
  input.planStack = {
    ...input.planStack,
    renewals: allHealthCurrent().map((row) => (row.kind === "dental" ? renewal("dental", "overdue", null, "2026-12-01") : row)),
  };
  const r = individualReadinessFrom(input);
  assert.deepEqual(r.missing.map((i) => [i.key, i.state]), [[healthItemKey("dental"), "overdue"]]);
  assert.equal(r.required, SET_SIZE);
  assert.deepEqual(r.notDue, []);
});

test("N/A with a reason is excluded from the count and shown with its reason", () => {
  const input = fullChart("p6");
  input.planStack = { ...input.planStack, renewals: allHealthCurrent().filter((row) => row.kind !== "flu_shot") };
  const before = individualReadinessFrom(input);
  assert.equal(before.percent! < 100, true);
  const exclusions = withReadinessExclusion([], { itemKey: healthItemKey("flu_shot"), reason: "Medical contraindication per physician" }, { userId: "u1", name: "Test manager" }, "2026-12-17T10:00:00Z");
  const after = individualReadinessFrom({ ...input, exclusions });
  assert.equal(after.required, SET_SIZE - 1, "excluded from the denominator");
  assert.equal(after.percent, 100);
  assert.equal(after.excluded.length, 1, "never silently dropped — listed as excluded");
  assert.equal(after.excluded[0].label, "Flu immunization");
  assert.equal(after.excluded[0].exclusion!.reason, "Medical contraindication per physician");
  assert.ok(after.items.some((i) => i.key === healthItemKey("flu_shot") && i.state === "excluded"));
  assert.match(after.summary, /Not applicable: Flu immunization \(Medical contraindication per physician\)/);
});

test("N/A without a reason is impossible: refused on save, ignored on read", () => {
  assert.throws(() => validateReadinessExclusion({ itemKey: "care-plan", reason: "" }), /reason/);
  assert.throws(() => validateReadinessExclusion({ itemKey: "care-plan", reason: "   " }), /reason/);
  assert.throws(() => withReadinessExclusion([], { itemKey: "care-plan", reason: "n/a" }, { userId: "u1", name: "X" }), /reason/);
  // A reasonless row smuggled into storage is dropped on read, so the item still counts.
  const stored = [{ itemKey: "care-plan", reason: "" }, { itemKey: "rights-packet" }];
  assert.deepEqual(normalizeReadinessExclusions(stored), []);
  const input = emptyChart("p7");
  const r = individualReadinessFrom({ ...input, exclusions: stored as never });
  assert.equal(r.required, SET_SIZE);
  assert.equal(r.excluded.length, 0);
  assert.ok(r.missing.some((i) => i.key === "care-plan"));
});

test("an all-N/A set reads 0%, never 100%", () => {
  const input = emptyChart("p8");
  const r0 = individualReadinessFrom(input);
  const exclusions = r0.items.reduce(
    (list, item) => withReadinessExclusion(list, { itemKey: item.key, reason: "Not served by this program" }, { userId: "u", name: "M" }),
    [] as ReturnType<typeof withReadinessExclusion>,
  );
  const r = individualReadinessFrom({ ...input, exclusions });
  assert.equal(r.required, 0);
  assert.equal(r.percent, 0);
  // Not a clean pass: no "x of y", the tone is "excluded", the summary names every reason.
  assert.equal(r.countText, "None counted");
  assert.equal(readinessTone(r).tone, "excluded");
  assert.notEqual(readinessTone(r).label, "Complete");
  assert.match(r.summary, /^No required chart items counted: all \d+ are marked not applicable\./);
  assert.equal(r.excluded.length, r.items.length);
});

test("the profile keeps reasoned N/A records and drops reasonless ones", () => {
  const person = { id: "p9", fullName: "Person Nine" } as Parameters<typeof normalizeProfile>[0];
  const profile = normalizeProfile(person, {
    readinessExclusions: [
      { itemKey: "health:vision", reason: "Blind since birth; ophthalmology follows", recordedBy: "u", recordedByName: "M", recordedAt: "x" },
      { itemKey: "health:dental", reason: "" },
    ],
  } as never);
  assert.deepEqual((profile.readinessExclusions ?? []).map((r) => r.itemKey), ["health:vision"]);
});

test("a source not in hand yields no figure (honest load), never a partial score", () => {
  const base = fullChart("p10");
  for (const patch of [{ register: null }, { rightsPackets: null }, { planStack: null }]) {
    const r = individualReadinessFrom({ ...base, ...patch });
    assert.equal(r.status, "unknown");
    assert.equal(r.percent, null);
    assert.equal(r.countText, "—");
  }
});

test("D55: training hours are never an item, never a blocker", () => {
  const r = individualReadinessFrom(emptyChart("p11"));
  for (const item of r.items) {
    assert.doesNotMatch(item.key, /train|hour/i);
    assert.doesNotMatch(item.label, /train|hour/i);
  }
});

test("unweighted: every item moves the score by the same step", () => {
  const types = REQUIRED_CONSENTS;
  const withOne = (key: string) => {
    const input = emptyChart("p12");
    if (key === "care-plan") input.planStack = { ...input.planStack, carePlan: { title: "PCSP" } };
    if (key === "consent") input.register = register(["p12"], [consent("p12", types[0].id)]);
    if (key === "rights") input.rightsPackets = [packet("p12", "2026-06-01")];
    return individualReadinessFrom(input).completed;
  };
  assert.equal(withOne("care-plan"), 1);
  assert.equal(withOne("consent"), 1);
  assert.equal(withOne("rights"), 1);
});

/* ------------------------------------------------------------------ */
/* Admission upgrade (2026-12-19)                                      */
/* ------------------------------------------------------------------ */

test("rights count once: a signed rights acknowledgement consent completes the rights item when no packet exists", () => {
  const input = fullChart("p20");
  input.rightsPackets = [];
  const r = individualReadinessFrom(input);
  const rights = r.items.filter((item) => item.group === "rights" || item.key === consentItemKey("rights"));
  assert.equal(rights.length, 1, "one rights item, never two");
  assert.equal(rights[0].key, "rights-packet");
  assert.equal(rights[0].state, "complete");
  assert.match(rights[0].detail, /Rights acknowledgement/);
  assert.equal(r.required, SET_SIZE);
});

test("every item names an owner, a due date when known, and the chart section to open", () => {
  const r = individualReadinessFrom({
    ...emptyChart("p21"),
    setup: { profile: { ...normalizeProfile({ id: "p21", agencyId: "a1", siteId: "s1", fullName: "Person p21", dateOfBirth: "1990-01-01" }), enrolledOn: "2026-12-01" }, staffTraining: [] },
  });
  for (const item of r.items) {
    assert.ok(item.owner, `${item.key} has an owner`);
    assert.ok(item.anchor.startsWith("chart-"), `${item.key} links to a chart section`);
    assert.ok(item.dueOn, `${item.key} has a due date`);
  }
  const orders = r.items.find((item) => item.key === healthItemKey("physician_orders"))!;
  assert.equal(orders.owner, "Nurse");
  assert.equal(orders.dueOn, "2026-10-01", "a health item's own due date wins");
  assert.equal(r.items.find((item) => item.key === "care-plan")!.dueOn, "2026-12-01", "otherwise due at admission");
});

test("setup essentials are counted: diagnoses, allergies, contact, physician, staff with training", () => {
  const base = normalizeProfile({ id: "p22", agencyId: "a1", siteId: "s1", fullName: "Person p22", dateOfBirth: "1990-01-01" });
  const empty = individualReadinessFrom({ ...fullChart("p22"), setup: { profile: base, staffTraining: [] } });
  assert.equal(empty.required, SET_SIZE + 5);
  assert.deepEqual(
    empty.missing.map((item) => item.key).sort(),
    ["setup:allergies", "setup:contacts", "setup:diagnosis", "setup:physician", "setup:staff"],
  );
  const filled = individualReadinessFrom({
    ...fullChart("p22"),
    setup: {
      profile: {
        ...base,
        diagnosis: "Test diagnosis",
        allergies: [],
        allergiesStamp: { createdBy: "u1", createdByName: "Test nurse", createdAt: "2026-12-01T00:00:00Z", updatedBy: "", updatedByName: "", updatedAt: "" },
        guardians: [{ name: "Test contact", relationship: "Emergency contact", phone: "555-0100", email: "", preferredContact: "Phone" }],
        providerContacts: [{ id: "x", name: "Test clinic", role: "Primary care physician", phone: "", email: "", address: "", notes: "" }],
      },
      staffTraining: [{}],
    },
  });
  assert.equal(filled.missing.length, 0);
  assert.equal(filled.percent, 100);
  assert.match(filled.items.find((item) => item.key === "setup:allergies")!.detail, /no known allergies/);
});

test("a setup source not in hand reads unknown, never a partial figure", () => {
  const r = individualReadinessFrom({ ...fullChart("p23"), setup: null });
  assert.equal(r.status, "unknown");
  assert.equal(r.percent, null);
});
