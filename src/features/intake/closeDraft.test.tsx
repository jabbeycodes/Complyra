import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";

/**
 * Simulator 2026-12-31: a resumed intake draft had no way to close it except
 * "Start a new intake instead" or leaving the page. Close draft leaves the
 * saved draft as it was, and asks only when something typed would be lost.
 */
describe("closing a resumed intake draft", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", dom.window);
    set("document", dom.window.document);
    set("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLFieldSetElement", "HTMLCanvasElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement",
      "HTMLSelectElement", "HTMLAnchorElement", "HTMLDetailsElement", "HTMLFormElement", "Element", "Node", "Event", "MouseEvent",
      "KeyboardEvent", "ShadowRoot", "DocumentFragment",
    ]) set(name, (dom.window as unknown as Record<string, unknown>)[name]);
    set("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    set("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    set("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    set("IS_REACT_ACT_ENVIRONMENT", true);
    const proto = dom.window.HTMLElement.prototype as unknown as Record<string, unknown>;
    proto.showPopover = function () {};
    proto.hidePopover = function () {};
    proto.getAnimations = () => [];
    proto.scrollIntoView = function () {};
    proto.checkVisibility = () => true;
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
  });
  after(() => dom.window.close());

  async function open({ resume = true } = {}) {
    const { DataContext } = await import("../../data/DataProvider");
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const IntakeWorkspace = (await import("./IntakeWorkspace")).default;
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = (await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD })) as SessionUser;
    await api.saveIntakeDraft({ fields: { fullName: "Draft Test Person", goesBy: "Test" } });
    await api.saveIntakeDraft({ fields: { fullName: "Other Draft Person" } });
    const workspace = await api.loadWorkspace(session);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const act = (go: () => void) => React.act(async () => { go(); await new Promise((r) => setTimeout(r, 60)); });
    await act(() => root.render(
      <DataContext.Provider value={{ api, session, workspace, refresh: async () => {} } as never}>
        <IntakeWorkspace onCreated={() => {}} />
        <ConfirmDialogHost />
      </DataContext.Provider>,
    ));
    const buttons = (label: string) => [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);
    const press = (label: string, index = 0) => {
      const button = buttons(label)[index];
      assert.ok(button, `button "${label}"`);
      return act(() => button.click());
    };
    const row = (name: string) => [...container.querySelectorAll(".intake-draft-row")].find((r) => r.textContent?.includes(name))!;
    const resumeRow = (name: string) => act(() => [...row(name).querySelectorAll("button")].find((b) => b.textContent === "Resume")!.click());
    const nameField = () => [...container.querySelectorAll(".intake-panel label.form-label")]
      .find((l) => l.firstChild?.textContent?.trim() === "Legal name")!.querySelector("input")!;
    const type = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(nameField(), value);
      nameField().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    if (resume) await resumeRow("Draft Test Person");
    return {
      api, buttons, press, row, resumeRow, nameField, type,
      question: () => document.querySelector('[role="alertdialog"]')?.textContent ?? "",
      resuming: () => Boolean(container.querySelector(".intake-resume-head")),
      close: async () => { await React.act(async () => root.unmount()); container.remove(); },
    };
  }

  it("is offered above and below the form, and closes at once when nothing changed", async () => {
    const t = await open();
    const before = await t.api.listIntakeDrafts();
    assert.equal(t.buttons("Close draft").length, 2);
    await t.press("Close draft");
    assert.equal(t.question(), "", "nothing to lose, so nothing is asked");
    assert.equal(t.resuming(), false);
    assert.equal(t.nameField().value, "", "the form no longer holds the draft");
    assert.deepEqual(await t.api.listIntakeDrafts(), before, "the saved drafts are untouched");
    assert.equal(document.activeElement, t.row("Draft Test Person").querySelector("button"), "focus goes back to the draft in the list");
    await t.close();
  });

  it("asks before typed changes go; keeping on loses nothing, discarding leaves the saved draft", async () => {
    const t = await open();
    const before = await t.api.listIntakeDrafts();
    await t.type("Changed Name");
    await t.press("Close draft", 1);
    assert.match(t.question(), /Discard your changes\?/);
    await t.press("Keep editing");
    assert.equal(t.nameField().value, "Changed Name");
    await t.press("Close draft");
    await t.press("Discard changes");
    assert.equal(t.resuming(), false);
    assert.deepEqual(await t.api.listIntakeDrafts(), before);
    await t.close();
  });

  it("does not ask after the changes are saved, or put back", async () => {
    const t = await open();
    await t.type("Changed Name");
    await t.type("Draft Test Person");
    await t.press("Close draft");
    assert.equal(t.question(), "");
    await t.resumeRow("Draft Test Person");
    await t.type("Saved New Name ");
    await t.press("Save draft changes");
    await t.press("Close draft");
    assert.equal(t.question(), "");
    assert.ok((await t.api.listIntakeDrafts()).some((d) => d.fields.fullName === "Saved New Name"));
    await t.close();
  });

  it("the other ways out of an open draft ask the same question", async () => {
    const t = await open();
    await t.type("Changed Name");
    await t.press("Start a new intake instead");
    assert.match(t.question(), /Discard your changes\?/);
    await t.press("Keep editing");
    await t.resumeRow("Other Draft Person");
    assert.match(t.question(), /Discard your changes\?/);
    await t.press("Discard changes");
    assert.equal(t.nameField().value, "Other Draft Person");
    await t.close();
  });

  it("opening a draft over a new intake that is not saved asks too", async () => {
    const t = await open({ resume: false });
    await t.type("Never Saved Person");
    await t.resumeRow("Other Draft Person");
    assert.match(t.question(), /Discard this intake\?/);
    await t.press("Keep editing");
    assert.equal(t.nameField().value, "Never Saved Person");
    await t.resumeRow("Other Draft Person");
    await t.press("Discard intake");
    assert.equal(t.nameField().value, "Other Draft Person");
    await t.close();
  });

  it("is not offered on a new intake", async () => {
    const t = await open({ resume: false });
    assert.equal(t.buttons("Close draft").length, 0);
    await t.close();
  });
});
