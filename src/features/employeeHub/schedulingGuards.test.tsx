/**
 * T813, T805 and T808 on the Employee Hub and the phone's time-off form,
 * rendered over the real local stores, so a refusal here is the store's own.
 */
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { SessionUser } from "../../data/types";
import type { HrStore } from "../../data/hrStore";
import type { OpenShiftStore } from "../../data/openShiftStore";
import { buildRequestDays } from "../../data/hr";
import { normalizeSiteFacts } from "../../data/siteReview";

const AGENCY = "agency-guards";
const person = (userId: string, roleKey: string, permissions: Record<string, boolean>) =>
  ({
    userId, roleKey, role: roleKey, fullName: userId, email: `${userId}@example.com`, username: userId, jobTitle: roleKey,
    agencyId: AGENCY, agencyName: "Test agency", agencyCode: "TEST", siteId: "site-1", mustChangePassword: false,
    expiresOn: null, permissions: { "hub.access": true, ...permissions }, platformAdmin: false, agencyStatus: "active",
  }) as unknown as SessionUser;
const DSP = person("dsp-1", "dsp", {});
const PM = person("pm-1", "program_manager", { "hub.approve_time_off": true, "hub.view_team": true, "hub.manage_schedule": true });
const STAFF = [DSP, PM].map((row) => ({ userId: row.userId, fullName: row.fullName, email: row.email, roleKey: row.roleKey, siteId: "site-1" }));
const SITES = [
  { id: "site-1", name: "Maple House", facts: normalizeSiteFacts({ staffed24h: true }) },
  { id: "site-2", name: "Oak House", facts: normalizeSiteFacts({ staffed24h: true }) },
  // Not staffed round the clock, so its nights are not gaps in an all-sites total.
  { id: "site-3", name: "Day program", facts: normalizeSiteFacts({ serviceType: "DH", staffed24h: false }) },
];
const DAY = "2030-01-07";

