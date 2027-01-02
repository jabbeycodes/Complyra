import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { Requirement } from "../../domain";
import { todayIso } from "../../data/chart";

/**
 * Role homes rendered through the REAL pages. Since the 2026-12-07
 * founder redesign the role homes live on their own Dashboard page
 * (RoleDashboardPage) and the Overview (Dashboard.tsx) is the home again:
 *
 *  - placement: the homes render on the Dashboard page and NEVER on the
 *    Overview;
 *
 *  - role gating: the House Manager home renders for house_manager only;
 *    administrator / program manager / HR / nurse Overviews carry no
 *    House Manager home;
 *  - scoping: a manager's tiles count only their houses' data, even when
 *    the stores hand back rows for another house;
 *  - score consistency: the house compliance score a manager sees is the
 *    same number an administrator's Overview shows for the same house
 *    and fixture (one pool — the role home adds no second score).
 */

const AGENCY = "agency-role-home";
const TODAY = todayIso(); // the agency's day, as the page reads it

function requirement(id: string, site: string, status: Requirement["status"]): Requirement {
  return {
    id,
    title: `Requirement ${id}`,
    person: "Individual",
    site,
    category: "Required forms",
    owner: "Staff member",
    role: "dsp",
    due: TODAY,
    status,
    source: "Register",
    page: 1,
    frequency: "Monthly",
    evidence: "",
  } as Requirement;
}

const SITES = [
  { id: "site-mine", name: "Home A", address: "", program: "Residential", manager: "", color: "sage" },
  { id: "site-other", name: "Home B", address: "", program: "Residential", manager: "", color: "sage" },
];

const REQUIREMENTS = [
  requirement("r1", "Home A", "Compliant"),
  requirement("r2", "Home A", "Overdue"),
  requirement("r3", "Home A", "Compliant"),
  requirement("r4", "Home B", "Overdue"),
];

function session(roleKey: string, siteId: string | null): SessionUser {
  return {
    userId: `viewer-${roleKey}`,
    fullName: "Signed-in viewer",
    role: roleKey,
    roleKey,
    agencyId: AGENCY,
    siteId,
    permissions: { "individuals.view": true },
  } as unknown as SessionUser;
}

function workspaceFixture(): WorkspaceView {
  const appointment = (id: string, startsOn: string) => ({
    id,
    startsOn,
    completedAt: null,
    deletedAt: null,
  });
  const renewal = (individualId: string, kind: string, status: string, nextDueOn: string) => ({
    id: `${individualId}-${kind}`,
    individualId,
    kind,
    title: kind,
    nextDueOn,
    status,
  });
  const stack = (individualId: string, name: string, startsOn: string) => ({
    individualId,
    individualName: name,
    required: [],
    checked: [],
    // In scope: one overdue physical. Out of scope: overdue everything.
    renewals:
      individualId === "ind-a"
        ? [renewal(individualId, "annual_physical", "overdue", "2026-01-15"), renewal(individualId, "dental", "current", "2099-01-01")]
        : [renewal(individualId, "annual_physical", "overdue", "2025-01-01"), renewal(individualId, "dental", "overdue", "2025-01-01"), renewal(individualId, "vision", "overdue", "2025-01-01")],
    appointments: [appointment(`${individualId}-appt`, startsOn)],
  });
  return {
    sites: SITES,
    assignmentSiteIds: [],
    individuals: [
      { id: "ind-a", name: "Individual one", site: "Home A", siteId: "site-mine" },
      { id: "ind-b", name: "Individual two", site: "Home B", siteId: "site-other" },
    ],
    staff: [],
    roles: [],
    requirements: REQUIREMENTS,
    plans: [],
    activity: [],
    packets: [],
    planStacks: [stack("ind-a", "Individual one", TODAY), stack("ind-b", "Individual two", TODAY)],
    scorecard: { score: 0, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 },
    monthly: { equipment: [], equipmentLogs: [], drills: [], safetyReports: [] },
    monthlyDue: { safetyDay: 28, drillDay: 28, equipmentDay: 28 },
    siteReviews: [],
    branding: { logoUrl: null },
  } as unknown as WorkspaceView;
}

