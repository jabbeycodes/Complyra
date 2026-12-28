/**
 * Editor attribution on punches (H-C1 follow-up to PR #400).
 *
 * PR #400 recorded who added/edited a punch (created_by / edited_by stamps
 * plus the correction ledger) but displayed the editor's name nowhere.
 * These tests pin the display: the punch row names the editor AND keeps the
 * "Added by" provenance, the Edit form shows the prior-edit history and
 * prefills the stored reason, and the staff member's "My correction
 * requests" entries name the manager who made the change.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ManagerPunchPanel } from "./PunchEntry";
import { MyTimecardTab, type HubStaffEntry } from "./EmployeeHubPage";
import type { HrStore } from "../../data/hrStore";
import type { HrPayPeriod, HrPunch, HrPunchCorrection } from "../../data/hr";
import type { SessionUser } from "../../data/types";

const MANAGER = "user-manager";
const STAFF = "user-staff";
const NAMES: Record<string, string> = {
  [MANAGER]: "Marta Manager",
  [STAFF]: "Sam Staff",
};
const nameOf = (userId: string | null | undefined): string | null =>
  userId ? (NAMES[userId] ?? null) : null;

const EDITED_AT = "2026-12-06T14:37:00.000Z";
const REASON = "Kiosk was down at arrival";

const editedPunch: HrPunch = {
  id: "punch-1",
  agencyId: "agency-1",
  siteId: "site-1",
  staffId: STAFF,
  kind: "in",
  punchedAt: "2026-12-05T14:00:00.000Z",
  source: "manager",
  note: `Added by manager: ${REASON}`,
  shiftId: null,
  createdBy: MANAGER,
  editedBy: MANAGER,
  editedAt: EDITED_AT,
};

const editLedgerEntry: HrPunchCorrection = {
  id: "corr-1",
  punchId: "punch-1",
  staffId: STAFF,
  requestedKind: "in",
  requestedAt: "2026-12-05T14:00:00.000Z",
  reason: REASON,
  status: "approved",
  reviewedBy: MANAGER,
  reviewedAt: EDITED_AT,
  reviewNote: "Edited by a manager.",
};

const storeStub = {} as HrStore;

describe("ManagerPunchPanel attribution", () => {
  it("the punch row names the editor and keeps the added-by provenance", () => {
    const html = renderToStaticMarkup(
      <ManagerPunchPanel
        store={storeStub}
        staffId={STAFF}
        staffLabel="Sam Staff"
        punches={[editedPunch]}
        corrections={[editLedgerEntry]}
        nameOf={nameOf}
        onSaved={() => {}}
      />,
    );
    assert.match(html, /Added by Marta Manager/, "row keeps who added the punch");
    assert.match(html, /Edited [^<]* by Marta Manager/, "row names who edited the punch");
  });

  it("an unedited manager-added punch still reads 'Added by' with the name", () => {
    const html = renderToStaticMarkup(
      <ManagerPunchPanel
        store={storeStub}
        staffId={STAFF}
        staffLabel="Sam Staff"
        punches={[{ ...editedPunch, editedBy: null, editedAt: null }]}
        corrections={[]}
        nameOf={nameOf}
        onSaved={() => {}}
      />,
    );
    assert.match(html, /Added by Marta Manager/);
    assert.doesNotMatch(html, /Edited/);
  });
});

/* ------------------------- interactive (jsdom) ------------------------- */

describe("punch attribution interactions", () => {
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
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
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

  it("the Edit form shows the prior-edit history and prefills the stored reason", async () => {
    const { container, root } = await mount(
      <ManagerPunchPanel
        store={storeStub}
        staffId={STAFF}
        staffLabel="Sam Staff"
        punches={[editedPunch]}
        corrections={[editLedgerEntry]}
        nameOf={nameOf}
        onSaved={() => {}}
      />,
    );
    try {
      const editButton = [...container.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Edit",
      );
      assert.ok(editButton, "the punch row offers Edit");
      await React.act(async () => {
        editButton.click();
        await settle();
      });
      assert.match(
        container.textContent ?? "",
        /Last edited .* by Marta Manager/,
        "the Edit form shows who last edited the punch and when",
      );
      const reasonInput = [...container.querySelectorAll("input")].find(
        (i) => i.value === REASON,
      );
      assert.ok(reasonInput, "the Reason field is prefilled with the stored reason");
    } finally {
      await unmount(root, container);
    }
  });

  it("My correction requests name the manager who made the change", async () => {
    const period: HrPayPeriod = {
      id: "period-1",
      agencyId: "agency-1",
      startsOn: "2026-12-01",
      endsOn: "2026-12-14",
      status: "open",
      lockedBy: null,
      lockedAt: null,
    };
    const outPunch: HrPunch = {
      ...editedPunch,
      id: "punch-2",
      kind: "out",
      punchedAt: "2026-12-05T22:00:00.000Z",
      source: "hub",
      createdBy: STAFF,
      editedBy: null,
      editedAt: null,
    };
    const store = {
      listPayPeriods: async () => [period],
      listPunches: async () => [editedPunch, outPunch],
      getTimecardApproval: async () => null,
      listPunchCorrections: async () => [editLedgerEntry],
      listMissedPunchReports: async () => [],
      listTimecardEvents: async () => [],
      listTimeOffRequests: async () => [],
      getOvertimeRules: async () => null,
    } as unknown as HrStore;
    const session = {
      userId: STAFF,
      fullName: "Sam Staff",
      agencyId: "agency-1",
      roleKey: "dsp",
      platformAdmin: false,
      mustChangePassword: false,
      siteId: "site-1",
    } as SessionUser;
    const staffList: HubStaffEntry[] = [
      { userId: MANAGER, fullName: "Marta Manager", email: "m@example.com", roleKey: "house_manager", siteId: "site-1" },
      { userId: STAFF, fullName: "Sam Staff", email: "s@example.com", roleKey: "dsp", siteId: "site-1" },
    ];
    const { container, root } = await mount(
      <MyTimecardTab session={session} store={store} staffList={staffList} onChanged={() => {}} />,
    );
    try {
      // Data loads in effects; give them a couple of turns.
      await React.act(async () => {
        await settle();
      });
      const text = container.textContent ?? "";
      assert.match(text, /My correction requests/, "the correction list renders");
      assert.match(text, /Edited by Marta Manager/, "the entry names the editor");
      assert.match(text, /Edited .* by Marta Manager/, "the timecard row names the editor too");

      // On a phone the row stacks into a card (layout.css data-stack): the
      // clock-in cell is its title, and a lone button would share that line
      // and squeeze the name to a few letters. The action sits in a wrapper
      // so it takes its own line, and the edit reads on a line of its own.
      const cells = [...container.querySelectorAll("table.hub-table tbody tr td")];
      const edit = cells[0]?.querySelector(".hub-punch-edit");
      assert.match(edit?.textContent ?? "", /^Edited .* by Marta Manager$/, "the edit is its own line");
      const action = [...container.querySelectorAll("tbody button")].find(
        (b) => b.textContent?.trim() === "Request correction",
      );
      assert.notEqual(action?.parentElement?.tagName, "TD", "the action does not share the title's line");
    } finally {
      await unmount(root, container);
    }
  });
});
