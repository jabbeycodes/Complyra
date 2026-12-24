import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Medication } from "../../data/chart";
import { projectMedInventory } from "../../data/medInventory";
import { centralTodayIso } from "../../data/menuRecords";
import type {
  MedDoseException,
  MedDoseMark,
  MedInventoryView,
  SessionUser,
} from "../../data/types";
import type { WorkspaceIndividual } from "./types";

/**
 * T545 (iOS Simulator audit 2026-12-19): Refused recorded on the phone MAR
 * "returned to pass with no confirmation; dose still Not yet given, sheet
 * reopened fresh Given". Pinned here, rendered against a stub API that
 * keeps what it is given (like the hosted tables):
 *  - Save record with Refused writes a MAR mark for the exact slot
 *    (status refused) AND the exception (reason, pills);
 *  - the pass shows "Refused by …" at once, with a confirmation line, and
 *    the dose is no longer tappable (no fresh Given form);
 *  - a fresh mount (app reload) still shows Refused;
 *  - a conflict or a partial save shows its message after the reload
 *    instead of having it wiped.
 */

const TODAY = centralTodayIso();

function centralNowHhmm(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Chicago",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

const MED: Medication = {
  id: "med-1",
  agencyId: "a",
  individualId: "ind-1",
  name: "Simulamine",
  strength: "10 mg tablet",
  kind: "scheduled",
  controlled: false,
  pillsPerDay: 1,
  remainingPills: 30,
  lastDeliveryOn: null,
  lastCountdownOn: null,
};

const PERSON = {
  id: "ind-1",
  name: "Fixture Person",
  site: "Fixture Home",
  siteId: "s1",
} as unknown as WorkspaceIndividual;

const session = {
  userId: "u-hm",
  agencyId: "a",
  roleKey: "house_manager",
  fullName: "Hollis Manager",
} as unknown as SessionUser;

type Store = { marks: MedDoseMark[]; exceptions: MedDoseException[] };

function stubApi(
  store: Store,
  doseTime: string,
  opts: { markError?: string; exceptionError?: string } = {},
) {
  const calls = {
    markMedDose: [] as Array<{ status: string; doseTime: string; doseDate: string }>,
    addMedDoseException: [] as Array<{ kind: string; reason: string; pillsAffected: number }>,
  };
  const view = (): MedInventoryView => {
    const projected = projectMedInventory({
      med: MED,
      inventory: null,
      deliveries: [],
      prnDoses: [],
      doseExceptions: store.exceptions,
      today: TODAY,
    });
    return { ...projected, doseTimes: [doseTime] };
  };
  const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
    getMedInventory: async () => [view()],
    getMedDoseMarks: async (_id: unknown, day: unknown) =>
      store.marks.filter((m) => m.doseDate === day),
    getMedDoseMarksInRange: async () => store.marks,
    getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
    markMedDose: async (input: unknown) => {
      const call = input as {
        medicationId: string;
        doseDate: string;
        doseTime: string;
        status: MedDoseMark["status"];
      };
      calls.markMedDose.push(call);
      if (opts.markError) throw new Error(opts.markError);
      store.marks.push({
        id: `mark-${store.marks.length}`,
        agencyId: "a",
        individualId: "ind-1",
        medicationId: call.medicationId,
        doseDate: call.doseDate,
        doseTime: call.doseTime,
        status: call.status,
        markedBy: "u-hm",
        markedByName: "Hollis Manager",
        markedAt: new Date().toISOString(),
      });
    },
    addMedDoseException: async (input: unknown) => {
      const call = input as {
        medicationId: string;
        kind: MedDoseException["kind"];
        pillsAffected: number;
        reason: string;
        occurredOn: string;
      };
      calls.addMedDoseException.push(call);
      if (opts.exceptionError) throw new Error(opts.exceptionError);
      store.exceptions.push({
        id: `exc-${store.exceptions.length}`,
        agencyId: "a",
        individualId: "ind-1",
        medicationId: call.medicationId,
        occurredOn: call.occurredOn,
        kind: call.kind,
        pillsAffected: call.pillsAffected,
        reason: call.reason,
        createdBy: "u-hm",
        createdAt: new Date().toISOString(),
      });
    },
  };
  const api = new Proxy(known, {
    get: (target, prop: string) => target[prop] ?? (async () => []),
  }) as unknown as import("../../data/localApi").ComplyraApi;
  return { api, calls };
}

