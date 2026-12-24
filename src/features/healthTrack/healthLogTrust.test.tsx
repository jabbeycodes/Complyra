/**
 * T493 slice 1 — health-log trust basics on the rendered surfaces, driven
 * through the real local API in jsdom:
 *
 *  - chart trackers: a save says so in words; the card shows every captured
 *    field, the record time, and "Recorded <when> by <name>"; Edit asks for
 *    a reason and keeps the earlier version under History; Void asks for a
 *    reason and keeps the entry under "Voided"; a failure says "Not saved."
 *  - Vitals capture Time (a time input, prefilled).
 *  - bowel-movement blood/pain answers render on the card as captured data.
 *  - Menu: a save says so in words, and each entry carries date + time + author.
 *  - phone Health quick log: a save says so in words on the Health page.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/healthTrack/healthLogTrust.test.tsx
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type * as ReactNS from "react";
import { LocalApi, MemoryStore, type ComplyraApi } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";

describe("T493: health-log trust basics on screen", () => {
  let dom: JSDOM;
  let React: typeof ReactNS;
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let HealthTrackSection: typeof import("./HealthTrackSection").default;
  let MenuSection: typeof import("../MenuSection").default;
  let MobileHealth: typeof import("../mobile/MobileHealth").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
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
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    dom.window.Element.prototype.getAnimations = () => [];
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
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
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    HealthTrackSection = (await import("./HealthTrackSection")).default;
    MenuSection = (await import("../MenuSection")).default;
    MobileHealth = (await import("../mobile/MobileHealth")).default;
  });

  after(() => dom.window.close());

  async function signedInDsp() {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_DSP_USERNAME,
      password: DEMO_PASSWORD,
    });
    const workspace = await api.loadWorkspace(session);
    const person = workspace.individuals[0];
    assert.ok(person, "the DSP can see an Individual");
    return { api, session, workspace, person };
  }

  const settle = async () => {
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  };

  function contextValue(api: ComplyraApi, session: SessionUser) {
    return {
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
    } as never;
  }

  async function mount(node: ReactNS.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(node);
    });
    await settle();
    return {
      container,
      unmount: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  function setValue(el: Element, value: string) {
    const w = dom.window;
    const proto =
      el instanceof w.HTMLTextAreaElement
        ? w.HTMLTextAreaElement.prototype
        : el instanceof w.HTMLSelectElement
          ? w.HTMLSelectElement.prototype
          : w.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(
      new w.Event(el instanceof w.HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  }

  /** The control inside the label whose own text starts with `text`. */
  function control(scope: ParentNode, text: string): HTMLInputElement {
    const label = Array.from(scope.querySelectorAll("label")).find((l) =>
      (l.firstChild?.textContent ?? l.textContent ?? "").trim().startsWith(text),
    );
    assert.ok(label, `a "${text}" field renders`);
    const el = label!.querySelector("input, select, textarea");
    assert.ok(el, `"${text}" has a control`);
    return el as HTMLInputElement;
  }

  async function type(scope: ParentNode, text: string, value: string) {
    await React.act(async () => setValue(control(scope, text), value));
  }

  async function submit(form: Element) {
    await React.act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
  }

  async function click(el: Element | null | undefined) {
    assert.ok(el, "the control to click exists");
    await React.act(async () => (el as HTMLElement).click());
    await settle();
  }

  /** The tracker card whose title is exactly `title` (seeded cards may sit beside it). */
  const cardTitled = (scope: ParentNode, title: string) =>
    Array.from(scope.querySelectorAll(".record-row.health-entry")).find(
      (row) => row.querySelector("strong")?.textContent === title,
    );

  const button = (scope: ParentNode, text: RegExp) =>
    Array.from(scope.querySelectorAll("button")).find((b) => text.test(b.textContent ?? ""));

  it("chart vitals: Time captured; save confirmed; card shows fields + who/when; Edit and Void are audited", async () => {
    const { api, session, person } = await signedInDsp();
    const { container, unmount } = await mount(
      <DataContext.Provider value={contextValue(api, session)}>
        <HealthTrackSection individualId={person.id} individualName={person.name} />
      </DataContext.Provider>,
    );
    await click(container.querySelector("#health-track-tab-vitals"));
    const form = container.querySelector("form.health-track-form")!;
    const time = control(form, "Time");
    assert.equal(time.type, "time", "Vitals has a real time input");
    assert.match(time.value, /^\d{2}:\d{2}$/, "Time is prefilled to now");
    await type(form, "Time", "08:30");
    await type(form, "Pulse", "72");
    await type(form, "Respirations", "16");
    await type(form, "Weight (lb)", "150");
    await submit(form);

    const status = container.querySelector(".save-confirm")!;
    assert.equal(status.getAttribute("role"), "status");
    assert.match(status.textContent ?? "", /Saved: Pulse 72 — .* at 8:30 AM\. Recorded by /);
    assert.ok((status.textContent ?? "").includes(session.fullName));
    assert.ok(!container.querySelector(".form-error"), "no error on a good save");

    const card = cardTitled(container, "Pulse 72")!;
    assert.ok(card, "the new entry's card renders");
    const text = card.textContent ?? "";
    assert.match(text, /at 8:30 AM/, "the card shows the record time");
    assert.match(text, /Respirations:?16/);
    assert.match(text, /Weight \(lb\):?150/);
    assert.match(text, new RegExp(`Recorded .*\\d{4}, \\d{1,2}:\\d{2} (AM|PM) by ${session.fullName}`));

    // Audited edit — a reason is required, the earlier version is kept.
    await click(button(card, /Edit/));
    const editForm = container.querySelector('form[aria-label="Edit health record"]')!;
    assert.ok(editForm, "the edit form opens");
    assert.equal(control(editForm, "Time").type, "time", "edit uses real time inputs too");
    await type(editForm, "Pulse", "80");
    await type(editForm, "Reason for the change", "Re-took the pulse after rest.");
    await submit(editForm);
    assert.match(container.querySelector(".save-confirm")?.textContent ?? "", /Changes saved: Pulse 80/);
    const edited = cardTitled(container, "Pulse 80")!;
    assert.ok(edited, "the edited card renders");
    assert.match(edited.textContent ?? "", /Edited .* by /);
    assert.ok(button(edited, /History \(1\)/), "History shows the one earlier version");

    // Void with reason — no hard delete; the entry stays under Voided.
    assert.equal(button(edited, /^Remove$/), undefined, "no hard Remove is offered");
    await click(button(edited, /Void/));
    const voidForm = container.querySelector('form[aria-label="Void health record"]')!;
    await type(voidForm, "Reason for voiding", "Recorded for the wrong Individual.");
    await submit(voidForm);
    assert.match(container.querySelector(".save-confirm")?.textContent ?? "", /Voided: Pulse 80/);
    assert.ok(!cardTitled(container, "Pulse 80"), "the voided entry leaves the list");
    const voidedToggle = button(container, /Voided \(1\)/);
    assert.ok(voidedToggle, "the voided entry is listed under Voided");
    await click(voidedToggle);
    assert.match(
      container.querySelector(".health-voided-list")?.textContent ?? "",
      /Voided .* by .*: Recorded for the wrong Individual\./,
    );
    await unmount();
  });

  it("a failed save says so plainly and shows no confirmation", async () => {
    const { api, session, person } = await signedInDsp();
    const failing = new Proxy(api, {
      get(target, prop, receiver) {
        if (prop === "addHealthTrackEntry") {
          return async () => {
            throw new Error("The connection dropped.");
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as ComplyraApi;
    const { container, unmount } = await mount(
      <DataContext.Provider value={contextValue(failing, session)}>
        <HealthTrackSection individualId={person.id} individualName={person.name} />
      </DataContext.Provider>,
    );
    await click(container.querySelector("#health-track-tab-sleep"));
    const form = container.querySelector("form.health-track-form")!;
    await type(form, "Hours slept", "7");
    await submit(form);
    const alert = container.querySelector('[role="alert"]');
    assert.equal(alert?.textContent, "Not saved. The connection dropped.");
    assert.equal(container.querySelector(".save-confirm")?.textContent, "");
    await unmount();
  });

  it("bowel-movement blood and pain answers render on the card as captured data", async () => {
    const { api, session, person } = await signedInDsp();
    await api.addHealthTrackEntry(person.id, {
      kind: "elimination",
      occurredOn: "2026-12-19",
      details: {
        entryType: "bowel",
        timeOfDay: "06:10",
        amount: "Medium",
        consistency: "Loose",
        bloodPresent: "yes",
        painNoted: "yes",
      },
    });
    const { container, unmount } = await mount(
      <DataContext.Provider value={contextValue(api, session)}>
        <HealthTrackSection individualId={person.id} individualName={person.name} />
      </DataContext.Provider>,
    );
    await click(container.querySelector("#health-track-tab-elimination"));
    const card = cardTitled(container, "Bowel movement — medium, loose")!;
    assert.ok(card, "the bowel-movement card renders");
    const text = card.textContent ?? "";
    assert.match(text, /Blood present:?yes/);
    assert.match(text, /Pain noted:?yes/);
    assert.match(text, /at 6:10 AM/);
    assert.match(text, /Blood noted/, "the blood flag keeps its text badge");
    assert.doesNotMatch(text, /Pain log/i, "no pain log — the answer is data on the entry");
    await unmount();
  });

  it("Menu: a save says so in words and the entry carries date, time, and author", async () => {
    const { api, session, person } = await signedInDsp();
    const { container, unmount } = await mount(
      <DataContext.Provider value={contextValue(api, session)}>
        <MenuSection individualId={person.id} individualName={person.name} siteName="Home" />
      </DataContext.Provider>,
    );
    await click(button(container, /Record food/));
    const form = container.querySelector(".menu-form")!;
    await type(form, "Food eaten", "Oatmeal with berries");
    await click(button(form, /Save entry/));
    assert.match(
      container.querySelector(".save-confirm")?.textContent ?? "",
      /Saved: Oatmeal with berries \(All\) — Breakfast, /,
    );
    const stamp =
      Array.from(container.querySelectorAll(".menu-entry-stamp"))
        .map((el) => el.textContent ?? "")
        .find((t) => t.includes(session.fullName)) ?? "";
    assert.match(stamp, new RegExp(`Recorded .*\\d{4}, \\d{1,2}:\\d{2} (AM|PM) by ${session.fullName}`));
    await unmount();
  });

  it("phone Health quick log: the save is confirmed in words on the Health page", async () => {
    const { api, session, workspace, person } = await signedInDsp();
    const { container, unmount } = await mount(
      <MobileHealth
        api={api}
        session={session}
        people={workspace.individuals}
        onOpenChart={() => undefined}
        onOpenMedications={() => undefined}
      />,
    );
    await click(
      Array.from(container.querySelectorAll("button.msh-person-row")).find((b) =>
        (b.textContent ?? "").includes(person.name),
      ),
    );
    await click(container.querySelector('button[aria-label^="Log Vitals"]'));
    const sheet = document.querySelector(".msh-health-sheet")!;
    assert.ok(sheet, "the vitals quick-log sheet opens");
    const timeInput = Array.from(sheet.querySelectorAll("label.msh-field")).find(
      (l) => l.querySelector("span")?.textContent === "Time",
    )?.querySelector("input");
    assert.equal(timeInput?.type, "time", "the phone sheet captures vitals Time");
    const pulse = Array.from(sheet.querySelectorAll("label.msh-field")).find(
      (l) => l.querySelector("span")?.textContent === "Pulse",
    )!.querySelector("input")!;
    await React.act(async () => setValue(timeInput!, "09:15"));
    await React.act(async () => setValue(pulse, "70"));
    await submit(sheet.querySelector("form")!);
    const saved = container.querySelector(".msh-saved");
    assert.equal(saved?.getAttribute("role"), "status");
    assert.match(
      saved?.textContent ?? "",
      new RegExp(`Saved: Vitals for ${person.name} — Pulse 70, .* at 9:15 AM\\.`),
    );
    await unmount();
  });
});
