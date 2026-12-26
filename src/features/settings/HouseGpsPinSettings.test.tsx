import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { HouseGpsPinSummary } from "./HouseGpsPinSettings";
import type { HouseGpsPin, HouseGpsPinInput } from "../../data/geofence";
import type { DataContextValue } from "../../data/DataProvider";
import type { PositionReader } from "../../data/punchLocationCapture";

/** D71: Settings → Homes, the house pin for GPS clock-in. */

const base: HouseGpsPin = {
  siteId: "h1",
  name: "Maple House",
  addressLine: "100 Main St, St. Louis, MO 63101",
  latitude: null,
  longitude: null,
  radiusM: 150,
  gpsRequired: true,
  pinSource: null,
  pinSetAt: null,
  canChange: true,
};

describe("house pin summary", () => {
  it("no pin: the admin is told to set it", () => {
    const html = renderToStaticMarkup(<HouseGpsPinSummary house={base} onChange={() => {}} />);
    assert.ok(html.includes("Set the house pin to turn on GPS lock"));
    assert.ok(html.includes("Set pin for Maple House"));
  });

  it("pinned: coordinates, radius in feet, source, map link, and the lock state", () => {
    const html = renderToStaticMarkup(
      <HouseGpsPinSummary
        house={{ ...base, latitude: 38.627, longitude: -90.1994, pinSource: "geocoded" }}
        onChange={() => {}}
      />,
    );
    assert.ok(html.includes("38.62700, -90.19940"));
    assert.ok(html.includes("found from the address"));
    assert.ok(html.includes("150 m (about 490 ft)"));
    assert.ok(html.includes("GPS lock is on"));
    assert.match(html, /href="https:\/\/www\.openstreetmap\.org\/\?mlat=38\.627000/);
    assert.ok(!html.includes("Set the house pin to turn on GPS lock"));
  });

  it("lock off says phone clock-in works anywhere; no button without the permission", () => {
    const html = renderToStaticMarkup(
      <HouseGpsPinSummary
        house={{ ...base, latitude: 1, longitude: 2, gpsRequired: false, canChange: false }}
        onChange={() => {}}
      />,
    );
    assert.ok(html.includes("GPS lock is off: phone clock-in works anywhere"));
    assert.ok(!html.includes("<button"));
  });
});

describe("house pin form (jsdom)", () => {
  let dom: JSDOM;
  let act: typeof import("react").act;
  let createRoot: typeof import("react-dom/client").createRoot;
  let Settings: typeof import("./HouseGpsPinSettings").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act = React.act;
    ({ createRoot } = await import("react-dom/client"));
    Settings = (await import("./HouseGpsPinSettings")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => dom.window.close());

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await new Promise((r) => setImmediate(r));
      });
    }
  };

  async function mount(api: Record<string, unknown>, readLocation?: PositionReader) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const saved: string[] = [];
    await act(async () => {
      root.render(
        <DataContext.Provider value={{ api } as unknown as DataContextValue}>
          <Settings onSaved={(m) => saved.push(m)} readLocation={readLocation} />
        </DataContext.Provider>,
      );
    });
    await settle();
    return { host, root, saved };
  }

  const click = async (host: HTMLElement, label: RegExp) => {
    const btn = [...host.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""));
    assert.ok(btn, `button ${label} present`);
    await act(async () => {
      btn!.click();
    });
    await settle();
  };

  it("Find from address fills the pin, Save sends it as geocoded with the radius", async () => {
    const calls: Array<{ siteId: string; input: HouseGpsPinInput }> = [];
    const api = {
      listHouseGpsPins: async () => [base],
      geocodeHouseAddress: async (line: string) => {
        assert.equal(line, base.addressLine);
        return { lat: 38.627005, lng: -90.199401, matchedAddress: "100 MAIN ST, SAINT LOUIS, MO, 63101" };
      },
      setHouseGpsPin: async (siteId: string, input: HouseGpsPinInput) => {
        calls.push({ siteId, input });
      },
    };
    const { host, root, saved } = await mount(api);
    await click(host, /Set pin for Maple House/);
    await click(host, /Find from address/);
    assert.match(host.textContent ?? "", /Found: 100 MAIN ST, SAINT LOUIS/);
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "250";
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await click(host, /Save pin/);
    assert.deepEqual(calls, [
      {
        siteId: "h1",
        input: { latitude: 38.627005, longitude: -90.199401, radiusM: 250, gpsRequired: true, source: "geocoded" },
      },
    ]);
    assert.match(saved[0], /A phone that is away from the house can no longer clock in/);
    assert.match(host.textContent ?? "", /GPS lock is on/);
    await act(async () => root.unmount());
  });

  it("Use my current location pins from the device; a rough fix says so", async () => {
    const calls: HouseGpsPinInput[] = [];
    const api = {
      listHouseGpsPins: async () => [base],
      setHouseGpsPin: async (_s: string, input: HouseGpsPinInput) => {
        calls.push(input);
      },
    };
    const rough: PositionReader = async () => ({ coords: { latitude: 38.6271234, longitude: -90.1994321, accuracy: 80 } });
    const { host, root } = await mount(api, rough);
    await click(host, /Set pin for Maple House/);
    await click(host, /Use my current location/);
    assert.match(host.textContent ?? "", /only good to about 80 meters/);
    await click(host, /Save pin/);
    assert.equal(calls[0].source, "device");
    assert.equal(calls[0].latitude, 38.627123);
    await act(async () => root.unmount());
  });

  it("an address the geocoder cannot find gives plain next steps", async () => {
    const api = { listHouseGpsPins: async () => [base], geocodeHouseAddress: async () => null, setHouseGpsPin: async () => {} };
    const { host, root } = await mount(api);
    await click(host, /Set pin for Maple House/);
    await click(host, /Find from address/);
    assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /could not find that address/);
    await act(async () => root.unmount());
  });
});
