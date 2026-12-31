/**
 * T43 / T44 regression: one house, one score, on every surface.
 *
 * Partner QA found the same house's score differing by tab: the
 * program-site page first showed a partial requirements-only figure with
 * a "consent records are still loading" caveat, while a later look
 * showed the combined requirements-and-consents figure. This suite mounts
 * the REAL surfaces over one LocalApi seed:
 * - the program-site page hero on its Overview tab and its House Card tab,
 * - the Overview (Dashboard) program-site card and house donut card,
 * and checks (1) once loaded they all render the identical percent and
 * the same "X of N" basis, which matches the shared pool's arithmetic
 * (pending review in the denominator — Phase 7, T44); and (2) while the
 * consent register is still loading, none of them renders a percent.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { ConsentScoreInput } from "./consentCompliance";
import type { Requirement } from "../../domain";

const LOGIN = { agencyCode: "EVERGREEN-MO", username: "sarah.mitchell", password: "Evergreen!demo1" };

describe("T43: the house score is one number on every surface", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let SiteDetailPage: typeof import("../siteDetail/SiteDetailPage").default;
  let Dashboard: typeof import("../../Dashboard").default;
  let housePool: typeof import("./houseCompliance").housePool;
  let consentRequirementItems: typeof import("./consentCompliance").consentRequirementItems;
  let LocalApi: typeof import("../../data/localApi").LocalApi;
  let MemoryStore: typeof import("../../data/localApi").MemoryStore;
  let createEvergreenSeed: typeof import("../../data/seed").createEvergreenSeed;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("localStorage", dom.window.localStorage);
    setGlobal("sessionStorage", dom.window.sessionStorage);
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
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ default: SiteDetailPage } = await import("../siteDetail/SiteDetailPage"));
    ({ default: Dashboard } = await import("../../Dashboard"));
    ({ housePool } = await import("./houseCompliance"));
    ({ consentRequirementItems } = await import("./consentCompliance"));
    ({ LocalApi, MemoryStore } = await import("../../data/localApi"));
    ({ createEvergreenSeed } = await import("../../data/seed"));
  });

  after(() => {
    dom.window.close();
  });

  async function world() {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = await api.signIn(LOGIN);
    const workspace = await api.loadWorkspace(session);
    const site = workspace.sites.find((row) => workspace.requirements.some((r) => r.site === row.name))!;
    // One item in this house waits for review, so the T44 arithmetic
    // (pending review counts in the denominator) is exercised.
    const firstAtSite = workspace.requirements.findIndex((r) => r.site === site.name);
    workspace.requirements[firstAtSite] = { ...workspace.requirements[firstAtSite], status: "Pending review" };
    return { api, session, workspace, site };
  }

  /** The LocalApi with getConsents held open forever (a slow register). */
  function stalledConsents(api: ComplyraApi): ComplyraApi {
    return new Proxy(api, {
      get(target, prop, receiver) {
        if (prop === "getConsents") return () => new Promise(() => {});
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  function dataValue(api: ComplyraApi, session: SessionUser, workspace: WorkspaceView) {
    return {
      api, session, workspace, viewer: null, loading: false, loadStalled: false, error: "",
      usingHostedBackend: false,
      signIn: async () => {}, changePassword: async () => {}, signOut: async () => {},
      deleteAccount: async () => {}, refresh: async () => {},
    };
  }

  async function settle() {
    for (let i = 0; i < 8; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  async function mount(node: React.ReactNode) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => root.render(node));
    await settle();
    return {
      container,
      cleanup: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  function siteDetail(api: ComplyraApi, session: SessionUser, workspace: WorkspaceView, siteId: string) {
    return React.createElement(
      DataContext.Provider,
      { value: dataValue(api, session, workspace) },
      React.createElement(SiteDetailPage, { siteId, onBack: () => {}, onOpenIndividual: () => {} }),
    );
  }

  function dashboard(
    api: ComplyraApi,
    session: SessionUser,
    workspace: WorkspaceView,
    siteName: string,
    consentScore: ConsentScoreInput,
  ) {
    return React.createElement(
      DataContext.Provider,
      { value: dataValue(api, session, workspace) },
      React.createElement(Dashboard, {
        items: workspace.requirements,
        allItems: workspace.requirements,
        consentScore,
        activity: [],
        sites: workspace.sites,
        siteReviews: workspace.siteReviews,
        individuals: workspace.individuals,
        site: "All sites",
        personalItems: [],
        onOpenTask: () => undefined,
        showCoverageBoard: false,
        onSite: () => {},
        onNavigate: () => {},
        onRequirement: () => {},
        onOpenPerson: () => {},
        onCopilot: () => {},
      }),
    );
  }

  const heroScore = (container: HTMLElement) =>
    container.querySelector(".site-hero-score")?.textContent ?? "";
  const siteCard = (container: HTMLElement, name: string) =>
    [...container.querySelectorAll(".site-score-card")].find((el) => el.querySelector("strong")?.textContent === name)?.textContent ?? "";
  const houseDonutCard = (container: HTMLElement, name: string) =>
    [...container.querySelectorAll(".house-compliance-card")].find((el) => el.querySelector(".house-compliance-name")?.textContent === name)?.textContent ?? "";
  const percents = (text: string) => text.match(/\d+%/g) ?? [];

  it("loaded: the site page hero (Overview and House Card tabs) and the Overview cards render the identical score and basis", async () => {
    const { api, session, workspace, site } = await world();
    const register = await api.getConsents();
    const consentScore: ConsentScoreInput = {
      kind: "ready",
      items: consentRequirementItems(register, new Map(workspace.sites.map((s) => [s.id, s.name] as const))),
    };
    // The shared pool's own arithmetic — the expected figure.
    const { population } = housePool(site.name, workspace.requirements, consentScore);
    assert.equal(population.final, true);
    assert.ok(population.includesConsents, "fixture house must score consents too");
    assert.ok(population.review >= 1, "fixture house must hold a pending-review item");
    const expected = `${population.score}%`;
    const basis = `${population.done} of ${population.total} requirements and consents complete`;
    // T44: the percent is exactly done ÷ total, and total is the donut's
    // whole pool (pending review included).
    assert.equal(population.score, Math.round((population.done / population.total) * 100));
    const pool = housePool(site.name, workspace.requirements, consentScore).items as Requirement[];
    assert.equal(population.total, pool.length);

    // Program-site page, Overview tab (the default tab).
    const page = await mount(siteDetail(api, session, workspace, site.id));
    const overviewTabHero = heroScore(page.container);
    assert.ok(overviewTabHero.includes(expected), `site page Overview tab hero: ${overviewTabHero}`);
    assert.ok(overviewTabHero.includes(basis), `site page hero states the basis: ${overviewTabHero}`);
    // The donut in the hero counts the same pool.
    assert.match(page.container.querySelector(".site-hero-dash .status-mix")?.getAttribute("aria-label") ?? "", /^Requirements and consents status mix/);
    assert.equal(page.container.querySelector(".site-hero-dash .status-mix-total")?.textContent, expected, "the ring shows the same score");

    // Switch to the House Card tab: the hero is the same house's same score.
    const houseCardTab = page.container.querySelector<HTMLElement>("#sited-tab-housecard");
    assert.ok(houseCardTab, "House Card tab is present for this role");
    await React.act(async () => {
      houseCardTab!.click();
    });
    await settle();
    assert.ok(page.container.querySelector("#sited-tab-housecard[aria-selected='true']"), "House Card tab selected");
    assert.ok(percents(overviewTabHero).every((p) => p === expected), `hero shows only the one score: ${overviewTabHero}`);
    const houseCardTabHero = heroScore(page.container);
    assert.equal(houseCardTabHero, overviewTabHero, "hero is identical on the Overview and House Card tabs");
    await page.cleanup();

    // Overview (Dashboard): the program-site card and the house donut card.
    const overview = await mount(dashboard(api, session, workspace, site.name, consentScore));
    const card = siteCard(overview.container, site.name);
    assert.ok(percents(card).length > 0, `Overview site card shows a score: ${card}`);
    assert.ok(percents(card).every((p) => p === expected), `Overview site card: ${card}`);
    assert.ok(card.includes(basis), `Overview site card states the basis: ${card}`);
    const donutCard = houseDonutCard(overview.container, site.name);
    assert.ok(donutCard, "house donut card rendered for an administrator");
    assert.ok(donutCard.includes(expected), `Overview house donut card: ${donutCard}`);
    const donutScoreLine = [...overview.container.querySelectorAll(".house-compliance-card")]
      .find((el) => el.querySelector(".house-compliance-name")?.textContent === site.name)
      ?.querySelector(".house-compliance-score")?.textContent ?? "";
    assert.deepEqual(percents(donutScoreLine), [expected], `house donut score line: ${donutScoreLine}`);
    // Its donut counts the same pool the score divides by.
    assert.match(donutCard, new RegExp(`${population.score}%current`), "the ring shows the same score");
    assert.ok(donutCard.includes(basis), `Overview house donut card basis: ${donutCard}`);
    await overview.cleanup();
  });

  it("mid-load: while consent records are still loading, no surface renders a partial score", async () => {
    const { api, session, workspace, site } = await world();
    const slow = stalledConsents(api);

    const page = await mount(siteDetail(slow, session, workspace, site.id));
    const hero = page.container.querySelector(".site-hero")?.textContent ?? "";
    assert.deepEqual(percents(heroScore(page.container)), [], `hero score while loading: ${heroScore(page.container)}`);
    assert.match(heroScore(page.container), /Loading/);
    assert.doesNotMatch(hero, /Requirement register only/);
    assert.match(hero, /Consent records are still loading/);
    // The hero donut shows a loading ring, not the partial pool's count.
    assert.equal(page.container.querySelector(".site-hero-dash .status-mix-total"), null);
    assert.equal(page.container.querySelector(".site-hero-dash .status-mix-legend"), null);
    await page.cleanup();

    const overview = await mount(dashboard(slow, session, workspace, site.name, { kind: "unknown", reason: "loading" }));
    const card = siteCard(overview.container, site.name);
    assert.ok(card, "site card rendered");
    assert.deepEqual(percents(card), [], `Overview site card while loading: ${card}`);
    assert.match(card, /Loading/);
    const agencyStat = overview.container.querySelector(".stat-card .stat-value")?.textContent ?? "";
    assert.doesNotMatch(agencyStat, /\d/, `agency score while loading: ${agencyStat}`);
    const agencyHero = overview.container.querySelector(".agency-hero-score")?.textContent ?? "";
    assert.doesNotMatch(agencyHero, /\d+%/);
    assert.equal(overview.container.querySelector(".status-mix-panel .status-mix-total"), null);
    const donutCard = houseDonutCard(overview.container, site.name);
    assert.ok(donutCard, "house donut card rendered for an administrator");
    assert.deepEqual(percents(donutCard), [], `house donut card while loading: ${donutCard}`);
    await overview.cleanup();
  });

  it("failed load: the register failing is reported as unavailable, never as still loading", async () => {
    const { api, session, workspace, site } = await world();
    const overview = await mount(dashboard(api, session, workspace, site.name, { kind: "unknown", reason: "error" }));
    const card = siteCard(overview.container, site.name);
    assert.deepEqual(percents(card), []);
    assert.match(card, /Unavailable/);
    assert.match(card, /could not load/);
    assert.doesNotMatch(card, /still loading|appears once/);
    await overview.cleanup();
  });
});
