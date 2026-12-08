import { test } from "node:test";
import assert from "node:assert/strict";
import type { Requirement } from "../../domain";
import type { PlanStackView } from "../../data/planStack";
import type { HmWeeklyChecklist } from "../../data/types";
import type { EmergencyDrill } from "../../data/monthlyChecks";
import { DEFAULT_MONTHLY_DUE } from "../../data/monthlyChecks";
import type { QaSiteCheck } from "../../data/qaSiteChecks";
import { QA_ITEMS } from "../../data/qaAudit";
import { QA_DIGITAL_ITEMS } from "./qaCatalog";
import {
  buildScoreItems,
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
    qaChecks: { state: "ready", value: [] },
    trips: { state: "ready", value: [{ siteId: "s1", date: "2026-11-15" }] },
    ...over,
  };
}

const byId = (items: ScoreItem[], id: string) => items.filter((i) => i.id === id);

test("QA digital catalog covers every QA checklist item exactly once", () => {
  assert.deepEqual(
    QA_DIGITAL_ITEMS.map((i) => i.itemId).sort(),
    QA_ITEMS.map((i) => i.id).sort(),
  );
  for (const item of QA_DIGITAL_ITEMS) {
    if (item.mode === "auto") assert.ok(item.auto, `${item.itemId} needs an auto rule`);
    if (item.feeds === "dmh") assert.ok(item.cite, `${item.itemId} feeds DMH so it needs a cite`);
  }
});

test("each item lands in exactly the right score", () => {
  const items = buildScoreItems(baseInputs());
  const kindOf = (id: string) => byId(items, id).map((i) => i.kind);
  // Register + consents + annual health items → DMH only.
  assert.deepEqual(kindOf("req:r1"), ["dmh"]);
  assert.deepEqual(kindOf("req:consent:p1:media"), ["dmh"]);
  assert.deepEqual(kindOf("renewal:p3-annual_physical"), ["dmh"]);
  // Weekly checklists, site review, agency drill schedule → Agency only.
  assert.deepEqual(kindOf("checklist:c1"), ["agency"]);
  assert.deepEqual(kindOf("site-review:s2"), ["agency"]);
  assert.deepEqual(kindOf("agency-drills:s1:2026-10"), ["agency"]);
  // DMH drill minimums → DMH only.
  assert.deepEqual(kindOf("dmh-drill:s1:2026-Q4:fire"), ["dmh"]);
  // A walk-through CHECK line: one QA view + one view in the score it feeds.
  assert.deepEqual(kindOf("qa:s1:safety.flashlight"), ["qa"]);
  assert.deepEqual(kindOf("qa-agency:s1:safety.flashlight"), ["agency"]);
  assert.deepEqual(kindOf("qa-dmh:s1:safety.first-aid-kit"), ["dmh"]);
  assert.equal(byId(items, "qa-agency:s1:safety.first-aid-kit").length, 0);
  // An AUTO QA line is QA only — its source record already counts in DMH.
  assert.deepEqual(kindOf("qa:s1:record.annual-physical::p1"), ["qa"]);
  assert.equal(items.filter((i) => i.id.startsWith("qa-dmh:") && i.id.includes("record.annual-physical")).length, 0);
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
});

test("scores use one pool each: met ÷ every item, basis in plain words", () => {
  const inputs = baseInputs();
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
  const inputs = baseInputs();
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
});

test("scoping: items exist only for the sites passed in", () => {
  const inputs = baseInputs({ sites: [SITES[1]] });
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
  // Excluded sources (not in the viewer's access) do not block the score.
  const excluded = baseInputs({ checklists: { state: "excluded" } });
  assert.equal(scoreLoad("agency", excluded), "ready");
});

