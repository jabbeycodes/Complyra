import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { AppSelect } from "../../components/AppSelect";
import { EmployeeHubShell, type HubSite, type HubStaffEntry } from "./EmployeeHubPage";
import { PunchExceptions } from "./PunchExceptions";
import { centralTodayIso } from "../../data/menuRecords";
import { chicagoShiftInstants } from "../coverage/coverageWeek";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import type { HrPayPeriod, HrPunch } from "../../data/hr";
import type { PunchException } from "./punchInsights";

/**
 * Slice 11b (Employee Hub selects) migration tests.
 *
 * Part A pins the wrapper contract the hub depends on most: the
 * empty-string sentinel value (29 of the hub's 39 selects use "" as
 * "All / none / open"). The pilot wrapper had only proved label-as-value
 * and non-empty enum values; "" is a first-class value here — the trigger
 * renders the "" option's label (never the placeholder), aria-selected
 * lands on it, commits fire exactly once in both directions, and a named
 * instance submits "" through FormData.
 *
 * Part B drives the PunchExceptions flag editor's "Correct punch type"
 * select end to end (the demo data has no punch exceptions, so this
 * editor is unreachable in browser QA): open the flag form, pick the
 * other kind, submit, and the store receives requestedKind "in".
 *
 * Part C mounts the real Employee Hub shell on the My Timecard tab with
 * a stub store (one pay period, one punch) and drives the correction
 * editor's identical "Correct punch type" select: pick "Clock out",
 * submit, and the store receives requestedKind "out" for that punch.
 * The pay-period select's trigger label is asserted on the way.
 */
