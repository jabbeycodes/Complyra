/**
 * T697 review fix: "Add all" tells the truth about items that did not reach
 * the chart, and the panel's Daily plan tasks row re-reads after an Add and
 * after Step 2 changes. Runs the real page over the demo store.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { ConfirmDialogHost } from "../../components/ConfirmDialog";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../../data/seed";
import * as appTypes from "../../data/types";

const PASSWORD = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
let dom: JSDOM;
let rtl: typeof import("@testing-library/react");
let Page: typeof import("./ExtractionReviewPage").default;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://secure.example/" });
  const set = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set("window", dom.window);
  set("document", dom.window.document);
  set("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLTextAreaElement", "Element", "Node",
    "Text", "DocumentFragment", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter",
  ]) set(name, (dom.window as unknown as Record<string, unknown>)[name]);
  for (const name of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) set(name, dom.window[name].bind(dom.window));
  set("IS_REACT_ACT_ENVIRONMENT", true);
  rtl = await import("@testing-library/react");
  Page = (await import("./ExtractionReviewPage")).default;
});
after(() => { rtl.cleanup(); dom.window.close(); });

test("Add all with items that did not reach the chart, then Add and publish reload the plan tasks row", async () => {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const person = s.db.individuals.find((row) => row.fullName === "Ellis Hart")!;
  const manager = s.db.memberships.find((row) => row.agencyId === person.agencyId && (row.roleKey ?? row.role) === "program_manager")!;
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE, username: s.db.profiles.find((row) => row.id === manager.userId)!.username, password: PASSWORD,
  }).then(() => api.getSession());
  const upload = await api.registerDocumentUpload({ individualId: person.id, siteId: person.siteId, documentType: "pcsp", originalFilename: "pcsp.pdf" });
  const { extraction } = await api.simulatePcspExtraction(upload.id);
  s.db.documentTrackableItems = s.db.documentTrackableItems.filter((row) => row.extractionId !== extraction.id);
  const add = (itemType: string, title: string, detail: Record<string, unknown>) =>
    api.addTrackableItem({ extractionId: extraction.id, itemType, title, detail } as never);
  await add("diagnosis", "Diagnosis: Gout", { diagnosis: "Gout" });
  await add("diagnosis", "Diagnosis: Asthma", { diagnosis: "Asthma" });
  await add("isp_goal", "Dressing", { description: "Dress for the day", support_strategies: ["Lay out clothes"], tracking_frequency: "Daily" });

  // Hosted before the migration: the item is marked added and the chart is not written.
  const accept = api.acceptTrackableItem.bind(api);
  api.acceptTrackableItem = async (id) => {
    const done = await accept(id);
    if (done.itemType !== "diagnosis") return done;
    const { chart_entry: _entry, ...detail } = done.detail;
    return { ...done, detail };
  };

  const value = { api, session, workspace: await api.loadWorkspace(session!), refresh: async () => undefined } as unknown as DataContextValue;
  const view = rtl.render(
    <DataContext.Provider value={value}><Page initialUploadId={upload.id} onSelectUpload={() => {}} /><ConfirmDialogHost /></DataContext.Provider>,
  );
  rtl.fireEvent.click(await view.findByRole("button", { name: "Add all 2" }));
  await rtl.waitFor(() => assert.equal(view.container.querySelector(".plan-chart-result")?.textContent, "2 not on the chart yet."));
  assert.doesNotMatch(view.container.querySelector(".plan-chart-list")!.textContent!, /on the chart\.$/);

  const tasksRow = () => [...view.container.querySelectorAll(".plan-chart-list li")]
    .find((row) => row.textContent!.includes("Daily plan tasks"))?.textContent ?? "";
  assert.equal(tasksRow(), "");
  rtl.fireEvent.click(view.getByRole("button", { name: "Add Dressing" }));
  await rtl.waitFor(() => assert.match(tasksRow(), /Needs you.*1 task in a draft/));

  rtl.fireEvent.click(await view.findByRole("button", { name: "Publish to staff" }));
  rtl.fireEvent.click(await view.findByRole("button", { name: "Publish" }));
  await rtl.waitFor(() => assert.match(tasksRow(), /On the chart.*1 task published to staff/));
});

test("a refused rejection is said in the form, which keeps the reason and the keyboard", async () => {
  rtl.cleanup();
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const person = s.db.individuals.find((row) => row.fullName === "Ellis Hart")!;
  const manager = s.db.memberships.find((row) => row.agencyId === person.agencyId && (row.roleKey ?? row.role) === "program_manager")!;
  await api.signIn({
    agencyCode: DEMO_AGENCY_CODE, username: s.db.profiles.find((row) => row.id === manager.userId)!.username, password: PASSWORD,
  });
  const session = await api.getSession();
  const upload = await api.registerDocumentUpload({ individualId: person.id, siteId: person.siteId, documentType: "pcsp", originalFilename: "pcsp.pdf" });
  await api.simulatePcspExtraction(upload.id);
  api.rejectDocumentUpload = async () => { throw new Error("This upload can no longer be rejected."); };

  const value = { api, session, workspace: await api.loadWorkspace(session!), refresh: async () => undefined } as unknown as DataContextValue;
  const view = rtl.render(<DataContext.Provider value={value}><Page initialUploadId={upload.id} onSelectUpload={() => {}} /></DataContext.Provider>);
  rtl.fireEvent.click(await view.findByRole("button", { name: "Reject" }));
  const form = rtl.within(view.getByRole("form", { name: "Reject this document" }));
  const reason = form.getByRole("textbox") as HTMLTextAreaElement;
  assert.equal(document.activeElement, reason);
  rtl.fireEvent.change(reason, { target: { value: "Pages are missing" } });
  const confirm = form.getByRole("button", { name: "Confirm rejection" });
  confirm.focus();
  rtl.fireEvent.click(confirm);
  assert.match((await form.findByRole("alert")).textContent!, /can no longer be rejected/);
  assert.equal(reason.value, "Pages are missing");
  await rtl.waitFor(() => assert.equal(document.activeElement, confirm));
});
