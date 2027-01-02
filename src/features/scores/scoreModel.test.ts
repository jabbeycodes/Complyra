import { test } from "node:test";
import assert from "node:assert/strict";
import type { Requirement } from "../../domain";
import type { PlanStackView } from "../../data/planStack";
import type { HmWeeklyChecklist } from "../../data/types";
import type { EmergencyDrill } from "../../data/monthlyChecks";
import { DEFAULT_MONTHLY_DUE } from "../../data/monthlyChecks";
import { QA_ITEMS, buildQaAuditItems, scoreQaAudit, raiseQaDisputeState, resolveQaDisputeState, scoreQaItemState, type QaAuditItemState } from "../../data/qaAudit";
import type { ConsentRegister } from "../../data/consents";
import { consentRequirementItems } from "../overview/consentCompliance";
import { QA_DIGITAL_ITEMS } from "./qaCatalog";
import {
  buildScoreItems,
  buildScoreSet,
  scoreOf,
  type QaSiteAudit,
  scoreBySite,
  scoreLoad,
  scoreRollup,
  type ScoreInputs,
  type ScoreItem,
  type ScoreKind,
} from "./scoreModel";

const TODAY = "2026-12-07";
const NOW = new Date("2026-12-07T18:00:00Z");
const SITES = [
  { id: "s1", name: "House One" },
  { id: "s2", name: "House Two" },
];
const PEOPLE = [
  { id: "p1", name: "Person A", siteId: "s1", photoUrl: "data:x", enrolledOn: "2024-01-01" },
  { id: "p2", name: "Person B", siteId: "s1", photoUrl: null, enrolledOn: "2026-11-20" },
  { id: "p3", name: "Person C", siteId: "s2", photoUrl: "data:y", enrolledOn: "2023-05-01" },
];

function req(id: string, site: string, person: string, category: Requirement["category"], status: Requirement["status"]): Requirement {
  return {
    // Real rows carry the ID (localApi and hostedApi both map it).
    individualId: PEOPLE.find((p) => p.name === person)?.id ?? null,
    id, title: `${category} item`, person, site, category, owner: "", role: "", due: "2026-11-01",
    status, source: "ISP", page: 1, frequency: "Annual", evidence: "",
  };
}

function stack(individualId: string, name: string, statuses: Record<string, "current" | "due_soon" | "overdue">): PlanStackView {
  return {
    individualId,
    individualName: name,
    renewals: Object.entries(statuses).map(([kind, status]) => ({
      id: `${individualId}-${kind}`, agencyId: "a", individualId, kind, title: kind, intervalMonths: 12,
      lastUploadedOn: status === "overdue" ? null : "2026-01-01", nextDueOn: status === "due_soon" ? "2026-12-20" : status === "overdue" ? "2026-10-01" : "2027-06-01",
      lastDocumentTitle: null, lastEvidenceKind: null, fileId: null, status, files: [],
    })),
  } as unknown as PlanStackView;
}

function drill(siteId: string, monthKey: string, drillType: EmergencyDrill["drillType"], date: string | null): EmergencyDrill {
  return {
    id: `${siteId}-${monthKey}-${drillType}`, agencyId: "a", siteId, monthKey, drillType, date,
    time: date ? "10:00" : null, evacTime: null, leaderName: date ? "Lead" : null, participants: date ? "All" : "", awakeOrSleep: "",
  };
}

function checklist(id: string, siteId: string, weekOf: string, status: HmWeeklyChecklist["status"]): HmWeeklyChecklist {
  return {
    id, agencyId: "a", siteId, weekOf, dueAt: `${weekOf}T23:00:00Z`, assignedToUserId: "u", assignedByUserId: null,
    status, submittedAt: null, items: [], serviceLogs: [], attestation: null, createdAt: "", updatedAt: "",
  };
}

