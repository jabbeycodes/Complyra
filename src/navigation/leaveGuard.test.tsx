import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/**
 * Every way out of a page asks before unsaved typing goes, once: the app's own
 * moves (leavePage), the browser's Back, Forward and followed addresses
 * (installLeaveGuard), and closing or reloading (beforeunload).
 */
describe("leaving a page with something unsaved", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let guard: typeof import("./leaveGuard");
  let useLeaveCheck: typeof import("../features/healthTrack/leaveCheck").useLeaveCheck;
  let Host: typeof import("../components/ConfirmDialog").ConfirmDialogHost;
  /** What the rest of the app hears: the address at each popstate and hashchange. */
  const heard: string[] = [];

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/#/staff" });
    const set = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", dom.window);
    set("document", dom.window.document);
    set("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLTextAreaElement",
      "HTMLFormElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "CustomEvent",
      "MutationObserver", "NodeFilter", "ShadowRoot", "DocumentFragment", "AbortController", "AbortSignal",
    ]) set(name, (dom.window as unknown as Record<string, unknown>)[name]);
    set("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    set("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    set("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    set("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    set("IS_REACT_ACT_ENVIRONMENT", true);
    dom.window.Element.prototype.getAnimations = () => [];
    dom.window.Element.prototype.scrollIntoView = function () {};
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    guard = await import("./leaveGuard");
    ({ useLeaveCheck } = await import("../features/healthTrack/leaveCheck"));
    ({ ConfirmDialogHost: Host } = await import("../components/ConfirmDialog"));
    guard.installLeaveGuard();
    for (const type of ["popstate", "hashchange"])
      window.addEventListener(type, () => heard.push(`${type} ${window.location.hash}`));
  });
  after(() => dom.window.close());

  let unmount: (() => Promise<void>) | null = null;
  const act = (go: () => void, wait = 40) =>
    React.act(async () => {
      go();
      await new Promise((resolve) => setTimeout(resolve, wait));
    });

  beforeEach(() => {
    window.history.pushState(null, "", "#/staff");
    window.history.pushState({ kept: "state" }, "", "#/intake");
    heard.length = 0;
  });
  afterEach(async () => {
    await unmount?.();
    unmount = null;
  });

  async function form(props: { onPage?: boolean } = {}) {
    let setBusy: (busy: boolean) => void = () => {};
    let own: (go: () => void) => boolean = () => false;
    function Form() {
      const [value, setValue] = React.useState("");
      const [busy, changeBusy] = React.useState(false);
      setBusy = (next) => {
        if (!next) setValue("");
        changeBusy(next);
      };
      const { leave, onFocus } = useLeaveCheck({
        question: value ? { title: "Discard it?", confirmLabel: "Discard" } : null,
        busy,
        ...props,
      });
      own = leave;
      return (
        <form onFocus={onFocus}>
          <input value={value} onChange={(event) => setValue(event.target.value)} />
          <h2 id="section">Section</h2>
        </form>
      );
    }
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    await act(() => root.render(<><Host /><Form /></>));
    unmount = async () => {
      await React.act(async () => root.unmount());
      box.remove();
    };
    const input = box.querySelector("input")!;
    return {
      input,
      setBusy: (busy: boolean) => act(() => setBusy(busy)),
      own: (go: () => void) => own(go),
      type: (value: string) =>
        act(() => {
          input.focus();
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
          input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        }),
    };
  }
  const questions = () => document.querySelectorAll('[role="alertdialog"]').length;
  const press = (label: string) =>
    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const unloadAsks = () => {
    const event = new dom.window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("lets everything through while nothing is typed", async () => {
    const f = await form();
    let left = 0;
    guard.leavePage(() => { left += 1; });
    assert.equal(left, 1, "at once");
    assert.equal(unloadAsks(), false);
    await f.type("a");
    await f.type("");
    guard.leavePage(() => { left += 1; });
    assert.equal(left, 2, "typed and emptied counts as nothing");
    assert.equal(unloadAsks(), false);
    await act(() => window.history.back());
    assert.equal(window.location.hash, "#/staff");
    assert.equal(questions(), 0);
  });

  it("the app's own moves ask; keeping stays, discarding goes", async () => {
    const f = await form();
    await f.type("half typed");
    let left = 0;
    await act(() => guard.leavePage(() => { left += 1; }));
    assert.equal(questions(), 1);
    await press("Keep editing");
    assert.equal(left, 0);
    assert.equal(f.input.value, "half typed");
    assert.equal(document.activeElement, f.input);
    await act(() => guard.leavePage(() => { left += 1; }));
    await press("Discard");
    assert.equal(left, 1);
  });

  it("asks once when the form's own way out also changes the page", async () => {
    const f = await form();
    await f.type("half typed");
    let left = 0;
    await act(() => f.own(() => guard.leavePage(() => { left += 1; })));
    await press("Discard");
    assert.equal(questions(), 0);
    assert.equal(left, 1);
  });

  it("a page change the form makes itself after saving is not asked about", async () => {
    const f = await form();
    await f.type("saved, but not cleared");
    let left = 0;
    guard.withoutAsking(() => guard.leavePage(() => { left += 1; }));
    assert.equal(left, 1);
    assert.equal(questions(), 0);
  });

  it("waits for a save in progress, then goes without asking", async () => {
    const f = await form();
    await f.type("being saved");
    await f.setBusy(true);
    let left = 0;
    await act(() => guard.leavePage(() => { left += 1; }));
    assert.equal(left, 0);
    assert.equal(questions(), 0);
    await f.setBusy(false);
    assert.equal(left, 1);
    assert.equal(questions(), 0);
  });

  it("Back puts the address back and asks, and the page never hears of it", async () => {
    const f = await form();
    await f.type("half typed");
    await act(() => window.history.back());
    assert.equal(questions(), 1);
    assert.equal(window.location.hash, "#/intake");
    assert.equal((window.history.state as { kept?: string }).kept, "state");
    assert.deepEqual(heard, []);
    await press("Keep editing");
    assert.equal(window.location.hash, "#/intake");

    await act(() => window.history.back());
    await press("Discard");
    await act(() => {});
    assert.equal(window.location.hash, "#/staff");
    assert.deepEqual(heard, ["popstate #/staff", "hashchange #/staff"]);
    assert.equal(questions(), 0);
  });

  it("Back pressed again while it asks does not ask twice", async () => {
    const f = await form();
    await f.type("half typed");
    await act(() => window.history.back());
    await act(() => window.history.back());
    await press("Keep editing");
    assert.equal(questions(), 0);
    assert.equal(window.location.hash, "#/intake");
  });

  it("a typed or followed address asks too, and Discard opens it", async () => {
    const f = await form();
    await f.type("half typed");
    await act(() => { window.location.hash = "#/requirements"; });
    assert.equal(questions(), 1);
    assert.equal(window.location.hash, "#/intake");
    assert.deepEqual(heard, []);
    await press("Discard");
    await act(() => {});
    assert.equal(window.location.hash, "#/requirements");
  });

  it("a section of the same page does not ask", async () => {
    const f = await form();
    await f.type("half typed");
    await act(() => { window.location.hash = "#section"; });
    assert.equal(questions(), 0);
    assert.equal(window.location.hash, "#section");
    await act(() => { window.location.hash = "#/intake#section"; });
    assert.equal(questions(), 0);
  });

  it("closing or reloading asks only while something is typed", async () => {
    const f = await form();
    await f.type("half typed");
    assert.equal(unloadAsks(), true);
    await f.type("");
    assert.equal(unloadAsks(), false);
    await f.type("again");
    await unmount!();
    unmount = null;
    assert.equal(unloadAsks(), false, "a form that is gone holds nothing");
  });

  it("a form in a dialog stays over a page change, so only closing the browser asks", async () => {
    const f = await form({ onPage: false });
    await f.type("half typed");
    let left = 0;
    guard.leavePage(() => { left += 1; });
    assert.equal(left, 1);
    await act(() => window.history.back());
    assert.equal(window.location.hash, "#/staff");
    assert.equal(questions(), 0);
    assert.equal(unloadAsks(), true);
  });
});
