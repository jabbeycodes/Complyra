/** Opening a chart asks the server to record it; the Activity page shows it. */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { ActivityLog } from "./ActivityLog";
import { useRecordChartView } from "./useRecordChartView";

const names: string[] = [];
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount(node: React.ReactNode) {
  const { createRoot } = await import("react-dom/client");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const render = (next: React.ReactNode) => React.act(async () => { root.render(next); await settle(); });
  await render(node);
  return { container, render, unmount: () => React.act(async () => { root.unmount(); }) };
}

function Chart({ id, ready = true, api }: { id: string; ready?: boolean; api: { recordChartView: (id: string) => Promise<void> } }) {
  useRecordChartView(api, id, ready, [10, 10]);
  return null;
}

describe("chart view recording", () => {
  before(() => {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [name, value] of Object.entries(globals)) {
      names.push(name);
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
  });
  after(() => { for (const name of names) delete (globalThis as Record<string, unknown>)[name]; });

  it("records once the chart is on screen, not again on re-render, and again for the next person", async () => {
    const seen: string[] = [];
    const api = { recordChartView: async (id: string) => { seen.push(id); } };
    const view = await mount(<Chart id="p1" ready={false} api={api} />);
    assert.deepEqual(seen, [], "a chart that never opened is not a view");
    await view.render(<Chart id="p1" api={api} />);
    await view.render(<Chart id="p1" api={api} />);
    assert.deepEqual(seen, ["p1"]);
    await view.render(<Chart id="p2" api={api} />);
    assert.deepEqual(seen, ["p1", "p2"]);
    await React.act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); await settle(); });
    assert.deepEqual(seen, ["p1", "p2", "p2"], "coming back asks again; the server decides if it is a new visit");
    await view.unmount();
  });

  it("tries again after a failed save and then stops", async () => {
    const quiet = console.error;
    console.error = () => {};
    let tries = 0;
    const view = await mount(<Chart id="p1" api={{ recordChartView: async () => { tries++; throw new Error("offline"); } }} />);
    await settle(80);
    console.error = quiet;
    assert.equal(tries, 3);
    await view.unmount();
  });

  it("says when the chart history cannot be loaded instead of showing it as empty", async () => {
    const view = await mount(
      <ActivityLog activity={[]} load={async () => { throw new Error("down"); }} loadError="Could not load chart views." />,
    );
    assert.match(view.container.textContent ?? "", /Could not load chart views\./);
    assert.doesNotMatch(view.container.textContent ?? "", /No activity yet/);
    await view.unmount();
  });
});
