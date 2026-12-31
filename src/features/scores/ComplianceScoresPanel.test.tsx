/**
 * The Dashboard page's compliance scores (QA PR 3, fix-lane decision
 * 2026-12-08): ONE score section on the Dashboard page, fed by the one
 * score model, driven by the Dashboard's own filters.
 *
 *  - the Agency / DMH / QA cards show exactly what scoreModel computes;
 *  - the former House compliance donuts are gone from the page (no second
 *    score presentation);
 *  - filter-down: the houses add up to the combined figure, and drilling
 *    writes to the Dashboard's filters (lists narrow with it);
 *  - scoping: a viewer sees only their caseload's houses and people;
 *  - loading: no figure of any kind until every input is in.
 */
import { describe, it, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { Requirement } from "../../domain";
import { todayIso } from "../../data/chart";
import { sitesVisibleTo } from "../../data/dashboard";
import { buildQaAuditItems, scoreQaItemState, type QaAuditItemState } from "../../data/qaAudit";
import { isSiteReviewInPlace, normalizeSiteFacts } from "../../data/siteReview";
import { apiWith, click, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";
import { individualForQuery, scoresFilter } from "./ComplianceScoresPanel";
import { canSeeQaScores } from "./useScoreSet";
import { buildScoreSet, scoreOf, type ScoreKind } from "./scoreModel";

/**
 * The clocks these scores are checked on. The dashboard scores the agency's
 * (Central) day, and a monthly item starts to count the day after its due day
 * (the 28th below). From 6 PM CST the UTC date is already the next day, so
 * on the evening of the 28th a UTC "today" counted three items the page
 * rightly did not.
 */
const MORNING = "2026-12-28T16:00:00.000Z"; // Dec 28, 10:00 AM CST
const DUE_DAY_EVENING = "2026-12-29T01:30:00.000Z"; // Dec 28, 7:30 PM CST
const DAY_AFTER_DUE = "2026-12-29T16:00:00.000Z"; // Dec 29, 10:00 AM CST
const YEAR_END_EVENING = "2027-01-01T02:00:00.000Z"; // Dec 31, 8:00 PM CST

/** Only Date is pinned: the timers `settle` waits on stay real. */
function clockAt(iso: string): void {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });
}

