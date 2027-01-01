import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

/**
 * X7 regression (scheduling publish / save, seen in a live test of the
 * hosted app). The real SiteCoverageBoard renders over the real local HR
 * store; the api is a recording stand-in for the parts the board reads.
 * Activity entries are written by the local HR store itself, as part of
 * the save (the local mirror of the hr_shifts_audit trigger); the test
 * registers the audit log they go into.
 */

const AGENCY = "agency-x7";
const SITE = "site-x7";

const MANAGER = {
  userId: "house-manager",
  fullName: "House manager",
  role: "house_manager",
  roleKey: "house_manager",
  agencyId: AGENCY,
  siteId: SITE,
  platformAdmin: false,
  mustChangePassword: false,
} as unknown as SessionUser;

const WORKSPACE = {
  sites: [{ id: SITE, name: "Test house" }],
  staff: [
    {
      id: "dsp-1",
      name: "A DSP",
      role: "DSP",
      roleKey: "dsp",
      siteId: SITE,
      site: "Test house",
      expiresOn: null,
    },
  ],
} as unknown as WorkspaceView;

describe("SiteCoverageBoard (X7)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Board: typeof import("./SiteCoverageBoard").default;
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
      "HTMLOptionElement",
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
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    dom.window.Element.prototype.getAnimations = () => [];
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    Board = (await import("./SiteCoverageBoard")).default;
    ({ createHrStore } = await import("../../data/hrStore"));
    shiftAudit = await import("../../data/localShiftAudit");
  });

  after(() => {
    dom.window.close();
  });

  beforeEach(() => {
    dom.window.localStorage.clear();
  });

  /** The audit log the local stores write into; `refuse` makes every write fail. */
  function useAuditLog(refuse = false) {
    const activity: Array<{ action: string; detail: string; shiftId: string | null }> = [];
    if (auditLog) shiftAudit.unregisterLocalShiftAuditLog(auditLog);
    const log: import("../../data/localShiftAudit").LocalShiftAuditLog = {
      holdsAgency: (agencyId) => agencyId === AGENCY,
      signedInTo: (agencyId) => agencyId === AGENCY,
      append(changes) {
        const start = activity.length;
        if (refuse) throw new Error("audit_events insert refused");
        for (const entry of changes.flatMap((change) => shiftAudit.shiftAuditEntries(change, {
          siteName: (id) => (id === SITE ? "Test house" : null),
          staffName: (id) => (id === "dsp-1" ? "A DSP" : null),
        }))) {
          activity.push({ action: entry.action, detail: entry.detail, shiftId: entry.targetId });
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
    return activity;
  }

  function recordingApi(options: { refuseAudit?: boolean } = {}) {
    const activity = useAuditLog(options.refuseAudit);
    const api = {
      listStaffNeedingClearance: async () => [],
      getShiftAccountability: async () => [],
      // Cleared for in-ratio work: main refuses a save when clearance
      // could not be read.
      getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
      saveSiteFacts: async () => {},
    } as unknown as ComplyraApi;
    return { api, activity };
  }

  async function settle() {
    for (let i = 0; i < 8; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  async function mount(api: ComplyraApi) {
    let refreshes = 0;
    const value = {
      api,
      session: MANAGER,
      workspace: WORKSPACE,
      loading: false,
      error: "",
      usingHostedBackend: false,
      loadStalled: false,
      signIn: async () => {},
      changePassword: async () => {},
      signOut: async () => {},
      deleteAccount: async () => {},
      refresh: async () => {
        refreshes += 1;
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: value as never },
          React.createElement(Board, { siteId: SITE }),
        ),
      );
    });
    await settle();
    // Next week: every day is still ahead, so no save is a past-shift
    // correction and no draft is held back as already started.
    const next = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Next week");
    if (next) {
      await React.act(async () => {
        next.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      });
      await settle();
    }
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { container, cleanup, refreshes: () => refreshes };
  }

  function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
    const found = Array.from(root.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === text,
    );
    assert.ok(found, `button "${text}" should be on the page`);
    return found as HTMLButtonElement;
  }

  async function click(element: HTMLElement) {
    await React.act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    await settle();
  }

  async function typeInto(area: HTMLTextAreaElement, value: string) {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(area, value);
      area.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await settle();
  }

  /** The DSP has open readiness items, so publishing them needs main's written reason (T586). */
  async function giveReasonIfAsked() {
    const reason = document.querySelector<HTMLTextAreaElement>('form.coverage-draft textarea[aria-label="Reason"]');
    if (reason && !reason.value.trim()) await typeInto(reason, "Covering while paperwork is finished");
  }

  async function choose(select: HTMLSelectElement, value: string) {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value")!.set!;
      setter.call(select, value);
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await settle();
  }

  /** Watches the open dialog for the double-booking blocker while a save runs. */
  function watchForSelfOverlap() {
    let seen = false;
    const observer = new dom.window.MutationObserver(() => {
      if (document.querySelector("form.coverage-draft")?.textContent?.includes("cannot work two shifts at once")) {
        seen = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      return seen;
    };
  }

  async function addSomeoneAndSave() {
    const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button.coverage-add"))[1];
    assert.ok(add, "an Add someone button per day");
    await click(add);
    const who = document.querySelector<HTMLSelectElement>('select[aria-label="Who is working"]');
    assert.ok(who, "the add dialog opened");
    await choose(who!, "dsp-1");
    await giveReasonIfAsked();
    const form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
    const stop = watchForSelfOverlap();
    await React.act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    assert.equal(stop(), false, "the dialog never showed the saved shift as an overlap with itself");
  }

  function allShifts() {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId });
    return store.listShifts("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z");
  }

  it("(a) offers Publish week on an empty week, and it publishes nothing without failing", async () => {
    const { api, activity } = recordingApi();
    const board = await mount(api);
    try {
      const publish = buttonByText(document, "Publish week");
      assert.equal(publish.disabled, false, "an empty week can still be published");
      await click(publish);
      const status = document.querySelector(".coverage-notice")?.textContent ?? "";
      assert.match(status, /nothing to publish/i);
      assert.equal(activity.length, 0, "no change, no entry");
      await click(buttonByText(document, "Next week"));
      assert.equal(document.querySelector(".coverage-notice"), null, "the answer was about the week it was asked on");
    } finally {
      await board.cleanup();
    }
  });

  it("T808: an empty week names its uncovered shifts beside Publish week, before and after the press", async () => {
    const { api } = recordingApi();
    const board = await mount(api);
    try {
      // Three usual blocks a day, all of next week still ahead, nobody on any of them.
      const warning = document.querySelector(".sched-uncovered");
      assert.match(warning?.textContent ?? "", /Not covered: 21 shifts/);
      assert.ok(warning?.querySelector("svg"), "an icon beside the words");
      const publish = buttonByText(document, "Publish week");
      assert.equal(publish.getAttribute("aria-describedby"), warning?.id, "the button is read with its warning");
      assert.equal(publish.disabled, false);
      await click(publish);
      assert.match(document.querySelector(".coverage-notice")?.textContent ?? "", /Not covered: 21 shifts/);
    } finally {
      await board.cleanup();
    }
  });

  it("(a) a week that did not load is never called empty by Publish week", async () => {
    const { api } = recordingApi();
    const board = await mount(api);
    const store = Object.getPrototypeOf(createHrStore({ agencyId: AGENCY, userId: MANAGER.userId })) as { listShifts: unknown };
    const working = store.listShifts;
    try {
      // The next week's read fails, as a dropped connection would.
      store.listShifts = async () => {
        throw new Error("The schedule could not be read.");
      };
      await click(buttonByText(document, "Next week"));
      assert.match(document.body.textContent ?? "", /The schedule could not be read/);
      await click(buttonByText(document, "Publish week"));
      assert.doesNotMatch(document.body.textContent ?? "", /nothing to publish/i, "an unread week is not an empty one");
      assert.equal(document.querySelector(".sched-uncovered"), null, "and its hours are not called uncovered");
      assert.match(document.body.textContent ?? "", /The schedule could not be read/, "the failed read stays on screen");
    } finally {
      store.listShifts = working;
      await board.cleanup();
    }
  });

  it("(a) keeps Publish week after shifts save, and publishes the week's draft shifts", async () => {
    const { api, activity } = recordingApi();
    const board = await mount(api);
    try {
      await addSomeoneAndSave();
      const publish = buttonByText(document, "Publish week");
      assert.equal(publish.disabled, false, "still available after a save");
      // A draft ("scheduled") shift from the Employee Hub sits on the same week.
      const [saved] = await allShifts();
      const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId });
      await store.createShift({
        siteId: SITE,
        staffId: null,
        title: "Draft",
        startsAt: new Date(Date.parse(saved.endsAt) + 3_600_000).toISOString(),
        endsAt: new Date(Date.parse(saved.endsAt) + 5 * 3_600_000).toISOString(),
        status: "scheduled",
        notes: null,
      });
      await click(buttonByText(document, "Previous week"));
      await click(buttonByText(document, "Next week"));
      assert.ok(document.body.textContent?.includes("Not published yet"), "the draft is marked");
      await click(buttonByText(document, "Publish week"));
      // Main's publish gate reviews the drafts first (T586); the open draft is clear.
      assert.ok(document.body.textContent?.includes("Ready to publish (1)"), "the gate's review lists the draft");
      // T808: the review names what publishing leaves uncovered, and still publishes.
      const review = document.querySelector('[role="dialog"], dialog')!;
      assert.match(review.querySelector(".sched-uncovered")?.textContent ?? "", /Not covered: \d+ shifts/);
      await click(buttonByText(document, "Publish 1 shift and notify staff"));
      const rows = await allShifts();
      assert.ok(rows.every((row) => row.status === "published"), "every shift on the week is published");
      assert.match(document.querySelector(".coverage-notice")?.textContent ?? "", /Published 1 shift/);
      assert.deepEqual(
        activity.filter((row) => row.action === "shift.published").map((row) => row.shiftId),
        rows.filter((row) => row.staffId === null).map((row) => row.id),
        "publishing the draft is in the Activity log, once",
      );
      assert.ok(buttonByText(document, "Publish week"), "the control stays");
    } finally {
      await board.cleanup();
    }
  });

  it("(a) Publish week goes through main's publish gate: a NOT READY draft is held back, not published", async () => {
    const { api, activity } = recordingApi();
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId });
    // Next Wednesday, 9:00-17:00 Central: always ahead of now.
    const day = new Date();
    day.setUTCDate(day.getUTCDate() + 7 + ((3 - day.getUTCDay() + 7) % 7));
    const iso = day.toISOString().slice(0, 10);
    await store.createShift({
      siteId: SITE,
      staffId: "dsp-1",
      title: "Draft",
      startsAt: `${iso}T15:00:00.000Z`,
      endsAt: `${iso}T23:00:00.000Z`,
      status: "scheduled",
      notes: null,
    });
    const board = await mount(api);
    try {
      // The mount moved to next week; step until the draft's week shows.
      for (let i = 0; i < 2 && !document.body.textContent?.includes("Not published yet"); i += 1) {
        await click(buttonByText(document, "Next week"));
      }
      assert.ok(document.body.textContent?.includes("Not published yet"), "the draft is on the board");
      await click(buttonByText(document, "Publish week"));
      assert.ok(document.body.textContent?.includes("Held back (1)"), "the NOT READY person is held back");
      const publishNow = buttonByText(document, "Publish 0 shifts and notify staff");
      assert.equal(publishNow.disabled, true, "nothing publishes without a decision and a reason");
      const rows = await allShifts();
      assert.equal(rows[0].status, "scheduled", "the draft is still a draft");
      assert.deepEqual(activity.map((row) => row.action), ["shift.created"], "only the draft's own add; nothing published");
    } finally {
      await board.cleanup();
    }
  });

  it("X7 review: when every publish is refused, the board never says the week is already published", async () => {
    const { api, activity } = recordingApi();
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER.userId });
    // An open draft next Wednesday, 9:00-17:00 Central: always ahead of now, and clear of the readiness gate.
    const day = new Date();
    day.setUTCDate(day.getUTCDate() + 7 + ((3 - day.getUTCDay() + 7) % 7));
    const iso = day.toISOString().slice(0, 10);
    await store.createShift({
      siteId: SITE,
      staffId: null,
      title: "Draft",
      startsAt: `${iso}T15:00:00.000Z`,
      endsAt: `${iso}T23:00:00.000Z`,
      status: "scheduled",
      notes: null,
    });
    const board = await mount(api);
    const proto = Object.getPrototypeOf(store) as { updateShift: unknown; listShifts: unknown };
    const update = proto.updateShift;
    const list = proto.listShifts;
    try {
      for (let i = 0; i < 2 && !document.body.textContent?.includes("Not published yet"); i += 1) {
        await click(buttonByText(document, "Next week"));
      }
      assert.ok(document.body.textContent?.includes("Not published yet"), "the draft is on the board");
      // Every publish is refused, as a refused write would be.
      proto.updateShift = async () => {
        throw new Error("The schedule could not be stored.");
      };

      await click(buttonByText(document, "Publish week"));
      await click(buttonByText(document, "Publish 1 shift and notify staff"));
      const notice = document.querySelector(".coverage-notice")?.textContent ?? "";
      assert.doesNotMatch(notice, /already published/i, "a refused publish is not an already-published week");
      assert.match(notice, /Nothing was published\. 1 shift could not be published and stays a draft/);
      assert.match(document.body.textContent ?? "", /The schedule could not be stored/, "the refusal is listed");
      const why = Array.from(document.querySelectorAll('[role="alert"]')).find((el) => /could not be stored/.test(el.textContent ?? ""))!;
      assert.ok(why.compareDocumentPosition(document.querySelector(".coverage-notice")!) & 4, "the reason stands above the notice");
      assert.match(notice, /the reason is shown above/, "and the notice points there");
      assert.equal((await allShifts())[0].status, "scheduled", "the draft is still a draft");
      assert.equal(activity.filter((row) => row.action === "shift.published").length, 0, "nothing published, nothing logged");

      // The same refusal, and then the week cannot be reloaded either.
      await click(buttonByText(document, "Publish week"));
      proto.listShifts = async () => {
        throw new Error("The schedule could not be read.");
      };
      await click(buttonByText(document, "Publish 1 shift and notify staff"));
      const text = document.body.textContent ?? "";
      assert.match(text, /The schedule could not be stored/, "the reload failure never replaces the refusal");
      assert.match(text, /Could not reload this week's coverage/);
      assert.doesNotMatch(text, /Published\. Could not reload/, "nothing was published, so it does not say so");
      assert.doesNotMatch(document.querySelector(".coverage-notice")?.textContent ?? "", /already published/i);
    } finally {
      proto.updateShift = update;
      proto.listShifts = list;
      await board.cleanup();
    }
  });

  it("(b) closes the save dialog cleanly once the shift saves, with no overlap warning against itself", async () => {
    const { api } = recordingApi();
    const board = await mount(api);
    try {
      await addSomeoneAndSave();
      assert.equal(document.querySelector("form.coverage-draft"), null, "the dialog closed");
      assert.ok(!document.body.textContent?.includes("cannot work two shifts at once"));
      assert.equal((await allShifts()).length, 1, "exactly one shift saved");
    } finally {
      await board.cleanup();
    }
  });

  it("(b) a double submit in one turn saves once and still closes without a self-overlap", async () => {
    const { api } = recordingApi();
    const board = await mount(api);
    try {
      const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button.coverage-add"))[2];
      await click(add);
      await choose(document.querySelector<HTMLSelectElement>('select[aria-label="Who is working"]')!, "dsp-1");
      await giveReasonIfAsked();
      const form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
      const stop = watchForSelfOverlap();
      await React.act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      assert.equal(stop(), false, "no self-overlap while saving");
      assert.equal(document.querySelector("form.coverage-draft"), null, "the dialog closed");
      assert.ok(!document.body.textContent?.includes("cannot work two shifts at once"));
      assert.equal((await allShifts()).length, 1, "saved once");
    } finally {
      await board.cleanup();
    }
  });

  it("(d) the save itself writes one Activity entry per change, and the workspace reloads", async () => {
    const { api, activity } = recordingApi();
    const board = await mount(api);
    try {
      await addSomeoneAndSave();
      const [saved] = await allShifts();
      assert.equal(activity.length, 1);
      assert.equal(activity[0].action, "shift.created");
      assert.equal(activity[0].shiftId, saved.id);
      assert.match(activity[0].detail, /^Shift added: .+ at Test house for A DSP$/);
      assert.ok(board.refreshes() >= 1, "the Activity log is reloaded");

      // Saving the Change dialog with nothing changed is not a schedule change.
      await click(buttonByText(document, "Change"));
      let form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
      await React.act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      assert.equal(activity.length, 1, "no entry for a save that changed nothing");

      // A new end time is.
      await click(buttonByText(document, "Change"));
      form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
      const ends = form.querySelector<HTMLInputElement>('input[aria-label="Shift ends"]')!;
      const [h, m] = ends.value.split(":").map(Number);
      await React.act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
        setter.call(ends, `${String((h + 23) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
        ends.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
      await settle();
      await giveReasonIfAsked();
      await React.act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      assert.equal(activity[1]?.action, "shift.updated");
      assert.equal(activity.length, 2);

      await click(buttonByText(document, "Cancel shift"));
      await click(buttonByText(document, "Yes, cancel the shift"));
      assert.deepEqual(activity.map((row) => row.action), ["shift.created", "shift.updated", "shift.cancelled"]);
    } finally {
      await board.cleanup();
    }
  });

  it("(d) when the Activity entry cannot be written, the shift is not saved and the dialog says so", async () => {
    const { api, activity } = recordingApi({ refuseAudit: true });
    const board = await mount(api);
    try {
      const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button.coverage-add"))[1];
      await click(add);
      await choose(document.querySelector<HTMLSelectElement>('select[aria-label="Who is working"]')!, "dsp-1");
      await giveReasonIfAsked();
      const form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
      await React.act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      assert.equal((await allShifts()).length, 0, "nothing was saved");
      assert.equal(activity.length, 0);
      assert.match(document.body.textContent ?? "", /Not saved: the Activity log entry for this change could not be written/);
      assert.ok(document.querySelector("form.coverage-draft"), "the dialog stays open so the save can be tried again");
      assert.doesNotMatch(document.body.textContent ?? "", /Saved and published/);
    } finally {
      await board.cleanup();
    }
  });
  it("(d) when the schedule itself cannot be stored, nothing is saved, the entry is taken back, and the dialog says so", async () => {
    const { api, activity } = recordingApi();
    const board = await mount(api);
    const storage = dom.window.Storage.prototype;
    const working = storage.setItem;
    try {
      const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button.coverage-add"))[1];
      await click(add);
      await choose(document.querySelector<HTMLSelectElement>('select[aria-label="Who is working"]')!, "dsp-1");
      await giveReasonIfAsked();
      // The browser refuses the schedule's storage key (a full quota).
      storage.setItem = function (this: Storage, key: string, value: string) {
        if (key === "complyrer.hr.v1") throw new Error("QuotaExceededError");
        return working.call(this, key, value);
      };
      const form = document.querySelector<HTMLFormElement>("form.coverage-draft")!;
      await React.act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
      storage.setItem = working;
      assert.equal((await allShifts()).length, 0, "nothing was saved");
      assert.equal(activity.length, 0, "the Activity entry was taken back");
      assert.match(document.body.textContent ?? "", /Not saved: the schedule could not be stored in this browser/);
      assert.ok(document.querySelector("form.coverage-draft"), "the dialog stays open so the save can be tried again");
      assert.doesNotMatch(document.body.textContent ?? "", /Saved and published/);
    } finally {
      storage.setItem = working;
      await board.cleanup();
    }
  });
});
