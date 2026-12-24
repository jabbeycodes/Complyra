import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Medication } from "../data/chart";
import { projectMedInventory } from "../data/medInventory";
import { centralTodayIso } from "../data/menuRecords";
import type { MedInventoryView, SessionUser } from "../data/types";
import type { WorkspaceIndividual } from "./mobile/types";

/**
 * T746 (design audit P0): before a dose is recorded, staff must be able to
 * check who it is for, allergies, dose, route, time and directions. Pinned on
 * the phone MAR (pass card, open pass, dose form, PRN form) and the chart MAR.
 */
const TODAY = centralTodayIso();

const base: Medication = {
  id: "med-1",
  agencyId: "a",
  individualId: "ind-1",
  name: "Simulamine",
  strength: "10 mg tablet",
  kind: "scheduled",
  controlled: false,
  pillsPerDay: 1,
  remainingPills: 30,
  lastDeliveryOn: null,
  lastCountdownOn: null,
};

function viewOf(med: Partial<Medication>, doseTimes: string[]): MedInventoryView {
  const view = projectMedInventory({
    med: { ...base, ...med },
    inventory: null,
    deliveries: [],
    prnDoses: [],
    doseExceptions: [],
    today: TODAY,
  });
  return { ...view, doseTimes };
}

const VIEWS = [
  viewOf({ route: "By mouth", directions: "One tablet with food" }, ["08:00"]),
  viewOf({ id: "med-2", name: "Testolol", strength: "5 mg" }, ["08:00"]),
  viewOf({ id: "med-3", name: "Asneedia", strength: "2 mg", kind: "prn", route: "Under the tongue", directions: "One every 6 hours as needed" }, []),
];

const PERSON = {
  id: "ind-1",
  name: "Fixture Person",
  site: "Fixture Home",
  siteId: "s1",
  profile: { allergies: [{ allergen: "Penicillin", reaction: "Hives", status: "active" }] },
} as unknown as WorkspaceIndividual;

const session = {
  userId: "u-hm",
  agencyId: "a",
  roleKey: "house_manager",
  fullName: "Hollis Manager",
} as unknown as SessionUser;

const api = new Proxy(
  {
    getMedInventory: async () => VIEWS,
    getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
  } as Record<string, () => Promise<unknown>>,
  { get: (target, prop: string) => target[prop] ?? (async () => []) },
);

