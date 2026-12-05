import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

/**
 * X7 (c) regression: on a phone, the manager's Scheduling board offered
 * no way to add coverage (only Change / Take off on rows that already
 * existed). Every day now carries "Add shift", which saves a published
 * shift through the same HR store the desktop board writes, and logs it.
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

describe("MobileScheduling Add shift (X7 c)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let MobileScheduling: typeof import("./MobileScheduling").default;
  let createHrStore: typeof import("../../data/hrStore").createHrStore;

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
    const api = {
      getShiftAccountability: async () => [],
      getStaffTrainingProfile: async () => null,
      recordScheduleActivity: async (input: { action: string; detail: string }) => {
        activity.push(input);
      },
    } as unknown as ComplyraApi;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(MobileScheduling, {
          api,
          session,
          sites: [{ id: SITE, name: "Test house", dayStart: "07:00", dayEnd: "15:00" }],
          staff: STAFF,
          initialSiteId: SITE,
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

  it("shows Add shift on every day of the week for a manager", async () => {
    const view = await mount(MANAGER);
    try {
      assert.equal(buttons("Add shift").length, 7, "one Add per day");
    } finally {
      await view.cleanup();
    }
  });

  it("does not offer Add shift to a DSP", async () => {
    const view = await mount(DSP_VIEWER);
    try {
      assert.equal(buttons("Add shift").length, 0);
    } finally {
      await view.cleanup();
    }
  });

  it("adds a published shift from the phone and logs it", async () => {
    const view = await mount(MANAGER);
    try {
      await click(buttons("Add shift")[2]);
      const starts = document.querySelector<HTMLInputElement>('input[aria-label="Shift starts"]');
      assert.equal(starts?.value, "07:00", "defaults to the house's day hours");
      const pick = Array.from(document.querySelectorAll('[role="radio"]')).find((el) =>
        el.textContent?.includes("A DSP"),
      );
      assert.ok(pick, "the DSP is offered");
      await click(pick!);
      const save = buttons("Save shift")[0];
      assert.equal(save.disabled, false, "a picked person can be saved");
      await click(save);
      const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId });
      const rows = await store.listShifts("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].staffId, "dsp-1");
      assert.equal(rows[0].siteId, SITE);
      assert.equal(rows[0].status, "published");
      assert.equal(buttons("Save shift").length, 0, "the sheet closed");
      assert.ok(document.body.textContent?.includes("A DSP is on the shift now."));
      assert.equal(view.activity[0]?.action, "shift.created");
    } finally {
      await view.cleanup();
    }
  });
});