test("QA AUTO lines flip with the underlying records", () => {
  const before = buildScoreItems(baseInputs());
  const state = (items: ScoreItem[], id: string) => byId(items, id)[0]?.state;
  assert.equal(state(before, "qa:s2:record.annual-physical::p3"), "missing");
  assert.equal(state(before, "qa:s1:record.profile-current::p2"), "missing");
  assert.equal(state(before, "qa:s1:record.guardian-consents::p1"), "missing");
  assert.equal(state(before, "qa:s1:record.rights-signed::p1"), "met");
  assert.equal(state(before, "qa:s1:record.isp-ack-all-staff::p2"), "missing");
  assert.equal(state(before, "qa:s1:vehicle.mileage-log"), "met");
  assert.equal(state(before, "qa:s2:vehicle.mileage-log"), "missing");

  const fixed = baseInputs();
  fixed.planStacks = [
    fixed.planStacks[0],
    stack("p3", "Person C", { annual_physical: "current", dental: "current", vision: "current", flu_shot: "current", physician_orders: "current" }),
  ];
  fixed.individuals = PEOPLE.map((p) => (p.id === "p2" ? { ...p, photoUrl: "data:z" } : p));
  fixed.requirements = fixed.requirements.map((r) => (r.id === "r2" ? { ...r, status: "Compliant" } : r));
  fixed.consent = { kind: "ready", items: (baseInputs().consent as { items: Requirement[] }).items.map((r) => ({ ...r, status: "Compliant" as const })) };
  const after = buildScoreItems(fixed);
  assert.equal(state(after, "qa:s2:record.annual-physical::p3"), "met");
  assert.equal(state(after, "qa:s1:record.profile-current::p2"), "met");
  assert.equal(state(after, "qa:s1:record.guardian-consents::p1"), "met");
  assert.equal(state(after, "qa:s1:record.isp-ack-all-staff::p2"), "met");
  const qaBefore = scoreRollup("qa", before, "ready");
  const qaAfter = scoreRollup("qa", after, "ready");
  assert.ok((qaAfter.score ?? 0) > (qaBefore.score ?? 0));
});

function completedCheck(siteId: string, period: string, answers: Record<string, ["yes" | "no" | "na", string?]>, hasVehicle = true): QaSiteCheck {
  return {
    id: `chk-${siteId}-${period}`, agencyId: "a", siteId, period, status: "completed", hasVehicle,
    responses: Object.entries(answers).map(([itemId, [answer, value]]) => ({ itemId, individualId: null, answer, value: value ?? null, note: "" })),
    startedBy: "u", startedByName: "Reviewer", completedBy: "u", completedByName: "Reviewer",
    completedAt: `${period}-05T15:00:00Z`, createdAt: "", updatedAt: "",
  };
}

test("a completed QA walk-through changes the QA score and the score each line feeds", () => {
  const noCheck = baseInputs();
  const before = buildScoreItems(noCheck);
  assert.equal(byId(before, "qa:s1:safety.flashlight")[0].state, "missing");
  assert.match(byId(before, "qa:s1:safety.flashlight")[0].detail, /Not checked/);

  const withCheck = baseInputs({
    qaChecks: { state: "ready", value: [completedCheck("s1", "2026-12", {
      "safety.flashlight": ["yes"],
      "safety.water-temp-log": ["yes", "124"],
      "safety.first-aid-kit": ["yes", "2027-06-01"],
      "home.clean-odor-free": ["na"],
    }, false)] },
  });
  const after = buildScoreItems(withCheck);
  const st = (id: string) => byId(after, id)[0]?.state;
  assert.equal(st("qa:s1:safety.flashlight"), "met");
  assert.equal(st("qa-agency:s1:safety.flashlight"), "met");
  // A reading over the 120 °F limit fails the line even when answered yes.
  assert.equal(st("qa:s1:safety.water-temp-log"), "missing");
  assert.equal(st("qa-dmh:s1:safety.water-temp-log"), "missing");
  assert.equal(st("qa:s1:safety.first-aid-kit"), "met");
  // N/A lines leave every pool; no vehicle → vehicle lines (and mileage) are N/A.
  assert.equal(byId(after, "qa:s1:home.clean-odor-free").length, 0);
  assert.equal(byId(after, "qa:s1:vehicle.clean").length, 0);
  assert.equal(byId(after, "qa:s1:vehicle.mileage-log").length, 0);
  // The cadence item: this month's walk-through done → met.
  assert.equal(st("qa-cadence:s1:2026-12"), "met");

  const qaBefore = scoreRollup("qa", before, "ready", { siteIds: ["s1"] });
  const qaAfter = scoreRollup("qa", after, "ready", { siteIds: ["s1"] });
  assert.notEqual(qaAfter.score, qaBefore.score);
  assert.ok(qaAfter.met > qaBefore.met);
  // House Two is untouched by House One's walk-through.
  assert.deepEqual(
    scoreRollup("qa", after, "ready", { siteIds: ["s2"] }).total,
    scoreRollup("qa", before, "ready", { siteIds: ["s2"] }).total,
  );
});

test("a walk-through older than last month no longer counts", () => {
  const stale = baseInputs({
    qaChecks: { state: "ready", value: [completedCheck("s1", "2026-10", { "safety.flashlight": ["yes"] })] },
  });
  const items = buildScoreItems(stale);
  assert.equal(byId(items, "qa:s1:safety.flashlight")[0].state, "missing");
  assert.equal(byId(items, "qa-cadence:s1:2026-11")[0].state, "missing");
});
