/**
 * T792: the home's entries read a saved score from the scale of the task it
 * was scored on. Before, they looked only at the plan's default method, so a
 * saved Partial assist read "Scored".
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { WorkspaceIndividual } from "./types";

let dom: JSDOM;
before(() => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://app.test/", pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver"]) {
    Object.defineProperty(globalThis, name, {
      value: name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name],
      configurable: true, writable: true,
    });
  }
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});
after(() => dom.window.close());

const method = (id: string, captions: string[]) => ({
  id, name: id, levels: captions.map((caption, i) => ({ id: `${id}-${i}`, caption, shortLabel: caption, reportable: true, sortOrder: i })),
});
const yesNo = method("ynr", ["Yes", "No", "Refused"]);
const independence = method("ind", ["Independent", "Verbal prompt", "Partial assist", "Full assist"]);
const note = {
  id: "n1", individualId: "i1", individualName: "Sample Person", programId: "p1", programName: "Plan", noteDate: "2026-12-20",
  shift: "7a–3p", staffName: "Test Staff", summary: "Good day", createdAt: "2026-12-20T20:00:00.000Z",
  scores: [{ id: "s1", noteId: "n1", taskId: "t1", taskTitle: "Wash face", levelId: "ind-2", comment: "" }],
};
const PERSON = { id: "i1", name: "Sample Person" } as WorkspaceIndividual;

async function show(people: WorkspaceIndividual[] = [PERSON]) {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const MobileSiteNotes = (await import("./MobileSiteNotes")).default;
  const api = {
    getSiteShiftNotes: async () => [note],
    getIspData: async () => ({
      programs: [{ id: "p1", scoringMethodId: "ynr", scoringMethod: yesNo, tasks: [{ id: "t1", title: "Wash face", scoringMethodId: "ind" }] }],
      scoringMethods: [yesNo, independence], notes: [note],
    }),
  } as unknown as ComplyraApi;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  await React.act(async () => {
    root.render(React.createElement(MobileSiteNotes, {
      api, session: { roleKey: "dsp" } as unknown as SessionUser, siteId: "s", siteName: "Home", people, view: "isp", onBack() {}, onCreateEntry() {},
    }));
    await settle();
  });
  return {
    text: () => container.textContent!,
    links: () => [...container.querySelectorAll("a")].map((row) => [row.textContent, row.getAttribute("href")]),
    press: (label: string) =>
      React.act(async () => {
        [...container.querySelectorAll("button")].find((row) => row.textContent?.includes(label))!.click();
        await settle();
      }),
    close: () => React.act(async () => root.unmount()),
  };
}

beforeEach(() => window.history.replaceState({ mobileView: "isp" }, ""));

test("a Partial assist score in the home's entries reads Partial assist", async () => {
  const screen = await show();
  await screen.press("Sample Person");
  assert.match(screen.text(), /Wash facePartial assist/);
  await screen.close();
});

test("an open note links to the person's chart, at its shift notes", async () => {
  const screen = await show();
  assert.deepEqual(screen.links(), []);
  await screen.press("Sample Person");
  assert.deepEqual(screen.links(), [["Open chart: Sample Person", "#/plans/i1#chart-shift-notes"]]);
  await screen.close();
});

test("a note about someone outside the viewer's access has no link and names no one", async () => {
  const screen = await show([]);
  assert.doesNotMatch(screen.text(), /Sample Person/);
  await screen.press("An Individual");
  assert.match(screen.text(), /IndividualAn Individual/);
  assert.match(screen.text(), /Good day/);
  assert.doesNotMatch(screen.text(), /Sample Person/);
  assert.deepEqual(screen.links(), []);
  await screen.close();
});

test("the open note is there again on return, with its score words, until it is closed", async () => {
  const first = await show();
  await first.press("Sample Person");
  await first.close();
  const again = await show();
  assert.match(again.text(), /Wash facePartial assist/);
  await again.press("‹ All entries");
  await again.close();
  const closed = await show();
  assert.doesNotMatch(closed.text(), /Overall comment/);
  assert.match(closed.text(), /newest first/);
  await closed.close();
});
