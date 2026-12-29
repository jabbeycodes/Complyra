import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";
import { centralTodayIso } from "../../data/menuRecords";
import type { WorkspaceView } from "../../data/localApi";

/**
 * X10 (live test of the hosted app): after a consent was activated, its
 * row kept reading "Draft" until a full page reload. The register panel
 * refetched only its own copy of the register; every other reader of it —
 * the coverage row behind the side panel and the app-wide register hook
 * (Overview scores, requirement rows, chart banners) — kept the
 * pre-activation snapshot because nothing told DataProvider to refresh.
 *
 * This renders the real Rights & consents page over the real LocalApi,
 * with a DataProvider-shaped harness whose refresh() reloads the session
 * and workspace exactly as DataProvider.refresh does (an unchanged session
 * keeps the SAME object, T527), plus a sibling reader on the shared
 * useConsentRegister hook. Activating a draft must update all of them
 * without a reload, and without the sibling falling back to "loading".
 */
describe("consent activation reflects immediately (X10)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;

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
      "HTMLDetailsElement",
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
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => dom.window.close());

  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

  /** The Rights & consents page with one signed media draft waiting, and a sibling register reader. */
  async function openDraft({ refreshFails = false } = {}) {
    const { DataContext, stableSession } = await import("../../data/DataProvider");
    const ConsentsWorkspace = (await import("./ConsentsWorkspace")).default;
    const { useConsentRegister } = await import("./useConsentRegister");
    const { ToastHost } = await import("../../components/AppToast");
    const { consentStatusFor } = await import("../../data/consents");

    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const firstSession = await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_HM_USERNAME,
      password: DEMO_PASSWORD,
    });
    const firstWorkspace = await api.loadWorkspace(firstSession);
    const register = await api.getConsents();
    // Individual A: someone in the house manager's scope with no media
    // consent on file, so the draft is the only record for that type.
    const person = register.individuals.find(
      (p) => !register.records.some((r) => r.individualId === p.id && r.typeId === "media"),
    )!;
    assert.ok(person, "fixture: an Individual without a media consent");
    const today = centralTodayIso();
    await api.saveConsent({
      individualId: person.id,
      typeId: "media",
      covers: "Photographs for the agency newsletter.",
      giver: "individual",
      giverName: "Individual A",
      relationship: "Self",
      signedOn: today,
      effectiveOn: today,
      reviewOn: "2099-12-31",
      supersedesId: null,
    });

    const seen: string[] = [];
    let refreshCount = 0;
    // A sibling reader on the shared hook (as the Overview scores, the
    // chart's medication banner and the profile photo gate are).
    function SharedRegisterReader() {
      const state = useConsentRegister();
      seen.push(state.kind);
      const text =
        state.kind === "ready" ? consentStatusFor(state.register, person.id, "media").text : state.kind;
      return <p data-testid="shared-register">{text}</p>;
    }

    // DataProvider-shaped harness: refresh() re-reads the session and
    // workspace, as DataProvider.refresh does.
    function Harness() {
      const [session, setSession] = React.useState<SessionUser | null>(firstSession);
      const [workspace, setWorkspace] = React.useState<WorkspaceView | null>(firstWorkspace);
      const refresh = async () => {
        refreshCount++;
        if (refreshFails) throw new Error("Connection dropped.");
        const active = await api.getSession();
        setSession((previous) => stableSession(previous, active));
        if (active) setWorkspace(await api.loadWorkspace(active));
      };
      return (
        <DataContext.Provider value={{ api, session, workspace, refresh } as never}>
          <SharedRegisterReader />
          <ConsentsWorkspace />
          <div data-testid="toasts"><ToastHost /></div>
        </DataContext.Provider>
      );
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(<Harness />);
      await settle();
    });

    const buttons = (text: string) =>
      [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text);
    const shared = () => document.querySelector('[data-testid="shared-register"]')?.textContent;
    const coverageCount = () =>
      [...document.querySelectorAll("tr.cw-row")]
        .find((tr) => tr.textContent?.includes(person.fullName))
        ?.querySelector(".cw-count")?.textContent;
    const mediaRowStatus = () =>
      [...document.querySelectorAll(".consent-table tr")]
        .find((tr) => tr.textContent?.includes("Photo/media release"))
        ?.querySelector('td[data-label="Status"]')?.textContent;

    const close = async () => {
      await React.act(async () => root.unmount());
      container.remove();
    };
    return { api, refreshes: () => refreshCount, person, buttons, shared, coverageCount, mediaRowStatus, seen, close };
  }

  it("activating a draft updates the panel row, the coverage row and the shared register without a reload", async () => {
    const { person, buttons, shared, coverageCount, mediaRowStatus, seen, close } = await openDraft();
    assert.equal(shared(), "Draft", "the shared register starts on the draft");

    // "All" so the row stays listed once it no longer needs action.
    await React.act(async () => {
      [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("All"))!.click();
      await settle();
    });
    const before = coverageCount();
    assert.ok(before, "the coverage row renders");
    const currentBefore = Number(before!.match(/^(\d+)/)![1]);

    await React.act(async () => {
      buttons(person.fullName)[0].click();
      await settle();
    });
    assert.match(mediaRowStatus() ?? "", /Draft/, "the panel row reads Draft before activation");
    const activate = buttons("Activate signed consent");
    assert.equal(activate.length, 1, "the draft offers activation");

    seen.length = 0;
    await React.act(async () => {
      activate[0].click();
      await settle();
      await settle();
    });

    assert.doesNotMatch(mediaRowStatus() ?? "", /Draft/, "the panel row no longer reads Draft");
    assert.match(mediaRowStatus() ?? "", /Active|Current/, "the panel row reads current");
    assert.equal(shared(), "Active", "the shared register reflects the activation without a reload");
    assert.ok(!seen.includes("loading"), "the shared register re-reads in place, never blanking what is on screen");
    const after = coverageCount();
    assert.equal(
      Number(after!.match(/^(\d+)/)![1]),
      currentBefore + 1,
      "the coverage row behind the panel counts the newly active consent",
    );

    await close();
  });

  it("a failed app refresh is said as such, never as a failed save", async () => {
    const { person, buttons, mediaRowStatus, close } = await openDraft({ refreshFails: true });
    await React.act(async () => {
      [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("All"))!.click();
      await settle();
    });
    await React.act(async () => {
      buttons(person.fullName)[0].click();
      await settle();
    });
    await React.act(async () => {
      buttons("Activate signed consent")[0].click();
      await settle();
      await settle();
    });
    assert.match(mediaRowStatus() ?? "", /Active|Current/, "the panel row reads current");
    assert.equal(document.querySelectorAll('#chart-consents [role="alert"]').length, 0, "no failure is shown");
    assert.match(
      document.querySelector('[data-testid="toasts"]')?.textContent ?? "",
      /^Saved\. Other pages may show the old status until you reload\.$/,
      "the person is told the other pages did not hear about it",
    );
    await close();
  });

  it("a saved change closes its form, says it was saved and reaches the app when only the re-read fails", async () => {
    const { api, person, buttons, refreshes, close } = await openDraft();
    const click = (button: HTMLElement) =>
      React.act(async () => {
        button.click();
        await settle();
        await settle();
      });
    await click([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("All"))!);
    await click(buttons(person.fullName)[0]);
    await click(buttons("Activate signed consent")[0]);
    const mediaRow = [...document.querySelectorAll(".consent-table tr")].find((tr) =>
      tr.textContent?.includes("Photo/media release"),
    )!;
    await click([...mediaRow.querySelectorAll("button")].find((b) => b.textContent === "Record revocation")!);
    const reason = document.querySelector("#chart-consents form.cx-form textarea") as HTMLTextAreaElement;
    const form = reason.closest("form")!;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Withdrawn.");
      reason.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });

    // The save lands, then the connection drops for every read.
    const read = api.getConsents.bind(api);
    const revoke = api.revokeConsent.bind(api);
    api.revokeConsent = async (...input: Parameters<typeof revoke>) => {
      await revoke(...input);
      api.getConsents = async () => {
        throw new Error("Connection dropped.");
      };
    };
    const refreshed = refreshes();
    await React.act(async () => {
      form.requestSubmit();
      await settle();
      await settle();
    });

    assert.equal((await read()).revocations.filter((r) => r.reason === "Withdrawn.").length, 1, "the change is saved");
    assert.equal(document.querySelectorAll("#chart-consents form.cx-form textarea").length, 0, "the form does not stay open to be sent twice");
    assert.match(document.querySelector('#chart-consents [role="alert"]')?.textContent ?? "", /^Your change is saved/);
    assert.equal(refreshes(), refreshed + 1, "the rest of the app is still told to refresh");
    await close();
  });

  it("downloading filed rights evidence changes nothing, so the app does not reload", async () => {
    const { api, person, buttons, refreshes, close } = await openDraft();
    const press = (button: HTMLElement) =>
      React.act(async () => {
        button.click();
        await settle();
        await settle();
      });
    const filed = (await api.listRightsPackets())[0];
    api.listRightsPackets = async () => [{ ...filed, individualId: person.id, status: "filed" }];
    let fetched = 0;
    api.getRightsPacketEvidence = async () => {
      fetched++;
      return { name: "signed.pdf", mime: "application/pdf", base64: "JVBERg==" };
    };
    URL.createObjectURL = () => "blob:evidence";
    URL.revokeObjectURL = () => {};
    dom.window.HTMLAnchorElement.prototype.click = () => {};
    await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("All"))!);
    await press(buttons(person.fullName)[0]);
    await press(buttons("Download filed signed evidence")[0]);
    assert.equal(fetched, 1, "the evidence is fetched");
    assert.equal(refreshes(), 0, "the workspace is not loaded again");
    await close();
  });
});