describe("Hub selects migration (slice 11b)", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, {
        value,
        configurable: true,
        writable: true,
      });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal(
      "requestAnimationFrame",
      dom.window.requestAnimationFrame.bind(dom.window),
    );
    setGlobal(
      "cancelAnimationFrame",
      dom.window.cancelAnimationFrame.bind(dom.window),
    );
    for (const name of [
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "HTMLFormElement",
      "HTMLLabelElement",
      "HTMLOptionElement",
      "HTMLDataListElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    if (typeof dom.window.matchMedia !== "function") {
      setGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      }));
    }
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // jsdom has no CSS.escape; the SDK's label resolution calls it.
    const cssGlobal = (globalThis as unknown as { CSS?: { escape?: (v: string) => string } }).CSS;
    if (!cssGlobal || typeof cssGlobal.escape !== "function") {
      setGlobal("CSS", {
        escape: (v: string) => v.replace(/[^a-zA-Z0-9_-]/g, "\\$&"),
      });
    }
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => {
    dom.window.close();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  async function mount(element: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(element);
      await settle();
    });
    return { container, root };
  }

  async function unmount(
    root: { unmount: () => void },
    container: HTMLElement,
  ) {
    await React.act(async () => {
      root.unmount();
      await settle();
    });
    container.remove();
  }

  async function click(el: Element) {
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  async function setFieldValue(el: Element, value: string) {
    await React.act(async () => {
      const proto =
        el instanceof dom.window.HTMLTextAreaElement
          ? dom.window.HTMLTextAreaElement.prototype
          : dom.window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }

  const triggerIn = (container: HTMLElement, labelText: string) =>
    [...container.querySelectorAll('[data-slot="select-trigger"]')].find((el) =>
      el.closest("label")?.textContent?.includes(labelText),
    ) as HTMLElement | undefined;

  const openItems = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-slot="select-item"]')];

  /* ------------------------------ Part A ------------------------------ */

  function EmptyValueHarness({
    changes,
    disabled,
  }: {
    changes: string[];
    disabled?: boolean;
  }) {
    const [value, setValue] = React.useState("");
    return (
      <form>
        <label>
          Site
          <AppSelect
            name="site"
            disabled={disabled}
            value={value}
            onChange={(next) => {
              changes.push(next);
              setValue(next);
            }}
            options={[
              { value: "", label: "All sites" },
              { value: "site-1", label: "Maple House" },
            ]}
          />
        </label>
        <output>{value === "" ? "(empty)" : value}</output>
      </form>
    );
  }

  it("A: empty-string value is a real value — label shown, selected, commits both ways, submits ''", async () => {
    const changes: string[] = [];
    const { container, root } = await mount(<EmptyValueHarness changes={changes} />);
    const form = container.querySelector("form")!;
    const trigger = triggerIn(container, "Site")!;
    assert.ok(trigger, "trigger renders inside the label");
    assert.ok(
      trigger.textContent?.includes("All sites"),
      "closed trigger shows the '' option's label",
    );
    const valueSlot = trigger.querySelector('[data-slot="select-value"]');
    assert.ok(
      !(valueSlot as HTMLElement).dataset.placeholder,
      "no data-placeholder for the '' value",
    );
    assert.equal(
      new dom.window.FormData(form).get("site"),
      "",
      "named wrapper submits '' before any interaction",
    );

    await click(trigger);
    const items = openItems(container);
    assert.deepEqual(
      items.map((el) => el.textContent),
      ["All sites", "Maple House"],
    );
    assert.equal(
      items[0].getAttribute("aria-selected"),
      "true",
      "aria-selected lands on the '' option",
    );
    await click(items[1]);
    assert.deepEqual(changes, ["site-1"], "one commit to the non-empty value");
    assert.equal(
      trigger.getAttribute("aria-expanded"),
      "false",
      "the list closes on pick — a label-wrapped select must not let the " +
        "label's forwarded click reopen it (slice 11b browser QA finding)",
    );
    assert.equal(new dom.window.FormData(form).get("site"), "site-1");

    await click(trigger);
    const items2 = openItems(container);
    assert.equal(items2[1].getAttribute("aria-selected"), "true");
    await click(items2[0]);
    assert.deepEqual(changes, ["site-1", ""], "committing '' fires exactly once");
    assert.equal(container.querySelector("output")!.textContent, "(empty)");
    assert.equal(
      new dom.window.FormData(form).get("site"),
      "",
      "named wrapper submits '' after committing it",
    );
    await unmount(root, container);
  });

  it("A: disabled wrapper does not open (hub's one disabled select)", async () => {
    const changes: string[] = [];
    const { container, root } = await mount(
      <EmptyValueHarness changes={changes} disabled />,
    );
    const trigger = triggerIn(container, "Site")!;
    assert.equal(
      (trigger as HTMLButtonElement).disabled,
      true,
      "disabled lands on the trigger button",
    );
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.deepEqual(openItems(container), []);
    assert.deepEqual(changes, []);
    await unmount(root, container);
  });

  it("A: id prop lands on the trigger (OpenShiftsTab's labelled fields)", async () => {
    const { container, root } = await mount(
      <AppSelect
        id="open-shift-mode"
        value="approval"
        onChange={() => {}}
        options={[
          { value: "approval", label: "Bids: I choose who gets it" },
          { value: "first_come", label: "First come, first served" },
        ]}
      />,
    );
    const trigger = container.querySelector('[data-slot="select-trigger"]')!;
    assert.equal(trigger.id, "open-shift-mode");
    await unmount(root, container);
  });

  /* ------------------------------ Part B ------------------------------ */

  const staffList: HubStaffEntry[] = [
    { userId: "user-pat", fullName: "Pat Morgan", email: "pat@example.com", roleKey: "program_manager", siteId: "site-1" },
    { userId: "user-alex", fullName: "Alex Rivera", email: "alex.rivera@example.com", roleKey: "dsp", siteId: "site-1" },
  ];
  const sites: HubSite[] = [
    { id: "site-1", name: "Maple House" },
    { id: "site-2", name: "Oak House" },
  ];

  function makeSession(overrides: Partial<SessionUser>): SessionUser {
    return {
      userId: "user-pat",
      email: "pat@example.com",
      username: "pat",
      fullName: "Pat Morgan",
      jobTitle: "Program Manager",
      role: "manager",
      roleKey: "program_manager",
      agencyId: "agency-1",
      agencyName: "Evergreen Care",
      agencyCode: "EVERGREEN-MO",
      siteId: "site-1",
      mustChangePassword: false,
      expiresOn: null,
      permissions: { "hub.access": true },
      platformAdmin: false,
      agencyStatus: "active",
      ...overrides,
    } as SessionUser;
  }

  it("B: PunchExceptions flag editor — migrated select commits the picked kind to the store", async () => {
    const calls: { punchId: string; req: { requestedKind: string | null } }[] = [];
    const store = {
      listPunches: async () => [] as HrPunch[],
      listShifts: async () => [],
      requestPunchCorrection: async (punchId: string, req: { requestedKind: string | null }) => {
        calls.push({ punchId, req });
        return { id: "corr-1" };
      },
      decidePunchCorrection: async () => ({}),
    } as unknown as HrStore;
    const exceptions: PunchException[] = [
      {
        kind: "missed_punch",
        staffId: "user-alex",
        detail: "Missed clock-out",
        at: new Date().toISOString(),
        punchId: "punch-1",
      },
    ];
    const { container, root } = await mount(
      <PunchExceptions
        session={makeSession({})}
        store={store}
        staffList={staffList}
        sites={sites}
        initialExceptions={exceptions}
      />,
    );
    const flagButton = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Flag"),
    );
    assert.ok(flagButton, "Flag button renders for the exception");
    await click(flagButton!);

    const trigger = triggerIn(container, "Correct punch type");
    assert.ok(trigger, "flag editor's select renders as an AppSelect trigger");
    assert.ok(
      trigger!.textContent?.includes("Clock out"),
      "default flag kind is Clock out, as pre-migration",
    );
    await click(trigger!);
    const items = openItems(container);
    assert.deepEqual(
      items.map((el) => el.textContent),
      ["Clock in", "Clock out"],
    );
    await click(items[0]); // Clock in

    const reason = container.querySelector(".hub-inline-form textarea")!;
    await setFieldValue(reason, "Kiosk missed the clock-in");
    const send = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Send correction request"),
    );
    assert.ok(send, "send button renders");
    await click(send!);
    assert.equal(calls.length, 1, "exactly one correction requested");
    assert.equal(calls[0].punchId, "punch-1");
    assert.equal(
      calls[0].req.requestedKind,
      "in",
      "the picked kind reaches the store",
    );
    await unmount(root, container);
  });

  /* ------------------------------ Part C ------------------------------ */

  it("C: My Timecard correction editor — migrated select commits the picked kind to the store", async () => {
    const dayStamp = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    const end = new Date(now);
    end.setDate(end.getDate() + 6);
    const period: HrPayPeriod = {
      id: "per-1",
      agencyId: "agency-1",
      startsOn: dayStamp(start),
      endsOn: dayStamp(end),
      status: "open",
      lockedBy: null,
      lockedAt: null,
    } as HrPayPeriod;
    const punchAt = new Date(now);
    punchAt.setHours(8, 0, 0, 0);
    const punch: HrPunch = {
      id: "punch-9",
      agencyId: "agency-1",
      siteId: "site-1",
      staffId: "user-alex",
      shiftId: null,
      kind: "in",
      punchedAt: punchAt.toISOString(),
      source: "web",
      note: null,
    } as HrPunch;
    const calls: { punchId: string; req: { requestedKind: string | null } }[] = [];
    const impl: Record<string, unknown> = {
      listPayPeriods: async () => [period],
      listPunches: async () => [punch],
      listPunchCorrections: async () => [],
      getTimecardApproval: async () => null,
      requestPunchCorrection: async (punchId: string, req: { requestedKind: string | null }) => {
        calls.push({ punchId, req });
        return { id: "corr-9" };
      },
    };
    // Any other HrStore method the shell chrome calls resolves empty.
    const store = new Proxy(impl, {
      get: (target, prop) =>
        typeof prop === "string" && prop in target
          ? target[prop]
          : typeof prop === "string"
            ? async () => []
            : undefined,
    }) as unknown as HrStore;

    const { container, root } = await mount(
      <EmployeeHubShell
        session={makeSession({
          userId: "user-alex",
          fullName: "Alex Rivera",
          role: "dsp",
          roleKey: "dsp",
          permissions: { "hub.access": true },
        })}
        store={store}
        staffList={staffList}
        sites={sites}
        initialTab="timecard"
      />,
    );
    // Let the period + punches load settle.
    await React.act(async () => {
      await settle();
    });
    await React.act(async () => {
      await settle();
    });

    const periodTrigger = triggerIn(container, "Pay period");
    assert.ok(periodTrigger, "pay-period select renders as an AppSelect trigger");
    assert.ok(
      periodTrigger!.textContent?.includes("(open)"),
      "period trigger shows the period label incl. status",
    );

    const requestButton = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Request correction"),
    );
    assert.ok(requestButton, "Request correction renders for the punch");
    await click(requestButton!);

    const trigger = triggerIn(container, "Correct punch type");
    assert.ok(trigger, "correction editor's select renders as an AppSelect trigger");
    assert.ok(trigger!.textContent?.includes("Clock in"), "default kind is Clock in");
    await click(trigger!);
    const items = openItems(container);
    assert.deepEqual(
      items.map((el) => el.textContent),
      ["Clock in", "Clock out"],
    );
    await click(items[1]); // Clock out

    const reason = container.querySelector(".hub-inline-form textarea")!;
    await setFieldValue(reason, "Forgot to clock out");
    const send = [...container.querySelectorAll(".hub-form-actions button")].find(
      (b) => b.textContent?.includes("Send request"),
    );
    assert.ok(send, "Send request renders");
    await click(send!);
    assert.equal(calls.length, 1, "exactly one correction requested");
    assert.equal(calls[0].punchId, "punch-9");
    assert.equal(
      calls[0].req.requestedKind,
      "out",
      "the picked kind reaches the store",
    );
    await unmount(root, container);
  });

  async function mountHub(tab: string, impl: Record<string, unknown>, session: Partial<SessionUser>) {
    const store = new Proxy(impl, {
      get: (target, prop) =>
        typeof prop === "string" ? (prop in target ? target[prop] : async () => []) : undefined,
    }) as unknown as HrStore;
    const view = await mount(
      <EmployeeHubShell
        session={makeSession(session)}
        store={store}
        staffList={staffList}
        sites={sites}
        initialTab={tab}
      />,
    );
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    return view;
  }
  const button = (container: Element, text: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const period = (status: HrPayPeriod["status"]): HrPayPeriod => ({
    id: "pp-1", agencyId: "agency-1", startsOn: "2026-11-01", endsOn: "2026-11-14",
    status, lockedBy: null, lockedAt: null,
  });
  const reviewer: Partial<SessionUser> = {
    userId: "user-hr", fullName: "Jordan HR", role: "hr", roleKey: "hr",
    permissions: { "hub.access": true, "hub.review_timecards": true, "hub.approve_payroll": true, "hub.view_team": true },
  };

  it("D: Payroll asks before reopening an exported period", async () => {
    const reopened: string[] = [];
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("exported")],
      getOvertimeRules: async () => null,
      reopenPayPeriod: async (id: string, reason: string) => {
        reopened.push(`${id}: ${reason}`);
        return { ...period("open"), reopenReason: reason };
      },
    }, reviewer);
    await click(button(container, "Reopen period")!);
    assert.equal(reopened.length, 0, "the first click only asks");
    assert.ok(container.textContent?.includes("already exported"), "says what reopening means");
    // D64 / T443: a reopen needs a reason before it can be confirmed.
    assert.equal(button(container, "Yes, reopen")!.disabled, true, "no reason, no reopen");
    await setFieldValue(container.querySelector("textarea")!, "  Processor rejected the file  ");
    assert.equal(button(container, "Yes, reopen")!.disabled, false, "a reason enables the reopen");
    await click(button(container, "Yes, reopen")!);
    assert.deepEqual(reopened, ["pp-1: Processor rejected the file"], "the trimmed reason reaches the store");
    assert.ok(button(container, "Lock period"), "the period is open again");
    assert.ok(container.textContent?.includes("Reopened: Processor rejected the file"), "the reason shows on the open period");
    await unmount(root, container);
  });

  it("D64: a PM without the payroll powers gets none of the period controls", async () => {
    const pm: Partial<SessionUser> = {
      userId: "user-pat", fullName: "Program Manager", role: "manager", roleKey: "program_manager",
      // A stored PM copy after D64: timecard approval + the Payroll tab view only.
      permissions: {
        "hub.access": true, "hub.review_timecards": true, "hub.approve_payroll": true, "hub.view_team": true,
        "payroll.create_period": false, "payroll.lock_period": false,
        "payroll.reopen_period": false, "payroll.export": false, "hub.manage_pay_settings": false,
      },
    };
    for (const status of ["open", "locked", "exported"] as const) {
      const { container, root } = await mountHub("payroll", {
        listPayPeriods: async () => [period(status)],
        getOvertimeRules: async () => null,
      }, pm);
      assert.ok(container.textContent?.includes("Pay periods and the approved hours in each."), `the Payroll tab still opens (${status})`);
      // T531: the intro promises only what this PM can do.
      assert.ok(
        container.textContent?.includes("HR or an administrator sets up, locks and exports pay periods."),
        `the intro names who runs the period (${status})`,
      );
      assert.ok(!container.textContent?.includes("Export-first payroll"), `no lock/export promise (${status})`);
      assert.ok(container.textContent?.includes("Timecards in this period"), `the timecard list stays (${status})`);
      for (const label of ["Create period", "Lock period", "Reopen period", "Export CSV"]) {
        assert.equal(button(container, label), undefined, `no "${label}" for an ungranted PM (${status})`);
      }
      assert.ok(!container.textContent?.includes("Pay rates by site"), `no pay settings (${status})`);
      await unmount(root, container);
    }
  });

  it("D64: a PM granted the payroll powers gets each control", async () => {
    const granted: Partial<SessionUser> = {
      userId: "user-pat", fullName: "Program Manager", role: "manager", roleKey: "program_manager",
      permissions: {
        "hub.access": true, "hub.review_timecards": true, "hub.approve_payroll": true, "hub.view_team": true,
        // The per-person grant overlay (hostedApi pipelineGrantOverlay) turns these on.
        "payroll.create_period": true, "payroll.lock_period": true,
        "payroll.reopen_period": false, "payroll.export": true, "hub.manage_pay_settings": false,
      },
    };
    const open = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
    }, granted);
    assert.ok(button(open.container, "Create period"), "create, when granted");
    assert.ok(button(open.container, "Lock period"), "lock, when granted");
    await unmount(open.root, open.container);
    const locked = await mountHub("payroll", {
      listPayPeriods: async () => [period("locked")],
      getOvertimeRules: async () => null,
    }, granted);
    assert.ok(button(locked.container, "Export CSV"), "export, when granted");
    assert.equal(button(locked.container, "Reopen period"), undefined, "each power is separate: no reopen without its grant");
    await unmount(locked.root, locked.container);
  });

  it("T638: Lock asks first, lists what is unfinished, and needs a reason to go ahead", async () => {
    const locks: { id: string; reason?: string }[] = [];
    const reviewed: (string[] | undefined)[] = [];
    const checks: string[] = [];
    const blocker = {
      code: "submitted",
      staffId: "user-alex",
      message: "Alex Rivera's timecard is submitted but not approved. Unapproved hours are left out of the export.",
    };
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
      checkPayPeriodClose: async (id: string, stage: string) => {
        checks.push(`${id}:${stage}`);
        return [blocker];
      },
      lockPayPeriod: async (id: string, close?: { overrideReason?: string; reviewedBlockers?: string[] }) => {
        locks.push({ id, reason: close?.overrideReason });
        reviewed.push(close?.reviewedBlockers);
        return period("locked");
      },
      listPayPeriodCloseOverrides: async () =>
        locks.map((l) => ({ id: "ov-1", payPeriodId: l.id, stage: "lock", reason: l.reason, blockers: [blocker.message], decidedBy: "user-hr", decidedAt: "2026-11-15T00:00:00Z" })),
    }, { ...reviewer, permissions: { ...reviewer.permissions, "payroll.lock_period": true } });
    await click(button(container, "Lock period")!);
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    assert.equal(locks.length, 0, "the first click only asks");
    assert.deepEqual(checks, ["pp-1:lock"], "the database check is read before anything is written");
    const panel = container.querySelector('[data-testid="payroll-close-lock"]');
    assert.ok(panel, "the lock step opens");
    assert.ok(panel!.textContent?.includes("Lock Nov 1 – Nov 14, 2026 (open)?"), "names the period");
    assert.ok(panel!.textContent?.includes("1 thing to look at first"), "counts what is unfinished");
    assert.ok(panel!.textContent?.includes(blocker.message), "names each item in plain words");
    assert.equal(button(container, "Lock anyway")!.disabled, true, "no reason, no lock");
    await setFieldValue(panel!.querySelector("textarea")!, "  Payroll is due today  ");
    assert.equal(button(container, "Lock anyway")!.disabled, false, "a reason enables it");
    await click(button(container, "Lock anyway")!);
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    assert.deepEqual(reviewed, [[blocker.message]], "the list that was read goes with the reason");
    assert.deepEqual(locks, [{ id: "pp-1", reason: "Payroll is due today" }], "the trimmed reason reaches the store");
    assert.ok(container.textContent?.includes("Locked with 1 unfinished item. Reason: Payroll is due today"), "the decision shows on the period");
    await unmount(root, container);
  });

  it("T638: a finished period locks with one confirm and no reason", async () => {
    const locks: { id: string; reason?: string }[] = [];
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
      checkPayPeriodClose: async () => [],
      lockPayPeriod: async (id: string, close?: { overrideReason?: string }) => {
        locks.push({ id, reason: close?.overrideReason });
        return period("locked");
      },
    }, { ...reviewer, permissions: { ...reviewer.permissions, "payroll.lock_period": true } });
    await click(button(container, "Lock period")!);
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    assert.ok(container.textContent?.includes("Every timecard is approved and unchanged"), "says it is ready");
    assert.equal(container.querySelector('[data-testid="payroll-close-lock"] textarea'), null, "no reason asked");
    await click(button(container, "Yes, lock this period")!);
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    assert.deepEqual(locks, [{ id: "pp-1", reason: undefined }]);
    await unmount(root, container);
  });

  it("T638: Export shows the file first, and the period is marked exported before the file downloads", async () => {
    const events: string[] = [];
    const g = globalThis as unknown as { URL: { createObjectURL?: unknown; revokeObjectURL?: unknown } };
    const created = g.URL.createObjectURL;
    const revoked = g.URL.revokeObjectURL;
    g.URL.createObjectURL = () => {
      events.push("download");
      return "blob:t638";
    };
    g.URL.revokeObjectURL = () => {};
    const approvalFor = (staffId: string) =>
      staffId === "user-alex"
        ? {
            id: "ap-1", payPeriodId: "pp-1", staffId, status: "approved", submittedAt: "2026-11-15T00:00:00Z",
            decidedBy: "user-hr", decidedAt: "2026-11-15T01:00:00Z", note: null,
            approvedMinutes: 480, approvedOvertimeMinutes: 0, approvedPunchIds: ["in-1", "out-1"],
            approvedPunches: [
              { id: "in-1", kind: "in", punchedAt: "2026-11-03T14:00:00.000Z" },
              { id: "out-1", kind: "out", punchedAt: "2026-11-03T22:00:00.000Z" },
            ],
          }
        : {
            id: "ap-2", payPeriodId: "pp-1", staffId, status: "submitted", submittedAt: "2026-11-15T00:00:00Z",
            decidedBy: null, decidedAt: null, note: null,
          };
    const punchesFor = (staffId: string) =>
      staffId === "user-alex"
        ? [
            { id: "in-1", agencyId: "agency-1", siteId: "site-1", staffId, kind: "in", punchedAt: "2026-11-03T14:00:00.000Z", source: "web", note: null, shiftId: null },
            { id: "out-1", agencyId: "agency-1", siteId: "site-1", staffId, kind: "out", punchedAt: "2026-11-03T22:00:00.000Z", source: "web", note: null, shiftId: null },
          ]
        : [
            { id: "in-2", agencyId: "agency-1", siteId: "site-1", staffId, kind: "in", punchedAt: "2026-11-04T14:00:00.000Z", source: "web", note: null, shiftId: null },
            { id: "out-2", agencyId: "agency-1", siteId: "site-1", staffId, kind: "out", punchedAt: "2026-11-04T18:00:00.000Z", source: "web", note: null, shiftId: null },
          ];
    const blocker = {
      code: "submitted",
      staffId: "user-pat",
      message: "Pat Morgan's timecard is submitted but not approved. Unapproved hours are left out of the export.",
    };
    try {
      const { container, root } = await mountHub("payroll", {
        listPayPeriods: async () => [period("locked")],
        getOvertimeRules: async () => null,
        listTimeOffRequests: async () => [],
        listSitePayRates: async () => [],
        listPunches: async (staffId: string) => punchesFor(staffId),
        getTimecardApproval: async (_p: string, staffId: string) => approvalFor(staffId),
        listEmployeeNumbers: async () => [{ staffId: "user-alex", employeeNumber: 101 }],
        ensureEmployeeNumbers: async () => [],
        checkPayPeriodClose: async () => [blocker],
        markPayPeriodExported: async (_id: string, close?: { overrideReason?: string }) => {
          events.push(`mark:${close?.overrideReason ?? ""}`);
          return period("exported");
        },
        listPayPeriodCloseOverrides: async () =>
          events.includes("mark:Pat is paid next period")
            ? [{ id: "ov-2", payPeriodId: "pp-1", stage: "export", reason: "Pat is paid next period", blockers: [blocker.message], decidedBy: "user-hr", decidedAt: "2026-11-15T00:00:00Z" }]
            : [],
      }, { ...reviewer, permissions: { ...reviewer.permissions, "payroll.export": true } });
      await click(button(container, "Export CSV")!);
      for (let i = 0; i < 4; i += 1) await React.act(async () => { await settle(); });
      assert.deepEqual(events, [], "the first click only shows the file");
      const preview = container.querySelector('[data-testid="payroll-export-preview"]');
      assert.ok(preview, "the preview renders");
      assert.ok(preview!.textContent?.includes("In the file: 1 person, 1 row"), "people and rows");
      assert.ok(preview!.textContent?.includes("Regular 8.00 h"), "regular total");
      assert.ok(preview!.textContent?.includes("Overtime 0.00 h"), "overtime total");
      assert.ok(preview!.textContent?.includes("1 row has no pay rate."), "the blank-rate row is counted");
      assert.ok(preview!.textContent?.includes("Pat Morgan — submitted, waiting for approval (4.00 h recorded)"), "who is left out, and why");
      assert.ok(container.textContent?.includes(blocker.message), "the blocker is listed");
      assert.equal(button(container, "Export anyway")!.disabled, true, "no reason, no export");
      await setFieldValue(container.querySelector('[data-testid="payroll-close-export"] textarea')!, "Pat is paid next period");
      await click(button(container, "Export anyway")!);
      for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
      assert.deepEqual(events, ["mark:Pat is paid next period", "download"], "the database accepts the export before the file is made");
      assert.ok(container.textContent?.includes("Exported with 1 unfinished item. Reason: Pat is paid next period"));
      await unmount(root, container);
    } finally {
      g.URL.createObjectURL = created;
      g.URL.revokeObjectURL = revoked;
    }
  });

  it("T638: a refused export downloads nothing", async () => {
    const events: string[] = [];
    const g = globalThis as unknown as { URL: { createObjectURL?: unknown; revokeObjectURL?: unknown } };
    const created = g.URL.createObjectURL;
    g.URL.createObjectURL = () => {
      events.push("download");
      return "blob:t638";
    };
    try {
      const { container, root } = await mountHub("payroll", {
        listPayPeriods: async () => [period("locked")],
        getOvertimeRules: async () => null,
        listTimeOffRequests: async () => [],
        listSitePayRates: async () => [],
        listPunches: async () => [],
        getTimecardApproval: async () => null,
        checkPayPeriodClose: async () => [],
        markPayPeriodExported: async () => {
          throw new Error("This pay period isn't ready to export. Say why you are going ahead anyway, or fix these first: X.");
        },
      }, { ...reviewer, permissions: { ...reviewer.permissions, "payroll.export": true } });
      await click(button(container, "Export CSV")!);
      for (let i = 0; i < 4; i += 1) await React.act(async () => { await settle(); });
      await click(button(container, "Download file and mark exported")!);
      for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
      assert.deepEqual(events, [], "no file");
      assert.ok(container.textContent?.includes("isn't ready to export"), "the refusal is shown");
      await unmount(root, container);
    } finally {
      g.URL.createObjectURL = created;
    }
  });

  /* PR #524 review: the lock / export step never acts on a check it does not have. */
  const settleAll = async () => { for (let i = 0; i < 4; i += 1) await React.act(async () => { await settle(); }); };
  const payrollRunner: Partial<SessionUser> = {
    ...reviewer,
    permissions: { ...reviewer.permissions, "payroll.lock_period": true, "payroll.export": true },
  };
  const countDownloads = async (run: (files: string[]) => Promise<void>) => {
    const files: string[] = [];
    const g = globalThis as unknown as { URL: { createObjectURL?: unknown; revokeObjectURL?: unknown } };
    const { createObjectURL, revokeObjectURL } = g.URL;
    g.URL.createObjectURL = () => { files.push("file"); return "blob:t638"; };
    g.URL.revokeObjectURL = () => {};
    try {
      await run(files);
    } finally {
      g.URL.createObjectURL = createObjectURL;
      g.URL.revokeObjectURL = revokeObjectURL;
    }
  };
  const exportStore = (over: Record<string, unknown>) => ({
    listPayPeriods: async () => [period("locked")],
    getOvertimeRules: async () => null,
    getTimecardApproval: async () => null,
    checkPayPeriodClose: async () => [],
    ...over,
  });

  it("T638: a check that fails is never shown as Ready; nothing can be confirmed until it works", async () => {
    await countDownloads(async (files) => {
      const writes: string[] = [];
      let broken = true;
      const check = async () => {
        if (broken) throw new Error("Could not check this pay period");
        return [];
      };
      for (const stage of ["lock", "export"] as const) {
        broken = true;
        const { container, root } = await mountHub("payroll", exportStore({
          listPayPeriods: async () => [period(stage === "lock" ? "open" : "locked")],
          checkPayPeriodClose: check,
          lockPayPeriod: async () => { writes.push("lock"); return period("locked"); },
          markPayPeriodExported: async () => { writes.push("export"); return period("exported"); },
        }), payrollRunner);
        await click(button(container, stage === "lock" ? "Lock period" : "Export CSV")!);
        await settleAll();
        const panel = container.querySelector(`[data-testid="payroll-close-${stage}"]`)!;
        assert.ok(panel.textContent?.includes("Not checked."), `${stage}: says it was not checked`);
        assert.ok(!panel.textContent?.includes("Ready."), `${stage}: never Ready`);
        assert.equal(button(panel, "Yes, lock this period"), undefined);
        assert.equal(button(panel, "Download file and mark exported"), undefined, `${stage}: no confirm`);
        broken = false;
        await click(button(panel, "Try again")!);
        await settleAll();
        assert.ok(panel.textContent?.includes("Ready."), `${stage}: trying again runs the check`);
        await unmount(root, container);
      }
      assert.deepEqual([writes, files], [[], []], "nothing was written or downloaded");
    });
  });

  it("T638: a missing check, or a file that can't be read, also stops the step", async () => {
    for (const over of [
      { checkPayPeriodClose: undefined },
      { listSitePayRates: async () => { throw new Error("Could not load pay rates"); } },
      { getOvertimeRules: async () => { throw new Error("Could not load overtime rules"); } },
    ]) {
      const { container, root } = await mountHub("payroll", exportStore(over), payrollRunner);
      await click(button(container, "Export CSV")!);
      await settleAll();
      assert.ok(container.textContent?.includes("Not checked."), Object.keys(over)[0]);
      assert.equal(button(container, "Download file and mark exported"), undefined);
      await unmount(root, container);
    }
  });

  it("T638: a slow check for one period never lands on another", async () => {
    await countDownloads(async (files) => {
      const second = { ...period("locked"), id: "pp-2", startsOn: "2026-11-15", endsOn: "2026-11-28" };
      const waiting = new Map<string, (blockers: unknown[]) => void>();
      const marked: string[] = [];
      const { container, root } = await mountHub("payroll", exportStore({
        listPayPeriods: async () => [second, period("locked")],
        checkPayPeriodClose: (id: string) => new Promise((resolve) => waiting.set(id, resolve)),
        markPayPeriodExported: async (id: string) => { marked.push(id); return { ...second, status: "exported" }; },
      }), payrollRunner);
      const exportButtons = () => [...container.querySelectorAll("button")].filter((b) => b.textContent?.includes("Export CSV"));
      await click(exportButtons()[1]);
      await settleAll();
      await click(exportButtons()[0]);
      await settleAll();
      await React.act(async () => { waiting.get("pp-1")!([]); await settle(); });
      await settleAll();
      const panel = container.querySelector('[data-testid="payroll-close-export"]')!;
      assert.ok(panel.textContent?.includes("Nov 15 – Nov 28, 2026"), "the second period's step is open");
      assert.ok(panel.textContent?.includes("Checking this pay period"), "still waiting for its own check");
      assert.equal(button(panel, "Download file and mark exported")!.disabled, true);
      await React.act(async () => {
        waiting.get("pp-2")!([{ code: "submitted", staffId: "x", message: "Second period item." }]);
        await settle();
      });
      await settleAll();
      assert.ok(panel.textContent?.includes("Second period item."), "its own answer lands");
      assert.deepEqual([marked, files], [[], []]);
      await unmount(root, container);
    });
  });

  it("T638: if hours, rates or the list change while the step is open, confirming shows the new picture first", async () => {
    await countDownloads(async (files) => {
      const marks: string[] = [];
      let rate = "16.00";
      const { container, root } = await mountHub("payroll", exportStore({
        listSitePayRates: async () => [{ staffId: "user-alex", siteId: "site-1", hourlyRate: rate }],
        listPunches: async (staffId: string) =>
          staffId === "user-alex"
            ? [
                { id: "in-1", agencyId: "agency-1", siteId: "site-1", staffId, kind: "in", punchedAt: "2026-11-03T14:00:00.000Z", source: "web", note: null, shiftId: null },
                { id: "out-1", agencyId: "agency-1", siteId: "site-1", staffId, kind: "out", punchedAt: "2026-11-03T22:00:00.000Z", source: "web", note: null, shiftId: null },
              ]
            : [],
        getTimecardApproval: async (_p: string, staffId: string) =>
          staffId === "user-alex"
            ? {
                id: "ap-1", payPeriodId: "pp-1", staffId, status: "approved", submittedAt: null, decidedBy: null, decidedAt: null, note: null,
                approvedMinutes: 480, approvedOvertimeMinutes: 0, approvedPunchIds: ["in-1", "out-1"],
                approvedPunches: [
                  { id: "in-1", kind: "in", punchedAt: "2026-11-03T14:00:00.000Z" },
                  { id: "out-1", kind: "out", punchedAt: "2026-11-03T22:00:00.000Z" },
                ],
              }
            : null,
        listEmployeeNumbers: async () => [{ staffId: "user-alex", employeeNumber: 101 }],
        markPayPeriodExported: async (id: string) => { marks.push(id); return period("exported"); },
      }), payrollRunner);
      await click(button(container, "Export CSV")!);
      await settleAll();
      assert.ok(container.textContent?.includes("8.00 h at $16.00/h"));
      rate = "18.00";
      await click(button(container, "Download file and mark exported")!);
      await settleAll();
      assert.deepEqual([marks, files], [[], []], "nothing written on the old picture");
      assert.ok(container.textContent?.includes("Something in this pay period changed while you were looking."), "says so");
      assert.ok(container.textContent?.includes("8.00 h at $18.00/h"), "shows the new rate");
      await click(button(container, "Download file and mark exported")!);
      await settleAll();
      assert.deepEqual([marks, files], [["pp-1"], ["file"]], "the second confirm goes ahead");
      await unmount(root, container);
    });

    const locks: string[] = [];
    let items = ["First item."];
    const { container, root } = await mountHub("payroll", exportStore({
      listPayPeriods: async () => [period("open")],
      checkPayPeriodClose: async () => items.map((message) => ({ code: "submitted", staffId: "x", message })),
      lockPayPeriod: async (id: string) => { locks.push(id); return period("locked"); },
    }), payrollRunner);
    await click(button(container, "Lock period")!);
    await settleAll();
    await setFieldValue(container.querySelector('[data-testid="payroll-close-lock"] textarea')!, "Due today");
    items = ["First item.", "Second item."];
    await click(button(container, "Lock anyway")!);
    await settleAll();
    assert.deepEqual(locks, [], "the reason is not used for a list nobody read");
    assert.ok(container.textContent?.includes("2 things to look at first"));
    assert.equal(container.querySelector<HTMLTextAreaElement>('[data-testid="payroll-close-lock"] textarea')!.value, "Due today", "the typed reason is kept");
    await click(button(container, "Lock anyway")!);
    await settleAll();
    assert.deepEqual(locks, ["pp-1"]);
    await unmount(root, container);
  });

  it("T638: if the file fails after the database accepts the export, the period shows as exported and says what to do", async () => {
    await countDownloads(async (files) => {
      const { container, root } = await mountHub("payroll", exportStore({
        markPayPeriodExported: async () => period("exported"),
        listEmployeeNumbers: async () => { throw new Error("Could not load employee numbers"); },
        getTimecardApproval: async (_p: string, staffId: string) => ({
          id: `ap-${staffId}`, payPeriodId: "pp-1", staffId, status: "approved", submittedAt: null, decidedBy: null, decidedAt: null, note: null,
          approvedMinutes: 480, approvedOvertimeMinutes: 0,
        }),
      }), payrollRunner);
      await click(button(container, "Export CSV")!);
      await settleAll();
      await click(button(container, "Download file and mark exported")!);
      await settleAll();
      assert.deepEqual(files, []);
      assert.ok(container.textContent?.includes("This period is marked exported, but the file did not download. Export it again."));
      assert.ok(container.textContent?.includes("This period was exported before."), "the period reads as exported");
      await unmount(root, container);
    });
  });

  /* Two periods made before overlaps were refused: Nov 1 – 14 and Nov 8 – 21 share Nov 8 – 14. */
  const overlapStore = (approvedFirst: "pp-1" | "pp-2") => {
    const second: HrPayPeriod = { ...period("locked"), id: "pp-2", startsOn: "2026-11-08", endsOn: "2026-11-21" };
    const shift = (id: string, day: string) => [
      { id: `${id}-in`, kind: "in", punchedAt: `${day}T15:00:00.000Z` },
      { id: `${id}-out`, kind: "out", punchedAt: `${day}T23:00:00.000Z` },
    ];
    const only1 = shift("only1", "2026-11-03");
    const shared = shift("shared", "2026-11-10");
    const only2 = shift("only2", "2026-11-17");
    const card = (payPeriodId: string, punches: typeof shared) => ({
      id: `card-${payPeriodId}`, payPeriodId, staffId: "user-alex", status: "approved", submittedAt: "2026-11-22T00:00:00Z",
      decidedBy: "user-hr", note: null, decidedAt: payPeriodId === approvedFirst ? "2026-11-22T01:00:00Z" : "2026-11-22T02:00:00Z",
      approvedMinutes: 960, approvedOvertimeMinutes: 0, approvedPunchIds: punches.map((p) => p.id), approvedPunches: punches,
    });
    const cards = [card("pp-1", [...only1, ...shared]), card("pp-2", [...shared, ...only2])];
    return exportStore({
      listPayPeriods: async () => [second, period("locked")],
      listPunches: async (staffId: string, from: string, to: string) =>
        staffId === "user-alex"
          ? [...only1, ...shared, ...only2]
              .filter((p) => p.punchedAt >= from && p.punchedAt <= to)
              .map((p) => ({ ...p, agencyId: "agency-1", siteId: "site-1", staffId, source: "web", note: null, shiftId: null }))
          : [],
      listTimeOffRequests: async () => [{
        id: "pto-1", agencyId: "agency-1", staffId: "user-alex", kind: "pto", status: "approved",
        startsOn: "2026-11-12", endsOn: "2026-11-12", days: [{ date: "2026-11-12", hours: 8 }],
      }],
      listEmployeeNumbers: async () => [{ staffId: "user-alex", employeeNumber: 101 }],
      getTimecardApproval: async (periodId: string, staffId: string) =>
        cards.find((c) => c.payPeriodId === periodId && c.staffId === staffId) ?? null,
      listTimecardApprovals: async (periodId: string) => cards.filter((c) => c.payPeriodId === periodId),
      markPayPeriodExported: async (id: string) => ({ ...(id === "pp-2" ? second : period("locked")), status: "exported" }),
    });
  };

  for (const approvedFirst of ["pp-1", "pp-2"] as const) {
    it(`overlapping periods: the two files together pay a shared shift and a shared leave day once (${approvedFirst} approved first)`, async () => {
      const blobs: Blob[] = [];
      const g = globalThis as unknown as { URL: { createObjectURL?: unknown; revokeObjectURL?: unknown } };
      const { createObjectURL, revokeObjectURL } = g.URL;
      g.URL.createObjectURL = (blob: Blob) => { blobs.push(blob); return "blob:overlap"; };
      g.URL.revokeObjectURL = () => {};
      try {
        const { container, root } = await mountHub("payroll", overlapStore(approvedFirst), payrollRunner);
        const leftOut: Record<string, string | undefined> = {};
        for (const [i, id] of ["pp-2", "pp-1"].entries()) {
          await click([...container.querySelectorAll("button")].filter((b) => b.textContent?.includes("Export CSV"))[i]);
          await settleAll();
          leftOut[id] = container.querySelector('[data-testid="payroll-paid-elsewhere"]')?.textContent ?? undefined;
          await click(button(container, "Download file and mark exported")!);
          await settleAll();
        }
        const rows = (await Promise.all(blobs.map((b) => b.text()))).map((csv) => {
          const [head, ...lines] = csv.trim().split(/\r?\n/).map((l) => l.split(","));
          return lines.map((l) => Object.fromEntries(head.map((name, k) => [name.replaceAll('"', ""), l[k].replaceAll('"', "")])));
        });
        const total = (column: string) => rows.flat().reduce((sum, row) => sum + Number(row[column]), 0);
        assert.equal(rows.length, 2, "both files were made");
        assert.equal(total("regular_hours"), 24, "three 8 h shifts were worked");
        assert.equal(total("pto_hours"), 8, "one 8 h leave day was taken");
        assert.equal(total("total_hours"), 32);
        const later = approvedFirst === "pp-1" ? "pp-2" : "pp-1";
        assert.equal(leftOut[approvedFirst], undefined, "the period approved first pays everything on it");
        assert.ok(leftOut[later]?.includes("Alex Rivera"), "the other file says whose time it leaves out");
        assert.ok(leftOut[later]?.includes("8.00 h worked and 8.00 h paid leave"), leftOut[later]);
        await unmount(root, container);
      } finally {
        g.URL.createObjectURL = createObjectURL;
        g.URL.revokeObjectURL = revokeObjectURL;
      }
    });
  }

  it("T640: a person still clocked in after their shift is never said to be closed automatically", async () => {
    const now = Date.now();
    const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const store = {
      listPunches: async (staffId: string) =>
        staffId === staffList[0].userId
          ? [{ id: "open-in", agencyId: "agency-1", siteId: "site-1", staffId, kind: "in", punchedAt: ago(10), source: "web", note: null, shiftId: "sh-1" }]
          : [],
      listShifts: async () => [
        { id: "sh-1", agencyId: "agency-1", siteId: "site-1", staffId: staffList[0].userId, title: "Day", startsAt: ago(10), endsAt: ago(3), status: "published", notes: null },
      ],
      getPunchRules: async () => ({
        agencyId: "agency-1", roundingMinutes: 5, roundingScope: "payroll", graceMinutes: 5, autoClockoutBufferMinutes: 30, autoApprovalMinScore: 90,
      }),
      updatePunchRules: async () => null,
    };
    const { container, root } = await mount(
      <PunchExceptions session={makeSession(reviewer)} store={store as unknown as HrStore} staffList={staffList} sites={sites} />,
    );
    await settleAll();
    assert.ok(container.textContent?.includes("Still clocked in after their shift (1)"), "the person is listed");
    assert.ok(container.textContent?.includes("no clock-out yet"));
    assert.doesNotMatch(container.textContent ?? "", /closes at|auto[- ]clock-?out/i, "no claim that anything closes by itself");
    await unmount(root, container);
  });

  it("a finished overnight is not flagged when its own evening is the day picked", async () => {
    const day = (back: number) => centralTodayIso(new Date(Date.now() - back * 86_400_000));
    const night = chicagoShiftInstants(day(3), "23:00", "07:00");
    const punches = [
      { id: "n-in", kind: "in", punchedAt: night.startsAt },
      { id: "n-out", kind: "out", punchedAt: night.endsAt },
      // The next day's work belongs to the next day.
      { id: "d-in", kind: "in", punchedAt: chicagoShiftInstants(day(2), "15:00", "23:00").startsAt },
    ].map((p) => ({ ...p, agencyId: "agency-1", siteId: "site-1", staffId: staffList[0].userId, source: "web", note: null, shiftId: null }));
    const store = {
      listPunches: async (staffId: string, from: string, to: string) =>
        punches.filter((p) => p.staffId === staffId && p.punchedAt >= from && p.punchedAt <= to),
      listShifts: async (from: string, to: string) =>
        [{ id: "night", agencyId: "agency-1", siteId: "site-1", staffId: staffList[0].userId, title: "Night", ...night, status: "published", notes: null }]
          .filter((s) => s.startsAt >= from && s.startsAt <= to),
      getPunchRules: async () => ({
        agencyId: "agency-1", roundingMinutes: 5, roundingScope: "payroll", graceMinutes: 5, autoClockoutBufferMinutes: 30, autoApprovalMinScore: 90,
      }),
      updatePunchRules: async () => null,
    };
    const { container, root } = await mount(
      <PunchExceptions session={makeSession(reviewer)} store={store as unknown as HrStore} staffList={staffList} sites={sites} />,
    );
    await settleAll();
    const date = container.querySelector<HTMLInputElement>('input[type="date"]')!;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, day(3));
      date.dispatchEvent(new Event("input", { bubbles: true }));
      date.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settleAll();
    assert.equal(date.value, day(3));
    assert.doesNotMatch(container.textContent ?? "", /Still clocked in after their shift|never clocked out/);
    assert.ok(container.textContent?.includes("All (0)"), container.textContent ?? "");
    await unmount(root, container);
  });

  it("T639: the new-period form follows the last period, warns on overlap, and shows frequency and work week", async () => {
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
    }, { ...reviewer, permissions: { ...reviewer.permissions, "payroll.create_period": true } });
    const dates = [...container.querySelectorAll<HTMLInputElement>('.hub-inline-form input[type="date"]')];
    assert.equal(dates[0].value, "2026-11-15", "starts the day after the last period");
    assert.equal(dates[1].value, "2026-11-28", "same length as the last period");
    assert.ok(container.textContent?.includes("Every two weeks (14 days) · Work week starts Sunday"), "frequency and work week");
    assert.equal(container.querySelector('[data-testid="payroll-new-period-overlap"]'), null, "no overlap by default");
    await setFieldValue(dates[0], "2026-11-10");
    assert.ok(container.querySelector('[data-testid="payroll-new-period-overlap"]'), "an overlap is warned before creating");
    assert.equal(button(container, "Create period")!.disabled, true, "and cannot be created");
    assert.ok(container.textContent?.includes("How hours and overtime are worked out"), "the overtime rules are explained");
    await unmount(root, container);
  });

  it("T457: Payroll reports time approved in two overlapping periods, without changing it", async () => {
    const hr: Partial<SessionUser> = {
      ...reviewer,
      permissions: { ...reviewer.permissions, "payroll.create_period": true, "payroll.lock_period": true, "payroll.export": true },
    };
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
      listTimecardDoubleApprovals: async () => [{
        staffId: "user-alex", approvalId: "a1", payPeriodId: "pp-1", startsOn: "2026-11-01", endsOn: "2026-11-14",
        periodStatus: "open", otherApprovalId: "a2", otherPayPeriodId: "pp-2", otherStartsOn: "2026-11-08",
        otherEndsOn: "2026-11-21", otherPeriodStatus: "open", sharedPunches: 2,
      }],
    }, hr);
    const report = container.querySelector('[data-testid="payroll-double-approvals"]');
    assert.ok(report, "the report shows");
    assert.ok(report.textContent?.includes("Time approved in two pay periods"));
    assert.ok(report.textContent?.includes("Nothing was changed automatically. Pay this time in one period only."));
    assert.ok(
      report.textContent?.includes("Alex Rivera: Nov 1 – Nov 14, 2026 (open) and Nov 8 – Nov 21, 2026 (open) (2 punches in both)"),
      report.textContent ?? "",
    );
    await unmount(root, container);
  });

  it("T457: Create period refuses overlapping dates in plain words", async () => {
    const created: string[] = [];
    const hr: Partial<SessionUser> = {
      ...reviewer,
      permissions: { ...reviewer.permissions, "payroll.create_period": true },
    };
    const { container, root } = await mountHub("payroll", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
      createPayPeriod: async (a: string, b: string) => {
        created.push(`${a}..${b}`);
        return { ...period("open"), id: "pp-2", startsOn: a, endsOn: b };
      },
    }, hr);
    const [starts, ends] = [...container.querySelectorAll('input[type="date"]')];
    await setFieldValue(starts, "2026-11-10");
    await setFieldValue(ends, "2026-11-24");
    await click(button(container, "Create period")!);
    assert.deepEqual(created, [], "nothing is sent");
    assert.ok(
      container.textContent?.includes(
        "These dates overlap the pay period Nov 1 – Nov 14, 2026 (open). Pay periods can't overlap",
      ),
      "the conflict is named",
    );
    await unmount(root, container);
  });

  it("PP-1: Payroll names the days no pay period covers, on the period after them", async () => {
    const periods: HrPayPeriod[] = [
      { ...period("open"), id: "later", startsOn: "2026-12-28", endsOn: "2027-01-10" },
      { ...period("exported"), id: "middle", startsOn: "2026-12-10", endsOn: "2026-12-23" },
      { ...period("locked"), id: "earlier", startsOn: "2026-11-26", endsOn: "2026-12-09" },
    ];
    const api = { listPayPeriods: async () => periods, getOvertimeRules: async () => null };
    const hr: Partial<SessionUser> = {
      ...reviewer,
      permissions: { ...reviewer.permissions, "payroll.create_period": true },
    };
    const gapText = (container: HTMLElement) =>
      [...container.querySelectorAll(".payroll-period")].map((row) => row.querySelector('[data-testid="payroll-gap"]')?.textContent?.trim() ?? null);

    const creator = await mountHub("payroll", api, hr);
    assert.deepEqual(gapText(creator.container), [
      "No pay period covers Dec 24 – Dec 27, 2026. Hours worked then are not on a timecard. If anyone worked, create a period for those days.",
      null,
      null,
    ]);
    await unmount(creator.root, creator.container);

    // Someone who can't create periods is told, but not asked to do it.
    const reader = await mountHub("payroll", api, {
      ...reviewer,
      permissions: { ...reviewer.permissions, "payroll.create_period": false },
    });
    assert.equal(gapText(reader.container)[0], "No pay period covers Dec 24 – Dec 27, 2026. Hours worked then are not on a timecard.");
    await unmount(reader.root, reader.container);
  });

  it("T459 / T531: My Timecard offers no Submit on a future 0.00 h card, and says why", async () => {
    const dsp: Partial<SessionUser> = {
      userId: "user-alex", fullName: "Alex Rivera", role: "dsp", roleKey: "dsp",
      permissions: { "hub.access": true },
    };
    const future: HrPayPeriod = { ...period("open"), startsOn: "2099-01-04", endsOn: "2099-01-17" };
    const view = await mountHub("timecard", {
      listPayPeriods: async () => [future],
      getTimecardApproval: async () => null,
    }, dsp);
    const submit = button(view.container, "Submit for approval");
    assert.ok(submit, "the Submit button is shown");
    assert.equal(submit.disabled, true, "but not offered before the period starts");
    assert.ok(view.container.textContent?.includes("This pay period hasn't started yet. It starts Jan 4, 2099."));
    await unmount(view.root, view.container);

    const current: HrPayPeriod = { ...period("open"), startsOn: "2026-11-01", endsOn: "2026-11-14" };
    const empty = await mountHub("timecard", {
      listPayPeriods: async () => [current],
      getTimecardApproval: async () => null,
    }, dsp);
    assert.equal(button(empty.container, "Submit for approval")!.disabled, true, "no Submit at 0.00 h");
    assert.ok(empty.container.textContent?.includes("There are no hours on this timecard to submit."));
    await unmount(empty.root, empty.container);

    // T531: no pay periods — the DSP is not told their manager creates them.
    const none = await mountHub("timecard", { listPayPeriods: async () => [] }, dsp);
    assert.ok(none.container.textContent?.includes("Pay periods appear here once HR or an administrator sets one up."));
    assert.ok(!none.container.textContent?.includes("Your manager creates pay periods"));
    await unmount(none.root, none.container);
  });

  it("E: a reviewer cannot decide their own timecard", async () => {
    const { container, root } = await mountHub("timecards", {
      listPayPeriods: async () => [period("open")],
      getTimecardApproval: async () => null,
      getOvertimeRules: async () => null,
    }, { ...reviewer, userId: "user-alex" });
    assert.ok(container.textContent?.includes("Someone else must decide your own timecard."));
    assert.ok(!button(container, "Approve timecard"));
    await unmount(root, container);
  });

  it("F: an approved timecard offers no decision — no Request changes, no re-approval (T111)", async () => {
    const { container, root } = await mountHub("timecards", {
      listPayPeriods: async () => [period("open")],
      getOvertimeRules: async () => null,
      getTimecardApproval: async () => ({
        id: "a1", payPeriodId: "pp-1", staffId: "user-alex", status: "approved",
        submittedAt: null, decidedBy: "user-pat", decidedAt: "2026-11-15T18:30:00Z", note: "Matches the schedule",
      }),
    }, reviewer);
    await click(triggerIn(container, "Staff")!);
    await click(openItems(container).find((el) => el.textContent === "Alex Rivera")!);
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    assert.equal(button(container, "Request changes"), undefined);
    assert.equal(button(container, "Approve timecard"), undefined);
    const note = [...container.querySelectorAll("input")].find((i) => i.closest("label")?.textContent?.includes("Note for"));
    assert.equal(note, undefined, "no note field on an approved timecard");
    assert.ok(container.textContent?.includes("Approved by Pat Morgan"), "the approver is named");
    assert.ok(container.textContent?.includes("Decision note: Matches the schedule"), "this card's own note");
    await unmount(root, container);
  });

  it("G: approving a punch as-is asks the store for exactly that", async () => {
    const calls: string[] = [];
    const punch = { id: "punch-1", staffId: "user-alex", kind: "in", punchedAt: new Date().toISOString() } as HrPunch;
    const store = {
      listPunches: async () => [punch],
      listShifts: async () => [],
      approvePunchAsIs: async (id: string) => { calls.push(id); return {}; },
    } as unknown as HrStore;
    const { container, root } = await mount(
      <PunchExceptions
        session={makeSession({})}
        store={store}
        staffList={staffList}
        sites={sites}
        initialExceptions={[{ kind: "late", staffId: "user-alex", detail: "Late", at: punch.punchedAt, punchId: "punch-1" }]}
      />,
    );
    for (let i = 0; i < 3; i += 1) await React.act(async () => { await settle(); });
    await click(button(container, "Approve")!);
    assert.deepEqual(calls, ["punch-1"]);
    await unmount(root, container);
  });
});