function baseInputs(over: Partial<ScoreInputs> = {}): ScoreInputs {
  return {
    today: TODAY,
    now: NOW,
    sites: SITES,
    individuals: PEOPLE,
    requirements: [
      req("r1", "House One", "Person A", "PCSP acknowledgments", "Compliant"),
      req("r2", "House One", "Person B", "PCSP acknowledgments", "Overdue"),
      req("r3", "House Two", "Person C", "Nursing delegations", "Compliant"),
      req("r4", "House Two", "Person C", "Required forms", "Pending review"),
    ],
    consent: { kind: "ready", items: [
      { ...req("consent:p1:rights", "House One", "Person A", "Consents", "Compliant"), title: "Rights acknowledgement" },
      { ...req("consent:p1:media", "House One", "Person A", "Consents", "Expired"), title: "Photo/media release" },
    ] },
    planStacks: [
      stack("p1", "Person A", { annual_physical: "current", dental: "due_soon", vision: "current", flu_shot: "current", physician_orders: "current" }),
      stack("p3", "Person C", { annual_physical: "overdue", dental: "current", vision: "current", flu_shot: "current", physician_orders: "current" }),
    ],
    monthly: {
      equipment: [],
      equipmentLogs: [],
      drills: [
        drill("s1", "2026-10", "fire", "2026-10-03"),
        drill("s1", "2026-10", "tornado", "2026-10-04"),
        drill("s1", "2026-11", "fire", null),
      ],
      safetyReports: [],
    },
    monthlyDue: DEFAULT_MONTHLY_DUE,
    siteReviewInPlace: new Map([["s1", true], ["s2", false]]),
    checklists: { state: "ready", value: [
      checklist("c1", "s1", "2026-11-23", "submitted"),
      checklist("c2", "s1", "2026-11-30", "overdue"),
      checklist("c3", "s2", "2026-12-07", "open"),
    ] },
    qaAudits: { state: "ready", value: [] },
    ...over,
  };
}

const byId = (items: ScoreItem[], id: string) => items.filter((i) => i.id === id);

/** A finalized audit for a site, with the given answers (unlisted items stay unanswered). */
function finalized(
  siteId: string,
  year: number,
  quarter: 1 | 2 | 3 | 4,
  answers: Record<string, "yes" | "no" | "na" | "skipped">,
): QaSiteAudit {
  const people = PEOPLE.filter((p) => p.siteId === siteId).map((p) => ({ id: p.id, fullName: p.name }));
  let items: QaAuditItemState[] = buildQaAuditItems(people);
  items = items.map((item) => (answers[item.key] ? scoreQaItemState(item, answers[item.key], "", "aud", "Auditor") : item));
  return {
    audit: { id: `aud-${siteId}-${year}-${quarter}`, siteId, year, quarter, status: "finalized", signedAt: "2026-11-30T12:00:00Z", updatedAt: "" },
    items,
  };
}

test("QA catalog covers every QA checklist item exactly once, with a reason to be where it is", () => {
  assert.deepEqual(
    QA_DIGITAL_ITEMS.map((i) => i.itemId).sort(),
    QA_ITEMS.map((i) => i.id).sort(),
  );
  for (const item of QA_DIGITAL_ITEMS) {
    if (item.mode === "record") assert.ok(item.coveredBy, `${item.itemId} must name the record item that covers it`);
    if (item.feeds === "dmh") assert.ok(item.cite, `${item.itemId} feeds DMH so it needs a cite`);
  }
});

