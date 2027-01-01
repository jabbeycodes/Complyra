/**
 * Time exception system, rendered and in the local store:
 *  - the queue shows severity and status as icon + words, tiles that filter,
 *    acknowledge-with-note (required), and deny-with-note (required);
 *  - nobody acts on their own exception;
 *  - the timecard score carries its formula on hover (title) and tap;
 *  - the Exceptions tab opens on the permission — a granted DSP gets it, a
 *    manager seat without the key does not (permission, not role; T478/T451);
 *  - the employee form offers Clock in / Clock out only (D59) and requires a
 *    reason;
 *  - the local store never approves silently over a pending critical
 *    exception, and a denial needs a note.
 * Refers to test people generically.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { EmployeeHubShell, type HubStaffEntry } from "./EmployeeHubPage";
import { TimeExceptionQueue, TimecardScoreBadge } from "./TimeExceptionQueue";
import { MISSED_PUNCH_KIND_OPTIONS, missedPunchReportFromForm } from "./PunchEntry";
import { createHrStore, type HrStore } from "../../data/hrStore";
import { installSharedHrBucket } from "../../testSupport/sharedHrBucket";
import { ROLE_TEMPLATE_BY_KEY } from "../../data/permissions";
import {
  MISSED_PUNCH_DENY_NOTE_REQUIRED,
  TIMECARD_OVERRIDE_NOTE_REQUIRED,
  TIME_EXCEPTION_ACK_NOTE_REQUIRED,
  type TimeException,
} from "../../data/timeExceptions";
import type { SessionUser } from "../../data/types";
import { describePayPeriod } from "../../data/payrollIntegrity";
import type { HrPayPeriod } from "../../data/hr";
import { centralTodayIso } from "../../data/menuRecords";

const MANAGER = "user-exc-manager";
const STAFF_ONE = "user-exc-staff-one";
const STAFF_TWO = "user-exc-staff-two";
const AGENCY = "agency-exc-ui";

const staffList: HubStaffEntry[] = [
  { userId: MANAGER, fullName: "Manager One", email: "m@example.invalid", roleKey: "house_manager", siteId: "site-a" },
  { userId: STAFF_ONE, fullName: "Staff Member One", email: "s1@example.invalid", roleKey: "dsp", siteId: "site-a" },
  { userId: STAFF_TWO, fullName: "Staff Member Two", email: "s2@example.invalid", roleKey: "dsp", siteId: "site-a" },
];

function sessionFor(roleKey: string, permissions: Record<string, boolean>, userId = MANAGER): SessionUser {
  return {
    userId,
    email: "x@example.invalid",
    username: "x",
    fullName: "Manager One",
    jobTitle: "",
    role: roleKey === "house_manager" || roleKey === "program_manager" ? "manager" : roleKey,
    roleKey,
    agencyId: AGENCY,
    agencyName: "Test Agency",
    agencyCode: "TEST01",
    siteId: "site-a",
    mustChangePassword: false,
    expiresOn: null,
    permissions,
    platformAdmin: false,
    agencyStatus: "active",
  } as unknown as SessionUser;
}

const managerSession = sessionFor("house_manager", { ...ROLE_TEMPLATE_BY_KEY.house_manager.permissions });

function row(partial: Partial<TimeException>): TimeException {
  return {
    key: "missed_out:p1",
    kind: "missed_out",
    severity: "critical",
    staffId: STAFF_ONE,
    siteId: "site-a",
    workDate: "2026-11-03",
    at: "2026-11-03T13:00:00Z",
    punchId: "p1",
    reportId: null,
    punchAt: "2026-11-03T13:00:00Z",
    shiftStartsAt: null,
    shiftEndsAt: null,
    workedMinutes: null,
    scheduledMinutes: null,
    status: "pending",
    staffName: "Staff Member One",
    siteName: "Home A",
    report: null,
    history: [{ event: "detected", at: "2026-11-03T13:00:00Z", actorId: null, actorName: null, note: null }],
    ...partial,
  };
}

const ROWS: TimeException[] = [
  row({}),
  row({
    key: "report:r1",
    kind: "reported_missed_punch",
    reportId: "r1",
    punchId: null,
    staffId: STAFF_TWO,
    staffName: "Staff Member Two",
    workDate: "2026-11-06",
    at: "2026-11-06T22:00:00Z",
    punchAt: "2026-11-06T22:00:00Z",
    report: { reason: "The kiosk froze", claimedInAt: null, claimedOutAt: "2026-11-06T22:00:00Z", createdAt: "2026-11-07T01:00:00Z", decision: "pending", reviewNote: null },
    history: [{ event: "reported", at: "2026-11-07T01:00:00Z", actorId: STAFF_TWO, actorName: "Staff Member Two", note: "The kiosk froze" }],
  }),
  row({
    key: "late_in:p3",
    kind: "late_in",
    severity: "non_critical",
    punchId: "p3",
    workDate: "2026-11-07",
    at: "2026-11-07T14:20:00Z",
    punchAt: "2026-11-07T14:20:00Z",
    shiftStartsAt: "2026-11-07T14:00:00Z",
    shiftEndsAt: "2026-11-07T22:00:00Z",
  }),
  row({ key: "missed_in:p5", kind: "missed_in", punchId: "p5", staffId: MANAGER, staffName: "Manager One", workDate: "2026-11-08", at: "2026-11-08T22:00:00Z" }),
];

function fakeStore(calls: { acks: Array<[string, string]>; decisions: Array<[string, boolean, string | undefined]> }): HrStore {
  return {
    listPayPeriods: async () => [],
    listTimeExceptions: async () => ROWS,
    acknowledgeTimeException: async (key: string, note: string) => {
      calls.acks.push([key, note]);
      return {} as never;
    },
    decideMissedPunchReport: async (id: string, approve: boolean, note?: string) => {
      calls.decisions.push([id, approve, note]);
      return {} as never;
    },
  } as unknown as HrStore;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const setNames: string[] = [];

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const setGlobal = (name: string, value: unknown) => {
    setNames.push(name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
    "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
    "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
    "HTMLOptionElement", "HTMLDataListElement", "HTMLDetailsElement", "MutationObserver",
    "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "InputEvent", "NodeFilter",
    "AbortController", "AbortSignal",
  ]) {
    setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
  }
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  if (typeof dom.window.matchMedia !== "function") {
    setGlobal("matchMedia", (query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }));
  }
  setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
}

function removeDom() {
  for (const name of setNames) delete (globalThis as Record<string, unknown>)[name];
}


async function mount(node: React.ReactElement) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => {
    root.render(node);
    await settle();
  });
  await React.act(async () => {
    await settle();
  });
  return {
    container,
    async unmount() {
      await React.act(async () => {
        root.unmount();
        await settle();
      });
      container.remove();
    },
  };
}

async function click(el: Element | null | undefined) {
  assert.ok(el, "element to click");
  await React.act(async () => {
    (el as HTMLElement).click();
    await settle();
  });
}

async function type(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el.tagName === "TEXTAREA"
    ? (globalThis as unknown as { HTMLTextAreaElement: { prototype: object } }).HTMLTextAreaElement.prototype
    : (globalThis as unknown as { HTMLInputElement: { prototype: object } }).HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await React.act(async () => {
    setter?.call(el, value);
    el.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event("input", { bubbles: true }));
    await settle();
  });
}

const button = (root: ParentNode, text: string) =>
  [...root.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim().includes(text));
const itemFor = (root: ParentNode, name: string, label: string) =>
  [...root.querySelectorAll("li.hub-exc-row")].find((li) => (li.textContent ?? "").includes(`${name} · ${label}`)) as HTMLElement | undefined;

describe("time exception queue (rendered)", () => {
  before(installDom);
  after(removeDom);

  it("shows severity and status as icon + words, with tiles that filter the queue", async () => {
    const calls = { acks: [] as Array<[string, string]>, decisions: [] as Array<[string, boolean, string | undefined]> };
    const view = await mount(
      <TimeExceptionQueue session={managerSession} store={fakeStore(calls)} staffList={staffList} sites={[]} initialRows={ROWS} />,
    );
    try {
      const text = view.container.textContent ?? "";
      assert.ok(text.includes("Critical exceptions"), "critical tile");
      assert.ok(text.includes("Missed-punch requests waiting"), "missed-punch tile");
      const tileValues = [...view.container.querySelectorAll(".hub-exc-tile-value")].map((n) => n.textContent);
      assert.deepEqual(tileValues, ["3", "1", "1"], "3 critical, 1 non-critical, 1 report waiting");
      const critical = view.container.querySelector(".hub-status.overdue.hub-exc-badge");
      assert.ok(critical?.querySelector("svg") && critical.textContent?.includes("Critical"), "critical = icon + word");
      assert.ok(text.includes("Waiting"), "status in words");
      assert.ok(text.includes("Reason code MISSED-OUT"), "reason code shown");
      assert.equal(view.container.querySelectorAll("li.hub-exc-row").length, 4);
      await click(button(view.container, "Non-critical exceptions"));
      assert.equal(view.container.querySelectorAll("li.hub-exc-row").length, 1, "the non-critical tile filters");
      await click(button(view.container, "Missed-punch requests waiting"));
      const rows = [...view.container.querySelectorAll("li.hub-exc-row")];
      assert.equal(rows.length, 1);
      assert.ok(rows[0].textContent?.includes("Missed punch reported"));
    } finally {
      await view.unmount();
    }
  });

  it("acknowledging needs a note; the note reaches the store", async () => {
    const calls = { acks: [] as Array<[string, string]>, decisions: [] as Array<[string, boolean, string | undefined]> };
    const view = await mount(
      <TimeExceptionQueue session={managerSession} store={fakeStore(calls)} staffList={staffList} sites={[]} initialRows={ROWS} />,
    );
    try {
      const li = itemFor(view.container, "Staff Member One", "Missed clock-out")!;
      await click(button(li, "Acknowledge"));
      await click(button(li, "Save acknowledgment"));
      assert.ok(view.container.textContent?.includes(TIME_EXCEPTION_ACK_NOTE_REQUIRED), "note required");
      assert.equal(calls.acks.length, 0);
      await type(li.querySelector("textarea")!, "Shift log shows a 3 PM clock-out");
      await click(button(li, "Save acknowledgment"));
      assert.deepEqual(calls.acks, [["missed_out:p1", "Shift log shows a 3 PM clock-out"]]);
    } finally {
      await view.unmount();
    }
  });

  it("denying a report needs a note the employee will see; approving does not", async () => {
    const calls = { acks: [] as Array<[string, string]>, decisions: [] as Array<[string, boolean, string | undefined]> };
    const view = await mount(
      <TimeExceptionQueue session={managerSession} store={fakeStore(calls)} staffList={staffList} sites={[]} initialRows={ROWS} />,
    );
    try {
      const li = itemFor(view.container, "Staff Member Two", "Missed punch reported")!;
      assert.ok(!button(li, "Acknowledge"), "a report is decided, not acknowledged");
      await click(button(li, "Deny"));
      assert.ok(li.textContent?.includes("they will see it"), "the employee-visible label");
      await click(button(li, "Deny the report"));
      assert.ok(view.container.textContent?.includes(MISSED_PUNCH_DENY_NOTE_REQUIRED));
      assert.equal(calls.decisions.length, 0);
      await type(li.querySelector("textarea")!, "No shift that day");
      await click(button(li, "Deny the report"));
      assert.deepEqual(calls.decisions, [["r1", false, "No shift that day"]]);
    } finally {
      await view.unmount();
    }
  });

  it("nobody acts on their own exception", async () => {
    const calls = { acks: [] as Array<[string, string]>, decisions: [] as Array<[string, boolean, string | undefined]> };
    const view = await mount(
      <TimeExceptionQueue session={managerSession} store={fakeStore(calls)} staffList={staffList} sites={[]} initialRows={ROWS} />,
    );
    try {
      const own = itemFor(view.container, "Manager One", "Missed clock-in")!;
      assert.ok(!button(own, "Acknowledge"));
      assert.ok(own.textContent?.includes("Someone else must handle your own time."));
    } finally {
      await view.unmount();
    }
  });

  it("the score shows its formula on hover and on tap", async () => {
    const view = await mount(
      <TimecardScoreBadge rows={[{ severity: "critical", status: "pending" }, { severity: "non_critical", status: "pending" }]} />,
    );
    try {
      const btn = view.container.querySelector("button")!;
      assert.ok(btn.textContent?.includes("80%"));
      assert.match(btn.getAttribute("title") ?? "", /starts at 100.*100 − 15 × 1 critical − 5 × 1 non-critical = 80/s);
      assert.equal(btn.getAttribute("aria-expanded"), "false");
      await click(btn);
      assert.equal(btn.getAttribute("aria-expanded"), "true");
      assert.ok(view.container.textContent?.includes("100 − 15 × 1 critical − 5 × 1 non-critical = 80"));
    } finally {
      await view.unmount();
    }
  });
});

describe("the counts and the queue they open look at the same days", () => {
  before(installDom);
  after(removeDom);

  /** A pay period began today, after a four-day one; three critical exceptions are older than both. */
  const today = centralTodayIso();
  const day = (back: number) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
  const older = [
    row({ key: "missed_out:a", workDate: day(12) }),
    row({ key: "report:b", kind: "reported_missed_punch", reportId: "b", workDate: day(11) }),
    row({ key: "extra_in:c", kind: "extra_in", workDate: day(9) }),
  ];
  const periods = [
    { id: "now", startsOn: today, endsOn: day(-13), status: "open" },
    { id: "short", startsOn: day(4), endsOn: day(1), status: "open" },
    { id: "older", startsOn: day(18), endsOn: day(5), status: "open" },
  ];
  const hub = () => {
    const store = createHrStore({ agencyId: "agency-exc-window", userId: MANAGER, roleKey: "house_manager" });
    return Object.assign(store, {
      listPayPeriods: async () => periods,
      listTimeExceptions: async (r: { from: string; to: string }) => older.filter((x) => r.from <= x.workDate && x.workDate <= r.to),
    }) as HrStore;
  };
  const tiles = (root: ParentNode) => [...root.querySelectorAll(".hub-exc-tile-value")].slice(0, 3).map((n) => n.textContent);
  const tab = (root: ParentNode, name: string) =>
    [...root.querySelectorAll('[role="tab"]')].find((t) => (t.textContent ?? "").startsWith(name));

  it("exceptions from before the current pay period, counted on Attendance, are listed when the queue opens", async () => {
    const view = await mount(<EmployeeHubShell session={managerSession} store={hub()} staffList={staffList} sites={[]} />);
    try {
      await click(tab(view.container, "Attendance"));
      assert.deepEqual(tiles(view.container), ["3", "0", "1"], "what Attendance counts");
      await click(tab(view.container, "Exceptions"));
      assert.deepEqual(tiles(view.container), ["3", "0", "1"], "what the queue counts");
      assert.equal(view.container.querySelectorAll("li.hub-exc-row").length, 3, "and lists");
    } finally {
      await view.unmount();
    }
  });

  it("Fix on the timecard opens the pay period the exception is in, not today's", async () => {
    const view = await mount(<EmployeeHubShell session={managerSession} store={hub()} staffList={staffList} sites={[]} />);
    try {
      await click(tab(view.container, "Exceptions"));
      await click(button(view.container, "Fix on the timecard"));
      const pickers = [...view.container.querySelectorAll('[role="combobox"]')].map((p) => p.textContent ?? "");
      assert.ok(pickers.some((t) => t.includes("Staff Member One")), "that person");
      assert.ok(pickers.some((t) => t.includes(describePayPeriod(periods[2] as HrPayPeriod))), `that period: ${pickers.join(" | ")}`);
    } finally {
      await view.unmount();
    }
  });

  it("Fix on the timecard says so when no pay period holds that day, and opens nobody's wrong card", async () => {
    const store = Object.assign(hub(), { listPayPeriods: async () => periods.slice(0, 2) }) as HrStore;
    const view = await mount(<EmployeeHubShell session={managerSession} store={store} staffList={staffList} sites={[]} />);
    try {
      await click(tab(view.container, "Exceptions"));
      await click(button(view.container, "Fix on the timecard"));
      const review = () => view.container.querySelector('[aria-label="Timecard review"]')!.textContent ?? "";
      assert.match(review(), /No pay period includes/);
      assert.match(review(), /HR or an administrator/, "a house manager cannot add one");
      assert.doesNotMatch(review(), /No punches in this period|Timecard score/, "no card for other days stands in for it");
      // Opening Timecards by itself afterwards is an ordinary visit: today's period.
      await click(tab(view.container, "Exceptions"));
      await click(tab(view.container, "Timecards"));
      assert.doesNotMatch(review(), /No pay period includes/);
      assert.ok([...view.container.querySelectorAll('[role="combobox"]')].some((p) => (p.textContent ?? "").includes(describePayPeriod(periods[0] as HrPayPeriod))));
    } finally {
      await view.unmount();
    }
  });

  it("the tab's count drops as soon as an exception is acknowledged in the queue", async () => {
    const seen = new Set<string>();
    const store = hub();
    const list = store.listTimeExceptions!.bind(store);
    Object.assign(store, {
      listTimeExceptions: async (r: { from: string; to: string }) =>
        (await list(r)).map((x) => (seen.has(x.key) ? { ...x, status: "acknowledged" as const } : x)),
      acknowledgeTimeException: async (key: string) => void seen.add(key),
    });
    const view = await mount(<EmployeeHubShell session={managerSession} store={store} staffList={staffList} sites={[]} />);
    try {
      const badge = () => tab(view.container, "Exceptions")!.querySelector(".hub-badge")?.textContent;
      await click(tab(view.container, "Exceptions"));
      assert.equal(badge(), "3");
      await click(button(view.container.querySelector(".hub-exc-row")!, "Acknowledge"));
      await type(view.container.querySelector(".hub-exc-row textarea") as HTMLTextAreaElement, "Checked the house log");
      await click(button(view.container, "Save acknowledgment"));
      assert.deepEqual(tiles(view.container), ["2", "0", "1"]);
      assert.equal(badge(), "2");
    } finally {
      await view.unmount();
    }
  });

  it("a count tapped while a pay period is showing goes back to the days it counted", async () => {
    const view = await mount(<TimeExceptionQueue session={managerSession} store={hub()} staffList={staffList} sites={[]} />);
    try {
      await click(view.container.querySelector('button[role="combobox"], .hub-exc-filters button')!);
      const option = [...document.querySelectorAll('[role="option"]')].find((o) => !(o.textContent ?? "").includes("Last 14 days"));
      await click(option);
      assert.equal(view.container.querySelectorAll("li.hub-exc-row").length, 0, "the current period has none");
      await React.act(async () => {
        window.location.hash = "#/hub/exceptions#exceptions-critical";
        await settle();
      });
      await React.act(settle as () => Promise<void>);
      assert.equal(view.container.querySelectorAll("li.hub-exc-row").length, 3);
    } finally {
      window.location.hash = "";
      await view.unmount();
    }
  });
});