/**
 * An empty result of any shape: an empty list whose unknown fields are
 * themselves empty results (so `data.plans.filter` and `rows.filter` both
 * work), with no `then` so it never looks like a promise.
 */
function emptyResult(): unknown {
  return new Proxy([] as unknown[], {
    get(target, prop) {
      if (prop === "then") return undefined;
      if (prop in target) return Reflect.get(target, prop);
      return typeof prop === "string" ? emptyResult() : undefined;
    },
  });
}

/** Any store read the Overview makes resolves; role-home reads are fixtures. */
function apiFixture(): ComplyraApi {
  const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
    getSiteDueItems: async (siteId) => ({
      items: [],
      // Over-broad on purpose for the other house: it must not be counted.
      medCount: siteId === "site-mine" ? 2 : 50,
      shiftNoteCount: siteId === "site-mine" ? 1 : 40,
      basedOnAssignedStaff: true,
      serviceDate: TODAY,
      doseDate: TODAY,
    }),
    getMedicationSupplyStatus: async (siteId) => ({
      siteId,
      siteName: "",
      checkedOn: TODAY,
      totalMeds: 4,
      okCount: 3,
      lowCount: 1,
      criticalCount: 0,
      outCount: 0,
      allClear: false,
      needsCount: [],
      alerts: [],
      summary: "",
    }),
    listWeeklyChecklists: async () => [],
    listMedicationOrderWorklist: async () => [
      { individualId: "ind-a", status: "draft", endReviewDate: null },
      { individualId: "ind-b", status: "draft", endReviewDate: null },
      { individualId: "ind-b", status: "draft", endReviewDate: null },
    ],
    getMedDoseMarks: async (individualId) =>
      individualId === "ind-a" ? [{ individualId, status: "given", late: false }] : [{ individualId, status: "missed" }],
    listHealthTrackEntries: async () => [],
    getConsents: async () => ({ types: [], individuals: [], records: [] }),
    listAgencyGerReports: async () => [
      { id: "g1", siteId: "site-mine", individualId: "ind-a", eventDate: "2026-11-02", status: "submitted", resolutionStatus: "open", resolutionDueOn: null, linkedIndividualIds: [] },
      { id: "g2", siteId: "site-other", individualId: "ind-b", eventDate: "2026-11-02", status: "submitted", resolutionStatus: "open", resolutionDueOn: null, linkedIndividualIds: [] },
    ],
  };
  return new Proxy({} as ComplyraApi, {
    get(_target, prop: string) {
      if (prop in known) return known[prop];
      return async () => emptyResult();
    },
  });
}