test("each item lands in exactly the right score", () => {
  const inputs = baseInputs({
    qaAudits: { state: "ready", value: [finalized("s1", 2026, 4, {
      "safety.flashlight": "yes",
      "safety.first-aid-kit": "no",
      "record.annual-physical::p1": "yes",
    })] },
  });
  const items = buildScoreItems(inputs);
  const kindOf = (id: string) => byId(items, id).map((i) => i.kind);
  // Register + consents + annual health items → DMH only.
  assert.deepEqual(kindOf("req:r1"), ["dmh"]);
  assert.deepEqual(kindOf("req:consent:p1:media"), ["dmh"]);
  assert.deepEqual(kindOf("renewal:p3-annual_physical"), ["dmh"]);
  // Weekly checklists, site review, agency drill schedule, QA cadence → Agency only.
  assert.deepEqual(kindOf("checklist:c1"), ["agency"]);
  assert.deepEqual(kindOf("site-review:s2"), ["agency"]);
  assert.deepEqual(kindOf("agency-drills:s1:2026-10"), ["agency"]);
  assert.deepEqual(kindOf("qa-cadence:s1"), ["agency"]);
  // DMH drill minimums → DMH only.
  assert.deepEqual(kindOf("dmh-drill:s1:2026-Q4:fire"), ["dmh"]);
  // An audit-only QA item: one QA view + one view in the score it feeds.
  assert.deepEqual(kindOf("qa:s1:safety.flashlight"), ["qa"]);
  assert.deepEqual(kindOf("qa-agency:s1:safety.flashlight"), ["agency"]);
  assert.deepEqual(kindOf("qa:s1:safety.first-aid-kit"), ["qa"]);
  assert.deepEqual(kindOf("qa-dmh:s1:safety.first-aid-kit"), ["dmh"]);
  assert.equal(byId(items, "qa-agency:s1:safety.first-aid-kit").length, 0);
  // A record-covered QA item is QA only — its record item already counts in DMH.
  assert.deepEqual(kindOf("qa:s1:record.annual-physical::p1"), ["qa"]);
  assert.equal(items.filter((i) => i.id.startsWith("qa-dmh:") && i.id.includes("record.annual-physical")).length, 0);
  // Unanswered audit items are in no pool.
  assert.equal(byId(items, "qa:s1:safety.cpr-shields").length, 0);
});

test("item states follow the records", () => {
  const items = buildScoreItems(baseInputs());
  const state = (id: string) => byId(items, id)[0]?.state;
  assert.equal(state("req:r1"), "met");
  assert.equal(state("req:r2"), "missing");
  assert.equal(state("req:r4"), "open"); // awaiting review counts as not yet met (T44)
  assert.equal(state("renewal:p1-dental"), "expiring");
  assert.equal(state("renewal:p3-annual_physical"), "missing");
  assert.equal(state("checklist:c1"), "met");
  assert.equal(state("checklist:c2"), "missing");
  assert.equal(byId(items, "checklist:c3").length, 0, "an open checklist before its deadline is not due yet");
  assert.equal(state("dmh-drill:s1:2026-Q4:fire"), "met");
  assert.equal(state("dmh-drill:s1:2026-Q4:disaster"), "met");
  assert.equal(state("agency-drills:s1:2026-11"), "missing");
  // Person B moved in 2026-11-20 and no drill was done by 2026-11-27.
  assert.equal(state("dmh-drill:s1:move-in:p2"), "missing");
  // No finalized QA audit → the quarterly QA cadence item is missing.
  assert.equal(state("qa-cadence:s1"), "missing");
});

test("two-score computation from fixtures: exact Agency and DMH figures for one house", () => {
  const inputs = baseInputs({
    qaAudits: { state: "ready", value: [finalized("s1", 2026, 4, {
      "safety.flashlight": "yes",      // agency, met
      "finance.receipts": "no",        // agency, missing
      "safety.first-aid-kit": "no",    // dmh, missing
      "home.clean-odor-free": "yes",   // dmh, met
      "home.personalized-decor": "na", // out of every pool
    })] },
  });
  const set = buildScoreSet(inputs);
  const agency = scoreOf(set, "agency", { siteIds: ["s1"] });
  // c1 met, c2 missing, drill schedule October missing (its medical drill
  // was not done) and November missing, site review met, QA cadence met
  // (2026 Q4), flashlight met, receipts missing → 4 of 8.
  assert.equal(agency.total, 8);
  assert.equal(agency.met, 4);
  assert.equal(agency.score, 50);
  assert.equal(agency.basis, "4 of 8 agency items in place (50%). 4 missing or overdue.");
  const dmh = scoreOf(set, "dmh", { siteIds: ["s1"] });
  const fromQa = dmh.items.filter((i) => i.source === "qa-audit");
  assert.deepEqual(fromQa.map((i) => [i.title, i.state]).sort(), [
    ["First-aid kit is stocked and in date", "missing"],
    ["Home is clean and free of odors", "met"],
  ]);
  assert.equal(dmh.met + dmh.expiring + dmh.open + dmh.missing, dmh.total);
});