describe("the Exceptions tab opens on the permission, never the role", () => {
  before(installDom);
  after(removeDom);

  const tabLabels = async (session: SessionUser) => {
    const store = createHrStore({ agencyId: AGENCY, userId: session.userId, roleKey: session.roleKey });
    const view = await mount(<EmployeeHubShell session={session} store={store} staffList={staffList} sites={[]} />);
    const labels = [...view.container.querySelectorAll('[role="tab"]')].map((t) => t.textContent ?? "");
    await view.unmount();
    return labels;
  };

  it("a DSP without the grant has no Exceptions tab; the same DSP granted it does", async () => {
    const dsp = { ...ROLE_TEMPLATE_BY_KEY.dsp.permissions };
    assert.ok(!(await tabLabels(sessionFor("dsp", dsp, STAFF_ONE))).some((l) => l.startsWith("Exceptions")));
    assert.ok(
      (await tabLabels(sessionFor("dsp", { ...dsp, "timeclock.manage_exceptions": true }, STAFF_ONE))).some((l) => l.startsWith("Exceptions")),
    );
  });

  it("a manager seat whose role copy lacks the key has no Exceptions tab", async () => {
    const pm = { ...ROLE_TEMPLATE_BY_KEY.program_manager.permissions, "timeclock.manage_exceptions": false };
    assert.ok(!(await tabLabels(sessionFor("program_manager", pm))).some((l) => l.startsWith("Exceptions")));
    assert.ok((await tabLabels(sessionFor("program_manager", { ...pm, "timeclock.manage_exceptions": true }))).some((l) => l.startsWith("Exceptions")));
  });
});