describe("T545: Refused on the phone MAR sticks visibly (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let MobileMar: typeof import("./MobileMar").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLCanvasElement",
      "Element",
      "Node",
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
      "AbortController",
      "AbortSignal",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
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
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    MobileMar = (await import("./MobileMar")).default;
  });

  after(() => {
    dom.window.close();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

  async function mount(api: unknown) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          {
            value: {
              api,
              session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never,
          },
          React.createElement(MobileMar, {
            api: api as never,
            session,
            people: [PERSON],
            onOpenChart: () => {},
          }),
        ),
      );
      await settle();
    });
    return { container, root };
  }

  async function click(el: Element | null, label: string) {
    assert.ok(el, `missing: ${label}`);
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  async function typeInto(el: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await React.act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }

  /** Person → pass → the med's dose form. */
  async function openDose(container: HTMLElement) {
    await click(container.querySelector(".msh-person-row"), "person row");
    await click(container.querySelector(".msh-tl-button"), "pass");
    const med = container.querySelector(".msh-med-main") as HTMLButtonElement | null;
    assert.ok(med, container.textContent ?? "");
    return med!;
  }

  async function recordRefused(container: HTMLElement, reason = "Declined, spat it out") {
    const med = await openDose(container);
    await click(med, "med row");
    await click(container.querySelector('[data-slot="select-trigger"]'), "record type");
    const refused = [...document.querySelectorAll('[data-slot="select-item"]')].find(
      (el) => el.textContent?.trim() === "Refused",
    );
    await click(refused ?? null, "Refused option");
    const reasonBox = [...container.querySelectorAll("textarea")].find((el) =>
      el.placeholder.startsWith("What happened"),
    ) as HTMLTextAreaElement | undefined;
    assert.ok(reasonBox, "Refused asks for a reason");
    await typeInto(reasonBox!, reason);
    await click(container.querySelector('.msh-confirm input[type="checkbox"]'), "time confirm");
    const save = [...container.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Save record",
    ) as HTMLButtonElement | undefined;
    assert.ok(save && !save.disabled, "Save record is enabled");
    await click(save!, "Save record");
  }

  async function unmount(root: { unmount: () => void }, container: HTMLElement) {
    await React.act(async () => {
      root.unmount();
      await settle();
    });
    container.remove();
  }

  it("Refused writes the slot's mark and the exception, shows at once, and survives a reload", async () => {
    const doseTime = centralNowHhmm();
    const store: Store = { marks: [], exceptions: [] };
    const { api, calls } = stubApi(store, doseTime);
    const first = await mount(api);
    await recordRefused(first.container);

    assert.equal(calls.markMedDose.length, 1, "the dose slot is marked");
    assert.equal(calls.markMedDose[0].status, "refused");
    assert.equal(calls.markMedDose[0].doseTime, doseTime);
    assert.equal(calls.markMedDose[0].doseDate, TODAY);
    assert.equal(calls.addMedDoseException.length, 1, "the reason/pills exception is logged");
    assert.equal(calls.addMedDoseException[0].kind, "refused");
    assert.equal(calls.addMedDoseException[0].reason, "Declined, spat it out");

    const text = () => first.container.textContent ?? "";
    assert.ok(text().includes("Refused by Hollis Manager"), text());
    assert.ok(!text().includes("Not yet given"), `never looks unrecorded: ${text()}`);
    const notice = first.container.querySelector('.msh-notice[role="status"]');
    assert.ok(notice?.textContent?.startsWith("Refused recorded · Simulamine"), text());
    const med = first.container.querySelector(".msh-med-main") as HTMLButtonElement;
    assert.equal(med.disabled, true, "a recorded dose does not reopen a fresh Given form");
    await unmount(first.root, first.container);

    // App reload: a fresh mount reads the stored records.
    const second = await mount(stubApi(store, doseTime).api);
    await openDose(second.container);
    const again = second.container.textContent ?? "";
    assert.ok(again.includes("Refused by Hollis Manager"), again);
    assert.ok(again.includes("1 refused"), `pass summary counts it: ${again}`);
    assert.ok(!again.includes("not yet given"), again);

    // The Other tab lists the refusal once, with its reason.
    const other = [...second.container.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Other",
    );
    await click(other ?? null, "Other tab");
    const otherText = second.container.textContent ?? "";
    assert.equal(otherText.split("Refused").length - 1, 1, `refusal listed once: ${otherText}`);
    assert.ok(otherText.includes("1 pill · Declined, spat it out"), otherText);
    await unmount(second.root, second.container);
  });

  it("a conflict message survives the reload that follows it", async () => {
    const doseTime = centralNowHhmm();
    const store: Store = { marks: [], exceptions: [] };
    const { api, calls } = stubApi(store, doseTime, {
      markError: "Already given by Another Staff · 8:05 a.m.",
    });
    const { container, root } = await mount(api);
    await recordRefused(container);
    assert.equal(calls.addMedDoseException.length, 0, "no exception without the mark");
    const alert = container.querySelector('.msh-alert[role="alert"]');
    assert.ok(alert?.textContent?.includes("Already given by Another Staff"), container.textContent ?? "");
    await unmount(root, container);
  });

  it("a mark that saved with a failed exception shows Refused and says what is missing", async () => {
    const doseTime = centralNowHhmm();
    const store: Store = { marks: [], exceptions: [] };
    const { api } = stubApi(store, doseTime, { exceptionError: "Network down" });
    const { container, root } = await mount(api);
    await recordRefused(container);
    const text = container.textContent ?? "";
    assert.ok(text.includes("Refused by Hollis Manager"), text);
    const alert = container.querySelector('.msh-alert[role="alert"]');
    assert.ok(alert?.textContent?.includes("Refused is recorded on the MAR"), text);
    assert.ok(alert?.textContent?.includes("Network down"), text);
    assert.equal(container.querySelector("form.msh-form"), null, "the form closed");
    await unmount(root, container);
  });
});