test("scores use one pool each: met ÷ every item, basis in plain words", () => {
  const inputs = baseInputs({ qaAudits: { state: "ready", value: [finalized("s1", 2026, 4, { "safety.flashlight": "yes", "finance.receipts": "no" })] } });
  const items = buildScoreItems(inputs);
  for (const kind of ["agency", "dmh", "qa"] as ScoreKind[]) {
    const pool = scoreRollup(kind, items, scoreLoad(kind, inputs));
    assert.equal(pool.final, true);
    assert.equal(pool.met + pool.expiring + pool.open + pool.missing, pool.total);
    assert.equal(pool.score, Math.round(((pool.met + pool.expiring) / pool.total) * 100));
    assert.match(pool.basis, new RegExp(`^${pool.met + pool.expiring} of ${pool.total} `));
    assert.equal(pool.attention.length, pool.total - pool.met);
    assert.ok(pool.attention.every((i) => i.state !== "met"));
  }
});

test("register-and-consent items score exactly like the T43 house pool", () => {
  const items = buildScoreItems(baseInputs()).filter((i) => i.source === "requirements" || i.source === "consents");
  const houseOne = items.filter((i) => i.siteId === "s1");
  // r1 met, r2 missing, rights met, media expired → 2 of 4 (metrics(): done ÷ all).
  assert.equal(houseOne.filter((i) => i.state === "met").length, 2);
  assert.equal(houseOne.length, 4);
});

test("filter-down returns the same totals as the unfiltered roll-up", () => {
  const inputs = baseInputs({ qaAudits: { state: "ready", value: [
    finalized("s1", 2026, 4, { "safety.flashlight": "yes", "record.lease::p2": "no", "record.lease::p1": "yes" }),
    finalized("s2", 2026, 3, { "safety.flashlight": "no" }),
  ] } });
  const items = buildScoreItems(inputs);
  for (const kind of ["agency", "dmh", "qa"] as ScoreKind[]) {
    const load = scoreLoad(kind, inputs);
    const all = scoreRollup(kind, items, load);
    const houses = scoreBySite(kind, items, load, SITES);
    for (const field of ["total", "met", "expiring", "open", "missing"] as const) {
      assert.equal(houses.reduce((n, h) => n + h.pool[field], 0), all[field], `${kind} ${field}`);
    }
    assert.equal(houses.reduce((n, h) => n + h.pool.attention.length, 0), all.attention.length);
    // One house narrowed to one Individual is a subset of that house.
    const one = scoreRollup(kind, items, load, { siteIds: ["s1"] });
    const person = scoreRollup(kind, items, load, { siteIds: ["s1"], individualId: "p2" });
    assert.ok(person.total <= one.total);
    assert.ok(person.items.every((i) => i.individualId === "p2" && i.siteId === "s1"));
  }
  // The per-Individual lease answer is reachable at the Individual level.
  const p2 = scoreRollup("dmh", items, "ready", { siteIds: ["s1"], individualId: "p2" });
  assert.ok(p2.attention.some((i) => i.title.startsWith("Signed lease")));
});

test("scoping: items exist only for the sites passed in", () => {
  const inputs = baseInputs({ sites: [SITES[1]], qaAudits: { state: "ready", value: [finalized("s1", 2026, 4, { "safety.flashlight": "no" })] } });
  const items = buildScoreItems(inputs);
  assert.ok(items.length > 0);
  assert.ok(items.every((i) => i.siteId === "s2"), "a House-Two-only viewer never sees House One items");
  assert.ok(!items.some((i) => i.individualName === "Person A" || i.individualName === "Person B"));
});