describe("scheduling guards", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Shell: typeof import("./EmployeeHubPage").EmployeeHubShell;
  let MobileTimeOff: typeof import("../mobile/MobileTimeOff").default;
  let createHrStore: typeof import("../../data/hrStore").createHrStore;
  let unmount: (() => Promise<void>) | null = null;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const set = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const w = dom.window as unknown as Record<string, unknown>;
    set("window", dom.window);
    for (const name of [
      "document", "navigator", "localStorage", "sessionStorage", "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot",
      "DocumentFragment", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLTextAreaElement",
      "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement", "HTMLOptionElement", "HTMLDataListElement", "MutationObserver",
      "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter", "AbortController", "AbortSignal",
    ]) set(name, w[name]);
    for (const name of ["requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"]) {
      set(name, (w[name] as (...args: unknown[]) => unknown).bind(dom.window));
    }
    const proto = dom.window.Element.prototype as unknown as Record<string, unknown>;
    proto.getAnimations = () => [];
    proto.scrollIntoView = () => {};
    proto.checkVisibility = () => true;
    set("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    set("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ EmployeeHubShell: Shell } = await import("./EmployeeHubPage"));
    MobileTimeOff = (await import("../mobile/MobileTimeOff")).default;
    ({ createHrStore } = await import("../../data/hrStore"));
  });
  after(() => dom.window.close());
  beforeEach(() => dom.window.localStorage.clear());
  afterEach(async () => {
    await unmount?.();
    unmount = null;
  });

  const storeOf = (who: SessionUser) => createHrStore({ agencyId: AGENCY, userId: who.userId, roleKey: who.roleKey });
  const tick = () => React.act(async () => void (await new Promise((done) => setTimeout(done, 40))));
  /** Until the screen has read what it shows, then once more for what follows from it. */
  const settle = async () => {
    await tick();
    for (let i = 0; i < 100 && /Loading|Reading your balance|Checking each person/.test(document.body.textContent ?? ""); i += 1) await tick();
    await tick();
  };
  async function show(element: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => root.render(element));
    await settle();
    unmount = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return container;
  }
  const hub = (who: SessionUser, tab: string, store: HrStore = storeOf(who), openShiftStore?: OpenShiftStore) =>
    show(<Shell session={who} store={store} staffList={STAFF} sites={SITES} initialTab={tab} openShiftStore={openShiftStore} />);
  const button = (name: RegExp) => {
    const found = Array.from(document.querySelectorAll("button")).find((row) => name.test(row.textContent?.trim() ?? ""));
    assert.ok(found, `button ${name}`);
    return found;
  };
  const press = async (name: RegExp) => {
    await React.act(async () => button(name).click());
    await settle();
  };
  const type = async (input: HTMLInputElement, value: string) => {
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await settle();
  };
  /** The one hours box a one-day request has. */
  const hoursBox = () => document.querySelector<HTMLInputElement>('input[type="number"][max="24"]')!;
  const grant = (hours: number) => storeOf(DSP).postLedgerEntry({ staffId: DSP.userId, leaveType: "pto", accrued: hours, periodStart: "2026-01-05", note: "opening" });
  const ask = (who: SessionUser, startsOn = DAY) =>
    storeOf(who).createTimeOffRequest({ kind: "unpaid", startsOn, endsOn: startsOn, reason: "", days: buildRequestDays(startsOn, startsOn) });

  const surfaces = [
    ["Employee Hub", (store?: HrStore) => hub(DSP, "timeoff", store)],
    ["phone", async (store?: HrStore) => {
      const container = await show(<MobileTimeOff store={store ?? storeOf(DSP)} session={DSP} onBack={() => {}} />);
      await press(/^Request time off$/);
      return container;
    }],
  ] as const;

  for (const [name, open] of surfaces) {
    it(`T813: ${name} cannot send 8 hours against a 0 hour balance, and says why`, async () => {
      await open();
      const send = button(/^Submit request$/);
      assert.equal(send.disabled, true);
      const why = document.getElementById(send.getAttribute("aria-describedby") ?? "");
      assert.match(why?.textContent ?? "", /more than your available .*, so it can't be sent/);
      assert.ok(why?.querySelector("svg"), "an icon beside the words");
      assert.doesNotMatch(document.body.textContent ?? "", /submitting will be blocked/);
    });

    it(`T813: ${name} sends a request the balance covers, and opens again once the hours fit`, async () => {
      await grant(8);
      await open();
      await type(hoursBox(), "9");
      assert.equal(button(/^Submit request$/).disabled, true);
      await type(hoursBox(), "8");
      const send = button(/^Submit request$/);
      assert.equal(send.disabled, false, "using the whole balance is allowed");
      assert.equal(send.getAttribute("aria-describedby"), null);
      await press(/^Submit request$/);
      assert.equal((await storeOf(DSP).listTimeOffRequests({ staffId: DSP.userId })).length, 1);
    });

    it(`T813: ${name} leaves the decision to the store when the balance could not be read`, async () => {
      const store = storeOf(DSP);
      store.listLedgerEntries = async () => {
        throw new Error("offline");
      };
      await open(store);
      assert.match(document.body.textContent ?? "", /could not read your balance/i);
      assert.doesNotMatch(document.body.textContent ?? "", /more than your available|unpaid time/);
      assert.equal(button(/^Submit request$/).disabled, false, "an unread balance is not a 0 hour balance");
      await press(/^Submit request$/);
      assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Not enough pto balance/, "the store refuses it");
      assert.equal((await storeOf(DSP).listTimeOffRequests({ staffId: DSP.userId })).length, 0, "nothing was saved");
    });
  }

  const headings = () => Array.from(document.querySelectorAll("h3")).map((row) => row.textContent?.trim());

  it("T805: with only cancelled and denied requests, nothing is said to need a decision", async () => {
    const cancelled = await ask(DSP);
    await storeOf(DSP).cancelTimeOffRequest(cancelled.id, { reason: "Plans changed" });
    const denied = await ask(DSP, "2030-01-08");
    await storeOf(PM).decideTimeOffRequest(denied.id, false);
    await hub(PM, "timeoff");
    assert.ok(!headings().some((row) => /needing a decision/.test(row ?? "")), headings().join(" | "));
    assert.match(document.body.textContent ?? "", /No requests need a decision/);
    assert.ok(headings().includes("Other team requests"), "the history keeps its own heading");
    assert.match(document.body.textContent ?? "", /Cancelled: Plans changed/);
  });

  it("T805: the heading and the tab count only what this manager can decide", async () => {
    await ask(DSP);
    await ask(PM);
    await hub(PM, "timeoff");
    assert.ok(headings().includes("Team requests needing a decision (1)"), headings().join(" | "));
    const tab = Array.from(document.querySelectorAll('[role="tab"]')).find((row) => /^Time Off/i.test(row.textContent ?? ""));
    assert.match(tab?.textContent ?? "", /1$/, "their own request waits on someone else");
    await press(/^Decide$/);
    await press(/^Approve$/);
    assert.match(document.body.textContent ?? "", /No requests need a decision/);
  });

  it("T805: a list that could not be read is not called empty", async () => {
    const store = storeOf(PM);
    store.listTimeOffRequests = async () => {
      throw new Error("offline");
    };
    await hub(PM, "timeoff", store);
    assert.doesNotMatch(document.body.textContent ?? "", /No requests need a decision|No team requests/);
    assert.match(document.body.textContent ?? "", /Team requests could not be loaded/);
  });

  const nextWeek = async () => {
    const next = Array.from(document.querySelectorAll("button")).find((row) => /^Next week/.test(row.getAttribute("aria-label") ?? row.textContent ?? ""));
    await React.act(async () => next!.click());
    await settle();
  };

  it("T808: Team Schedule names an empty week's uncovered shifts before Publish week", async () => {
    await hub(PM, "team-schedule");
    await nextWeek();
    const warning = document.querySelector(".sched-uncovered");
    assert.match(warning?.textContent ?? "", /Not covered: 42 shifts across 2 houses/);
    assert.equal(button(/^Publish week$/).getAttribute("aria-describedby"), warning?.id);
    await press(/^Publish week$/);
    assert.match(document.querySelector(".sched-saved")?.textContent ?? "", /Nothing to publish yet.*Not covered: 42 shifts/);
  });

  it("T808: the review names the uncovered shifts, and confirming still publishes", async () => {
    const day = new Date();
    day.setUTCDate(day.getUTCDate() + 7 + ((3 - day.getUTCDay() + 7) % 7));
    const iso = day.toISOString().slice(0, 10);
    const shift = await storeOf(PM).createShift({
      siteId: "site-1", staffId: null, title: "Draft", startsAt: `${iso}T15:00:00.000Z`, endsAt: `${iso}T19:00:00.000Z`, status: "scheduled", notes: null,
    });
    await hub(PM, "team-schedule");
    for (let i = 0; i < 2 && !/Review and publish/.test(document.body.textContent ?? ""); i += 1) await nextWeek();
    await press(/^Review and publish 1 draft$/);
    const review = document.querySelector('[role="dialog"], dialog')!;
    assert.match(review.querySelector(".sched-uncovered")?.textContent ?? "", /Not covered: 41 shifts across 2 houses/);
    await press(/^Publish 1 shift/);
    const saved = (await storeOf(PM).listShifts(`${iso}T00:00:00Z`, `${iso}T23:59:00Z`)).find((row) => row.id === shift.id);
    assert.equal(saved?.status, "published");
  });

  it("T808: postings that could not be read are said, never counted as uncovered", async () => {
    const postings = { listOpenShifts: async () => { throw new Error("offline"); } } as unknown as OpenShiftStore;
    await hub(PM, "team-schedule", storeOf(PM), postings);
    await nextWeek();
    const warning = document.querySelector(".sched-uncovered")?.textContent ?? "";
    assert.match(warning, /could not check which shifts are not covered/);
    assert.doesNotMatch(warning, /\d/);
    assert.equal(button(/^Publish week$/).disabled, false);
  });
});
