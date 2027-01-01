import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../data/types";
import type { WorkspaceView } from "../data/index";

/**
 * T524 (PM retest 2026-12-19), rendered: "cover saves intermittently do not
 * persist, with no confirmation or error". After Save the panel showed the
 * OLD workspace copy until the slow reload landed, so a save that had
 * worked looked reverted; and a stale screen's save silently overwrote a
 * newer one. Pinned here against the real cover editor:
 *  - while the reload is still running, the fields show the SAVED values
 *    (read back from the store), never the old copy;
 *  - a visible "saved" status appears only after the read-back;
 *  - a save from a stale screen over someone else's newer change to the
 *    same field is refused with a plain alert, and nothing is overwritten.
 */
describe("T524: cover-page save confirms visibly and never looks reverted (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let AssignedDocsPanel: typeof import("./AssignedDocsPanel").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLFieldSetElement",
      "HTMLCanvasElement",
      "HTMLButtonElement",
      "HTMLInputElement",
      "HTMLTextAreaElement",
      "HTMLSelectElement",
      "HTMLAnchorElement",
      "Element",
      "Node",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "ShadowRoot",
      "DocumentFragment",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    AssignedDocsPanel = (await import("./AssignedDocsPanel")).default;
  });

  after(() => {
    dom.window.close();
  });

  async function setup() {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = (await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_ADMIN_USERNAME,
      password: DEMO_PASSWORD,
    })) as SessionUser;
    const first = await api.loadWorkspace(session);
    const person = first.individuals.find((p) => p.name.includes("Ellis"))!;
    let release: (() => void) | null = null;
    let setWorkspace: (view: WorkspaceView) => void = () => {};

    function Harness() {
      const [workspace, set] = React.useState<WorkspaceView>(first);
      setWorkspace = set;
      const value = {
        api,
        session,
        workspace,
        loading: false,
        loadStalled: false,
        error: "",
        usingHostedBackend: false,
        signIn: async () => {},
        changePassword: async () => {},
        signOut: async () => {},
        deleteAccount: async () => {},
        // A slow reload, like the hosted workspace load: it lands only when
        // the test releases it.
        refresh: async () => {
          await new Promise<void>((resolve) => (release = resolve));
          set(await api.loadWorkspace(session));
        },
      };
      return React.createElement(
        DataContext.Provider,
        { value: value as never },
        React.createElement(AssignedDocsPanel, { individualId: person.id, hideRenewals: true }),
      );
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(React.createElement(Harness));
    });
    return {
      api,
      session,
      person,
      container,
      root,
      releaseReload: async () => {
        await React.act(async () => {
          release?.();
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      },
      setWorkspace: (view: WorkspaceView) => setWorkspace(view),
    };
  }

  function field(container: HTMLElement, label: string) {
    const labelEl = [...container.querySelectorAll(".cover-grid label")].find((l) =>
      l.firstChild?.textContent?.trim() === label,
    );
    assert.ok(labelEl, `field ${label}`);
    return labelEl!.querySelector("input, textarea, select") as HTMLInputElement;
  }

  async function type(input: HTMLInputElement, value: string) {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  }

  async function clickSave(container: HTMLElement) {
    const button = [...container.querySelectorAll("button")].find((b) => /Save cover page|Saving/.test(b.textContent ?? ""));
    assert.ok(button, "save button");
    await React.act(async () => {
      button!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it("shows the saved value and a 'saved' status while the reload is still running", async () => {
    const t = await setup();
    await type(field(t.container, "Phone"), "555-0142");
    await clickSave(t.container);
    // The reload has NOT landed yet: the field still shows what was saved.
    assert.equal(field(t.container, "Phone").value, "555-0142", "no revert to the old copy");
    const status = t.container.querySelector('.cover-save [role="status"]');
    assert.ok(status, t.container.querySelector(".cover-save")?.textContent ?? "");
    assert.match(status!.textContent ?? "", /Cover page saved and checked against what is on file/);
    await t.releaseReload();
    assert.equal(field(t.container, "Phone").value, "555-0142");
    const stored = (await t.api.loadWorkspace(t.session)).individuals.find((p) => p.id === t.person.id)!;
    assert.equal(stored.profile!.phone, "555-0142");
    await React.act(async () => t.root.unmount());
  });

  it("refuses a stale save over someone else's newer change to the same field, plainly", async () => {
    const t = await setup();
    // Someone else saves the phone after this screen opened.
    const opened = t.person.profile!;
    await t.api.updateIndividualProfile(t.person.id, { ...opened, phone: "555-0199" }, { baseline: opened });
    await type(field(t.container, "Phone"), "555-0123");
    await clickSave(t.container);
    const alert = t.container.querySelector('.cover-save [role="alert"]');
    assert.ok(alert, t.container.querySelector(".cover-save")?.textContent ?? "");
    assert.match(alert!.textContent ?? "", /Not saved: someone else changed Phone/);
    assert.equal(t.container.querySelector('.cover-save [role="status"]'), null, "never looks successful");
    const stored = (await t.api.loadWorkspace(t.session)).individuals.find((p) => p.id === t.person.id)!;
    assert.equal(stored.profile!.phone, "555-0199", "the other save is kept");
    assert.ok(
      [...t.container.querySelectorAll("button")].some((b) => b.textContent === "Show the latest"),
      "offers the latest copy",
    );
    await React.act(async () => t.root.unmount());
  });

  // T824: the form had Save and no way to back out of an edit.
  it("Cancel puts the fields back to what is on file and saves nothing", async () => {
    const t = await setup();
    const cancel = () => [...t.container.querySelectorAll<HTMLButtonElement>(".cover-save button")].find((b) => b.textContent === "Cancel changes");
    const before = field(t.container, "Phone").value;
    assert.ok(cancel(), "Cancel is beside Save");
    assert.equal(cancel()!.disabled, true, "nothing to cancel yet");
    await type(field(t.container, "Phone"), "555-0177");
    assert.equal(cancel()!.disabled, false);
    await React.act(async () => {
      cancel()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    assert.equal(field(t.container, "Phone").value, before);
    assert.match(t.container.querySelector('.cover-save [role="status"]')?.textContent ?? "", /Changes cancelled/);
    const stored = (await t.api.loadWorkspace(t.session)).individuals.find((p) => p.id === t.person.id)!;
    assert.equal(stored.profile!.phone ?? "", before);
    await React.act(async () => t.root.unmount());
  });

  it("a saved change has nothing left to cancel", async () => {
    const t = await setup();
    await type(field(t.container, "Phone"), "555-0142");
    await clickSave(t.container);
    const cancel = [...t.container.querySelectorAll<HTMLButtonElement>(".cover-save button")].find((b) => b.textContent === "Cancel changes");
    assert.equal(cancel?.disabled, true);
    await React.act(async () => t.root.unmount());
  });
});
