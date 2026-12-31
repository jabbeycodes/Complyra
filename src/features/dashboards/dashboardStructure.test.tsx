import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { Requirement } from "../../domain";
import { pageVisible, CANONICAL_PAGE_ORDER, defaultLandingPage } from "../../data/status";
import { parseRouteHash, routeHash } from "../../navigation/routes";
import { todayIso } from "../../data/chart";
import { apiWith, click, installDom, renderWithData } from "./dashboardTestHarness";

/**
 * Founder redesign (2026-12-07), structure:
 *  - the Dashboard is a SEPARATE page; the Overview stays and is still the
 *    landing page;
 *  - the Overview lists the viewer's houses and each one opens its detail
 *    page;
 *  - the house detail hero shows the house's Individuals, each with an
 *    insight indicator (overdue / due soon / on track).
 */

const TODAY = todayIso(); // the agency's day, as the page reads it

function session(roleKey: string, siteId: string | null): SessionUser {
  return {
    userId: `viewer-${roleKey}`,
    fullName: "Signed-in viewer",
    role: roleKey,
    roleKey,
    agencyId: "agency-structure",
    siteId,
    permissions: { "individuals.view": true },
  } as unknown as SessionUser;
}

const PERSON_IDS: Record<string, string> = { "Individual one": "ind-1", "Individual two": "ind-2", "Individual three": "ind-3" };
function req(id: string, person: string, site: string, status: Requirement["status"]): Requirement {
  return {
    id, title: `Requirement ${id}`, person, individualId: PERSON_IDS[person], site, category: "Required forms", owner: "Staff member",
    role: "dsp", due: TODAY, status, source: "Register", page: 1, frequency: "Monthly", evidence: "",
  } as Requirement;
}

const SHIFTS = { dayShiftStart: "07:00", eveningShiftStart: "15:00", overnightShiftStart: "23:00" };
const SITES = [
  { id: "site-a", name: "Home A", address: "1 Main", program: "Residential", manager: "", color: "sage", ...SHIFTS },
  { id: "site-b", name: "Home B", address: "2 Main", program: "Residential", manager: "", color: "sage", ...SHIFTS },
];
const REQUIREMENTS = [
  req("r1", "Individual one", "Home A", "Overdue"),
  req("r2", "Individual two", "Home A", "Due soon"),
  req("r3", "Individual three", "Home B", "Overdue"),
];