test("honest load: no figure while an input is loading or failed", () => {
  const inputs = baseInputs({ checklists: { state: "loading" }, consent: { kind: "unknown", reason: "error" } });
  const items = buildScoreItems(inputs);
  const agency = scoreRollup("agency", items, scoreLoad("agency", inputs));
  assert.equal(agency.final, false);
  assert.equal(agency.score, null);
  assert.equal(agency.total, 0);
  assert.equal(agency.scoreText, "Loading…");
  assert.equal(agency.attention.length, 0);
  const dmh = scoreRollup("dmh", items, scoreLoad("dmh", inputs));
  assert.equal(dmh.scoreText, "Unavailable");
  assert.equal(dmh.total, 0);
  const qaLoading = baseInputs({ qaAudits: { state: "loading" } });
  for (const kind of ["agency", "dmh", "qa"] as ScoreKind[]) assert.equal(scoreLoad(kind, qaLoading), "loading");
  // Excluded sources (not in the viewer's access) do not block the score; the basis says so.
  const excluded = baseInputs({ checklists: { state: "excluded" }, qaAudits: { state: "excluded" } });
  assert.equal(scoreLoad("agency", excluded), "ready");
  const pool = scoreOf(buildScoreSet(excluded), "agency");
  assert.match(pool.basis, /Weekly checklists are not in your access/);
  assert.match(pool.basis, /QA audit items are not in your access/);
});

test("QA score equals the finalized audit's own score and feeds the site picture", () => {
  const entry = finalized("s1", 2026, 4, {
    "safety.flashlight": "yes",
    "safety.first-aid-kit": "no",
    "home.clean-odor-free": "yes",
    "record.annual-physical::p1": "yes",
    "home.personalized-decor": "na",
    "finance.receipts": "skipped",
  });
  const set = buildScoreSet(baseInputs({ qaAudits: { state: "ready", value: [entry] } }));
  const qa = scoreOf(set, "qa", { siteIds: ["s1"] });
  const audit = scoreQaAudit(entry.items as QaAuditItemState[]);
  assert.equal(qa.total, audit.pass + audit.fail);
  assert.equal(qa.met, audit.pass);
  assert.equal(qa.score, audit.pct);
  assert.equal(qa.score, 75);
  assert.equal(qa.basis, "3 of 4 QA items in place (75%). 1 marked not available.");
  // House Two has no finalized audit: no QA figure, plain basis.
  const qa2 = scoreOf(set, "qa", { siteIds: ["s2"] });
  assert.equal(qa2.score, null);
  assert.equal(qa2.basis, "No finalized QA audit in this scope yet.");
  // The QA answers move the DMH and Agency pictures of the house.
  const without = buildScoreSet(baseInputs());
  assert.ok(scoreOf(set, "dmh", { siteIds: ["s1"] }).total > scoreOf(without, "dmh", { siteIds: ["s1"] }).total);
  assert.ok(scoreOf(set, "agency", { siteIds: ["s1"] }).met > scoreOf(without, "agency", { siteIds: ["s1"] }).met);
});

test("a dispute approved after finalizing flips the item and every score it counts in", () => {
  const entry = finalized("s1", 2026, 4, { "safety.first-aid-kit": "no", "safety.flashlight": "yes" });
  const key = "safety.first-aid-kit";
  const before = buildScoreSet(baseInputs({ qaAudits: { state: "ready", value: [entry] } }));
  const disputed = entry.items.map((i) =>
    i.key === key
      ? raiseQaDisputeState(i as QaAuditItemState, "Kit restocked the same day", [
          { id: "f1", name: "receipt.pdf", dataUrl: "data:application/pdf;base64,AAAA", capturedAt: "", capturedBy: "hm" },
        ], "hm", "House manager")
      : i,
  );
  const during = buildScoreSet(baseInputs({ qaAudits: { state: "ready", value: [{ ...entry, items: disputed }] } }));
  const item = during.items.find((i) => i.id === `qa:s1:${key}`)!;
  assert.equal(item.state, "missing", "the auditor's score stands while the challenge is open");
  assert.match(item.detail, /challenged/);
  const resolved = disputed.map((i) =>
    i.key === key ? resolveQaDisputeState(i as QaAuditItemState, true, "Receipt shows restock", "aud", "Auditor") : i,
  );
  const after = buildScoreSet(baseInputs({ qaAudits: { state: "ready", value: [{ ...entry, items: resolved }] } }));
  assert.equal(after.items.find((i) => i.id === `qa:s1:${key}`)!.state, "met");
  assert.equal(after.items.find((i) => i.id === `qa-dmh:s1:${key}`)!.state, "met");
  assert.ok(scoreOf(after, "qa", { siteIds: ["s1"] }).score! > scoreOf(before, "qa", { siteIds: ["s1"] }).score!);
  assert.ok(scoreOf(after, "dmh", { siteIds: ["s1"] }).met > scoreOf(before, "dmh", { siteIds: ["s1"] }).met);
});

