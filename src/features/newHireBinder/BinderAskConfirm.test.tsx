/**
 * T828: one tap on "Ask in the app" used to send the request and its notice
 * straight to the staff member. The tap now opens the shared confirm; the
 * request exists only after "Send request". Real row, hook, dialog and demo store.
 */
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { HrStore } from "../../data/hrStore";
import type { DerivedBinderItem } from "../../data/newHireBinder";
import { BINDER_REQUEST_DAYS, binderRequestDay } from "../../data/binderRequests";

const STAFF = "t828-staff";
const row = {
  item: { key: "drivers-license", label: "Driver's license copy", kind: "certificate", matchKeys: [] },
  status: "missing", satisfied: false, document: null, required: true, note: "",
} as unknown as DerivedBinderItem;

describe("T828: asking for a document is confirmed first", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let ask: typeof import("./BinderAsk");
  let ConfirmDialogHost: typeof import("../../components/ConfirmDialog").ConfirmDialogHost;
  let createHrStore: typeof import("../../data/hrStore").createHrStore;
  let store: HrStore;
  let unmount: () => Promise<void>;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const win = dom.window as unknown as Record<string, unknown>;
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    for (const name of [
      "document", "navigator", "localStorage", "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot",
      "DocumentFragment", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent",
      "NodeFilter",
    ]) setGlobal(name, win[name]);
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    // What jsdom lacks of the top layer, as in ConfirmDialog.test.tsx.
    const element = dom.window.Element.prototype as unknown as Record<string, unknown>;
    Object.assign(dom.window.HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
    Object.assign(element, { getAnimations: () => [], scrollIntoView() {}, checkVisibility: () => true, getClientRects: () => [] });
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    const style = dom.window.document.createElement("style");
    style.textContent = "[popover] { display: block !important }";
    dom.window.document.head.append(style);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ask = await import("./BinderAsk");
    ({ ConfirmDialogHost } = await import("../../components/ConfirmDialog"));
    ({ createHrStore } = await import("../../data/hrStore"));
  });
  after(() => dom.window.close());

  beforeEach(async () => {
    dom.window.localStorage.clear();
    store = createHrStore({ agencyId: "t828-agency", userId: "t828-hr", roleKey: "hr" });
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    function Harness() {
      const asks = ask.useBinderAsks(store, STAFF, 0);
      return <><ask.BinderAsk row={row} asks={asks} mode="hr" staffName="Test Worker" /><ConfirmDialogHost /></>;
    }
    await React.act(async () => { root.render(<Harness />); await wait(40); });
    unmount = async () => { await React.act(async () => root.unmount()); container.remove(); };
  });
  afterEach(() => unmount());

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const dialog = () => document.querySelector('[role="alertdialog"]');
  const button = (name: RegExp) => [...document.querySelectorAll("button")].find((b) => name.test(b.textContent ?? ""));
  async function press(name: RegExp) {
    const target = button(name);
    assert.ok(target, `${name} button`);
    await React.act(async () => {
      target.focus();
      target.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await wait(350);
    });
  }
  const requests = () => store.listBinderRequests(STAFF);

  it("the tap alone sends nothing, and Cancel leaves no request", async () => {
    await press(/Ask in the app/);
    assert.deepEqual(await requests(), [], "nothing is sent by the tap");
    assert.ok(dialog(), "the confirm is on screen");
    await press(/^Cancel$/);
    assert.equal(dialog(), null);
    assert.deepEqual(await requests(), [], "Cancel leaves no request");
    assert.ok(button(/Ask in the app/), "it can still be asked for");
  });

  it("Escape leaves no request", async () => {
    await press(/Ask in the app/);
    assert.ok(dialog());
    await React.act(async () => {
      document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await wait(350);
    });
    assert.equal(dialog(), null);
    assert.deepEqual(await requests(), []);
  });

  it("the confirm names the person, the item, the last day, and the notice they get", async () => {
    await press(/Ask in the app/);
    const shown = dialog()?.textContent ?? "";
    const until = new Date(Date.now() + BINDER_REQUEST_DAYS * 86_400_000);
    const long = until.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
    assert.ok(shown.includes("Ask Test Worker for their driver’s license?"), shown);
    assert.ok(shown.includes(`Open until ${binderRequestDay(until.toISOString())}`), shown);
    assert.ok(shown.includes(`“HR needs your driver’s license. Upload a copy in your New Hire Binder by ${long}.”`), shown);
    await press(/^Cancel$/);
  });

  it("Send request makes exactly one request, and Cancel request still closes it", async () => {
    await press(/Ask in the app/);
    await press(/^Send request$/);
    const sent = await requests();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].itemKey, "drivers-license");
    assert.match(document.body.textContent ?? "", /waiting for Test Worker/);
    await press(/^Cancel request/);
    assert.ok((await requests())[0].cancelledAt, "the request is closed");
    assert.ok(button(/Ask in the app/));
  });
});
