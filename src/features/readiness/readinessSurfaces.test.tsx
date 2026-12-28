import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplianceEvidence, HrReadinessRequirement } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type {
  BinderDocument,
  BinderTemplateSection,
  StaffBinder,
} from "../../data/newHireBinder";
import type { ReadinessApi, ReadinessStore } from "../../data/staffReadiness";
import type { SessionUser, StaffCertificate } from "../../data/types";
import type { HubStaffEntry } from "../employeeHub/EmployeeHubPage";

/**
 * HR P0 regression (verified live 2026-12-04, HR simulation phase 3):
 *
 *  H-17 — no READY / NOT READY verdict existed; 7+ surfaces disagreed.
 *  H-18 — HR verifying a requirement on the Binder Board changed nothing
 *         on Team Compliance, the Staff list or the Overview.
 *  H-19 — the employee self-view said a certification was missing while
 *         HR saw the same record as valid.
 *
 * One shared record store (the hosted database is one store for every
 * viewer) is rendered through the REAL surface components at once — the
 * Staff list cell, Team Compliance, My Compliance, the Overview card, the
 * Overview house team line, and the scheduling flag — and every surface
 * must say the same thing. HR then verifies through the store (the same
 * readiness-signal proxy createHrStore installs) and every surface must
 * flip in place, with no remount and no reload.
 *
 * The store's HR projection (getComplianceEvidence) deliberately returns
 * NO certificates — the pre-fix self-view condition, where RLS hid the
 * staff member's own certificate rows. The certificate HR entered lives
 * in the certificates API, exactly where HR's own views read it.
 */

const AGENCY = "agency-surfaces";

const HR_SESSION = {
  userId: "hr-viewer",
  fullName: "HR viewer",
  role: "hr",
  roleKey: "hr",
  agencyId: AGENCY,
  permissions: {},
} as unknown as SessionUser;

function staffSession(userId: string): SessionUser {
  return {
    userId,
    fullName: "Staff member",
    role: "dsp",
    roleKey: "dsp",
    agencyId: AGENCY,
    permissions: {},
  } as unknown as SessionUser;
}

const SECTIONS: BinderTemplateSection[] = [
  {
    key: "hiring",
    title: "Hiring packet",
    items: [{ key: "resume", label: "Resume", kind: "document", matchKeys: [] }],
  },
];

const REQUIREMENTS: HrReadinessRequirement[] = [
  {
    id: "req-cpr",
    agencyId: AGENCY,
    key: "CPR",
    label: "CPR certification",
    kind: "certificate",
    dueEveryDays: null,
    requiredRoleKeys: [],
    active: true,
  },
  {
    id: "req-resume",
    agencyId: AGENCY,
    key: "Resume",
    label: "Resume on file",
    kind: "document",
    dueEveryDays: null,
    requiredRoleKeys: [],
    active: true,
  },
];

function walletDoc(staffId: string, status: BinderDocument["status"]): BinderDocument {
  return {
    id: `doc-${staffId}`,
    agencyId: AGENCY,
    binderId: `binder-${staffId}`,
    staffId,
    itemKey: "resume",
    fileName: "resume.pdf",
    fileSize: 10,
    mimeType: "application/pdf",
    storagePath: null,
    dataUrl: null,
    obtainedOn: null,
    status,
    uploadedBy: staffId,
    uploadedByName: "Staff member",
    uploadedAt: "2026-12-02T10:00:00.000Z",
    verifiedBy: null,
    verifiedByName: null,
    verifiedAt: null,
    returnNote: null,
    createdAt: "2026-12-02T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
  };
}

