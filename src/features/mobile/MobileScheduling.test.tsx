import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

/**
 * X7 regressions on the phone Scheduling board.
 *
 * (c) The phone board used to offer no way to add coverage. Main now has
 * "Assign a shift" (AddShiftSheet, the desktop board's checks); X7's own
 * add sheet was dropped in favour of it, and this test pins that a
 * manager is offered it and a DSP is not.
 *
 * (d) A scheduling change on the phone gets its Activity log entry from
 * the save itself: the local HR store writes it as part of the save (the
 * local mirror of the hr_shifts_audit trigger). The test registers the
 * audit log it goes into.
 */

const AGENCY = "agency-x7-mobile";
const SITE = "site-x7-mobile";

const MANAGER = {
  userId: "house-manager",
  fullName: "House manager",
  role: "house_manager",
  roleKey: "house_manager",
  agencyId: AGENCY,
  siteId: SITE,
  permissions: {},
  platformAdmin: false,
  mustChangePassword: false,
} as unknown as SessionUser;

const DSP_VIEWER = {
  ...MANAGER,
  userId: "dsp-viewer",
  role: "dsp",
  roleKey: "dsp",
} as unknown as SessionUser;

const STAFF = [
  { id: "dsp-1", name: "A DSP", role: "DSP", roleKey: "dsp", siteId: SITE, site: "Test house", expiresOn: null },
];

describe("MobileScheduling (X7 c, d)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let MobileScheduling: typeof import("./MobileScheduling").default;
  let createHrStore: typeof import("../../data/hrStore").createHrStore;
  let shiftAudit: typeof import("../../data/localShiftAudit");
  let auditLog: import("../../data/localShiftAudit").LocalShiftAuditLog | null = null;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("localStorage", dom.window.localStorage);
    for (const name of [
      "HTMLElement",
      "Element",
      "Node",
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFormElement",
      "HTMLLabelElement",
      "HTMLFieldSetElement",
      "HTMLOptionElement",
      "HTMLAnchorElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "PointerEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // The phone sheet is ui-sdk's Drawer: the same jsdom stubs
    // MobileSheet.test.tsx uses (driver choice, popover, observers).
    const matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    });
    setGlobal("matchMedia", matchMedia);
    (dom.window as unknown as { matchMedia: typeof matchMedia }).matchMedia = matchMedia;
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
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    MobileScheduling = (await import("./MobileScheduling")).default;
    ({ createHrStore } = await import("../../data/hrStore"));
    shiftAudit = await import("../../data/localShiftAudit");
  });

  after(() => {
    dom.window.close();
  });

  beforeEach(() => {
    dom.window.localStorage.clear();
  });

  async function settle() {
    for (let i = 0; i < 8; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  async function mount(session: SessionUser) {
    const activity: Array<{ action: string; detail: string }> = [];
    if (auditLog) shiftAudit.unregisterLocalShiftAuditLog(auditLog);
    const log: import("../../data/localShiftAudit").LocalShiftAuditLog = {
      holdsAgency: (agencyId) => agencyId === AGENCY,
      signedInTo: (agencyId) => agencyId === AGENCY,
      append(changes) {
        const start = activity.length;
        for (const entry of changes.flatMap((change) => shiftAudit.shiftAuditEntries(change, {
          siteName: (id) => (id === SITE ? "Test house" : null),
          staffName: () => null,
        }))) {
          activity.push({ action: entry.action, detail: entry.detail });
        }
        const count = activity.length;
        const added = activity.slice(start);
        // How the real log takes its entries back after a refused schedule write.
        return () => {
          if (activity.length === count) activity.splice(start, added.length);
        };
      },
    };
    auditLog = log;
    shiftAudit.registerLocalShiftAuditLog(log);
    const api = {
      getShiftAccountability: async () => [],
      getStaffTrainingProfile: async () => null,
    } as unknown as ComplyraApi;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(MobileScheduling, {
          api,
          session,
          sites: [{ id: SITE, name: "Test house" }],
          staff: STAFF,
          siteId: SITE,
          onSiteChange: () => {},
        }),
      );
    });
    await settle();
    return {
      activity,
      cleanup: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  function buttons(text: string): HTMLButtonElement[] {
    return Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => button.textContent?.trim() === text,
    );
  }

  async function click(element: Element) {
    await React.act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await settle();
  }

  it("offers a manager Assign a shift (the phone's add action)", async () => {
    const view = await mount(MANAGER);
    try {
      assert.equal(buttons("Assign a shift").length, 1);
    } finally {
      await view.cleanup();
    }
  });

  it("does not offer a DSP any add action", async () => {
    const view = await mount(DSP_VIEWER);
    try {
      assert.equal(buttons("Assign a shift").length, 0);
    } finally {
      await view.cleanup();
    }
  });

  it("cancelling a shift on the phone writes a shift.cancelled Activity entry", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId, roleKey: "house_manager" });
    const startsAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const endsAt = new Date(Date.now() + 65 * 60_000).toISOString();
    await store.createShift({
      siteId: SITE,
      staffId: null,
      title: "Coverage",
      startsAt,
      endsAt,
      status: "published",
      notes: null,
    });
    const view = await mount(MANAGER);
    try {
      const cancel = buttons("Cancel shift")[0];
      assert.ok(cancel, "the shift offers Cancel shift");
      await click(cancel);
      const confirm = buttons("Yes, cancel the shift")[0];
      assert.ok(confirm, "the cancel is confirmed first");
      await click(confirm);
      assert.ok(document.body.textContent?.includes("Shift cancelled."), "the cancel saved");
      const entry = view.activity.find((row) => row.action === "shift.cancelled");
      assert.ok(entry, "the cancel is in the Activity log");
      assert.match(entry!.detail, /^Shift cancelled: .+ at Test house$/);
      assert.equal(view.activity.filter((row) => row.action === "shift.cancelled").length, 1, "logged once");
    } finally {
      await view.cleanup();
    }
  });
});
