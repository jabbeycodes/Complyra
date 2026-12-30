import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Plan } from "../../domain";

/** T802: the chart's Documents section searches this person's documents, as the Documents page does. */
const plan = (over: Partial<Plan>): Plan => ({
  id: "v1", name: "PCSP 2026", person: "Person One", individualId: "p1", site: "House", version: "v1",
  effective: "2026-12-01", status: "Active", pages: 3, ...over,
});

describe("chart Documents search", () => {
  let dom: JSDOM;
  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  });
  after(() => dom.window.close());

  async function show(plans: Plan[]) {
    const { act, createElement: h } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { DataContext } = await import("../../data/DataProvider");
    const { default: ChartDocuments } = await import("./ChartDocuments");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const value = { api: {}, session: { roleKey: "dsp", permissions: {} }, workspace: { plans } } as never;
    await act(async () => root.render(h(DataContext.Provider, { value },
      h(ChartDocuments, { individualId: "p1", personName: "Person One", onOpenConsents: () => {} }))));
    const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Search this person’s documents"]');
    return {
      field,
      text: () => host.textContent ?? "",
      names: () => [...host.querySelectorAll(".chart-documents-list strong")].map((row) => row.textContent),
      type: (text: string) => act(async () => {
        const input = field();
        assert.ok(input, "the search field");
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      }),
      clear: () => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!.click()),
      close: () => act(async () => root.unmount()),
    };
  }

  const plans = [
    plan({ id: "a" }),
    plan({ id: "b", name: "Physician orders", expires: "2027-06-30", effective: "2026-11-01" }),
    plan({ id: "other", name: "Physician orders", person: "Person Two", individualId: "p2" }),
  ];

  it("finds by name or expiry, within this person only", async () => {
    const view = await show(plans);
    assert.deepEqual(view.names(), ["PCSP 2026", "Physician orders"]);
    await view.type("physician");
    assert.deepEqual(view.names(), ["Physician orders"]);
    assert.match(view.text(), /1 of 2 documents/);
    await view.type("june 2027");
    assert.deepEqual(view.names(), ["Physician orders"]);
    await view.type("Person Two");
    assert.deepEqual(view.names(), []);
    await view.close();
  });

  it("no match is said as no match, never as no documents, and clears", async () => {
    const view = await show(plans);
    await view.type("dental");
    assert.match(view.text(), /No documents match “dental”/);
    assert.doesNotMatch(view.text(), /No documents are filed/);
    await view.clear();
    assert.equal(view.names().length, 2);
    await view.close();
  });

  it("a person with no documents is told so, with nothing to search", async () => {
    const view = await show([plans[2]]);
    assert.match(view.text(), /No documents are filed for Person One yet/);
    assert.equal(view.field(), null);
    await view.close();
  });
});
