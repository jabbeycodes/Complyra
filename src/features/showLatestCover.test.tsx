import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../data/types";
import type { WorkspaceView } from "../data/index";
import type { RightsPacket } from "../data/rightsPackets";

/**
 * T527 (PM retest 2026-12-19): after a same-field cover-save refusal, the
 * first paint of "Show the latest" was stale. It showed the PRIOR Language
 * value (the copy the editor was opened from), readiness flashed
 * "unavailable", and the page jumped to the top of the chart. Only a full
 * reload was right. Pinned here:
 *  - Show the latest never paints the stale opened-from copy: the fields
 *    show what is on file straight away and stay in place (same DOM node,
 *    nothing unmounted) while the chart reloads, then show the reloaded copy;
 *  - a reload that returns the same session keeps the same session object
 *    (a fresh copy made every session-keyed hook re-read and show loading);
 *  - readiness keeps its figure while a workspace reload re-reads.
 */
describe("T527: Show the latest renders the current cover page in place", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let AssignedDocsPanel: typeof import("./AssignedDocsPanel").default;
  let useIndividualReadiness: typeof import("./readiness/useIndividualReadiness").useIndividualReadiness;
  let stableSession: typeof import("../data/DataProvider").stableSession;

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
    ({ useIndividualReadiness } = await import("./readiness/useIndividualReadiness"));
    ({ stableSession } = await import("../data/DataProvider"));
  });

  after(() => {
    dom.window.close();
  });

  async function signedIn() {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = (await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_ADMIN_USERNAME,
      password: DEMO_PASSWORD,
    })) as SessionUser;
    const first = await api.loadWorkspace(session);
    const person = first.individuals.find((p) => p.name.includes("Ellis"))!;
    return { api, session, first, person };
  }

  function contextValue(api: LocalApi, session: SessionUser, workspace: WorkspaceView, refresh: () => Promise<void>) {
    return {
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
      refresh,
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

  async function click(container: HTMLElement, name: RegExp) {
    const button = [...container.querySelectorAll("button")].find((b) => name.test(b.textContent ?? ""));
    assert.ok(button, `button ${name}: ${container.querySelector(".cover-save")?.textContent ?? ""}`);
    await React.act(async () => {
      button!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it("shows the value on file, not the stale opened-from copy, from the first paint, in place", async () => {
    const { api, session, first, person } = await signedIn();
    const opened = person.profile!;
    let release: (() => void) | null = null;
    let reloads = 0;

    function Harness() {
      const [workspace, set] = React.useState<WorkspaceView>(first);
      // A slow reload, like the hosted workspace load: lands when released.
      const refresh = async () => {
        reloads++;
        await new Promise<void>((resolve) => (release = resolve));
        set(await api.loadWorkspace(session));
      };
      return React.createElement(
        DataContext.Provider,
        { value: contextValue(api, session, workspace, refresh) as never },
        React.createElement(AssignedDocsPanel, { individualId: person.id, hideRenewals: true }),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => root.render(React.createElement(Harness)));

    // Someone else changes Language after this screen opened.
    await api.updateIndividualProfile(person.id, { ...opened, language: "Spanish" }, { baseline: opened });
    await type(field(container, "Language"), "French");
    await click(container, /Save cover page/);
    assert.match(container.querySelector('.cover-save [role="alert"]')?.textContent ?? "", /someone else changed Language/);
    assert.equal(reloads, 0, "the refusal itself does not reload");

    const languageInput = field(container, "Language");
    await click(container, /^Show the latest$/);
    // The reload is still running. The stale opened-from value must not paint.
    assert.equal(reloads, 1, "Show the latest refetches");
    assert.notEqual(field(container, "Language").value, opened.language, "never the prior value");
    assert.equal(field(container, "Language").value, "Spanish", "the value on file, straight away");
    assert.equal(field(container, "Language"), languageInput, "same field node: nothing unmounted, position kept");
    assert.equal(field(container, "Language").disabled, true, "fields hold still while it loads");
    assert.match(container.querySelector('.cover-save [role="status"]')?.textContent ?? "", /Loading the latest cover page/);

    // Meanwhile another change lands; the reload must show it.
    const current = (await api.loadWorkspace(session)).individuals.find((p) => p.id === person.id)!.profile!;
    await api.updateIndividualProfile(person.id, { ...current, language: "Portuguese" }, { baseline: current });
    await React.act(async () => {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(field(container, "Language").value, "Portuguese", "the reloaded copy");
    assert.equal(field(container, "Language"), languageInput, "still the same node");
    assert.equal(field(container, "Language").disabled, false);
    assert.match(container.querySelector('.cover-save [role="status"]')?.textContent ?? "", /Showing the latest cover page on file/);
    assert.equal(container.querySelector('.cover-save [role="alert"]'), null);

    // Editing again from here saves cleanly (the baseline is the fresh copy).
    await type(field(container, "Language"), "French");
    await click(container, /Save cover page/);
    assert.match(container.querySelector('.cover-save [role="status"]')?.textContent ?? "", /Cover page saved/);
    await React.act(async () => {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const stored = (await api.loadWorkspace(session)).individuals.find((p) => p.id === person.id)!;
    assert.equal(stored.profile!.language, "French");
    await React.act(async () => root.unmount());
  });

  it("a failed reload still shows the value on file, never the stale copy", async () => {
    const { api, session, first, person } = await signedIn();
    const opened = person.profile!;
    function Harness() {
      const refresh = async () => {
        throw new Error("offline");
      };
      return React.createElement(
        DataContext.Provider,
        { value: contextValue(api, session, first, refresh) as never },
        React.createElement(AssignedDocsPanel, { individualId: person.id, hideRenewals: true }),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => root.render(React.createElement(Harness)));
    await api.updateIndividualProfile(person.id, { ...opened, language: "Spanish" }, { baseline: opened });
    await type(field(container, "Language"), "French");
    await click(container, /Save cover page/);
    await click(container, /^Show the latest$/);
    assert.equal(field(container, "Language").value, "Spanish");
    assert.match(container.querySelector('.cover-save [role="alert"]')?.textContent ?? "", /could not reload/);
    await React.act(async () => root.unmount());
  });

  /** The cover editor over a store someone else can change; the reload fails while `offline`. */
  async function openCover() {
    const { api, session, first, person } = await signedIn();
    const opened = person.profile!;
    const net = { offline: false };
    function Harness() {
      const [workspace, set] = React.useState<WorkspaceView>(first);
      const refresh = async () => {
        if (net.offline) throw new Error("offline");
        set(await api.loadWorkspace(session));
      };
      return React.createElement(
        DataContext.Provider,
        { value: contextValue(api, session, workspace, refresh) as never },
        React.createElement(AssignedDocsPanel, { individualId: person.id, hideRenewals: true }),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => root.render(React.createElement(Harness)));
    const button = (name: string) =>
      [...container.querySelectorAll<HTMLButtonElement>(".cover-save button")].find((b) => b.textContent === name);
    return {
      api,
      container,
      opened,
      net,
      button,
      has: (name: string) => button(name) !== undefined,
      alert: () => container.querySelector('.cover-save [role="alert"]')?.textContent ?? "",
      /** Someone else's Language change lands first, so this screen's own is refused. */
      refuse: async () => {
        await api.updateIndividualProfile(person.id, { ...opened, language: "Spanish" }, { baseline: opened });
        await type(field(container, "Language"), "French");
        await click(container, /Save cover page/);
        assert.match(container.querySelector('.cover-save [role="alert"]')?.textContent ?? "", /someone else changed Language/);
      },
      close: async () => {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  // T824 review: typing after the refusal brought Cancel back, and it put the
  // outdated copy on screen.
  it("typing after a refusal keeps Show the latest and never brings Cancel back", async () => {
    const t = await openCover();
    await t.refuse();
    assert.equal(t.has("Cancel changes"), false, "hidden on the refusal");
    await type(field(t.container, "Phone"), "555-0142");
    assert.equal(t.has("Cancel changes"), false, "still hidden after another edit");
    assert.ok(t.has("Show the latest"), "still the way back");
    assert.match(t.alert(), /someone else changed Language/, "and the reason stays beside it");
    await click(t.container, /^Show the latest$/);
    assert.equal(field(t.container, "Language").value, "Spanish");
    assert.equal(t.has("Show the latest"), false);
    assert.equal(t.button("Cancel changes")?.disabled, true, "Cancel is back, with nothing to cancel");
    await t.close();
  });

  it("a second save that fails for another reason keeps Show the latest", async () => {
    const t = await openCover();
    await t.refuse();
    const save = t.api.updateIndividualProfile;
    t.api.updateIndividualProfile = async () => {
      throw new Error("Connection lost.");
    };
    await click(t.container, /Save cover page/);
    t.api.updateIndividualProfile = save;
    assert.match(t.alert(), /Connection lost/);
    assert.equal(t.has("Cancel changes"), false);
    assert.ok(t.has("Show the latest"));
    await t.close();
  });

  it("a save that goes through after a refusal ends it", async () => {
    const t = await openCover();
    await t.refuse();
    // Take back the refused change and save a different field.
    await type(field(t.container, "Language"), t.opened.language);
    await type(field(t.container, "Phone"), "555-0142");
    await click(t.container, /Save cover page/);
    assert.equal(t.alert(), "");
    assert.equal(field(t.container, "Language").value, "Spanish", "their change is on screen");
    assert.equal(t.has("Show the latest"), false);
    assert.equal(t.button("Cancel changes")?.disabled, true);
    await t.close();
  });

  it("Cancel after Show the latest could not reload goes back to the copy on file, not the opened one", async () => {
    const t = await openCover();
    await t.refuse();
    t.net.offline = true;
    await click(t.container, /^Show the latest$/);
    await type(field(t.container, "Language"), "French");
    await click(t.container, /^Cancel changes$/);
    assert.equal(field(t.container, "Language").value, "Spanish");
    assert.equal(t.button("Cancel changes")?.disabled, true);
    await t.close();
  });

  it("Cancel after a save whose reload failed goes back to the saved copy", async () => {
    const t = await openCover();
    t.net.offline = true;
    await type(field(t.container, "Phone"), "555-0142");
    await click(t.container, /Save cover page/);
    await type(field(t.container, "Phone"), "555-0177");
    await click(t.container, /^Cancel changes$/);
    assert.equal(field(t.container, "Phone").value, "555-0142");
    await t.close();
  });

  it("a reload that returns the same session keeps the same session object", async () => {
    const { session } = await signedIn();
    const copy = structuredClone(session);
    assert.equal(stableSession(session, copy), session, "identical session: same object");
    const changed = { ...copy, roleKey: "pm" };
    assert.equal(stableSession(session, changed), changed, "a real change comes through");
    assert.equal(stableSession(session, null), null, "signed out comes through");
    assert.equal(stableSession(null, copy), copy);
  });

  it("readiness keeps its figure while a workspace reload re-reads the rights packets", async () => {
    const { api, session, first, person } = await signedIn();
    const realList = api.listRightsPackets.bind(api);
    let calls = 0;
    let hold: ((rows: RightsPacket[]) => void) | null = null;
    (api as unknown as { listRightsPackets: () => Promise<RightsPacket[]> }).listRightsPackets = async () => {
      calls++;
      const rows = await realList();
      if (calls === 1) return rows;
      // The re-read after the reload is slow.
      return new Promise<RightsPacket[]>((resolve) => (hold = () => resolve(rows)));
    };
    const seen: string[] = [];
    let setWorkspace: (view: WorkspaceView) => void = () => {};
    function Probe() {
      const of = useIndividualReadiness();
      seen.push(of(person.id).status);
      return null;
    }
    function Harness() {
      const [workspace, set] = React.useState<WorkspaceView>(first);
      setWorkspace = set;
      return React.createElement(
        DataContext.Provider,
        { value: contextValue(api, session, workspace, async () => {}) as never },
        React.createElement(Probe),
      );
    }
    const root = createRoot(document.createElement("div"));
    await React.act(async () => {
      root.render(React.createElement(Harness));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.equal(seen.at(-1), "ready", `loaded: ${seen.join(",")}`);
    const fresh = await api.loadWorkspace(session);
    seen.length = 0;
    await React.act(async () => {
      setWorkspace(fresh);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    assert.equal(calls, 2, "the reload re-reads the packets");
    assert.ok(!seen.includes("unknown"), `never "unavailable" mid-reload: ${seen.join(",")}`);
    await React.act(async () => {
      hold?.([]);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await React.act(async () => root.unmount());
  });
});
