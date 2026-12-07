import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { PersonFilter } from "./PersonFilter";

/**
 * The house person filter (design sample, 2026-12-06): pill opens a
 * searchable multi-select; selection applies live (no Apply step); the
 * close button states the live result; picked people stay as removable
 * chips with Clear all always present.
 */

const PEOPLE = [
  { id: "a", name: "Alex Morgan", detail: "Cedar House" },
  { id: "b", name: "Jordan Lee", detail: "Willow House" },
  { id: "c", name: "Taylor Reed", detail: "Cedar House" },
  { id: "d", name: "Casey Brooks", detail: "Willow House" },
];

function Harness({ changes }: { changes: string[][] }) {
  const [ids, setIds] = React.useState<string[]>([]);
  return (
    <>
      <PersonFilter
        label="Staff"
        people={PEOPLE}
        frequentIds={["c", "a"]}
        frequentLabel="Most scheduled this week"
        selected={ids}
        onChange={(next) => {
          changes.push(next);
          setIds(next);
        }}
        resultLabel={(sel) => (sel.length ? `Show ${sel.length * 2} shifts for ${sel.length} people` : "Show all 8 shifts")}
        sheet={false}
      />
      <output>{ids.join(",")}</output>
    </>
  );
}

describe("PersonFilter", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;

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
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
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
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    if (typeof dom.window.matchMedia !== "function") {
      setGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      }));
    }
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => {
    dom.window.close();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  async function mount(element: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(element);
      await settle();
    });
    return { container, root };
  }

  async function unmount(
    root: { unmount: () => void },
    container: HTMLElement,
  ) {
    const trigger = container.querySelector(".person-filter-pill");
    if (trigger?.getAttribute("aria-expanded") === "true") {
      await React.act(async () => {
        trigger.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        await settle();
      });
    }
    await React.act(async () => {
      root.unmount();
      await settle();
    });
    container.remove();
  }

  async function click(el: Element) {
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  function keydown(el: Element, key: string) {
    const event = new dom.window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return event;
  }

  const pill = (c: HTMLElement) => c.querySelector(".person-filter-pill") as HTMLElement;
  const panel = () => document.querySelector(".person-filter-panel") as HTMLElement | null;
  const rows = () => [...document.querySelectorAll(".person-filter-row")] as HTMLElement[];
  const groupTitles = () =>
    [...document.querySelectorAll(".person-filter-group-title")].map((el) => el.textContent);

  async function type(input: HTMLInputElement, value: string) {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }

  it("closed: a named pill and an always-present, disabled Clear all", async () => {
    const changes: string[][] = [];
    const { container, root } = await mount(<Harness changes={changes} />);
    assert.equal(pill(container).getAttribute("aria-label"), "Staff filter");
    const clear = container.querySelector(".person-filter-clear-all") as HTMLButtonElement;
    assert.ok(clear, "Clear all is rendered even with nothing selected");
    assert.equal(clear.disabled, true);
    assert.equal(panel(), null);
    await unmount(root, container);
  });

  it("opens with frequent people pinned above everyone A–Z", async () => {
    const { container, root } = await mount(<Harness changes={[]} />);
    await click(pill(container));
    assert.ok(panel(), "panel opens");
    assert.deepEqual(groupTitles(), ["Most scheduled this week", "Everyone, A–Z"]);
    assert.deepEqual(
      rows().map((r) => r.querySelector(".person-filter-row-name")!.textContent),
      ["Taylor Reed", "Alex Morgan", "Alex Morgan", "Casey Brooks", "Jordan Lee", "Taylor Reed"],
    );
    assert.equal(document.querySelector(".person-filter-show")!.textContent, "Show all 8 shifts");
    await unmount(root, container);
  });

  it("typing narrows the list; a tap applies at once and the count updates live", async () => {
    const changes: string[][] = [];
    const { container, root } = await mount(<Harness changes={changes} />);
    await click(pill(container));
    const input = panel()!.querySelector("input") as HTMLInputElement;
    await type(input, "jordna");
    assert.deepEqual(
      rows().map((r) => r.querySelector(".person-filter-row-name")!.textContent),
      ["Jordan Lee"],
      "a typo still finds the person",
    );
    await click(rows()[0]);
    assert.deepEqual(changes, [["b"]], "applied with no Apply step");
    assert.equal(rows()[0].getAttribute("aria-checked"), "true");
    assert.equal(container.querySelector("output")!.textContent, "b");
    assert.equal(document.querySelector(".person-filter-show")!.textContent, "Show 2 shifts for 1 people");
    assert.equal(pill(container).getAttribute("aria-label"), "Staff filter, 1 selected");
    assert.equal(container.querySelector(".person-filter-count")!.textContent, "1");
    await type(input, "zzzz");
    assert.equal(rows().length, 0);
    assert.match(document.querySelector(".person-filter-empty")!.textContent!, /No one matches/);
    await unmount(root, container);
  });

  it("chips remove one person; Clear all removes everyone", async () => {
    const changes: string[][] = [];
    const { container, root } = await mount(<Harness changes={changes} />);
    await click(pill(container));
    const all = rows();
    await click(all[0]);
    await click(rows()[1]);
    assert.equal(container.querySelector("output")!.textContent, "c,a");
    const chips = [...container.querySelectorAll(".person-filter-chip")];
    assert.deepEqual(
      chips.map((c) => c.getAttribute("aria-label")),
      ["Remove Taylor Reed from the filter", "Remove Alex Morgan from the filter"],
    );
    await click(chips[0]);
    assert.equal(container.querySelector("output")!.textContent, "a");
    await click(container.querySelector(".person-filter-clear-all")!);
    assert.equal(container.querySelector("output")!.textContent, "");
    assert.equal(container.querySelectorAll(".person-filter-chip").length, 0);
    await unmount(root, container);
  });
});
