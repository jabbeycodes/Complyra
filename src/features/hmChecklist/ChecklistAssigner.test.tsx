import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { HmWeeklyChecklist, SessionUser } from "../../data/types";
import { buildChecklistItems, weekOfSundayIso } from "../../data/hmChecklist";
import { centralTodayIso } from "../../data/menuRecords";

/**
 * Cluster I re-check (Dec 20), T551–T553, rendered: the PM's Checklist
 * assignments board opens the current week on load (no "Not assigned"
 * for homes with a house manager), names homes without one, shows
 * answered/total and a real Due cell (never a dash), and opens the
 * answers in-app instead of only offering a PDF.
 */
describe("ChecklistAssigner (T551–T553)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Board: typeof import("./ChecklistAssigner").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    Board = (await import("./ChecklistAssigner")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => dom.window.close());

  const session = {
    userId: "pm-1",
    fullName: "Test Program Manager",
    roleKey: "program_manager",
    agencyId: "agency-1",
  } as unknown as SessionUser;

  const workspace = {
    sites: [
      { id: "site-1", name: "Maple House" },
      { id: "site-2", name: "Oak House" },
    ],
    staff: [
      {
        id: "hm-1",
        name: "Test House Manager",
        roleKey: "house_manager",
        siteId: "site-1",
        site: "Maple House",
        expiresOn: null,
      },
    ],
  } as unknown as WorkspaceView;

  const week = weekOfSundayIso(centralTodayIso());

  function row(): HmWeeklyChecklist {
    const items = buildChecklistItems().map((item, i) =>
      i < 3 ? { ...item, answer: "Y" as const, note: i === 0 ? "Checked binders." : "" } : item,
    );
    return {
      id: "cl-1",
      agencyId: "agency-1",
      siteId: "site-1",
      weekOf: week,
      weekStart: null,
      dueAt: null,
      late: false,
      lateFlaggedAt: null,
      assignedToUserId: "hm-1",
      assignedByUserId: null,
      status: "open",
      submittedAt: null,
      items,
      serviceLogs: [],
      attestation: null,
      createdAt: "",
      updatedAt: "",
    } as HmWeeklyChecklist;
  }

  it("opens the week on load, shows answered/total and a real Due cell, and views answers in-app", async () => {
    let rolloverCalls = 0;
    const opened: HmWeeklyChecklist[] = [];
    const api: Partial<ComplyraApi> = {
      rolloverWeeklyChecklists: async () => {
        rolloverCalls += 1;
        // The rollover opens this week's row for the home with an HM.
        if (opened.length === 0) opened.push(row());
        return { created: 1, locked: 0 };
      },
      listWeeklyChecklists: async () => opened,
      exportWeeklyChecklistPdf: async () => ({ blob: new Blob([]), name: "x.pdf" }),
    };
    const act = React.act;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const value = {
      api: api as ComplyraApi,
      session,
      workspace,
      loading: false,
      error: "",
      usingHostedBackend: true,
      loadStalled: false,
      signIn: async () => {},
      changePassword: async () => {},
      signOut: async () => {},
      deleteAccount: async () => {},
      refresh: async () => {},
    };
    await act(async () => {
      root.render(React.createElement(DataContext.Provider, { value }, React.createElement(Board)));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const text = container.textContent ?? "";
    assert.equal(rolloverCalls, 1, "the board opens the current week on load");
    assert.match(text, /1 new checklist opened for this week/);
    assert.match(text, /3 of 26 answered/);
    assert.match(text, /Mon, .* · 4:00 PM CT/);
    assert.match(text, /No house manager at this home/, "Oak House has no HM and says so");
    assert.doesNotMatch(text, /Auto-scheduler runs Sundays at 6:00 AM/);
    // No Due cell is a bare dash.
    const dueCells = [...container.querySelectorAll("tbody tr")].map(
      (tr) => tr.querySelectorAll("td")[4]?.textContent?.trim() ?? "",
    );
    assert.ok(dueCells.length === 2 && dueCells.every((cell) => cell !== "—" && cell !== ""), dueCells.join(" | "));

    const view = [...container.querySelectorAll("button")].find((b) =>
      /View answers/.test(b.textContent ?? ""),
    );
    assert.ok(view, "each assigned row offers View answers");
    await act(async () => {
      view!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    const viewer = container.querySelector(".checklist-answers");
    assert.ok(viewer, "the answers open in the app");
    const viewerText = viewer!.textContent ?? "";
    assert.match(viewerText, /Answers · Maple House/);
    assert.match(viewerText, /3 of 26 answered/);
    assert.match(viewerText, /Yes/);
    assert.match(viewerText, /Not answered/);
    assert.match(viewerText, /Note: Checked binders\./);
    assert.match(viewerText, /House manager: Test House Manager/);
    assert.equal(viewer!.querySelectorAll(".checklist-answers-list li").length, 26);

    await act(async () => root.unmount());
    container.remove();
  });
});