describe("role homes on the real Overview", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Dashboard: typeof import("../../Dashboard").default;
  let RoleDashboardPage: typeof import("../dashboards/RoleDashboardPage").default;
  let Hooks: typeof import("../readiness/useStaffReadiness");

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
      "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
      "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter", "getComputedStyle",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    dom.window.Element.prototype.getAnimations = () => [];
    dom.window.Element.prototype.scrollIntoView = () => {};
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ default: Dashboard } = await import("../../Dashboard"));
    ({ default: RoleDashboardPage } = await import("../dashboards/RoleDashboardPage"));
    Hooks = await import("../readiness/useStaffReadiness");
  });

  after(() => dom.window.close());

  async function renderOverview(
    viewer: SessionUser,
    visibleSites = SITES,
    siteFilter = "All sites",
    surface: "overview" | "dashboard" = "overview",
  ) {
    const workspace = workspaceFixture();
    const api = apiFixture();
    const visibleNames = new Set(visibleSites.map((s) => s.name));
    const items = REQUIREMENTS.filter((r) => visibleNames.has(r.site));
    const h = React.createElement;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const deps = {
      api: null,
      store: {
        listReadinessRequirements: async () => [],
        getComplianceEvidence: async () => ({ certificates: [], trainings: [], documents: [] }),
      },
    };
    await React.act(async () => {
      root.render(
        h(
          Hooks.ReadinessDepsContext.Provider,
          { value: deps as never },
          h(
            DataContext.Provider,
            {
              value: {
                api,
                session: viewer,
                workspace,
                loading: false,
                error: "",
                usingHostedBackend: true,
                loadStalled: false,
                signIn: async () => {},
                changePassword: async () => {},
                signOut: async () => {},
                deleteAccount: async () => {},
                refresh: async () => {},
              },
            },
            surface === "dashboard"
              ? h(RoleDashboardPage, {
                  sites: visibleSites,
                  onNavigate: () => {},
                  onOpenHouse: () => {},
                  onOpenPerson: () => {},
                })
              : h(Dashboard, {
              items,
              allItems: items,
              activity: [],
              sites: visibleSites,
              individuals: [],
              site: siteFilter,
              personalItems: [],
              onOpenTask: () => undefined,
              onSite: () => {},
              onNavigate: () => {},
              onRequirement: () => {},
              onOpenPerson: () => {},
              onCopilot: () => {},
            }),
          ),
        ),
      );
    });
    for (let i = 0; i < 8; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
    }
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { container, cleanup };
  }
  const renderDashboard = (viewer: SessionUser, visibleSites = SITES) =>
    renderOverview(viewer, visibleSites, "All sites", "dashboard");

  const roleHome = (container: HTMLElement) =>
    container.querySelector('section[aria-label="My houses this week"]');
  const tile = (container: HTMLElement, title: string) =>
    container.querySelector(`article.role-tile[aria-label="${title}"]`)?.textContent ?? "";
  const houseScore = (container: HTMLElement, houseName: string) => {
    const card = [...container.querySelectorAll(".house-compliance-card")].find(
      (el) => el.querySelector(".house-compliance-name")?.textContent === houseName,
    );
    return card?.querySelector(".house-compliance-score")?.textContent ?? null;
  };

  it("never renders a role home on the Overview (the dashboard is its own page)", async () => {
    for (const roleKey of ["house_manager", "nurse"] as const) {
      const { container, cleanup } = await renderOverview(session(roleKey, "site-mine"), [SITES[0]]);
      assert.equal(roleHome(container), null, `${roleKey}: no House Manager home on the Overview`);
      assert.equal(container.querySelector('section[aria-label="My clinical work"]'), null, `${roleKey}: no Nurse home on the Overview`);
      assert.ok(container.querySelector("h1")?.textContent?.includes("Overview"), "the Overview itself renders");
      await cleanup();
    }
  });

  it("renders the House Manager home for house managers only", async () => {
    for (const [roleKey, siteId, expected] of [
      ["house_manager", "site-mine", true],
      ["administrator", null, false],
      ["program_manager", null, false],
      ["hr", null, false],
      ["nurse", "site-mine", false],
      ["degreed_professional_manager", "site-mine", false],
    ] as const) {
      const { container, cleanup } = await renderDashboard(
        session(roleKey, siteId),
        roleKey === "house_manager" || roleKey === "nurse" || roleKey === "degreed_professional_manager"
          ? [SITES[0]]
          : SITES,
      );
      assert.equal(Boolean(roleHome(container)), expected, `${roleKey}: House Manager home ${expected ? "shown" : "absent"}`);
      await cleanup();
    }
  });

  it("renders the Nurse home for nurses only", async () => {
    const nurseHome = (container: HTMLElement) =>
      container.querySelector('section[aria-label="My clinical work"]');
    for (const [roleKey, siteId, expected] of [
      ["nurse", "site-mine", true],
      ["house_manager", "site-mine", false],
      ["administrator", null, false],
      ["program_manager", null, false],
    ] as const) {
      const { container, cleanup } = await renderDashboard(
        session(roleKey, siteId),
        roleKey === "nurse" || roleKey === "house_manager" ? [SITES[0]] : SITES,
      );
      assert.equal(Boolean(nurseHome(container)), expected, `${roleKey}: Nurse home ${expected ? "shown" : "absent"}`);
      await cleanup();
    }
  });

  it("counts only the Individuals at the nurse's sites", async () => {
    const { container, cleanup } = await renderDashboard(session("nurse", "site-mine"), [SITES[0]]);
    const physicals = tile(container, "Annual physicals");
    assert.match(physicals, /Overdue: 1 \(100%\)/, "one in-scope Individual, overdue");
    assert.match(physicals, /Individual one · due Jan 15, 2026/);
    assert.doesNotMatch(physicals, /Individual two/);
    assert.match(tile(container, "Dental exams"), /Current: 1 \(100%\)/);
    assert.match(tile(container, "Vision exams"), /Nothing tracked here yet/, "no vision renewal in scope — not a passing score");
    assert.match(tile(container, "Medication orders awaiting review"), /1 draft to review and activate/);
    const mar = tile(container, "MAR today");
    assert.match(mar, /Marked on time: 1/);
    assert.match(mar, /Missed or unmarked: 2/, "two unmarked at the nurse's site; the other site's missed mark is not counted");
    await cleanup();
  });

  it("counts only the manager's own houses", async () => {
    const { container, cleanup } = await renderDashboard(session("house_manager", "site-mine"), [SITES[0]]);
    assert.ok(roleHome(container));
    const mar = tile(container, "MAR & shift notes today");
    assert.match(mar, /2 scheduled doses past the window/);
    assert.match(mar, /1 shift note missing/);
    assert.doesNotMatch(mar, /50|40/, "the other house's due items never reach the tile");
    const events = tile(container, "Event reports");
    assert.match(events, /1 awaiting review/, "only the event report at the manager's house");
    const visits = tile(container, "Appointments");
    assert.match(visits, /1 scheduled in the next 7 days/);
    assert.match(visits, /Individual one/);
    assert.doesNotMatch(visits, /Individual two/, "an Individual at another house never appears");
    const meds = tile(container, "Medication counts");
    assert.match(meds, /Enough on hand: 3/);
    assert.match(meds, /Low: 1/);
    await cleanup();
  });

  it("shows the same house score the administrator's Overview shows", async () => {
    const manager = await renderOverview(session("house_manager", "site-mine"), [SITES[0]]);
    const managerScore = houseScore(manager.container, "Home A");
    await manager.cleanup();
    const admin = await renderOverview(session("administrator", null), SITES);
    const adminScore = houseScore(admin.container, "Home A");
    await admin.cleanup();
    assert.ok(managerScore, "the manager sees the house score");
    assert.match(managerScore, /67%/, "2 of 3 complete");
    assert.equal(managerScore, adminScore, "one pool, one number on every Overview");
  });

  it("shows a loading state, not a figure, while inputs load", async () => {
    const viewer = session("house_manager", "site-mine");
    const workspace = {
      ...workspaceFixture(),
      staff: [{ id: "staff-1", roleKey: "dsp", siteId: "site-mine" }],
    } as unknown as WorkspaceView;
    const never = new Promise<never>(() => {});
    const api = new Proxy({} as ComplyraApi, { get: () => () => never });
    const h = React.createElement;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const HouseManagerHome = (await import("./HouseManagerHome")).default;
    await React.act(async () => {
      root.render(
        h(
          Hooks.ReadinessDepsContext.Provider,
          {
            value: {
              api: null,
              store: {
                listReadinessRequirements: () => never,
                getComplianceEvidence: () => never,
                listBinderDocuments: () => never,
                getEmergencyContact: () => never,
                listDocuments: () => never,
                listDocumentAcks: () => never,
              },
            } as never,
          },
          h(
            DataContext.Provider,
            {
              value: {
                api, session: viewer, workspace, loading: false, error: "", usingHostedBackend: true,
                loadStalled: false, signIn: async () => {}, changePassword: async () => {},
                signOut: async () => {}, deleteAccount: async () => {}, refresh: async () => {},
              },
            },
            h(HouseManagerHome, { sites: [SITES[0]], onNavigate: () => {}, onOpenHouses: () => {} }),
          ),
        ),
      );
    });
    for (const title of ["Staff readiness", "Medication counts", "MAR & shift notes today", "Event reports"]) {
      const text = tile(container, title);
      assert.match(text, /Loading — no figure/, `${title} is loading`);
      assert.doesNotMatch(text, /\d+ (open|staff|meds)/, `${title} shows no partial number`);
    }
    await React.act(async () => root.unmount());
    container.remove();
  });
});