test("an audit older than last quarter leaves the cadence item missing but its answers still count", () => {
  const set = buildScoreSet(baseInputs({ qaAudits: { state: "ready", value: [finalized("s1", 2026, 2, { "safety.flashlight": "yes" })] } }));
  const cadence = set.items.find((i) => i.id === "qa-cadence:s1")!;
  assert.equal(cadence.state, "missing");
  assert.match(cadence.detail, /2026 Q2 — a newer one is due/);
  assert.equal(set.items.find((i) => i.id === "qa:s1:safety.flashlight")!.state, "met");
});

/* Two Individuals with one name in one house: the ID says whose item it is. */

const TWINS = [
  { id: "t1", name: "Same Name", siteId: "s1", photoUrl: null, enrolledOn: null },
  { id: "t2", name: "Same Name", siteId: "s1", photoUrl: null, enrolledOn: null },
];

/** t1: one register item (in place), both consents missing. t2: three register items (none in place), one consent on file. */
function twinInputs(people = TWINS): ScoreInputs {
  const own = (individualId: string, id: string, status: Requirement["status"]) =>
    ({ ...req(id, "House One", "Same Name", "Required forms", status), individualId });
  const register = {
    types: [
      { id: "service", label: "Service consent", required: true, medication: false },
      { id: "media", label: "Photo/media release", required: true, medication: false },
    ],
    individuals: TWINS.map((p) => ({ id: p.id, agencyId: "a", siteId: p.siteId, fullName: p.name })),
    records: [{
      id: "c1", individualId: "t2", typeId: "service", decision: "yes", givenOn: "2026-01-02",
      effectiveOn: "2026-01-02", reviewOn: "2027-01-02", createdAt: "2026-01-02T00:00:00Z", activatedAt: "2026-01-02T00:00:00Z",
    }],
    revocations: [],
  } as unknown as ConsentRegister;
  return baseInputs({
    individuals: people,
    requirements: [
      own("t1", "a1", "Compliant"),
      own("t2", "b1", "Overdue"),
      own("t2", "b2", "Overdue"),
      own("t2", "b3", "Pending review"),
    ],
    consent: { kind: "ready", items: consentRequirementItems(register, new Map(SITES.map((s) => [s.id, s.name])), TODAY) },
    planStacks: [],
  });
}

test("same name, same house: each Individual's score counts only their own requirements and consents", () => {
  for (const people of [TWINS, [...TWINS].reverse()]) {
    const set = buildScoreSet(twinInputs(people));
    const own = (individualId: string) => scoreOf(set, "dmh", { siteIds: ["s1"], individualId });
    assert.deepEqual(own("t1").items.map((i) => i.id).sort(), ["req:a1", "req:consent:t1:media", "req:consent:t1:service"]);
    assert.deepEqual(own("t2").items.map((i) => i.id).sort(), ["req:b1", "req:b2", "req:b3", "req:consent:t2:media", "req:consent:t2:service"]);
    assert.equal(own("t1").score, 33, "1 of 3");
    assert.equal(own("t2").score, 20, "1 of 5");
    assert.ok(own("t2").items.every((i) => i.individualName === "Same Name"), "the name is still what is shown");
  }
});

test("an item with no ID counts for its house and is never given to someone who shares its name", () => {
  const inputs = twinInputs();
  inputs.requirements = [
    { ...inputs.requirements[0], id: "no-id", individualId: null },
    { ...inputs.requirements[0], id: "site-wide", person: "Site-wide", individualId: null },
  ];
  const items = buildScoreItems(inputs);
  for (const id of ["req:no-id", "req:site-wide"]) assert.equal(byId(items, id)[0].individualId, null, id);
  assert.equal(byId(items, "req:no-id")[0].individualName, "Same Name");
  const house = scoreRollup("dmh", items, "ready", { siteIds: ["s1"] });
  assert.ok(house.items.some((i) => i.id === "req:no-id") && house.items.some((i) => i.id === "req:site-wide"));
});
