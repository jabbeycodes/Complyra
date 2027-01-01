/**
 * T791: the reminder that a fall in a shift note needs an event report. One
 * tap opens the form filled in, and closing it any other way takes a reason.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { fallReportStartId, type FallPrompt } from "../../data/fallPrompts";

const prompt = (patch: Partial<FallPrompt> = {}): FallPrompt => ({
  id: "f1", agencyId: "a", individualId: "p", noteId: "n1", noteDate: "2026-12-10", authorUserId: "me", authorName: "Staff One",
  status: "open", createdAt: "2026-12-10T18:00:00Z", dueAt: "2999-01-01T18:00:00Z", gerReportId: null,
  dismissedByName: "", dismissReason: "", ...patch,
});

describe("event report needed after a fall", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let FallPromptList: typeof import("./FallPromptList").default;
  let EventReportPage: typeof import("./EventReportPage").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of ["HTMLElement", "Element", "Node", "ShadowRoot", "DocumentFragment", "HTMLInputElement",
      "HTMLButtonElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLFormElement", "MutationObserver", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "CustomEvent", "getComputedStyle"]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ default: FallPromptList } = await import("./FallPromptList"));
    ({ default: EventReportPage } = await import("./EventReportPage"));
  });
  after(() => dom.window.close());

  async function render(surface: "list" | "page", row: FallPrompt, options: { permissions?: Record<string, boolean>; reports?: unknown[]; readable?: boolean; fail?: string; timezone?: string } = {}) {
    const dismissed: string[][] = [];
    let fail = options.fail;
    const api = {
      listFallPrompts: async () => {
        if (fail) { const message = fail; fail = undefined; throw new Error(message); }
        return dismissed.length || row.status !== "open" ? [] : [row];
      },
      getFallPrompt: async () => row,
      dismissFallPrompt: async (id: string, reason: string) => { dismissed.push([id, reason]); },
      listGerReports: async () => options.reports ?? [],
      getGerReport: async (id: string) => (options.readable === false ? null : { id, siteId: "s" }),
    };
    const session = { userId: "me", fullName: "Staff One", roleKey: "dsp", agencyId: "a", agencyIdentity: { timezone: options.timezone ?? "" }, permissions: options.permissions ?? { "ger.create": true } };
    const people = [{ id: "p", name: "Person One", site: "Home A", siteId: "s" }];
    const workspace = { individuals: people, dischargedIndividuals: [], staff: [], sites: [{ id: "s", name: "Home A" }], branding: {} };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const h = React.createElement;
    await React.act(async () => {
      root.render(h(DataContext.Provider, { value: { api, session, workspace } as never }, surface === "list"
        ? h(FallPromptList, { api: api as never, session: session as never, people })
        : h(EventReportPage, { reportId: fallReportStartId(row.id), homes: [], onHome: () => {}, onBack: () => {}, onSeeAll: () => {} })));
    });
    await React.act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    const click = (label: string) => React.act(async () => button(label)!.click());
    const type = (value: string) => React.act(async () => {
      const box = container.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    return { container, dismissed, button, click, type, text: () => container.textContent ?? "", done: () => React.act(async () => root.unmount()) };
  }

  it("names the person and date, and links to the filled-in form", async () => {
    const view = await render("list", prompt());
    assert.match(view.text(), /Event report needed.*Person One.*by Staff One says this person fell and was hurt/);
    assert.equal(view.container.querySelector("a")?.getAttribute("href"), "#/event-reports/fall-f1");
    await view.done();
  });

  it("says when it is due on the agency's clock, as the notice does", async () => {
    const dueAt = "2999-01-01T18:00:00Z";
    for (const [timezone, due] of [["America/Denver", "Jan 1, 11:00 AM Mountain time"], ["", "Jan 1, 12:00 PM"]]) {
      const view = await render("list", prompt({ dueAt }), { timezone });
      assert.ok(view.text().replaceAll("\u202f", " ").includes(`Due ${due}. After that`), view.text());
      await view.done();
    }
  });

  it("one just asked for takes focus once, an older one never moves the page", async () => {
    const older = await render("list", prompt());
    assert.equal(older.container.contains(document.activeElement), false);
    await older.done();
    const fresh = await render("list", prompt({ id: "fresh", createdAt: new Date().toISOString() }));
    assert.equal(fresh.container.querySelector(".fall-prompt"), document.activeElement);
    await fresh.done();
    const again = await render("list", prompt({ id: "fresh", createdAt: new Date().toISOString() }));
    assert.equal(again.container.contains(document.activeElement), false);
    await again.done();
  });

  it("is set aside only with a reason", async () => {
    const view = await render("list", prompt());
    await view.click("No report needed");
    assert.equal(view.button("Save reason")!.disabled, true);
    await view.type("   ");
    assert.equal(view.button("Save reason")!.disabled, true);
    await view.type("Old bruise, no fall today");
    await view.click("Save reason");
    assert.deepEqual(view.dismissed, [["f1", "Old bruise, no fall today"]]);
    assert.equal(view.text(), "");
    await view.done();
  });

  it("says when it is overdue, and offers no action to someone who may take none", async () => {
    const view = await render("list", prompt({ dueAt: "2026-12-11T18:00:00Z", authorUserId: "other" }), { permissions: {} });
    assert.match(view.text(), /Overdue: event report needed.*It was due/);
    assert.equal(view.container.querySelectorAll("a, button").length, 0);
    await view.done();
  });

  it("a failed check is shown, not hidden, and can be tried again", async () => {
    const view = await render("list", prompt(), { fail: "Offline" });
    assert.match(view.text(), /Offline/);
    await view.click("Try again");
    assert.match(view.text(), /Event report needed/);
    await view.done();
  });

  it("the form opens with the person, date and type, and leaves the words to the reporter", async () => {
    const view = await render("page", prompt());
    assert.match(view.text(), /New event report/);
    const values = [...view.container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".ger-form input, .ger-form select:not([multiple])")].map((el) => el.value);
    for (const value of ["p", "2026-12-10", "Fall"]) assert.ok(values.includes(value), `${value} is filled in`);
    assert.ok([...view.container.querySelectorAll("textarea")].every((el) => el.value === ""));
    assert.doesNotMatch(view.text(), /Event report needed/, "no second reminder over the form");
    await view.done();
  });

  it("a fall a colleague reported offers no button to a report this person cannot open", async () => {
    const view = await render("page", prompt({ status: "reported", gerReportId: "g9" }), { readable: false });
    assert.match(view.text(), /This fall has an event report/);
    assert.match(view.text(), /Another staff member filed it\. Managers and nurses can open it\./);
    assert.equal(view.container.querySelector("a"), null);
    await view.done();
  });

  it("an answered fall says how instead of starting another report", async () => {
    const reported = await render("page", prompt({ status: "reported", gerReportId: "g9" }));
    assert.match(reported.text(), /This fall has an event report/);
    assert.equal(reported.container.querySelector("a")?.getAttribute("href"), "#/event-reports/g9");
    assert.equal(reported.container.querySelector("form"), null);
    await reported.done();
    const dismissed = await render("page", prompt({ status: "dismissed", dismissedByName: "Staff One", dismissReason: "Old bruise" }));
    assert.match(dismissed.text(), /Staff One gave this reason: Old bruise/);
    assert.equal(dismissed.container.querySelector("form"), null);
    await dismissed.done();
  });
});