describe("the employee missed-punch report", () => {
  it("D59: offers Clock in and Clock out only — no break punch", () => {
    assert.deepEqual(MISSED_PUNCH_KIND_OPTIONS.map((o) => o.value), ["in", "out"]);
  });

  it("files one punch with the day, time and a required reason", () => {
    const now = "2026-12-18T18:00:00Z";
    const draft = missedPunchReportFromForm({ date: "2026-12-10", kind: "out", time: "15:05", reason: "  Kiosk was down  ", nowIso: now });
    assert.deepEqual(draft.errors, []);
    assert.equal(draft.workDate, "2026-12-10");
    assert.equal(draft.claimedInAt, null);
    assert.ok(draft.claimedOutAt);
    assert.equal(draft.reason, "Kiosk was down");
    const missing = missedPunchReportFromForm({ date: "2026-12-10", kind: "in", time: "08:00", reason: " ", nowIso: now });
    assert.ok(missing.errors.some((e) => e.includes("reason is required")));
    const future = missedPunchReportFromForm({ date: "2027-01-10", kind: "in", time: "08:00", reason: "x", nowIso: now });
    assert.ok(future.errors.some((e) => e.includes("still ahead")));
  });
});

describe("local store: approval awareness and the deny note", () => {
  it("refuses a silent approval over a pending critical exception; an override note or an acknowledgment lets it through", async () => {
    // Owners and the manager share one bucket: T459, each owner submits a
    // timecard with hours before anyone decides it.
    const shared = installSharedHrBucket("agency-exc-store", [MANAGER, STAFF_ONE, STAFF_TWO]);
    try {
      const store = () => shared.as(MANAGER);
      const period = await store().createPayPeriod("2026-11-01", "2026-11-14");
      // A worked shift each, then an unpaired clock-in: a critical "missed clock-out".
      for (const [staffId, day] of [[STAFF_ONE, "2026-11-02"], [STAFF_TWO, "2026-11-03"]] as const) {
        await store().addPunchForStaff({ staffId, kind: "in", punchedAt: `${day}T13:00:00.000Z`, reason: "Entered for the test" });
        await store().addPunchForStaff({ staffId, kind: "out", punchedAt: `${day}T21:00:00.000Z`, reason: "Entered for the test" });
      }
      await store().addPunchForStaff({ staffId: STAFF_ONE, kind: "in", punchedAt: "2026-11-03T13:00:00.000Z", reason: "Entered for the test" });
      await store().addPunchForStaff({ staffId: STAFF_TWO, kind: "in", punchedAt: "2026-11-04T13:00:00.000Z", reason: "Entered for the test" });
      await shared.as(STAFF_ONE).submitTimecard(period.id);
      await shared.as(STAFF_TWO).submitTimecard(period.id);
      const rows = await store().listTimeExceptions!({ from: "2026-11-01", to: "2026-11-14" });
      assert.equal(rows.filter((r) => r.kind === "missed_out" && r.status === "pending").length, 2);

      await assert.rejects(store().decideTimecard(period.id, STAFF_ONE, "approved"), new RegExp(TIMECARD_OVERRIDE_NOTE_REQUIRED.slice(0, 40)));
      const approved = await store().decideTimecard(period.id, STAFF_ONE, "approved", undefined, undefined, {
        exceptionOverrideNote: "Checked against the house log",
      });
      assert.equal(approved.status, "approved");
      assert.equal(approved.exceptionOverrideNote, "Checked against the house log");

      const key = rows.find((r) => r.staffId === STAFF_TWO && r.kind === "missed_out")!.key;
      await assert.rejects(store().acknowledgeTimeException!(key, "  "), /Add a note/);
      await store().acknowledgeTimeException!(key, "Left at 3 PM per the shift log");
      const after = await store().listTimeExceptions!({ from: "2026-11-01", to: "2026-11-14" });
      const acked = after.find((r) => r.key === key)!;
      assert.equal(acked.status, "acknowledged");
      assert.equal(acked.history.find((h) => h.event === "acknowledged")?.note, "Left at 3 PM per the shift log");
      const second = await store().decideTimecard(period.id, STAFF_TWO, "approved");
      assert.equal(second.status, "approved", "an acknowledged exception does not block");
      assert.equal(second.exceptionOverrideNote ?? null, null);
    } finally {
      shared.uninstall();
    }
  });

  it("a denial needs a note", async () => {
    const reporter = createHrStore({ agencyId: "agency-exc-deny", userId: STAFF_ONE, roleKey: "dsp" });
    const report = await reporter.reportMissedPunch({
      staffId: STAFF_ONE,
      siteId: "site-a",
      workDate: "2026-11-05",
      claimedInAt: null,
      claimedOutAt: "2026-11-05T22:00:00.000Z",
      reason: "The kiosk froze",
    });
    // Local buckets are per user; decide from a manager handle on the same store data.
    const manager = reporter as unknown as { userId: string };
    manager.userId = MANAGER;
    await assert.rejects(reporter.decideMissedPunchReport(report.id, false, " "), new RegExp(MISSED_PUNCH_DENY_NOTE_REQUIRED.slice(0, 30)));
    const denied = await reporter.decideMissedPunchReport(report.id, false, "No shift that day");
    assert.equal(denied.status, "denied");
    assert.equal(denied.reviewNote, "No shift that day");
  });
});