const addDays = (n: number) => {
  const d = new Date(`${todayIso()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const SHIFTS = { dayShiftStart: "07:00", eveningShiftStart: "15:00", overnightShiftStart: "23:00" };
const SITES = ["A", "B", "C"].map((x) => ({
  id: `site-${x.toLowerCase()}`,
  name: `Home ${x}`,
  address: "1 Main",
  program: "Residential",
  manager: "",
  color: "sage",
  ...SHIFTS,
}));

const INDIVIDUALS = [
  { id: "ind-a1", name: "Individual one", site: "Home A", siteId: "site-a", color: "sage" },
  { id: "ind-a2", name: "Individual two", site: "Home A", siteId: "site-a", color: "sage" },
  { id: "ind-b1", name: "Individual three", site: "Home B", siteId: "site-b", color: "sage" },
  { id: "ind-c1", name: "Individual four", site: "Home C", siteId: "site-c", color: "sage" },
];

function req(id: string, person: string, site: string, category: string, status: Requirement["status"], due: string): Requirement {
  return {
    id, title: `${category} ${id}`, person, individualId: INDIVIDUALS.find((p) => p.name === person)?.id ?? null, site, category, owner: "Staff member",
    role: "dsp", due, status, source: "Register", page: 1, frequency: "Annual", evidence: "",
  } as Requirement;
}

const requirements = () => [
  req("ra1", "Individual one", "Home A", "PCSP acknowledgments", "Overdue", addDays(-5)),
  req("ra2", "Individual one", "Home A", "Nursing delegations", "Compliant", addDays(-30)),
  req("ra3", "Individual two", "Home A", "Required forms", "Compliant", addDays(-10)),
  req("rb1", "Individual three", "Home B", "PCSP acknowledgments", "Compliant", addDays(-20)),
  req("rb2", "Individual three", "Home B", "Required forms", "Overdue", addDays(-2)),
  req("rc1", "Individual four", "Home C", "Required forms", "Overdue", addDays(-1)),
];

const STAFF = [
  { id: "hm-a", name: "Manager A", siteId: "site-a", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: "viewer-program_manager" },
  { id: "hm-b", name: "Manager B", siteId: "site-b", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: "viewer-program_manager" },
  { id: "hm-c", name: "Manager C", siteId: "site-c", roleKey: "house_manager", expiresOn: null, hiredOn: null, supervisorId: null },
];

/** A finalized QA audit for Home A: two items available, one not. */
function qaAuditA() {
  const people = INDIVIDUALS.filter((p) => p.siteId === "site-a").map((p) => ({ id: p.id, fullName: p.name }));
  const answers: Record<string, "yes" | "no"> = {
    "safety.flashlight": "yes",
    "safety.first-aid-kit": "no",
    "home.clean-odor-free": "yes",
  };
  const items: QaAuditItemState[] = buildQaAuditItems(people).map((item) =>
    answers[item.key] ? scoreQaItemState(item, answers[item.key], "", "aud", "Auditor") : item,
  );
  const audit = {
    id: "aud-a", agencyId: "agency-scores", siteId: "site-a", year: 2026, quarter: 4 as const, status: "finalized" as const,
    auditorId: "aud", auditorName: "Auditor", auditorSignatureName: "Auditor", auditorSignatureMark: null,
    signedAt: `${todayIso()}T12:00:00Z`, score: null, createdAt: "", updatedAt: "",
  };
  return { audit, items };
}

function session(roleKey: string, siteId: string | null): SessionUser {
  return {
    userId: `viewer-${roleKey}`,
    fullName: "Signed-in viewer",
    role: roleKey,
    roleKey,
    agencyId: "agency-scores",
    siteId,
    permissions: { "individuals.view": true },
  } as unknown as SessionUser;
}

function workspace(viewer: SessionUser): WorkspaceView {
  return {
    sites: SITES,
    assignmentSiteIds: [],
    individuals: INDIVIDUALS,
    staff: [
      ...STAFF,
      { id: viewer.userId, name: "Signed-in viewer", siteId: viewer.siteId, roleKey: viewer.roleKey, expiresOn: null, hiredOn: null },
    ],
    roles: [],
    requirements: requirements(),
    plans: [],
    activity: [],
    packets: [],
    planStacks: [],
    scorecard: { score: 0, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 },
    monthly: { equipment: [], equipmentLogs: [], drills: [], safetyReports: [] },
    monthlyDue: { safetyDay: 28, drillDay: 28, equipmentDay: 28 },
    siteReviews: [],
    branding: { logoUrl: null },
  } as unknown as WorkspaceView;
}

const never = () => new Promise<never>(() => {});

function api(opts: { loading?: boolean } = {}) {
  const qa = qaAuditA();
  return apiWith({
    getConsents: opts.loading ? never : async () => ({ types: [], individuals: [], records: [] }),
    getSiteDueItems: async () => ({ items: [], medCount: 0, shiftNoteCount: 0, basedOnAssignedStaff: true, serviceDate: todayIso(), doseDate: todayIso() }),
    listAgencyGerReports: async () => [],
    listMedicationOrderWorklist: async () => [],
    listWeeklyChecklists: opts.loading ? never : async () => [],
    listQaAudits: opts.loading ? never : async () => [qa.audit],
    getQaAuditItems: async () => qa.items,
  });
}

/** The same set useScoreSet builds, straight from the score model. */
function expectedSet(viewer: SessionUser, siteIds: string[], withQa: boolean) {
  const ws = workspace(viewer);
  const qa = qaAuditA();
  const sites = ws.sites.filter((s) => siteIds.includes(s.id));
  return buildScoreSet({
    today: todayIso(),
    now: new Date(),
    sites: sites.map((s) => ({ id: s.id, name: s.name })),
    individuals: ws.individuals.map((p) => ({ id: p.id, name: p.name, siteId: p.siteId, photoUrl: null, enrolledOn: null })),
    requirements: ws.requirements,
    consent: { kind: "ready", items: [] },
    planStacks: [],
    monthly: ws.monthly,
    monthlyDue: ws.monthlyDue,
    siteReviewInPlace: new Map(sites.map((s) => [s.id, isSiteReviewInPlace(undefined, normalizeSiteFacts(s as never), todayIso())])),
    checklists: { state: "ready", value: [] },
    qaAudits: withQa && siteIds.includes("site-a") ? { state: "ready", value: [qa] } : { state: withQa ? "ready" : "excluded", value: [] } as never,
  });
}

async function renderDashboard(roleKey: string, siteId: string | null, opts: { loading?: boolean } = {}) {
  const React = await import("react");
  const { default: RoleDashboardPage } = await import("../dashboards/RoleDashboardPage");
  const viewer = session(roleKey, siteId);
  const ws = workspace(viewer);
  const visible = sitesVisibleTo(viewer, ws.sites, ws.staff, ws.assignmentSiteIds);
  const names = new Set(visible.map((s) => s.name));
  const opened = { houses: [] as string[], people: [] as string[] };
  const rendered = await renderWithData(
    React.createElement(RoleDashboardPage, {
      sites: visible,
      requirements: requirements().filter((r) => names.has(r.site)),
      consentScore: opts.loading ? ({ kind: "unknown" } as never) : ({ kind: "ready", items: [] } as never),
      onNavigate: () => {},
      onOpenHouse: (id: string) => opened.houses.push(id),
      onOpenPerson: (person: { individualId: string }) => opened.people.push(person.individualId),
      onOpenRequirement: () => {},
    }),
    { api: api(opts), session: viewer, workspace: ws },
  );
  await settle();
  const panel = () => rendered.container.querySelector('section[aria-labelledby="dash-scores-title"]');
  const basis = (kind: "Agency score" | "DMH score" | "Quality Assurance score") =>
    panel()?.querySelector(`section[aria-label="${kind}"] .score-card-basis`)?.textContent ?? "";
  const rows = (label: "Scores by house" | "Scores by Individual") =>
    [...(panel()?.querySelectorAll(`ul[aria-label="${label}"] button.dash-house-pick`) ?? [])] as HTMLButtonElement[];
  return { ...rendered, viewer, opened, panel, basis, rows };
}

/** "3 of 5 DMH items in place" → { met: 3, total: 5 }; no items → zeros. */
function parseBasis(text: string): { met: number; total: number } {
  const m = text.match(/(\d+) of (\d+) (?:DMH|agency|QA) items in place/);
  return m ? { met: Number(m[1]), total: Number(m[2]) } : { met: 0, total: 0 };
}

async function setValue(el: Element | null, value: string) {
  if (!el) throw new Error("filter control missing");
  const React = await import("react");
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  await settle(2);
}

describe("person filter → one Individual", () => {
  const people = INDIVIDUALS.map((p) => ({ id: p.id, name: p.name, siteId: p.siteId }));
  it("names one Individual only when the search is unambiguous", () => {
    assert.equal(individualForQuery(people, "Individual one")?.id, "ind-a1");
    assert.equal(individualForQuery(people, "four")?.id, "ind-c1");
    assert.equal(individualForQuery(people, "individual"), null, "several matches stay at the house level");
    assert.equal(individualForQuery(people, ""), null);
    assert.equal(individualForQuery(people, "Manager A"), null, "staff never become an Individual scope");
  });
  it("one Individual scores only inside their own house", () => {
    assert.deepEqual(scoresFilter({ focusSiteIds: ["site-a", "site-b"], individual: people[0] }), {
      siteIds: ["site-a"],
      individualId: "ind-a1",
    });
    assert.deepEqual(scoresFilter({ focusSiteIds: ["site-a", "site-b"], individual: null }), { siteIds: ["site-a", "site-b"] });
  });
});

describe("Dashboard compliance scores, rendered", () => {
  let dom: JSDOM;
  before(() => {
    dom = installDom();
  });
  after(() => dom.window.close());
  beforeEach(() => clockAt(DUE_DAY_EVENING));
  afterEach(() => mock.timers.reset());

  it("shows the three scores exactly as the score model computes them, and no second score section", async () => {
    const r = await renderDashboard("administrator", null);
    const panel = r.panel();
    assert.ok(panel, "the scores section is on the Dashboard page");
    for (const title of ["Agency score", "DMH score", "Quality Assurance score"]) {
      assert.ok(panel.querySelector(`section[aria-label="${title}"]`), `${title} card`);
    }
    const set = expectedSet(r.viewer, SITES.map((s) => s.id), true);
    const all = { siteIds: SITES.map((s) => s.id) };
    assert.equal(r.basis("DMH score"), scoreOf(set, "dmh", all).basis);
    assert.equal(r.basis("Agency score"), scoreOf(set, "agency", all).basis);
    assert.equal(r.basis("Quality Assurance score"), scoreOf(set, "qa", all).basis);
    assert.ok(scoreOf(set, "qa", all).total > 0, "the fixture QA audit is scored");
    assert.match(panel.textContent ?? "", new RegExp(`${scoreOf(set, "dmh", all).score}%`), "the donut centre is the score");
    // One house-score presentation only: the old House compliance donuts are gone.
    assert.equal(r.container.querySelector('section[aria-label="House compliance"]'), null);
    assert.equal(r.container.querySelectorAll(".house-compliance-card").length, 0);
    // The missing list is there at the combined level.
    assert.match(panel.querySelector('section[aria-label="DMH score"] .score-missing summary')?.textContent ?? "", /What's missing or due \(\d+\)/);
    await r.cleanup();
  });

  it("scores the agency's day: the evening of the due day counts what that morning did, the next day counts more", async () => {
    const at = async (iso: string) => {
      clockAt(iso);
      const r = await renderDashboard("administrator", null);
      const set = expectedSet(r.viewer, SITES.map((s) => s.id), true);
      const all = { siteIds: SITES.map((s) => s.id) };
      const shown = { agency: r.basis("Agency score"), dmh: r.basis("DMH score"), qa: r.basis("Quality Assurance score") };
      for (const kind of ["agency", "dmh", "qa"] as const) assert.equal(shown[kind], scoreOf(set, kind, all).basis, `${kind} at ${iso}`);
      await r.cleanup();
      return shown;
    };
    const morning = await at(MORNING);
    assert.deepEqual(await at(DUE_DAY_EVENING), morning, "6 PM Central is not the next day");
    const nextDay = await at(DAY_AFTER_DUE);
    assert.ok(
      parseBasis(nextDay.agency).total > parseBasis(morning.agency).total,
      "the monthly items do count once the agency's due day is over",
    );
    await at(YEAR_END_EVENING);
  });

  it("filter-down: the houses add up to the combined figure, and drilling drives the Dashboard's filters", async () => {
    const r = await renderDashboard("administrator", null);
    const kinds: { label: "Agency score" | "DMH score" | "Quality Assurance score"; kind: ScoreKind }[] = [
      { label: "Agency score", kind: "agency" },
      { label: "DMH score", kind: "dmh" },
      { label: "Quality Assurance score", kind: "qa" },
    ];
    const combined = Object.fromEntries(kinds.map((k) => [k.kind, parseBasis(r.basis(k.label))]));
    assert.ok(combined.dmh.total > 0);
    const houseRows = r.rows("Scores by house");
    assert.deepEqual(houseRows.map((b) => b.querySelector(".dash-house-name")?.textContent), ["Home A", "Home B", "Home C"]);
    const sums: Record<string, { met: number; total: number }> = {
      agency: { met: 0, total: 0 }, dmh: { met: 0, total: 0 }, qa: { met: 0, total: 0 },
    };
    for (const name of ["Home A", "Home B", "Home C"]) {
      await click(r.rows("Scores by house").find((b) => b.textContent?.includes(name)));
      // The drill is the Dashboard's own house filter, and the lists follow it.
      const houseSelect = r.container.querySelector<HTMLSelectElement>('select[aria-label="Filter by house"]');
      assert.equal(houseSelect?.selectedOptions[0]?.textContent, name);
      const overdue = r.container.querySelector("#dash-overdue")?.textContent ?? "";
      for (const other of ["Home A", "Home B", "Home C"].filter((n) => n !== name)) {
        assert.doesNotMatch(r.panel()?.querySelector("p")?.textContent ?? "", new RegExp(other));
        assert.doesNotMatch(overdue, new RegExp(other));
      }
      for (const k of kinds) {
        const p = parseBasis(r.basis(k.label));
        sums[k.kind].met += p.met;
        sums[k.kind].total += p.total;
      }
      // One house → one Individual: individual slices never exceed the house.
      const house = parseBasis(r.basis("DMH score"));
      const names = r.rows("Scores by Individual").map((b) => b.querySelector(".dash-house-name")?.textContent ?? "");
      assert.ok(names.length > 0, `${name} lists its Individuals`);
      let personTotal = 0;
      for (const personName of names) {
        await click(r.rows("Scores by Individual").find((b) => b.querySelector(".dash-house-name")?.textContent === personName));
        assert.equal(r.container.querySelector<HTMLInputElement>('input[aria-label="Filter by person"]')?.value, personName);
        assert.match(r.panel()?.textContent ?? "", new RegExp(`${personName} at ${name}`));
        personTotal += parseBasis(r.basis("DMH score")).total;
        await click([...(r.panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("Whole house")));
      }
      assert.ok(personTotal <= house.total, `${name}: people ${personTotal} ≤ house ${house.total}`);
      await click([...(r.panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("All houses")));
      assert.equal(r.rows("Scores by house").length, 3, "back to every house");
    }
    for (const k of kinds) assert.deepEqual(sums[k.kind], combined[k.kind], `${k.kind}: houses sum to the roll-up`);
    await r.cleanup();
  });

  it("follows the person typed into the Dashboard's filter down to one Individual", async () => {
    const r = await renderDashboard("administrator", null);
    await setValue(r.container.querySelector('input[aria-label="Filter by person"]'), "Individual three");
    const set = expectedSet(r.viewer, SITES.map((s) => s.id), true);
    assert.match(r.panel()?.textContent ?? "", /Individual three at Home B: only items that belong to this person/);
    assert.equal(r.basis("DMH score"), scoreOf(set, "dmh", { siteIds: ["site-b"], individualId: "ind-b1" }).basis);
    await r.cleanup();
  });

  it("scoping: a house manager sees only their house and its people", async () => {
    const r = await renderDashboard("house_manager", "site-a");
    const text = r.panel()?.textContent ?? "";
    assert.match(text, /Home A only/);
    assert.doesNotMatch(text, /Home B|Home C|Individual three|Individual four/);
    assert.equal(r.rows("Scores by house").length, 0);
    assert.deepEqual(
      r.rows("Scores by Individual").map((b) => b.querySelector(".dash-house-name")?.textContent),
      ["Individual one", "Individual two"],
    );
    const set = expectedSet(r.viewer, ["site-a"], canSeeQaScores(r.viewer));
    assert.equal(r.basis("DMH score"), scoreOf(set, "dmh", { siteIds: ["site-a"] }).basis);
    await r.cleanup();
  });

  it("scoping: a program manager sees only the supervised houses, and they make up the whole figure", async () => {
    const r = await renderDashboard("program_manager", null);
    const names = r.rows("Scores by house").map((b) => b.querySelector(".dash-house-name")?.textContent);
    assert.deepEqual(names, ["Home A", "Home B"]);
    assert.doesNotMatch(r.panel()?.textContent ?? "", /Home C|Individual four/);
    const set = expectedSet(r.viewer, ["site-a", "site-b"], true);
    assert.equal(r.basis("DMH score"), scoreOf(set, "dmh", { siteIds: ["site-a", "site-b"] }).basis);
    await r.cleanup();
  });

  it("nurses get no score section (as before)", async () => {
    const r = await renderDashboard("nurse", "site-a");
    assert.equal(r.panel(), null);
    await r.cleanup();
  });

  it("loading: no score, no count, no 'to fix' and no '0 open items' until every input is in", async () => {
    const r = await renderDashboard("administrator", null, { loading: true });
    const panel = r.panel();
    assert.ok(panel);
    const text = panel.textContent ?? "";
    assert.doesNotMatch(text, /\d+%/, "no percent while loading");
    assert.doesNotMatch(text, /to fix|need(s)? attention|in place \(|\d+ of \d+/);
    assert.match(text, /Loading…/);
    assert.equal(panel.querySelectorAll(".score-missing").length, 0, "no missing list while loading");
    const filterFoot = r.container.querySelector(".dash-filter-foot")?.textContent ?? "";
    assert.doesNotMatch(filterFoot, /\d+ open item/, "the filter bar never says 0 open items while loading");
    assert.match(filterFoot, /Loading — counts appear once every source is in/);
    await r.cleanup();
  });
});
