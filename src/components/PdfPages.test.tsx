/**
 * Which PDF sheets hold a picture, when the browser reports late.
 *
 * A busy browser can hand a sheet's observer two sightings at once, oldest
 * first ("out of range", then "in range"). The newest one is where the sheet is now.
 */
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { defaultLoaders } from "../features/documents/extractText";

type Report = (entries: { target: Element; isIntersecting: boolean }[]) => void;

describe("PdfPages sheets", () => {
  const PAGES = 3;
  const realLoad = defaultLoaders.loadPdfJs;
  const sightings = new Map<Element, Report>();
  let dom: JSDOM;
  let act: typeof import("react").act;
  let root: import("react-dom/client").Root;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", { url: "http://localhost/" });
    const globals = {
      window: dom.window,
      document: dom.window.document,
      navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: true,
      ResizeObserver: class {
        constructor(private readonly report: (entries: { contentRect: { width: number } }[]) => void) {}
        observe() { this.report([{ contentRect: { width: 600 } }]); }
        disconnect() {}
      },
      IntersectionObserver: class {
        constructor(private readonly report: Report) {}
        observe(target: Element) { sightings.set(target, this.report); }
        disconnect() {}
      },
    };
    for (const [name, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    const getPage = async (number: number) => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      getTextContent: async () => ({ items: [{ str: `Words on sheet ${number}` }] }),
    });
    defaultLoaders.loadPdfJs = (async () => ({
      getDocument: () => ({ promise: Promise.resolve({ numPages: PAGES, getPage }), destroy: async () => {} }),
    })) as unknown as typeof realLoad;
  });

  beforeEach(async () => {
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: PdfPages } = await import("./PdfPages");
    act = React.act;
    if (root) await act(async () => root.unmount());
    sightings.clear();
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<PdfPages bytes={new Uint8Array([1])} title="Scan" />));
    assert.equal(sheets().length, PAGES);
  });

  after(async () => {
    await act(async () => root.unmount());
    defaultLoaders.loadPdfJs = realLoad;
    dom.window.close();
  });

  const sheets = () => [...document.querySelectorAll(".pdf-page")];
  const drawn = () => sheets().map((sheet) => sheet.querySelectorAll("canvas").length);
  /** One callback per sheet, each carrying every sighting in the order it happened. */
  const report = (...seen: boolean[]) => act(async () => {
    for (const sheet of sheets()) sightings.get(sheet)!(seen.map((isIntersecting) => ({ target: sheet, isIntersecting })));
  });

  it("draws every sheet that came into range in the same moment", async () => {
    await report(true);
    assert.deepEqual(drawn(), [1, 1, 1]);
  });

  it("draws every sheet whose late report ends in range", async () => {
    await report(false, true);
    assert.deepEqual(drawn(), [1, 1, 1]);
    sheets().forEach((sheet, index) => assert.match(sheet.textContent!, new RegExp(`Words on sheet ${index + 1}`)));
  });

  it("lets go of the picture when a late report ends out of range", async () => {
    await report(true);
    await report(true, false);
    assert.deepEqual(drawn(), [0, 0, 0]);
  });
});
