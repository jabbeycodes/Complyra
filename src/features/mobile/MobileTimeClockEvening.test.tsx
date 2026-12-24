import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { HrStore } from "../../data/hrStore";
import type { HrPunch } from "../../data/hr";
import type { SessionUser } from "../../data/types";

/**
 * T544 — the phone Time clock in the evening (iOS audit 2026-12-19,
 * ~20:45 CST). The fake store reads time windows the way the hosted
 * database does: a zone-less bound is read in UTC. Against it, the old
 * phone read missed an evening clock-in ("You are clocked out", Clock in),
 * and the next morning a stranded clock-in had no Clock out at all.
 */

const STAFF = "staff-t544-ui";
const EVENING = "2026-12-20T02:45:00.000Z"; // Dec 19, 8:45 PM CST
const NEXT_MORNING = "2026-12-20T13:05:00.000Z"; // Dec 20, 7:05 AM CST

/** Postgres timestamptz reading in a UTC session: no zone means UTC. */
function serverMs(bound: string): number {
  return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(bound) ? bound : `${bound}Z`);
}

function fakeStore(initial: HrPunch[]) {
  const punches = [...initial];
  const calls = { clockIn: 0, clockOut: 0 };
  const add = (kind: HrPunch["kind"]): HrPunch => {
    const p: HrPunch = {
      id: `p-${punches.length + 1}`,
      agencyId: "agency-t544",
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
    async listPunches(_staff: string, from: string, to: string) {
      return punches.filter((p) => {
        const ms = Date.parse(p.punchedAt);
        return ms >= serverMs(from) && ms <= serverMs(to);
      });
    },
    async clockIn() {
      calls.clockIn += 1;
      return add("in");
    },
    async clockOut() {
      calls.clockOut += 1;
      return add("out");
    },
  } as unknown as HrStore;
  return { store, calls };
}

const session = { userId: STAFF, agencyId: "agency-t544", roleKey: "dsp", siteId: "h1" } as SessionUser;

describe("MobileTimeClock — evening and stranded clock-ins (T544)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;
  let MobileTimeClock: typeof import("./MobileTimeClock").default;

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
  });

  after(() => {
    mock.timers.reset();
    dom.window.close();
  });

  async function render(store: HrStore) {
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
        }),
      );
    });
    // Let the punch read settle.
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
    return { host, root };
  }

  function clockButton(host: HTMLElement): HTMLButtonElement {
    const btn = host.querySelector<HTMLButtonElement>("button.msh-button");
    assert.ok(btn, "clock button present");
    return btn;
  }

  it("after an evening clock-in, shows clocked in with a Clock out button", async () => {
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date"], now: Date.parse(EVENING) });
    const { store, calls } = fakeStore([]);
    const { host, root } = await render(store);
    assert.match(host.textContent ?? "", /You are clocked out/);
    await act(async () => {
      clockButton(host).click();
      await new Promise((r) => setImmediate(r));
    });
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
    assert.equal(calls.clockIn, 1);
    const text = host.textContent ?? "";
    assert.match(text, /Clocked in since 8:45/);
    assert.doesNotMatch(text, /No punches today/);
    assert.match(clockButton(host).textContent ?? "", /Clock out/);
    await act(async () => root.unmount());
    mock.timers.reset();
  });

  it("the next morning, last night's open clock-in is shown and can be clocked out", async () => {
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date"], now: Date.parse(NEXT_MORNING) });
    const stranded: HrPunch = {
      id: "stranded-1",
      agencyId: "agency-t544",
      siteId: null,
      staffId: STAFF,
      kind: "in",
      punchedAt: EVENING,
      source: "hub",
      note: null,
      shiftId: null,
    };
    const { store, calls } = fakeStore([stranded]);
    const { host, root } = await render(store);
    const text = host.textContent ?? "";
    assert.match(text, /Clocked in since .*Dec 19.*8:45/);
    assert.match(text, /started on an earlier day/);
    assert.match(clockButton(host).textContent ?? "", /Clock out/);
    await act(async () => {
      clockButton(host).click();
      await new Promise((r) => setImmediate(r));
    });
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
    assert.equal(calls.clockOut, 1);
    assert.equal(calls.clockIn, 0, "never a second clock-in on top of the open one");
    assert.match(host.textContent ?? "", /You are clocked out/);
    await act(async () => root.unmount());
    mock.timers.reset();
  });
});
