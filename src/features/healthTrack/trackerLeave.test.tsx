import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { HEALTH_TRACK_KINDS } from "../../data/healthTrack";

/**
 * Switching tracker tabs used to throw a half-typed entry away without a
 * word. All 13 trackers share one form: leaving it with something typed asks
 * first; an untouched or saved form never does.
 */

describe("leaving a tracker with an unsaved entry", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Section: typeof import("./HealthTrackSection").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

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
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    const win = dom.window as unknown as {
      Element: { prototype: Record<string, unknown> };
    };
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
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
    Section = (await import("./HealthTrackSection")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => {
    dom.window.close();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

  async function click(el: Element) {
    await React.act(async () => {
      (el as HTMLElement).click();
      await settle();
    });
  }

  /** The control inside the label whose own text starts with `text`. */
  function control(scope: ParentNode, text: string): HTMLInputElement | null {
    const label = [...scope.querySelectorAll("label")].find((l) =>
      (l.firstChild?.textContent ?? l.textContent ?? "").trim().startsWith(text),
    );
    return (label?.querySelector("input, select, textarea") as HTMLInputElement) ?? null;
  }

  async function type(scope: ParentNode, text: string, value: string) {
    const el = control(scope, text);
    assert.ok(el, `a "${text}" field renders`);
    const w = dom.window;
    const isSelect = el instanceof w.HTMLSelectElement;
    const proto = isSelect
      ? w.HTMLSelectElement.prototype
      : el instanceof w.HTMLTextAreaElement
        ? w.HTMLTextAreaElement.prototype
        : w.HTMLInputElement.prototype;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new w.Event(isSelect ? "change" : "input", { bubbles: true }));
      await settle();
    });
  }

  async function submit(form: Element) {
    await React.act(async () => {
      form.dispatchEvent(
        new dom.window.Event("submit", { bubbles: true, cancelable: true }),
      );
      await settle();
    });
    await settle();
  }

  const login = (username: string) => ({
    agencyCode: DEMO_AGENCY_CODE,
    username,
    password: DEMO_PASSWORD,
  });

  async function setup(patchApi: (api: LocalApi) => void = () => {}) {
    const store = new MemoryStore(structuredClone(createEvergreenSeed()));
    const api = new LocalApi(store);
    const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
    const person = store.db.individuals.find(
      (row) => row.siteId === dspSession.siteId,
    )!;
    const session = dspSession;
    await api.addHealthTrackEntry(person.id, {
      kind: "vitals",
      occurredOn: "2026-10-26",
      details: {
        temperatureF: "98.6",
        pulse: "72",
        respirations: "16",
        weightLb: "152",
        heightIn: "66",
      },
    });
    patchApi(api);
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const leaveRef: { current: ((go: () => void) => boolean) | null } = { current: null };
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
          React.createElement(Section, {
            individualId: person.id,
            individualName: "Individual A",
            leaveRef,
          }),
          React.createElement(ConfirmDialogHost),
        ),
      );
      await settle();
    });
    const cleanup = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { api, person, container, leaveRef, cleanup };
  }

  const buttonNamed = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
  const question = () => document.querySelector('[role="alertdialog"]');
  const selected = (scope: ParentNode) =>
    scope.querySelector('[aria-label="Health trackers"] [aria-selected="true"]')!.id.replace("health-track-tab-", "");
  const tab = (scope: ParentNode, kind: string) => scope.querySelector<HTMLElement>(`#health-track-tab-${kind}`)!;
  const addForm = (scope: ParentNode) => scope.querySelector("form.health-track-form")!;

  for (const [i, kind] of HEALTH_TRACK_KINDS.entries()) {
    const next = HEALTH_TRACK_KINDS[(i + 1) % HEALTH_TRACK_KINDS.length];
    it(`${kind}: an unsaved entry asks before the tab changes`, async () => {
      const view = await setup();
      if (i > 0) await click(tab(view.container, kind));
      assert.equal(question(), null, "an untouched form switches at once");
      assert.equal(selected(view.container), kind);
      await type(addForm(view.container), "Note", "half typed");
      control(addForm(view.container), "Note")!.focus();

      await click(tab(view.container, next));
      assert.match(question()?.textContent ?? "", /Discard this entry\?/);
      assert.equal(selected(view.container), kind, "still on the tab while it asks");
      await click(buttonNamed(question()!, "Keep editing"));
      assert.equal(question(), null);
      assert.equal(selected(view.container), kind);
      assert.equal(control(addForm(view.container), "Note")!.value, "half typed");
      assert.equal(document.activeElement, control(addForm(view.container), "Note"), "back in the field");

      await click(tab(view.container, next));
      await click(buttonNamed(question()!, "Discard entry"));
      assert.equal(selected(view.container), next);
      assert.equal(control(addForm(view.container), "Note")!.value, "");
      assert.equal((await view.api.listHealthTrackEntries({ individualId: view.person.id, kind }))
        .filter((row) => row.note === "half typed").length, 0, "nothing was saved");
      await click(tab(view.container, kind));
      assert.equal(question(), null, "a discarded entry is not asked about again");
      await view.cleanup();
    });
  }

  it("typing and deleting again, or changing only the date (which is kept), does not ask", async () => {
    const view = await setup();
    await click(tab(view.container, "weight"));
    await type(addForm(view.container), "Weight (lb)", "15");
    await type(addForm(view.container), "Weight (lb)", "");
    await type(addForm(view.container), "Date weighed", "2026-10-01");
    await click(tab(view.container, "vitals"));
    assert.equal(question(), null);
    assert.equal(selected(view.container), "vitals");
    assert.equal(control(addForm(view.container), "Date")!.value, "2026-10-01");
    await view.cleanup();
  });

  it("a detail, a changed time or the concerning flag each count as an entry", async () => {
    const view = await setup();
    for (const [kind, field, value] of [
      ["weight", "Weight (lb)", "151.2"],
      ["vitals", "Time", "03:07"],
      ["elimination", "Type", "bowel"],
    ]) {
      await click(tab(view.container, kind));
      await type(addForm(view.container), field, value);
      await click(tab(view.container, "sleep"));
      assert.ok(question(), `${field} is not lost without asking`);
      await click(buttonNamed(question()!, "Discard entry"));
    }
    await click(tab(view.container, "lab"));
    await click(addForm(view.container).querySelector('input[type="checkbox"]')!);
    await click(tab(view.container, "sleep"));
    assert.ok(question(), "the flag is not lost without asking");
    await click(buttonNamed(question()!, "Discard entry"));
    await view.cleanup();
  });

  it("a saved entry never asks", async () => {
    const view = await setup();
    await click(tab(view.container, "weight"));
    await type(addForm(view.container), "Weight (lb)", "151.2");
    await submit(addForm(view.container));
    assert.match(view.container.querySelector(".save-confirm")!.textContent!, /Saved:/);
    await click(tab(view.container, "vitals"));
    assert.equal(question(), null);
    assert.equal(selected(view.container), "vitals");
    await view.cleanup();
  });

  for (const refused of [false, true]) {
    it(`a tab pressed while saving waits for the answer: ${refused ? "refused, it asks" : "saved, it moves on"}`, async () => {
      let answer = () => {};
      const view = await setup((api) => {
        const add = api.addHealthTrackEntry.bind(api);
        api.addHealthTrackEntry = async (...args) => {
          await new Promise<void>((resolve) => { answer = resolve; });
          if (refused) throw new Error("The connection dropped.");
          return add(...args);
        };
      });
      await click(tab(view.container, "weight"));
      await type(addForm(view.container), "Weight (lb)", "151.2");
      await submit(addForm(view.container));
      await click(tab(view.container, "vitals"));
      assert.equal(question(), null, "an entry being saved is not called unsaved");
      assert.equal(selected(view.container), "weight");
      await React.act(async () => { answer(); await settle(); await settle(); });
      if (refused) {
        assert.ok(question(), "the entry is still only on the form");
        await click(buttonNamed(question()!, "Keep editing"));
        assert.equal(control(addForm(view.container), "Weight (lb)")!.value, "151.2");
        assert.match(view.container.querySelector(".form-error")!.textContent!, /Not saved/);
      } else {
        assert.equal(question(), null);
        assert.equal(selected(view.container), "vitals");
      }
      await view.cleanup();
    });
  }

  it("arrow keys ask too, and Escape keeps the entry", async () => {
    const view = await setup();
    await type(addForm(view.container), "Note", "half typed");
    const first = tab(view.container, "immunization");
    first.focus();
    await React.act(async () => {
      first.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      await settle();
    });
    assert.ok(question());
    assert.equal(selected(view.container), "immunization");
    await click(buttonNamed(question()!, "Keep editing"));
    assert.equal(control(addForm(view.container), "Note")!.value, "half typed");
    await view.cleanup();
  });

  it("an edit or a void in progress asks before a tab or another row's button replaces it", async () => {
    const view = await setup();
    await click(tab(view.container, "vitals"));
    const card = () => view.container.querySelector(".health-entry")!;
    const edit = () => view.container.querySelector('form[aria-label="Edit health record"]');
    const voiding = () => view.container.querySelector('form[aria-label="Void health record"]');

    await click(buttonNamed(card(), "Edit"));
    await click(buttonNamed(card(), "Void"));
    assert.equal(question(), null, "an untouched edit gives way at once");
    await click(buttonNamed(card(), "Edit"));
    assert.equal(question(), null, "so does an empty void");

    await type(edit()!, "Pulse", "90");
    await click(buttonNamed(card(), "Void"));
    assert.match(question()?.textContent ?? "", /Discard your changes\?/);
    await click(buttonNamed(question()!, "Keep editing"));
    assert.equal(control(edit()!, "Pulse")!.value, "90");
    await click(tab(view.container, "sleep"));
    await click(buttonNamed(question()!, "Keep editing"));
    assert.equal(selected(view.container), "vitals");
    await click(buttonNamed(card(), "Void"));
    await click(buttonNamed(question()!, "Discard changes"));
    assert.equal(edit(), null);

    await type(voiding()!, "Reason for voiding", "Wrong person");
    await click(tab(view.container, "sleep"));
    assert.match(question()?.textContent ?? "", /Leave without voiding\?/);
    await click(buttonNamed(question()!, "Leave without voiding"));
    assert.equal(selected(view.container), "sleep");
    const [row] = await view.api.listHealthTrackEntries({ individualId: view.person.id, kind: "vitals" });
    assert.equal(row.details.pulse, "72", "the record is as it was");
    await view.cleanup();
  });

  it("a new entry stays on the form when a row's Edit opens, so that does not ask", async () => {
    const view = await setup();
    await click(tab(view.container, "vitals"));
    await type(addForm(view.container), "Note", "half typed");
    await click(buttonNamed(view.container.querySelector(".health-entry")!, "Edit"));
    assert.equal(question(), null);
    assert.equal(control(addForm(view.container), "Note")!.value, "half typed");
    await view.cleanup();
  });

  it("the chart's own ways out ask through the same check", async () => {
    const view = await setup();
    let left = 0;
    const leave = async () => {
      await React.act(async () => { view.leaveRef.current!(() => { left += 1; }); await settle(); });
    };
    assert.ok(view.leaveRef.current, "the chart can ask the trackers");
    await leave();
    assert.equal(left, 1, "nothing typed: out at once");
    await type(addForm(view.container), "Note", "half typed");
    await leave();
    assert.ok(question());
    await click(buttonNamed(question()!, "Keep editing"));
    assert.equal(left, 1);
    await leave();
    await click(buttonNamed(question()!, "Discard entry"));
    assert.equal(left, 2);
    await view.cleanup();
    assert.equal(view.leaveRef.current, null, "gone with the section");
  });
});