/** The one record store every viewer reads (HR and the staff member). */
function makeWorld(
  staffId: string,
  opts: {
    cprOnFile: boolean;
    resume: BinderDocument["status"];
    /** Override the binder template (T172 counts seats). */
    sections?: BinderTemplateSection[];
    requirements?: HrReadinessRequirement[];
  },
) {
  const wallet: BinderDocument[] = [walletDoc(staffId, opts.resume)];
  const certificates: StaffCertificate[] = opts.cprOnFile
    ? [
        {
          id: "cert-cpr",
          agencyId: AGENCY,
          userId: staffId,
          certName: "CPR & First Aid",
          issuedOn: "2026-01-01",
          expiresOn: "2027-12-01",
          filePath: null,
          fileName: null,
          enteredBy: HR_SESSION.userId,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ]
    : [];
  const binder = (id: string): StaffBinder => ({
    id: `binder-${id}`,
    agencyId: AGENCY,
    staffId: id,
    sections: opts.sections ?? SECTIONS,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
  const raw = {
    listReadinessRequirements: async () => opts.requirements ?? REQUIREMENTS,
    saveReadinessRequirement: async () => {
      throw new Error("not used");
    },
    getComplianceEvidence: async (): Promise<ComplianceEvidence> => ({
      certs: [],
      trainings: [],
      delegations: [],
      docAcks: [],
    }),
    listBinderDocuments: async (id: string) => wallet.filter((d) => d.staffId === id),
    getEmergencyContact: async () => null,
    listDocuments: async () => [],
    listDocumentAcks: async () => [],
    peekBinder: async (id: string) => binder(id),
    getBinder: async (id: string) => binder(id),
    /** HR verification — the same contract as HrStore.verifyBinderDocument. */
    verifyBinderDocument: async (documentId: string, verifierName: string) => {
      const index = wallet.findIndex((d) => d.id === documentId);
      wallet[index] = {
        ...wallet[index],
        status: "verified",
        verifiedBy: HR_SESSION.userId,
        verifiedByName: verifierName,
        verifiedAt: "2026-12-05T15:00:00.000Z",
        updatedAt: "2026-12-05T15:00:00.000Z",
      };
      return wallet[index];
    },
  };
  const api: ReadinessApi = {
    listCertificates: async (userId) => certificates.filter((c) => c.userId === userId),
    getStaffTrainingProfile: async () => {
      throw new Error("no training profile");
    },
  };
  return { raw, api, wallet };
}

describe("one readiness verdict on every surface (HR P0)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Hub: typeof import("../employeeHub/EmployeeHubPage");
  let Verdict: typeof import("./ReadinessVerdict");
  let Hooks: typeof import("./useStaffReadiness");
  let Overview: typeof import("../personalCompliance/PersonalComplianceCard");
  let HouseCard: typeof import("../overview/HouseComplianceDonuts").default;
  let withReadinessSignal: typeof import("../../data/hrStore").withReadinessSignal;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLCanvasElement",
      "Element",
      "Node",
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "HTMLFormElement",
      "HTMLLabelElement",
      "HTMLOptionElement",
      "HTMLDataListElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    dom.window.Element.prototype.getAnimations = () => [];
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    Hub = await import("../employeeHub/EmployeeHubPage");
    Verdict = await import("./ReadinessVerdict");
    Hooks = await import("./useStaffReadiness");
    Overview = await import("../personalCompliance/PersonalComplianceCard");
    ({ default: HouseCard } = await import("../overview/HouseComplianceDonuts"));
    ({ withReadinessSignal } = await import("../../data/hrStore"));
  });

  after(() => {
    dom.window.close();
  });

  beforeEach(() => {
    Hooks.resetReadinessCache();
  });

  function dataValue(session: SessionUser) {
    return {
      api: {} as unknown as ComplyraApi,
      session,
      workspace: null as WorkspaceView | null,
      loading: false,
      error: "",
      usingHostedBackend: true,
      loadStalled: false,
      signIn: async () => {},
      changePassword: async () => {},
      signOut: async () => {},
      deleteAccount: async () => {},
      refresh: async () => {},
    };
  }

  async function settle() {
    for (let i = 0; i < 6; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
    }
  }

  /**
   * Mount every readiness surface at once over one store. HR-side
   * surfaces render under the HR session; the self-view surfaces under
   * the staff member's own session.
   */
  async function mountSurfaces(
    staffId: string,
    world: ReturnType<typeof makeWorld>,
    additionalStaffId?: string,
    /** T170: a staff member with no home house, and an extra empty house. */
    population: { unhousedStaffId?: string; emptySite?: { id: string; name: string } } = {},
  ) {
    const store = withReadinessSignal(world.raw) as unknown as ReadinessStore & HrStore;
    const deps = { store, api: world.api };
    const staffList: HubStaffEntry[] = [
      { userId: staffId, fullName: "Staff member", email: "", roleKey: "dsp", siteId: "site-1" },
    ];
    if (additionalStaffId) {
      staffList.push({
        userId: additionalStaffId, fullName: "Staff member", email: "", roleKey: "dsp", siteId: "site-1",
      });
    }
    if (population.unhousedStaffId) {
      staffList.push({
        userId: population.unhousedStaffId, fullName: "Staff member", email: "", roleKey: "dsp", siteId: null,
      });
    }
    const workspace = {
      staff: staffList.map(({ userId, roleKey, siteId }) => ({ id: userId, roleKey, siteId })),
    } as WorkspaceView;
    const manager: SessionUser = {
      ...HR_SESSION,
      userId: "manager-viewer",
      fullName: "House manager",
      role: "manager",
      roleKey: "house_manager",
      siteId: "site-1",
      permissions: { "hub.view_team": true },
    };
    const self = staffSession(staffId);
    const h = React.createElement;
    const surface = (name: string, child: React.ReactNode) =>
      h("div", { "data-surface": name, key: name }, child);
    const houseCard = () => h(HouseCard, {
      sites: [{ id: "site-1", name: "Home 1" }, ...(population.emptySite ? [population.emptySite] : [])],
      allItems: [{
        id: "requirement-1",
        title: "Monthly form",
        person: "Individual",
        site: "Home 1",
        category: "Required forms",
        owner: "Staff member",
        role: "dsp",
        due: "2026-12-01",
        status: "Compliant",
        source: "Register",
        page: 1,
        frequency: "Monthly",
        evidence: "",
      }],
      focusSite: "All sites",
      onSite: () => {},
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        h(
          Hooks.ReadinessDepsContext.Provider,
          { value: deps },
          h(
            DataContext.Provider,
            { value: { ...dataValue(HR_SESSION), workspace } },
            surface(
              "staff-list",
              h(Verdict.StaffReadinessLoaderCell, { staffId, roleKey: "dsp", compact: true }),
            ),
            surface(
              "team-compliance",
              h(Hub.TeamComplianceTab, {
                session: HR_SESSION,
                store,
                staffList,
                canManage: false,
              }),
            ),
            surface("overview-house", houseCard()),
            surface("scheduling", h(Verdict.AssigneeReadinessFlag, { staffId, roleKey: "dsp" })),
          ),
          additionalStaffId && h(
            DataContext.Provider,
            { value: { ...dataValue(manager), workspace } },
            surface("manager-overview-house", houseCard()),
          ),
          h(
            DataContext.Provider,
            { value: dataValue(self) },
            surface("my-compliance", h(Hub.MyComplianceTab, { session: self, store })),
            surface("overview-card", h(Overview.default, { onView: () => {} })),
          ),
        ),
      );
    });
    await settle();
    // Team Compliance is read at the staff member's own row (the header
    // carries a team count sentence that is not this person's verdict).
    const text = (name: string) =>
      container.querySelector(
        name === "team-compliance"
          ? `[data-surface="team-compliance"] tr[data-staff-id="${staffId}"]`
          : `[data-surface="${name}"]`,
      )?.textContent ?? "";
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { store, container, text, cleanup };
  }

  const VERDICT_SURFACES = [
    "staff-list",
    "team-compliance",
    "my-compliance",
    "overview-card",
    "scheduling",
  ] as const;

  it("shows mixed house readiness counts to HR and keeps the register in the manager view", async () => {
    const staffId = "staff-ready";
    const world = makeWorld(staffId, { cprOnFile: true, resume: "verified" });
    const view = await mountSurfaces(staffId, world, "staff-not-ready");
    try {
      const readiness = /Team readiness: 1 of 2 staff READY · 1 NOT READY/;
      assert.match(view.text("overview-house"), readiness);
      assert.match(view.text("manager-overview-house"), readiness);
      const hrCard = view.container.querySelector('[data-surface="overview-house"] .house-compliance-card');
      const managerCard = view.container.querySelector('[data-surface="manager-overview-house"] .house-compliance-card');
      assert.ok(hrCard);
      assert.ok(managerCard);
      assert.equal(hrCard.querySelector(".badge, .house-compliance-score, .status-mix, .house-compliance-empty"), null);
      assert.match(managerCard.querySelector(".house-compliance-score")?.textContent ?? "", /100% current · 1 of 1 requirements complete/);
      assert.ok(managerCard.querySelector('[aria-label^="Requirement status mix"]'));
      assert.match(
        view.container.querySelector('[data-surface="team-compliance"]')?.textContent ?? "",
        /1 of 2 NOT READY to work/,
      );
    } finally {
      await view.cleanup();
    }
  });

  // T170 (partner QA, 2026-12-10): Programs Overview said "Team readiness
  // unavailable or no staff population in this scope" for both houses
  // while Team Compliance listed every staff member. The house cards read
  // the raw roster by home house and never showed the rest; both surfaces
  // now count the same population, and the house cards reconcile with it.
  it("Team Compliance and the house cards count the same staff population (T170)", async () => {
    const staffId = "staff-ready";
    const world = makeWorld(staffId, { cprOnFile: true, resume: "verified" });
    const view = await mountSurfaces(staffId, world, "staff-not-ready", {
      unhousedStaffId: "staff-no-home",
      emptySite: { id: "site-2", name: "Home 2" },
    });
    try {
      const team = view.container.querySelector('[data-surface="team-compliance"]')?.textContent ?? "";
      const house = view.container.querySelector('[data-surface="overview-house"]')?.textContent ?? "";
      // Team Compliance: all three staff.
      assert.match(team, /2 of 3 NOT READY to work/);
      // The house with home staff reports them; the population line covers
      // all three, with the unhoused one named — the same 2 of 3.
      assert.match(house, /Team readiness: 1 of 2 staff READY · 1 NOT READY/);
      assert.match(house, /Across all 3 staff in Team Compliance \(2 with a home house, 1 with no home house set\)/);
      assert.match(house, /2 of 3 NOT READY to work/);
      // A house nobody calls home says so — never the old ambiguous line.
      assert.match(house, /No staff have Home 2 as their home house\. 1 of the 3 staff Team Compliance counts have no home house set/);
      assert.doesNotMatch(house, /unavailable or no staff population/);
      const population = view.container.querySelector('[data-surface="overview-house"] .house-compliance-population');
      assert.equal(population?.getAttribute("data-population-total"), "3");
    } finally {
      await view.cleanup();
    }
  });

  it("an unmet requirement shows NOT READY with that requirement named, on every surface", async () => {
    const staffId = "staff-unmet";
    const world = makeWorld(staffId, { cprOnFile: false, resume: "verified" });
    const view = await mountSurfaces(staffId, world);
    try {
      for (const name of VERDICT_SURFACES) {
        const text = view.text(name);
        assert.match(text, /NOT READY/, `${name} shows NOT READY`);
        if (name === "staff-list") {
          // The dense Staff list names the requirement; the full reason
          // rides in the cell's tooltip.
          assert.match(text, /CPR certification/, `${name} names the unmet requirement`);
          const inline = view.container.querySelector(
            '[data-surface="staff-list"] .readiness-reasons-inline',
          );
          assert.equal(inline?.getAttribute("title"), "CPR certification — No evidence on file");
        } else if (name === "my-compliance") {
          // T172/F-PLA-1: the tab's verdict line is compact (first reason
          // + count) and the full population list below carries each
          // item's evidence line, so the donut is not pushed below a
          // duplicate list.
          assert.match(text, /NOT READYCPR certification/, `${name} names the unmet requirement`);
          assert.match(text, /CPR certificationcertificate · No evidence on file/, `${name} lists it with its evidence line`);
        } else {
          assert.match(text, /CPR certification — No evidence on file/, `${name} names the unmet requirement`);
        }
        assert.doesNotMatch(
          text,
          name === "staff-list" ? /Resume/ : /Resume on file —/,
          `${name} names only the unmet requirement`,
        );
      }
      assert.match(view.text("overview-house"), /Team readiness: 0 of 1 staff READY · 1 NOT READY/);
    } finally {
      await view.cleanup();
    }
  });

  it("My Compliance draws the readiness donut with the same figure as the Dashboard card", async () => {
    const staffId = "staff-donut";
    const world = makeWorld(staffId, { cprOnFile: false, resume: "verified" });
    const view = await mountSurfaces(staffId, world);
    try {
      const hubDonut = view.container.querySelector(
        '[data-surface="my-compliance"] .hub-compliance-donut figure.status-mix',
      );
      assert.ok(hubDonut, "My Compliance renders the shared ReadinessDonut");
      assert.match(hubDonut.getAttribute("aria-label") ?? "", /^Ready to work requirements status mix\./);
      const center = hubDonut.querySelector(".status-mix-total")?.textContent ?? "";
      const cardPercent = view.container.querySelector(
        '[data-surface="overview-card"] .personal-compliance-score strong',
      )?.textContent ?? "";
      assert.match(center, /^\d+%$/);
      assert.equal(center, cardPercent, "Hub donut and Dashboard card show the same percentage");
      // Status is carried in text, not colour alone.
      assert.match(hubDonut.textContent ?? "", /Current.*Due soon.*Missing or expired/);
    } finally {
      await view.cleanup();
    }
  });

  it("an HR-entered valid record shows as valid in the self-view, exactly as HR sees it (H-19)", async () => {
    const staffId = "staff-hr-entered";
    const world = makeWorld(staffId, { cprOnFile: true, resume: "verified" });
    const view = await mountSurfaces(staffId, world);
    try {
      const mine = view.text("my-compliance");
      assert.match(mine, /CPR certification/);
      assert.match(mine, /CPR & First Aid — current through 2027-12-01/);
      assert.doesNotMatch(mine, /No evidence on file/);
      assert.doesNotMatch(mine, /missing or expired/);
      // HR's matrix cell for the same record says the same thing.
      const cprCell = view.container.querySelector(
        '[data-surface="team-compliance"] td[title^="CPR certification"]',
      );
      assert.ok(cprCell, "Team Compliance renders the CPR cell");
      assert.match(cprCell.getAttribute("title") ?? "", /complete \(CPR & First Aid — current through 2027-12-01\)/);
      // And the one verdict agrees everywhere.
      for (const name of VERDICT_SURFACES.filter((n) => n !== "scheduling")) {
        assert.match(view.text(name), /READY/, `${name} shows the verdict`);
        assert.doesNotMatch(view.text(name), /NOT READY/, `${name} is READY`);
      }
      assert.equal(view.text("scheduling"), "", "no scheduling flag for a READY staff member");
      assert.match(view.text("overview-house"), /Team readiness: 1 of 1 staff READY · 0 NOT READY/);
    } finally {
      await view.cleanup();
    }
  });

  it("HR verifying a requirement flips the verdict on every surface in the same session (H-18)", async () => {
    const staffId = "staff-verify";
    const world = makeWorld(staffId, { cprOnFile: true, resume: "on_file" });
    const view = await mountSurfaces(staffId, world);
    try {
      for (const name of VERDICT_SURFACES) {
        const text = view.text(name);
        assert.match(text, /NOT READY/, `${name} starts NOT READY`);
        assert.match(text, /Resume on file/, `${name} names the unverified requirement`);
      }
      assert.match(view.text("overview-house"), /Team readiness: 0 of 1 staff READY · 1 NOT READY/);

      // HR verifies on the Binder Board — through the store, nothing else.
      await React.act(async () => {
        await view.store.verifyBinderDocument(`doc-${staffId}`, "HR viewer");
      });
      await settle();

      for (const name of VERDICT_SURFACES.filter((n) => n !== "scheduling")) {
        const text = view.text(name);
        assert.doesNotMatch(text, /NOT READY/, `${name} flipped without a reload`);
        assert.match(text, /READY/, `${name} now shows READY`);
        assert.doesNotMatch(text, /Resume on file —/, `${name} dropped the met requirement`);
      }
      assert.equal(view.text("scheduling"), "", "the scheduling flag clears");
      assert.match(view.text("overview-house"), /Team readiness: 1 of 1 staff READY · 0 NOT READY/);
      const resumeCell = view.container.querySelector(
        '[data-surface="team-compliance"] td[title^="Resume on file"]',
      );
      assert.match(resumeCell?.getAttribute("title") ?? "", /complete/);
    } finally {
      await view.cleanup();
    }
  });
  /** `count` unmet required hiring documents (no wallet file for any). */
  function manyUnmet(count: number): BinderTemplateSection[] {
    return [
      {
        key: "hiring",
        title: "Hiring packet",
        items: Array.from({ length: count }, (_, i) => ({
          key: `hire-${i + 1}`,
          label: `Hiring document ${i + 1}`,
          kind: "document" as const,
          matchKeys: [],
        })),
      },
    ];
  }

  it("T172: My Compliance donut total, list length and verdict count are one population, donut above the list", async () => {
    const staffId = "staff-many";
    // DSP-shaped: CPR requirement unmet + 32 unmet binder documents = 33.
    const world = makeWorld(staffId, {
      cprOnFile: false,
      resume: "verified",
      sections: manyUnmet(32),
      requirements: [REQUIREMENTS[0]],
    });
    const view = await mountSurfaces(staffId, world);
    try {
      const tab = view.container.querySelector('[data-surface="my-compliance"]')!;
      const donut = tab.querySelector(".hub-compliance-donut figure.status-mix");
      assert.ok(donut, "the donut renders beside the list");
      assert.match(donut.getAttribute("aria-label") ?? "", /Missing or expired 33 \(100%\)/);
      const rows = tab.querySelectorAll('ul[aria-label="My readiness items"] > li');
      assert.equal(rows.length, 33, "the list holds the same 33 items");
      assert.match(tab.textContent ?? "", /0 of 33 complete · 33 items need your attention/);
      assert.match(tab.textContent ?? "", /NOT READYCPR certification · \+32 more/);
      assert.doesNotMatch(tab.textContent ?? "", /No requirements assigned/);
      // F-PLA-1: the donut precedes the list in reading order.
      const list = tab.querySelector('ul[aria-label="My readiness items"]')!;
      assert.ok(donut.compareDocumentPosition(list) & 4, "donut comes before the list");
      // The Overview card counts the same population.
      assert.match(view.text("overview-card"), /0 of 33 complete/);
    } finally {
      await view.cleanup();
    }
  });

  it("T185/T189: an HR-shaped seat (no requirement, binder items) gets the donut and no 'nothing assigned' copy", async () => {
    const staffId = "staff-hr-shaped";
    const world = makeWorld(staffId, {
      cprOnFile: false,
      resume: "verified",
      sections: manyUnmet(34),
      requirements: [],
    });
    const view = await mountSurfaces(staffId, world);
    try {
      const tab = view.container.querySelector('[data-surface="my-compliance"]')!;
      assert.ok(tab.querySelector(".hub-compliance-donut figure.status-mix"), "donut renders for 0 requirements");
      assert.equal(tab.querySelectorAll('ul[aria-label="My readiness items"] > li').length, 34);
      for (const name of ["my-compliance", "overview-card"]) {
        assert.doesNotMatch(view.text(name), /No requirements assigned|readiness is not assessed/i, name);
        assert.match(view.text(name), /0 of 34 complete/, name);
      }
    } finally {
      await view.cleanup();
    }
  });

  it("T185: a genuinely empty seat shows the empty ring and the not-assessed copy together", async () => {
    const staffId = "staff-empty";
    const world = makeWorld(staffId, { cprOnFile: false, resume: "verified", sections: [], requirements: [] });
    const view = await mountSurfaces(staffId, world);
    try {
      const tab = view.container.querySelector('[data-surface="my-compliance"]')!;
      const donut = tab.querySelector(".hub-compliance-donut figure.status-mix");
      assert.ok(donut, "empty ring, never absent");
      assert.match(donut.getAttribute("aria-label") ?? "", /Current 0 \(0%\)/);
      assert.match(tab.textContent ?? "", /No requirements assigned/);
      assert.match(tab.textContent ?? "", /readiness is not assessed/);
    } finally {
      await view.cleanup();
    }
  });
});