describe("T746: verify before recording (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let MobileMar: typeof import("./mobile/MobileMar").default;
  let MarCard: typeof import("./MarCard").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
      "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
      "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter", "AbortController", "AbortSignal",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = dom.window.Element.prototype as unknown as Record<string, unknown>;
    element.getAnimations = () => [];
    // A promise, as current browsers return: an effect must not hand it back.
    element.scrollIntoView = () => Promise.resolve();
    element.checkVisibility = () => true;
    element.showPopover = () => {};
    element.hidePopover = () => {};
    setGlobal("matchMedia", (query: string) => ({
      matches: false, media: query, addEventListener() {}, removeEventListener() {},
    }));
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    MobileMar = (await import("./mobile/MobileMar")).default;
    MarCard = (await import("./MarCard")).default;
  });
  after(() => dom.window.close());

  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

  async function mount(node: import("react").ReactNode) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session, workspace: null, loading: false, error: "" } as never },
          node,
        ),
      );
      await settle();
    });
    return {
      container,
      done: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  async function click(el: Element | null | undefined, label: string) {
    assert.ok(el, `missing: ${label}`);
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  const phone = () =>
    mount(
      React.createElement(MobileMar, {
        api: api as never,
        session,
        people: [PERSON],
        onOpenChart: () => {},
      }),
    );
  const before_ = (first: Element, second: Element) =>
    Boolean(first.compareDocumentPosition(second) & 4);
  const byText = (root: Element, text: string) =>
    [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);

  it("the pass card shows every medication's dose, route and directions before it is opened", async () => {
    const { container, done } = await phone();
    await click(container.querySelector(".msh-person-row"), "person");
    const card = container.querySelector(".msh-tl-button")!.textContent ?? "";
    // T757: each fact carries its own label, and a missing one says so.
    for (const fact of [
      "Scheduled time 8:00 AM",
      "Simulamine Dose 10 mg tablet Route By mouth Directions One tablet with food",
      "Testolol Dose 5 mg Route Not on file Directions Not on file",
    ]) {
      assert.ok(card.includes(fact), `${fact} in: ${card}`);
    }
    await done();
  });

  it("the dose form puts person, allergy, dose, route, time and directions ahead of every control", async () => {
    const { container, done } = await phone();
    await click(container.querySelector(".msh-person-row"), "person");
    await click(container.querySelector(".msh-tl-button"), "pass");
    const row = container.querySelector(".msh-med-main")!;
    assert.ok(
      row.textContent?.includes(
        "Dose 10 mg tablet Route By mouth Scheduled time 8:00 AM Central Directions One tablet with food",
      ),
      row.textContent ?? "",
    );
    // A missing fact is named and does not stop the dose from being recorded.
    const gap = container.querySelectorAll<HTMLButtonElement>(".msh-med-main")[1];
    assert.ok(gap.textContent?.includes("Route Not on file"), gap.textContent ?? "");
    assert.equal(gap.disabled, false);
    await click(row, "med row");
    const form = container.querySelector("form.msh-form")!;
    const check = form.querySelector(".med-verify");
    assert.ok(check, "the form carries the check panel");
    const text = check!.textContent ?? "";
    for (const fact of ["Fixture Person", "Allergic to Penicillin (Hives)", "Simulamine", "10 mg tablet", "By mouth", "8:00 AM", "One tablet with food"]) {
      assert.ok(text.includes(fact), `${fact} in: ${text}`);
    }
    for (const control of form.querySelectorAll("button, input, textarea, select")) {
      assert.ok(before_(check!, control), `check panel precedes ${control.outerHTML}`);
    }
    assert.equal(document.activeElement, form.querySelector(".msh-form-title"), "opens at the check, not mid-form");
    assert.equal(container.querySelectorAll(".allergy-line").length, 1, "one allergy warning, not two");
    await click(byText(form, "Back"), "Back");
    assert.ok(container.querySelector(".allergy-line"), "the warning is still on the pass");
    await done();
  });

  it("the PRN form shows the same check before the reason box", async () => {
    const { container, done } = await phone();
    await click(container.querySelector(".msh-person-row"), "person");
    await click(byText(container, "PRN"), "PRN tab");
    assert.ok(container.textContent?.includes("Dose 2 mg Route Under the tongue Directions One every 6 hours as needed"));
    await click(byText(container, "Log dose"), "Log dose");
    const form = container.querySelector("form.msh-form")!;
    const text = form.querySelector(".med-verify")?.textContent ?? "";
    for (const fact of ["Fixture Person", "Allergic to Penicillin", "2 mg", "Under the tongue", "One every 6 hours as needed"]) {
      assert.ok(text.includes(fact), `${fact} in: ${text}`);
    }
    assert.notEqual(document.activeElement?.tagName, "TEXTAREA", "the keyboard does not cover the check");
    await done();
  });

  it("the chart MAR shows allergy, dose, route and directions ahead of the outcome buttons", async () => {
    const { container, done } = await mount(
      React.createElement(MarCard, {
        individualId: "ind-1",
        individualName: "Fixture Person",
        profile: PERSON.profile,
      }),
    );
    const band = container.querySelector(".mar-person")!;
    assert.ok(band.textContent?.includes("Allergic to Penicillin (Hives)"), band.textContent ?? "");
    const row = container.querySelector(".mar-row")!;
    const facts = row.querySelector(".med-facts")!;
    for (const fact of ["10 mg tablet", "By mouth", "One tablet with food"]) {
      assert.ok(facts?.textContent?.includes(fact), `${fact} in: ${row.textContent}`);
    }
    assert.ok(before_(facts, byText(row, "Given")!), "facts precede Given");
    assert.ok(container.querySelector(".mar-prn-row")?.textContent?.includes("Under the tongue"));
    await done();
  });
});
