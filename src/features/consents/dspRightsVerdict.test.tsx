import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";
import type { ConsentRecord } from "../../data/consents";

/**
 * PR #323 fix-forward, rendered through the real useConsentCoverage hook.
 * DSPs cannot read rights packets, so the page may not flag anyone over
 * Rights for them, nor say in words that a rights packet is current.
 * coverageRows is tested on its own in consentsView.test.ts; the defect was
 * in what the hook passed to it.
 */
describe("Rights & consents page: Rights verdicts by role (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let ConsentsWorkspace: typeof import("./ConsentsWorkspace").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLAnchorElement",
      "HTMLDetailsElement", "HTMLFormElement", "HTMLFieldSetElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent",
      "ShadowRoot", "DocumentFragment",
    ]) setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ConsentsWorkspace = (await import("./ConsentsWorkspace")).default;
  });
  // Unmounted here, so one failing test cannot leave its page behind for the next.
  let unmount: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await unmount?.();
    unmount = null;
    document.body.replaceChildren();
  });
  after(() => dom.window.close());

  /** The demo agency with every required consent in force and no rights packet on file. */
  async function openPage(username: string) {
    const db = structuredClone(createEvergreenSeed());
    db.rightsPackets = [];
    db.consentPackets = [];
    const api = new LocalApi(new MemoryStore(db));
    const session = (await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD })) as SessionUser;
    const year = new Date().getFullYear();
    const { types } = await api.getConsents();
    db.consentRevocations = [];
    db.consents = db.individuals.flatMap((person) => types.filter((t) => t.required).map((type): ConsentRecord => ({
      id: `${person.id}:${type.id}`, individualId: person.id, typeId: type.id, covers: "x", giver: "individual", giverName: "Test Signer",
      relationship: "Self", signedOn: `${year - 1}-01-01`, effectiveOn: `${year - 1}-01-01`, reviewOn: `${year + 2}-01-01`, supersedesId: null,
      agencyId: person.agencyId, createdBy: "u", createdAt: `${year - 1}-01-01T00:00:00Z`, activatedBy: "u", activatedAt: `${year - 1}-01-01T00:00:00Z`,
    })));
    const workspace = await api.loadWorkspace(session);
    const value = {
      api, session, workspace, loading: false, loadStalled: false, error: "", usingHostedBackend: false,
      signIn: async () => {}, changePassword: async () => {}, signOut: async () => {}, deleteAccount: async () => {}, refresh: async () => {},
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    unmount = () => React.act(async () => root.unmount());
    await React.act(async () => {
      root.render(React.createElement(DataContext.Provider, { value: value as never }, React.createElement(ConsentsWorkspace)));
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    const click = async (el: Element | null | undefined) => {
      assert.ok(el, "element to click");
      await React.act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
    };
    const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";
    const showAll = () => click([...container.querySelectorAll("button")].find((b) => /^All/.test(b.textContent ?? "")));
    return { container, text, click, showAll };
  }

  it("a DSP is told about consents only: nobody flagged over Rights, no words about a rights packet", async () => {
    const page = await openPage("alex.morgan");
    assert.match(page.text(".cw-summary"), /[1-9]\d* Individuals? · 0 need action/);
    assert.match(page.text(".cw-empty"), /Nothing needs action.*Every required consent in this view is current\./);
    assert.doesNotMatch(page.text(".cw-empty"), /rights packet|signature request/i);
    await page.showAll();
    assert.ok(page.container.querySelector(".cw-row"));
    assert.equal(page.container.querySelector('[data-label="Rights packet"]'), null);
    await page.click(page.container.querySelector(".cw-name"));
    assert.match(page.text(".cx-next"), /^Required consents are current/);
    assert.doesNotMatch(page.text(".cx-next"), /Everything|Rights/);
  });

  it("a house manager, who can read packets, still sees each one as not yet signed", async () => {
    const page = await openPage("james.wilson");
    const rows = page.container.querySelectorAll(".cw-row");
    assert.ok(rows.length > 0);
    assert.match(page.text(".cw-summary"), new RegExp(`${rows.length} Individuals? · 0 fully current · ${rows.length} needs? action`));
    for (const row of rows) assert.match(row.querySelector('[data-label="Rights packet"]')?.textContent ?? "", /Not yet signed/);
    await page.click(page.container.querySelector(".cw-name"));
    assert.match(page.text(".cx-next"), /Start this year.s Rights packet/);
  });
});
