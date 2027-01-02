import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_NURSE_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

/**
 * PR #105: a record that raised an alert says "Needs review" on the chart and
 * waits on the overview and phone lists until a manager says what was done.
 */

describe("reviewing a health record (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let List: typeof import("./HealthReview").HealthReviewList;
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
    List = (await import("./HealthReview")).HealthReviewList;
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

  const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

  async function setup(reader: string, what: "section" | "list") {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
    const mine = (await api.loadWorkspace(dsp)).individuals;
    const nurse = await api.signIn(login(DEMO_NURSE_USERNAME));
    const workspace = await api.loadWorkspace(nurse);
    const person = workspace.individuals.find((row) => mine.some((p) => p.id === row.id))!;
    await api.signIn(login(DEMO_DSP_USERNAME));
    await api.addHealthTrackEntry(person.id, { kind: "vitals", occurredOn: "2027-01-01", details: { timeOfDay: "08:30", temperatureF: "102" } });
    const session = await api.signIn(login(reader));
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session, workspace: null, loading: false, error: "", refresh: async () => {} } as never },
          what === "section"
            ? React.createElement(Section, { individualId: person.id, individualName: person.name })
            : React.createElement(List, { api, session, people: workspace.individuals, siteId: person.siteId }),
          React.createElement(ConfirmDialogHost),
        ),
      );
      await settle();
    });
    if (what === "section") await click(container.querySelector("#health-track-tab-vitals")!);
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { api, person, container, cleanup };
  }
  const buttonNamed = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

  it("the chart: a nurse marks it reviewed and the note stays with the record", async () => {
    const view = await setup(DEMO_NURSE_USERNAME, "section");
    const row = () => [...view.container.querySelectorAll(".health-entry")].find((li) => /102/.test(li.textContent ?? ""))!;
    assert.match(row().textContent ?? "", /Needs review/);
    await click(buttonNamed(row(), "Mark reviewed")!);
    assert.equal((buttonNamed(row(), "Save review") as HTMLButtonElement).disabled, true, "a note is needed");
    await type(row(), "What was done", "Called the nurse.");
    await click(view.container.querySelector("#health-track-tab-sleep")!);
    assert.match(document.querySelector('[role="alertdialog"]')?.textContent ?? "", /Leave without saving the review/);
    await click(buttonNamed(document.querySelector('[role="alertdialog"]')!, "Keep editing")!);
    await click(buttonNamed(row(), "Save review")!);
    assert.doesNotMatch(row().textContent ?? "", /Needs review/);
    assert.match(row().textContent ?? "", /Reviewed .* by .*: Called the nurse\./);
    await view.cleanup();
  });

  it("the chart: a DSP sees that it waits, with no button", async () => {
    const view = await setup(DEMO_DSP_USERNAME, "section");
    assert.match(view.container.textContent ?? "", /Needs review/);
    assert.equal(buttonNamed(view.container, "Mark reviewed"), undefined);
    await view.cleanup();
  });

  it("the list: names the person and what was out of range, and clears once reviewed", async () => {
    const view = await setup(DEMO_NURSE_USERNAME, "list");
    const rows = () => view.container.querySelectorAll(".health-review-list > li");
    const before = rows().length;
    assert.ok(before >= 1);
    const mine = [...rows()].find((li) => li.textContent?.includes(view.person.name) && /Fever/.test(li.textContent))!;
    assert.match(mine.textContent ?? "", /8:30 AM/);
    await click(buttonNamed(mine, "Mark reviewed")!);
    await type(view.container, "What was done", "Called the nurse.");
    await click(buttonNamed(view.container, "Save review")!);
    assert.equal(rows().length, before - 1);
    assert.match(view.container.textContent ?? "", /Your note is kept with the record/);
    await view.cleanup();
  });

  it("the list: nothing for a DSP, and a failed read is not an all-clear", async () => {
    const view = await setup(DEMO_DSP_USERNAME, "list");
    assert.equal(view.container.textContent, "");
    await view.cleanup();
    const original = LocalApi.prototype.listHealthEntriesToReview;
    LocalApi.prototype.listHealthEntriesToReview = async () => { throw new Error("down"); };
    try {
      const failed = await setup(DEMO_NURSE_USERNAME, "list");
      assert.match(failed.container.querySelector('[role="alert"]')?.textContent ?? "", /not an all-clear/);
      await failed.cleanup();
    } finally {
      LocalApi.prototype.listHealthEntriesToReview = original;
    }
  });
});
