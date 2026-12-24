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
  const add = (kind: "in" | "out", location?: PunchLocationInput): HrPunch => {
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
      // The database flags a located punch that arrives without a fix.
      exceptionFlags: location && !location.fix ? ["no_location"] : [],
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
      return add("in", location);
    },
    async clockOut(_note?: string, location?: PunchLocationInput) {
      sent.push({ kind: "out", location });
      return add("out", location);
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

const lostReader: PositionReader = async () => {
  throw { code: 2, message: "Position unavailable" };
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

  for (const [name, reader, words] of [
    ["permission denied", deniedReader, /Location is off for ComplyRer/],
    ["no signal", lostReader, /could not find where you are/],
  ] as const) {
    it(`${name}: the clock-in is saved, with a plain note and no error`, async () => {
      const { store, sent, punches } = fakeStore();
      const { host, root } = await renderMobile(store, locked, reader);
      await tap(host, "button.msh-button");
      assert.deepEqual(sent, [{ kind: "in", location: { fix: null, houses: [] } }]);
      assert.equal(punches.length, 1);
      assert.equal(host.querySelector('[role="alert"]'), null);
      const note = host.querySelector('[role="status"]')?.textContent ?? "";
      assert.match(note, /You are clocked in/);
      assert.match(note, words);
      await act(async () => root.unmount());
    });
  }

  it("says why it asks for location before the person taps, and that saying no is allowed", async () => {
    const { store } = fakeStore();
    const { host, root } = await renderMobile(store, locked, atHouse);
    assert.match(host.textContent ?? "", /only when you clock in or out/);
    assert.match(host.textContent ?? "", /can still clock in/);
    await act(async () => root.unmount());
    const plain = await renderMobile(store, open, atHouse);
    assert.doesNotMatch(plain.host.textContent ?? "", /location/i);
    await act(async () => plain.root.unmount());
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

  it("the Hub Time Clock tab also saves a clock-in with location off, and says so", async () => {
    const { store, punches } = fakeStore();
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
          readLocation: deniedReader,
        }),
      );
    });
    await settle();
    await tap(host, "button.hub-clock-btn");
    assert.equal(punches.length, 1);
    assert.equal(host.querySelector('[role="alert"]'), null);
    assert.match(host.querySelector('[role="status"]')?.textContent ?? "", /Location is off for ComplyRer/);
    await act(async () => root.unmount());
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

  it("a manager's punch list says where a phone punch was taken, in distance and house", async () => {
    const { ManagerPunchPanel } = await import("../employeeHub/PunchEntry");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const punch = (id: string, over: Partial<HrPunch>): HrPunch => ({
      id, agencyId: "a", siteId: null, staffId: STAFF, kind: "in", punchedAt: "2026-11-10T14:00:00Z", source: "hub", note: null, shiftId: null, ...over,
    });
    const html = renderToStaticMarkup(
      React.createElement(ManagerPunchPanel, {
        store: {} as HrStore,
        staffId: STAFF,
        staffLabel: "Staff One",
        siteNameOf: (id: string | null) => (id === "h1" ? "Maple House" : "Agency-wide"),
        punches: [
          punch("a", { distanceM: 60, geofenceSiteId: "h1", punchLat: 38.6, punchLng: -90.2 }),
          punch("b", { exceptionFlags: ["no_location"], geofenceSiteId: "h1" }),
          punch("c", { source: "kiosk" }),
        ],
        onSaved: () => {},
      }),
    );
    assert.match(html, /About 200 feet from Maple House/);
    assert.match(html, /No location shared/);
    assert.equal(html.match(/from Maple House|No location shared/g)?.length, 2, "nothing invented for a kiosk punch");
    assert.doesNotMatch(html, /38\.6|-90\.2/);
  });
});
