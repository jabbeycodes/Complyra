import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

/**
 * X8 (live test of the hosted app): weight had no tracker of its own, and
 * the seizure log could only record a seizure, never a "no seizure
 * activity" observation. This renders the real section against the demo
 * workspace signed in as a DSP. (History showing every entered value and
 * the audited Edit are covered against main's T493 cards in
 * healthLogTrust.test.tsx; the vitals case here stays as an X8
 * regression.)
 */

describe("HealthTrackSection (X8)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Section: typeof import("./HealthTrackSection").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, {
        value,
        configurable: true,
        writable: true,
      });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal(
      "requestAnimationFrame",
      dom.window.requestAnimationFrame.bind(dom.window),
    );
    setGlobal(
      "cancelAnimationFrame",
      dom.window.cancelAnimationFrame.bind(dom.window),
    );
    for (const name of [
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFormElement",
      "HTMLLabelElement",
      "HTMLOptionElement",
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
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    const win = dom.window as unknown as {
      Element: { prototype: Record<string, unknown> };
    };
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    Section = (await import("./HealthTrackSection")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => {
    dom.window.close();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

  async function click(el: Element) {
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  /** The control inside the label whose own text starts with `text`. */
  function control(scope: ParentNode, text: string): HTMLInputElement | null {
    const label = [...scope.querySelectorAll("label")].find((l) =>
      (l.firstChild?.textContent ?? l.textContent ?? "").trim().startsWith(text),
    );
    return (label?.querySelector("input, select, textarea") as HTMLInputElement) ?? null;
  }

  async function type(scope: ParentNode, text: string, value: string) {
    const el = control(scope, text);
    assert.ok(el, `a "${text}" field renders`);
    const w = dom.window;
    const isSelect = el instanceof w.HTMLSelectElement;
    const proto = isSelect
      ? w.HTMLSelectElement.prototype
      : el instanceof w.HTMLTextAreaElement
        ? w.HTMLTextAreaElement.prototype
        : w.HTMLInputElement.prototype;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new w.Event(isSelect ? "change" : "input", { bubbles: true }));
      await settle();
    });
  }

  async function submit(form: Element) {
    await React.act(async () => {
      form.dispatchEvent(
        new dom.window.Event("submit", { bubbles: true, cancelable: true }),
      );
      await settle();
    });
    await settle();
  }

  /** The tracker card whose title is exactly `title`. */
  const cardTitled = (scope: ParentNode, title: string) =>
    [...scope.querySelectorAll(".record-row.health-entry")].find(
      (row) => row.querySelector("strong")?.textContent === title,
    ) as HTMLElement | undefined;

  const login = (username: string) => ({
    agencyCode: DEMO_AGENCY_CODE,
    username,
    password: DEMO_PASSWORD,
  });

  async function setup() {
    const store = new MemoryStore(structuredClone(createEvergreenSeed()));
    const api = new LocalApi(store);
    const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
    const person = store.db.individuals.find(
      (row) => row.siteId === dspSession.siteId,
    )!;
    const session = dspSession;
    const ownVitals = await api.addHealthTrackEntry(person.id, {
      kind: "vitals",
      occurredOn: "2026-10-26",
      details: {
        temperatureF: "98.6",
        pulse: "72",
        respirations: "16",
        weightLb: "152",
        heightIn: "66",
      },
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          {
            value: {
              api,
              session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never,
          },
          React.createElement(Section, {
            individualId: person.id,
            individualName: "Individual A",
          }),
        ),
      );
      await settle();
    });
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { api, person, container, ownVitals, cleanup };
  }

  it("history shows every entered value, not just the title", async () => {
    const view = await setup();
    await click(view.container.querySelector("#health-track-tab-vitals")!);
    const row = cardTitled(view.container, view.ownVitals.title);
    assert.ok(row, "the entry is listed");
    const text = row!.textContent ?? "";
    assert.match(text, /Respirations:?\s*16/);
    assert.match(text, /Weight \(lb\):?\s*152/);
    assert.match(text, /Height \(in\):?\s*66/);
    assert.match(text, /Temperature \(°F\):?\s*98\.6/);
    await view.cleanup();
  });

  it("weight has its own tracker tab, and a weigh-in records under it", async () => {
    const view = await setup();
    const tab = view.container.querySelector("#health-track-tab-weight");
    assert.ok(tab, "a Weight tab renders");
    assert.equal(tab!.textContent, "Weight");
    await click(tab!);
    const form = view.container.querySelector("form.health-track-form")!;
    assert.ok(form, "the weight form renders");
    assert.equal(control(form, "Time")?.type, "time");
    await type(form, "Time", "07:10");
    await type(form, "Weight (lb)", "151.2");
    await type(form, "How weighed", "Standing scale");
    await submit(form);
    assert.equal(view.container.querySelector(".form-error"), null, "no error on a good save");
    const card = cardTitled(view.container, "Weight 151.2 lb");
    assert.ok(card, "the weigh-in card renders on the Weight tab");
    assert.match(card!.textContent ?? "", /Standing scale/);
    const listed = await view.api.listHealthTrackEntries({
      individualId: view.person.id,
      kind: "weight",
    });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].details.weightLb, "151.2");
    await view.cleanup();
  });

  it("the Weight tab counts a weight taken with vitals and shows the change", async () => {
    const view = await setup();
    await click(view.container.querySelector("#health-track-tab-weight")!);
    const trend = () => view.container.querySelector('[aria-label="Weight over time"]')?.textContent ?? "";
    assert.match(trend(), /Oct 26, 2026 — 152 lb · recorded with vitals/);
    assert.doesNotMatch(view.container.textContent ?? "", /No weight recorded yet/);

    const form = view.container.querySelector("form.health-track-form")!;
    await type(form, "Weight (lb)", "154.5");
    await submit(form);
    assert.match(trend(), /154\.5 lb · up 2\.5 lb since Oct 26, 2026/);
    await view.cleanup();
  });

  it("seizure log: 'no activity' hides the seizure fields and saves without a description", async () => {
    const view = await setup();
    await click(view.container.querySelector("#health-track-tab-seizure")!);
    const form = view.container.querySelector("form.health-track-form")!;
    assert.ok(control(form, "Type / description"), "a seizure asks for its description");
    await type(form, "Seizure or no activity", "no activity");
    assert.equal(control(form, "Type / description"), null, "description hidden");
    assert.equal(control(form, "Duration (minutes)"), null, "duration hidden");
    await type(form, "Time", "22:00");
    await submit(form);
    assert.equal(view.container.querySelector(".form-error"), null, "no error on a good save");
    assert.ok(
      cardTitled(view.container, "No seizure activity observed"),
      "the observation is listed",
    );
    await view.cleanup();
  });

  /** The app shell's confirm host, so Cancel's question can be answered. */
  async function withConfirmHost() {
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await React.act(async () => {
      root.render(React.createElement(ConfirmDialogHost));
      await settle();
    });
    return async () => {
      await React.act(async () => root.unmount());
      host.remove();
    };
  }
  const buttonNamed = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  const question = () => document.querySelector('[role="alertdialog"]');

  for (const [kind, field, value] of [
    ["weight", "Weight (lb)", "151.2"],
    ["elimination", "Color", "Brown"],
    ["vitals", "Pulse", "72"],
  ] as const) {
    it(`${kind}: Cancel asks, then clears the form and saves nothing`, async () => {
      const closeHost = await withConfirmHost();
      const view = await setup();
      const count = async () =>
        (await view.api.listHealthTrackEntries({ individualId: view.person.id, kind })).length;
      const before = await count();
      await click(view.container.querySelector(`#health-track-tab-${kind}`)!);
      const form = view.container.querySelector("form.health-track-form")!;
      const cancel = () => buttonNamed(form, "Cancel changes")!;
      assert.ok(cancel(), "the form has a Cancel");
      assert.equal(cancel().disabled, true, "nothing to cancel on an untouched form");
      const restingDate = control(form, "Date")!.value;

      await type(form, "Date", "2026-10-01");
      await type(form, field, value);
      await type(form, "Note", "typed by mistake");
      assert.equal(cancel().disabled, false);

      await click(cancel());
      assert.match(question()?.textContent ?? "", /Clear this entry without saving\?/);
      await click(buttonNamed(question()!, "Keep editing")!);
      assert.equal(control(form, field)!.value, value, "Keep editing keeps the input");

      await click(cancel());
      await click(buttonNamed(question()!, "Clear without saving")!);
      assert.equal(control(form, field)!.value, "");
      assert.equal(control(form, "Note")!.value, "");
      assert.equal(control(form, "Date")!.value, restingDate);
      assert.match(control(form, "Time")!.value, /^\d\d:\d\d$/, "the time is prefilled again");
      assert.equal(cancel().disabled, true, "back at rest");
      assert.match(view.container.querySelector(".save-confirm")!.textContent!, /Nothing was saved/);
      assert.equal(await count(), before, "no record was written");
      await view.cleanup();
      await closeHost();
    });
  }

  it("typing and deleting, or saving, leaves nothing to cancel", async () => {
    const view = await setup();
    await click(view.container.querySelector("#health-track-tab-weight")!);
    const form = view.container.querySelector("form.health-track-form")!;
    const cancel = () => buttonNamed(form, "Cancel changes")!;
    assert.ok(cancel(), "the form has a Cancel");
    await type(form, "Weight (lb)", "15");
    await type(form, "Weight (lb)", "");
    assert.equal(cancel().disabled, true);
    await type(form, "Date weighed", "2026-10-01");
    await type(form, "Weight (lb)", "151.2");
    await submit(form);
    assert.equal(cancel().disabled, true, "a saved entry is not unsaved input");
    await view.cleanup();
  });

  it("dropdown options are capitalized, and the stored value is unchanged", async () => {
    const view = await setup();
    await click(view.container.querySelector("#health-track-tab-elimination")!);
    const form = view.container.querySelector("form.health-track-form")!;
    const options = [...(control(form, "Type") as unknown as HTMLSelectElement).options].slice(1);
    assert.deepEqual(options.map((o) => o.textContent), ["Bowel", "Urination", "Emesis"]);
    assert.deepEqual(options.map((o) => o.value), ["bowel", "urination", "emesis"]);
    await type(form, "Type", "urination");
    await submit(form);
    const [saved] = await view.api.listHealthTrackEntries({
      individualId: view.person.id,
      kind: "elimination",
    });
    assert.equal(saved.details.entryType, "urination");
    await view.cleanup();
  });
});
