import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/**
 * T579 (sim 2026-12-21): on a phone the chart's section bar read as a
 * dark strip with no labels and MAR could not be reached by tap. The
 * phone form is now one button naming the current section; it opens a
 * sheet listing every section, and a row jumps there (MAR in two taps).
 * The desktop chip strip is unchanged. jsdom setup mirrors
 * mobile/MobileSheet.test.tsx; matchMedia answers "phone" here.
 */
describe("ChartSectionNav phone form (T579)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let ChartSectionNav: typeof import("./ChartSectionNav").default;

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
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "PointerEvent",
      "NodeFilter",
    ]) {
      const value = (dom.window as unknown as Record<string, unknown>)[name];
      if (value !== undefined) setGlobal(name, value);
    }
    setGlobal(
      "getComputedStyle",
      dom.window.getComputedStyle.bind(dom.window),
    );
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const matchMedia = (query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    });
    setGlobal("matchMedia", matchMedia);
    (dom.window as unknown as { matchMedia: typeof matchMedia }).matchMedia =
      matchMedia;

    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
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
    dom.window.document.head.append(
      Object.assign(dom.window.document.createElement("style"), {
        textContent: "[popover] { display: block !important }",
      }),
    );

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ChartSectionNav = (await import("./ChartSectionNav")).default;
  });

  after(() => {
    dom.window.close();
  });

  const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

  it("names the current section, lists every section in a sheet, and jumps to MAR", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const chart = document.createElement("div");
    chart.className = "individual-chart";
    chart.innerHTML = `
      <section class="chart-widget overview"><h2>Overview</h2></section>
      <section id="chart-meds"><h2>Medications</h2></section>
      <section id="chart-consents"><h2>Consents</h2></section>
      <section class="mar-card"><h2>Medication administration — today</h2></section>`;
    document.body.append(chart);
    // Laid out top to bottom, the reader at the top of the chart.
    [...chart.children].forEach((el, i) => {
      (el as HTMLElement).getBoundingClientRect = () =>
        ({ top: 100 + i * 1000, bottom: 900 + i * 1000, left: 0, right: 0, width: 0, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect;
    });
    const jumped: string[] = [];
    (dom.window.Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView =
      function (this: Element) {
        jumped.push(this.className || this.id);
      };
    const rootRef = { current: chart as HTMLElement };
    const root = createRoot(host);
    await React.act(async () => {
      root.render(React.createElement(ChartSectionNav, { rootRef }));
      await settle();
    });
    const nav = host.querySelector('nav[aria-label="Chart sections"]')!;
    assert.ok(nav.classList.contains("is-compact"), "phone form");
    assert.equal(nav.querySelectorAll(".chart-section-chip").length, 0, "no chip strip on a phone");
    const picker = nav.querySelector<HTMLButtonElement>(".chart-section-picker")!;
    assert.match(picker.textContent ?? "", /Section\s*Overview/);
    assert.match(picker.textContent ?? "", /Sections/);
    assert.equal(picker.getAttribute("aria-haspopup"), "dialog");

    await React.act(async () => {
      picker.click();
      await settle();
    });
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".chart-section-row")];
    assert.deepEqual(
      rows.map((row) => row.querySelector("span")!.textContent),
      ["Overview", "Medications", "Consents", "MAR"],
    );
    assert.equal(rows[0].getAttribute("aria-current"), "location");

    await React.act(async () => {
      rows[3].click();
      await settle(200);
    });
    assert.equal(document.querySelectorAll(".chart-section-row").length, 0, "sheet closed");
    assert.deepEqual(jumped, ["mar-card"]);
    assert.match(picker.textContent ?? "", /MAR/);
    assert.equal(document.activeElement?.textContent, "Medication administration — today");

    await React.act(async () => root.unmount());
    host.remove();
    chart.remove();
  });
});
