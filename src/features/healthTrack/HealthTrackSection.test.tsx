import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_ADMIN_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

/**
 * X8 (live test of the hosted app): the Trackers-and-logs history showed
 * only each entry's one-line title, so values that were entered (a
 * vitals check's respirations, weight and height; a seizure's triggers;
 * sleep quality …) never appeared again. Weight had no tracker of its
 * own, and no tracker entry could be edited. This renders the real
 * section against the demo workspace signed in as a DSP.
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

  async function type(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await React.act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }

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
    await api.signOut();
    // Another recorder's entry (an administrator's) at the same home.
    await api.signIn(login(DEMO_ADMIN_USERNAME));
    const otherVitals = await api.addHealthTrackEntry(person.id, {
      kind: "vitals",
      occurredOn: "2026-10-25",
      details: { pulse: "68" },
    });
    await api.signOut();
    const session = await api.signIn(login(DEMO_DSP_USERNAME));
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
    await click(container.querySelector("#health-track-tab-vitals")!);
    const rowFor = (id: string) =>
      container.querySelector(`li[data-entry-id="${id}"]`) as HTMLElement | null;
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { api, person, container, rowFor, ownVitals, otherVitals, cleanup };
  }

  it("history shows every entered value, not just the title", async () => {
    const view = await setup();
    const row = view.rowFor(view.ownVitals.id);
    assert.ok(row, "the entry is listed");
    const text = row!.textContent ?? "";
    assert.match(text, /Respirations: 16/);
    assert.match(text, /Weight \(lb\): 152/);
    assert.match(text, /Height \(in\): 66/);
    assert.match(text, /Temperature \(°F\): 98\.6/);
    await view.cleanup();
  });

  it("weight has its own tracker tab", async () => {
    const view = await setup();
    const tab = view.container.querySelector("#health-track-tab-weight");
    assert.ok(tab, "a Weight tab renders");
    assert.equal(tab!.textContent, "Weight");
    await view.cleanup();
  });

  it("the author can edit their entry; others' entries offer no Edit to a DSP", async () => {
    const view = await setup();
    const buttonIn = (row: HTMLElement | null, label: string) =>
      [...(row?.querySelectorAll("button") ?? [])].find(
        (b) => b.textContent === label,
      );
    assert.equal(buttonIn(view.rowFor(view.otherVitals.id), "Edit"), undefined);
    const edit = buttonIn(view.rowFor(view.ownVitals.id), "Edit");
    assert.ok(edit, "Edit is offered on the DSP's own entry");
    await click(edit!);

    const form = view.container.querySelector(
      'form[aria-label="Edit record"]',
    ) as HTMLFormElement;
    assert.ok(form, "the edit form opens");
    const pulse = [...form.querySelectorAll("label")]
      .find((l) => l.textContent?.startsWith("Pulse"))
      ?.querySelector("input") as HTMLInputElement;
    assert.equal(pulse.value, "72", "the form is pre-filled with the entry");
    await type(pulse, "80");
    const save = [...form.querySelectorAll("button")].find(
      (b) => b.textContent === "Save changes",
    )!;
    await click(save);

    const listed = await view.api.listHealthTrackEntries({
      individualId: view.person.id,
      kind: "vitals",
    });
    assert.equal(listed.find((e) => e.id === view.ownVitals.id)?.details.pulse, "80");
    assert.match(view.rowFor(view.ownVitals.id)?.textContent ?? "", /Pulse: 80/);
    assert.equal(
      view.container.querySelector('form[aria-label="Edit record"]'),
      null,
      "the edit form closes after saving",
    );
    await view.cleanup();
  });
});
