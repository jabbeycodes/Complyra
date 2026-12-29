import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

describe("a booklet receipt download on the phone saves nothing", () => {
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

  it("downloading the signed booklet receipt does not reload the app or claim a save", async () => {
    const { DataContext } = await import("../../data/DataProvider");
    const MobileConsents = (await import("../mobile/MobileConsents")).default;
    const { ToastHost } = await import("../../components/AppToast");
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD });
    const workspace = await api.loadWorkspace(session);
    const person = workspace.individuals[0];
    await api.createConsentPacket({ individualId: person.id, signerName: "Signer Person", effectiveOn: "2026-01-01", reviewOn: "2099-12-31", outstandingAfterDays: 14 });
    const packet = (await api.listConsentPackets()).find((p) => p.individualId === person.id)!;
    api.listConsentPackets = async () => [{ ...packet, rightsReceiptEvidenceName: "receipt.pdf" }];
    let fetched = 0;
    api.getConsentPacketReceiptEvidence = async () => {
      fetched++;
      return { name: "receipt.pdf", mime: "application/pdf", base64: "JVBERg==" };
    };
    URL.createObjectURL = () => "blob:evidence";
    URL.revokeObjectURL = () => {};
    dom.window.HTMLAnchorElement.prototype.click = () => {};
    let refreshes = 0;
    const refresh = async () => {
      refreshes++;
      throw new Error("Connection dropped.");
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        <DataContext.Provider value={{ api, session, workspace, refresh } as never}>
          <MobileConsents api={api} session={session} person={person} onOpenChart={() => {}} onBack={() => {}} />
          <div data-testid="toasts"><ToastHost /></div>
        </DataContext.Provider>,
      );
      await settle();
    });
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Download signed booklet receipt")!;
    assert.ok(button, "the receipt can be downloaded");
    await React.act(async () => {
      button.click();
      await settle();
      await settle();
    });
    const toast = document.querySelector('[data-testid="toasts"]')?.textContent ?? "";
    await React.act(async () => root.unmount());
    container.remove();
    assert.equal(fetched, 1, "the receipt is fetched");
    assert.deepEqual({ refreshes, toast }, { refreshes: 0, toast: "" }, "a download is not a save");
  });
});