function workspace(): WorkspaceView {
  return {
    sites: SITES,
    assignmentSiteIds: [],
    individuals: [
      { id: "ind-1", name: "Individual one", site: "Home A", siteId: "site-a", color: "sage" },
      { id: "ind-2", name: "Individual two", site: "Home A", siteId: "site-a", color: "sage" },
      { id: "ind-4", name: "Individual four", site: "Home A", siteId: "site-a", color: "sage" },
      { id: "ind-3", name: "Individual three", site: "Home B", siteId: "site-b", color: "sage" },
    ],
    staff: [],
    roles: [],
    requirements: REQUIREMENTS,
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

const api = () =>
  apiWith({
    getConsents: async () => ({ types: [], individuals: [], records: [] }),
    getSiteDueItems: async () => ({ items: [], medCount: 0, shiftNoteCount: 0, basedOnAssignedStaff: true, serviceDate: TODAY, doseDate: TODAY }),
  });

describe("Dashboard is its own page beside the Overview", () => {
  it("shows Dashboard only to roles that have one, and keeps the Overview for everyone it served", () => {
    for (const [roleKey, dash] of [
      ["house_manager", true],
      ["nurse", true],
      ["dsp", false],
      ["hr", false],
      ["auditor", false],
    ] as const) {
      const viewer = session(roleKey, "site-a");
      assert.equal(pageVisible(viewer, "Dashboard"), dash, `${roleKey}: Dashboard`);
      assert.equal(pageVisible(viewer, "Overview"), roleKey !== "dsp", `${roleKey}: Overview unchanged`);
    }
    assert.equal(pageVisible({ ...session("administrator", null), platformAdmin: true } as SessionUser, "Dashboard"), false);
    assert.equal(defaultLandingPage(session("house_manager", "site-a")), "Overview", "the Overview stays the landing page");
    assert.equal(CANONICAL_PAGE_ORDER.indexOf("Dashboard"), CANONICAL_PAGE_ORDER.indexOf("Overview") + 1);
  });

  it("has its own address, distinct from the Overview", () => {
    assert.equal(routeHash({ page: "Dashboard" }), "#/dashboard");
    assert.deepEqual(parseRouteHash("#/dashboard"), { page: "Dashboard", anchor: undefined });
    assert.equal(parseRouteHash("#/overview")?.page, "Overview");
  });
});

describe("Overview houses and the house hero", () => {
  let dom: JSDOM;
  before(() => {
    dom = installDom();
  });
  after(() => dom.window.close());

  it("lists the viewer's houses with each Individual's indicator, and opens the house", async () => {
    const React = await import("react");
    const { default: Dashboard } = await import("../../Dashboard");
    const opened: string[] = [];
    const items = REQUIREMENTS.filter((r) => r.site === "Home A");
    const { container, cleanup } = await renderWithData(
      React.createElement(Dashboard, {
        items,
        allItems: items,
        activity: [],
        sites: [SITES[0]],
        individuals: [],
        site: "All sites",
        personalItems: [],
        onOpenTask: () => undefined,
        onSite: () => {},
        onNavigate: () => {},
        onRequirement: () => {},
        onOpenPerson: () => {},
        onOpenHouse: (id: string) => opened.push(id),
        onCopilot: () => {},
      }),
      { api: api(), session: session("house_manager", "site-a"), workspace: workspace() },
    );
    const roster = container.querySelector('section[aria-label="Your houses"]');
    assert.ok(roster, "the Overview lists the viewer's houses");
    const text = roster.textContent ?? "";
    assert.match(text, /Home A/);
    assert.doesNotMatch(text, /Home B|Individual three/, "another house never appears");
    const row = (name: string) =>
      [...roster.querySelectorAll(".house-roster-person")].find((el) => el.textContent?.includes(name))?.textContent ?? "";
    assert.match(row("Individual one"), /1 overdue/);
    assert.match(row("Individual two"), /1 due soon/);
    assert.match(row("Individual four"), /On track/);
    assert.match(text, /1 overdue · 1 due soon · 1 on track/);
    await click(roster.querySelector('button[aria-label="Open Home A"]'));
    assert.deepEqual(opened, ["site-a"]);
    await cleanup();
  });

  it("keeps the house hero's Individuals, each with an insight indicator", async () => {
    const React = await import("react");
    const { default: SiteDetailPage } = await import("../siteDetail/SiteDetailPage");
    const opened: string[] = [];
    const { container, cleanup } = await renderWithData(
      React.createElement(SiteDetailPage, {
        siteId: "site-a",
        onBack: () => {},
        backLabel: "Back to Overview",
        onOpenIndividual: (person: { individualId: string }) => opened.push(person.individualId),
      }),
      { api: api(), session: session("house_manager", "site-a"), workspace: workspace() },
    );
    const people = container.querySelector('[aria-label="Individuals in this house"]');
    assert.ok(people, "the hero lists the house's Individuals");
    const buttons = [...people.querySelectorAll("button.site-hero-person")];
    assert.equal(buttons.length, 3);
    const label = (name: string) => buttons.find((b) => b.getAttribute("aria-label")?.startsWith(name))?.textContent ?? "";
    assert.match(label("Individual one"), /1 overdue/);
    assert.match(label("Individual two"), /1 due soon/);
    assert.match(label("Individual four"), /On track/);
    assert.doesNotMatch(people.textContent ?? "", /Individual three|three/i);
    assert.match(container.querySelector(".site-hero-people-summary")?.textContent ?? "", /1 overdue · 1 due soon · 1 on track/);
    assert.match(container.textContent ?? "", /Back to Overview/);
    await click(buttons[0]);
    assert.deepEqual(opened, ["ind-1"], "an Individual opens their chart");
    await cleanup();
  });

  it("says Checking — not a verdict — while consents load", async () => {
    const React = await import("react");
    const { default: SiteDetailPage } = await import("../siteDetail/SiteDetailPage");
    const never = new Promise<never>(() => {});
    const { container, cleanup } = await renderWithData(
      React.createElement(SiteDetailPage, { siteId: "site-a", onBack: () => {}, onOpenIndividual: () => {} }),
      {
        api: apiWith({ getConsents: () => never }),
        session: session("house_manager", "site-a"),
        workspace: workspace(),
      },
    );
    const people = container.querySelector('[aria-label="Individuals in this house"]');
    assert.ok(people);
    assert.equal(people.querySelectorAll(".insight-chip.tone-loading").length, 3);
    assert.doesNotMatch(people.textContent ?? "", /overdue|due soon|On track/);
    await cleanup();
  });
});
