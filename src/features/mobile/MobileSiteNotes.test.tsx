/**
 * T792: the home's entries read a saved score from the scale of the task it
 * was scored on. Before, they looked only at the plan's default method, so a
 * saved Partial assist read "Scored".
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

let dom: JSDOM;
before(() => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver"]) {
    Object.defineProperty(globalThis, name, {
      value: name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name],
      configurable: true, writable: true,
    });
  }
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});
after(() => dom.window.close());

test("a Partial assist score in the home's entries reads Partial assist", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const MobileSiteNotes = (await import("./MobileSiteNotes")).default;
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
      api, session: { roleKey: "dsp" } as unknown as SessionUser, siteId: "s", siteName: "Home", people: [], onBack() {}, onCreateEntry() {},
    }));
    await settle();
  });
  await React.act(async () => {
    [...container.querySelectorAll("button")].find((row) => row.textContent?.includes("Sample Person"))!.click();
    await settle();
  });
  assert.match(container.textContent!, /Wash facePartial assist/);
  await React.act(async () => root.unmount());
});
