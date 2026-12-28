import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import PrintDownloadButtons from "../components/PrintDownloadButtons";
import { DataContext } from "../data/DataProvider";
import { defaultLetterText, emptyPhysician, type PhysicianOrderRequest } from "../data/physicianOrderLetter";
import MedicationScriptLink from "./medicationOrders/MedicationScriptLink";
import PhysicianOrderLetterPanel from "./medicationOrders/PhysicianOrderLetterPanel";

/**
 * A browser that refuses the print page. Printing used to fall back to a
 * hidden frame on the app's own tab, which could freeze the app while the
 * screen (and, for the physician letter, the record) said it had printed.
 */
describe("Print with the print page blocked", () => {
  let dom: JSDOM;
  let done: (() => Promise<void>) | undefined;

  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
    Object.defineProperty(dom.window.navigator, "pdfViewerEnabled", { value: true });
    dom.window.open = () => null;
    for (const [name, value] of Object.entries({
      window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  });
  afterEach(async () => { await done?.(); done = undefined; });
  after(() => dom.window.close());

  async function show(element: ReactElement, api: object = {}) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    done = async () => { await act(async () => root.unmount()); container.remove(); };
    await act(async () => root.render(
      <DataContext.Provider value={{
        api, refresh: async () => {},
        session: { userId: "manager", fullName: "Test user", agencyName: "Test agency", roleKey: "program_manager", permissions: { "documents.review": true } },
        workspace: { individuals: [{ id: "person", name: "Test person", dateOfBirth: "1980-01-01" }], branding: {} },
      } as never}>{element}</DataContext.Provider>,
    ));
    return container;
  }
  const press = async (container: HTMLElement, name: RegExp) => {
    const button = [...container.querySelectorAll("button")]
      .find((item) => name.test(item.getAttribute("aria-label") ?? item.textContent ?? ""));
    assert.ok(button, `a button named ${name}`);
    await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  };
  const alertText = (container: HTMLElement) => container.querySelector("[role=alert]")?.textContent ?? "";

  it("a physician letter that did not print is not recorded as printed", async () => {
    const marked: string[] = [];
    const letter = {
      id: "letter", status: "draft", items: [], printedAt: null,
      physician: { ...emptyPhysician(), name: "Test physician" },
      letter: defaultLetterText({ name: "Test user", title: "", agencyName: "Test agency" }),
    } as unknown as PhysicianOrderRequest;
    const container = await show(
      <PhysicianOrderLetterPanel individualId="person" renewalId="renewal" orders={[]} onSigned={async () => {}} />,
      {
        listPhysicianOrderRequests: async () => [letter],
        markPhysicianOrderRequestPrinted: async (id: string) => { marked.push(id); return letter; },
      },
    );
    await press(container, /Print for signature/);
    assert.deepEqual(marked, []);
    assert.match(alertText(container), /^Nothing was printed\. Your browser blocked the print page\./);
    assert.equal(document.querySelectorAll("iframe").length, 0);
  });

  it("a medication script says nothing was printed, and names no Download button", async () => {
    let fetched = 0;
    const container = await show(
      <MedicationScriptLink fileId="script" medicationName="Test medication" />,
      { getChartFile: async () => { fetched += 1; return { name: "script.pdf", blob: new Blob(["%PDF"]) }; } },
    );
    await press(container, /^Print the script/);
    assert.match(alertText(container), /^Nothing was printed\./);
    assert.doesNotMatch(alertText(container), /Download/);
    assert.equal(fetched, 0);
  });

  it("a print-only button has its own words, no Download, and says what happened beside it", async () => {
    const container = await show(
      <PrintDownloadButtons what="cover sheet" printOnly printLabel="Print cover sheet"
        load={async () => ({ name: "cover.html", blob: new Blob(["<p>"], { type: "text/html" }) })} />,
    );
    assert.deepEqual([...container.querySelectorAll("button")].map((item) => item.textContent?.trim()), ["Print cover sheet"]);
    await press(container, /^Print cover sheet$/);
    assert.match(alertText(container), /^Nothing was printed\./);
    assert.doesNotMatch(alertText(container), /Download/);
    assert.equal(container.querySelector("[role=status]"), null);
  });
});
