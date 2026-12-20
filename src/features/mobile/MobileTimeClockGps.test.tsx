import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { HrStore } from "../../data/hrStore";
import type { HrPunch } from "../../data/hr";
import type { SessionUser } from "../../data/types";
import type { ClockLocationRequirement, PunchLocationInput } from "../../data/geofence";
import type { PositionReader } from "../../data/punchLocationCapture";

/**
 * D71 GPS clock-in on the phone Time clock and the Hub Time Clock tab.
 * A fake store records what each punch carried; the "database" refusal is a
 * thrown Error with the server's words, as SupabaseHrStore surfaces a P0001.
 */

const STAFF = "staff-d71-ui";
const OUTSIDE = "You look about 0.4 miles from Maple House. Clock in when you arrive at the house.";

function fakeStore(opts: { refuseIn?: string } = {}) {
  const punches: HrPunch[] = [];
  const sent: Array<{ kind: "in" | "out"; location: PunchLocationInput | undefined }> = [];
  const add = (kind: "in" | "out"): HrPunch => {
    const p: HrPunch = {
      id: `p-${punches.length + 1}`,
      agencyId: "agency-d71",
      siteId: null,
      staffId: STAFF,
      kind,
      punchedAt: new Date().toISOString(),
      source: "hub",
      note: null,
      shiftId: null,
    };
    punches.push(p);
    return p;
  };
  const store = {
    async listPunches() {
      return [...punches];
    },
    async listShifts() {
      return [];
    },
    async clockIn(_note?: string, location?: PunchLocationInput) {
      sent.push({ kind: "in", location });
      if (opts.refuseIn) throw new Error(opts.refuseIn);
      return add("in");
    },
    async clockOut(_note?: string, location?: PunchLocationInput) {
      sent.push({ kind: "out", location });
      return add("out");
    },
  } as unknown as HrStore;
  return { store, sent, punches };
}

const session = { userId: STAFF, agencyId: "agency-d71", roleKey: "dsp", siteId: "h1" } as SessionUser;
const locked = async (): Promise<ClockLocationRequirement> => ({ required: true, houses: [] });
const open = async (): Promise<ClockLocationRequirement> => ({ required: false, houses: [] });
const atHouse: PositionReader = async () => ({ coords: { latitude: 38.627, longitude: -90.1994, accuracy: 12 } });
const deniedReader: PositionReader = async () => {
  throw { code: 1, message: "User denied Geolocation" };
};

describe("Time clock — GPS lock (D71)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;
  let MobileTimeClock: typeof import("./MobileTimeClock").default;
  let TimeClockTab: typeof import("../employeeHub/EmployeeHubPage").TimeClockTab;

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
    React = await import("react");
    act = React.act;
    ({ createRoot } = await import("react-dom/client"));
    MobileTimeClock = (await import("./MobileTimeClock")).default;
    TimeClockTab = (await import("../employeeHub/EmployeeHubPage")).TimeClockTab;
  });

  after(() => {
    dom.window.close();
  });

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await new Promise((r) => setImmediate(r));
      });
    }
  };

  async function renderMobile(
    store: HrStore,
    clockLocation: () => Promise<ClockLocationRequirement>,
    readLocation: PositionReader,
  ) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(MobileTimeClock, {
          store,
          session,
          onBack: () => {},
          initialGrant: "allowed",
          clockLocation,
          readLocation,
        }),
      );
    });
    await settle();
    return { host, root };
  }

  const tap = async (host: HTMLElement, selector: string) => {
    const btn = host.querySelector<HTMLButtonElement>(selector);
    assert.ok(btn, `${selector} present`);
    await act(async () => {
      btn.click();
    });
    await settle();
  };

  it("at the house: the clock-in carries the fix", async () => {
    const { store, sent } = fakeStore();
    const { host, root } = await renderMobile(store, locked, atHouse);
    await tap(host, "button.msh-button");
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].location?.fix, { lat: 38.627, lng: -90.1994, accuracyM: 12 });
    assert.match(host.textContent ?? "", /Clocked in since/);
    await act(async () => root.unmount());
  });

  it("away from the house: the refusal is shown word for word and nothing is saved", async () => {
    const { store, punches } = fakeStore({ refuseIn: OUTSIDE });
    const { host, root } = await renderMobile(store, locked, atHouse);
    await tap(host, "button.msh-button");
    assert.equal(host.querySelector('[role="alert"]')?.textContent, OUTSIDE);
    assert.equal(punches.length, 0);
    assert.match(host.textContent ?? "", /You are clocked out/);
    await act(async () => root.unmount());
  });

  it("location turned off: the clock-in never reaches the store; the kiosk and missed-punch report are named", async () => {
    const { store, sent } = fakeStore();
    const { host, root } = await renderMobile(store, locked, deniedReader);
    await tap(host, "button.msh-button");
    assert.equal(sent.length, 0);
    const alert = host.querySelector('[role="alert"]')?.textContent ?? "";
    assert.match(alert, /Location is turned off for ComplyRer/);
    assert.match(alert, /kiosk/);
    assert.match(alert, /missed-punch report/);
    await act(async () => root.unmount());
  });

  it("no pin at the house: today's behaviour, location never read", async () => {
    let reads = 0;
    const counting: PositionReader = async () => {
      reads++;
      return { coords: { latitude: 0, longitude: 0, accuracy: 1 } };
    };
    const { store, sent } = fakeStore();
    const { host, root } = await renderMobile(store, open, counting);
    await tap(host, "button.msh-button");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].location, undefined);
    assert.equal(reads, 0);
    await act(async () => root.unmount());
  });

  it("clock-out with location off still goes through (the database flags it)", async () => {
    const { store, sent } = fakeStore();
    const { host, root } = await renderMobile(store, locked, atHouse);
    await tap(host, "button.msh-button"); // clock in
    await act(async () => root.unmount());
    const again = await renderMobile(store, locked, deniedReader);
    await tap(again.host, "button.msh-button"); // clock out
    assert.equal(sent.length, 2);
    assert.equal(sent[1].kind, "out");
    assert.deepEqual(sent[1].location, { fix: null, houses: [] });
    await act(async () => again.root.unmount());
    void host;
  });

  it("the Hub Time Clock tab follows the same path", async () => {
    const { store, sent } = fakeStore({ refuseIn: OUTSIDE });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TimeClockTab, {
          session,
          store,
          onChanged: () => {},
          initialGrant: "allowed",
          clockLocation: locked,
          readLocation: atHouse,
        }),
      );
    });
    await settle();
    await tap(host, "button.hub-clock-btn");
    assert.equal(sent[0].location?.fix?.accuracyM, 12);
    assert.equal(host.querySelector('[role="alert"]')?.textContent, OUTSIDE);
    await act(async () => root.unmount());
  });
});
