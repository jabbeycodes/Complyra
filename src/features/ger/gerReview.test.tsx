/**
 * The event report screens: a reporter is not offered Approve or Resolved,
 * an overdue report says who was told or that nobody was, and a Critical
 * report with blanks says so before anyone approves it.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { GerReport } from "../../data/ger";
import type { GerHandoffView, GerOverdueNotice } from "../../data/ownership";

const PAST = "2026-01-02T18:00:00Z";
const person = (name: string, roleKey: string) => ({ userId: name, name, roleKey });
const report = (patch: Partial<GerReport> = {}): GerReport => ({
  id: "g1", agencyId: "a", siteId: "s", individualId: "p", linkedIndividualIds: [], eventDate: "2026-01-01", eventTime: "",
  location: "", eventType: "Medication issue", severity: "Critical", description: "Wrong dose.", immediateActions: "",
  notificationsMade: [], witnesses: "", reporterName: "R", reporterSignature: "R", reporterDate: "2026-01-01",
  status: "submitted", reviewNote: "", reviewedByUserId: null, reviewedAt: null, resolutionStatus: "unaddressed",
  investigationRequired: false, investigationNotes: "", assignedManagerUserId: null, resolutionDueOn: null, closureNote: "",
  resolvedByUserId: null, resolvedAt: null, createdByUserId: "me", createdAt: PAST, updatedAt: PAST,
  submittedAt: PAST, approveDueAt: PAST, followUpDueAt: PAST, closeDueAt: PAST, followUpStartedAt: null, ...patch,
});
const handoff = (patch: Partial<GerHandoffView> = {}): GerHandoffView => ({
  candidates: [], admissionOwner: null, assignments: [], notices: [],
  approvers: [person("Manager One", "program_manager")], closers: [person("House One", "house_manager")], canNotify: true, ...patch,
});

describe("event report review screens", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let GerTab: typeof import("./GerTab").default;
  let GerDashboardSections: typeof import("./GerDashboardSections").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of ["HTMLElement", "Element", "Node", "ShadowRoot", "DocumentFragment", "HTMLInputElement",
      "HTMLButtonElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLFormElement", "HTMLFieldSetElement", "MutationObserver", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "CustomEvent", "getComputedStyle"]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ default: GerTab } = await import("./GerTab"));
    ({ default: GerDashboardSections } = await import("./GerDashboardSections"));
  });
  after(() => dom.window.close());

  async function render(
    surface: "report" | "dashboard",
    row: GerReport,
    view: GerHandoffView,
    told: GerOverdueNotice[] | Error = [],
    timezone?: string,
  ) {
    const calls: string[] = [];
    const api = {
      listGerReports: async () => [row],
      listFallPrompts: async () => [],
      listAgencyGerReports: async () => [row],
      getGerHandoff: async () => view,
      getGerOverdueNotices: async () => { if (told instanceof Error) throw told; return told; },
      notifyGerOverdue: async (id: string) => { calls.push(id); return view; },
    };
    const session = {
      userId: "me", roleKey: "administrator", agencyId: "a", agencyName: "A", agencyIdentity: { timezone: timezone ?? "" },
      permissions: { "ger.create": true, "ger.review": true, "ger.resolve": true, "individuals.view": true },
    };
    const workspace = { individuals: [{ id: "p", name: "Person One" }], staff: [], sites: [{ id: "s", name: "Home A" }], branding: {} };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const h = React.createElement;
    await React.act(async () => {
      root.render(h(DataContext.Provider, { value: { api, session, workspace } as never }, surface === "report"
        ? h(GerTab, { siteId: "s", siteName: "Home A", individuals: [{ id: "p", name: "Person One" }], reportId: "g1" })
        : h(GerDashboardSections, { onOpenPerson: () => {} })));
    });
    await React.act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    return { container, calls, button, text: container.textContent ?? "", done: () => React.act(async () => root.unmount()) };
  }

  it("the reporter sees who can approve and close, and is offered neither", async () => {
    const view = await render("report", report(), handoff());
    assert.equal(view.button("Approve"), undefined);
    assert.ok(view.button("Take back to correct"));
    assert.match(view.text, /You reported this event, so someone else has to approve it\. Manager One \(Program Manager\) can\./);
    assert.match(view.text, /so someone else has to close it\. House One \(House Manager\) can\./i);
    assert.equal(view.container.querySelector<HTMLOptionElement>('option[value="resolved"]')?.disabled, true);
    await view.done();
  });

  it("the chart link is offered for someone in the viewer's access, and for no one else", async () => {
    const links = (view: { container: HTMLElement }) =>
      [...view.container.querySelectorAll(".ger-handoff a")].map((row) => [row.textContent, row.getAttribute("href")]);
    const mine = await render("report", report(), handoff());
    assert.deepEqual(links(mine), [["Open chart: Person One", "#/plans/p#chart-admission-owner"]]);
    await mine.done();
    const elsewhere = await render("report", report({ individualId: "p-elsewhere" }), handoff());
    assert.match(elsewhere.text, /An Individual/);
    assert.deepEqual(links(elsewhere), []);
    await elsewhere.done();
  });

  it("a sole administrator is told nobody else can, and what to do", async () => {
    const view = await render("report", report(), handoff({ approvers: [], closers: [] }));
    assert.equal(view.button("Approve"), undefined);
    assert.match(view.text, /No one else here can approve it yet\. An administrator can give another person/);
    await view.done();
  });

  it("someone else is offered Approve, with the missing details named first", async () => {
    const view = await render("report", report({ createdByUserId: "other" }), handoff());
    assert.ok(view.button("Approve"));
    assert.match(view.text, /This Critical report has no immediate actions or witnesses\. Return it/);
    assert.equal(view.container.querySelector<HTMLOptionElement>('option[value="resolved"]')?.disabled, false);
    await view.done();
  });

  it("an overdue report nobody was told about says so and can be acted on", async () => {
    const view = await render("report", report(), handoff());
    assert.match(view.text, /Overdue: approval, follow-up, closing/);
    assert.match(view.text, /Nobody has been notified yet\./);
    await React.act(async () => view.button("Notify them now")!.click());
    assert.deepEqual(view.calls, ["g1"]);
    await view.done();
  });

  it("once people were told, it names them and offers no second notice", async () => {
    const notices = (["approve", "followUp", "close"] as const).map((kind) =>
      ({ reason: "overdue" as const, kind, name: "Manager One", roleKey: null, sentAt: "2026-01-03T15:30:00Z" }));
    const view = await render("report", report(), handoff({ notices }));
    assert.match(view.text, /Notified: Manager One, Jan 3, 9:30 AM\./);
    assert.equal(view.button("Notify them now"), undefined);
    await view.done();
  });

  it("event dates and times read the way due times do, never as stored", async () => {
    const row = report({ eventDate: "2026-12-19", eventTime: "14:30", resolutionDueOn: "2026-12-24", status: "approved" });
    const page = await render("report", row, handoff());
    assert.match(page.text, /Dec 19 at 2:30 PM/);
    await page.done();
    const board = await render("dashboard", row, handoff());
    assert.match(board.text, /Home A · Dec 19 · due Dec 24/);
    await React.act(async () => board.container.querySelector<HTMLButtonElement>(".record-row-main")!.click());
    const all = document.body.textContent ?? "";
    assert.match(all, /Dec 19, 2026 at 2:30 PM/);
    assert.match(all, /due Dec 24, 2026/);
    assert.doesNotMatch(all, /2026-12-|14:30/);
    await board.done();
  });

  it("every time on an overdue report is on the agency's clock", async () => {
    const sentAt = "2026-01-03T06:30:00Z";
    const notices = (["approve", "followUp", "close"] as const).map((kind) =>
      ({ reason: "overdue" as const, kind, name: "Manager One", roleKey: null, sentAt }));
    const told = notices.map((n) => ({ ...n, gerId: "g1" }));
    const row = report({ approveDueAt: "2026-01-02T06:30:00Z" });
    for (const [timezone, due, sent] of [
      ["America/Denver", "Jan 1, 11:30 PM Mountain time", "Jan 2, 11:30 PM Mountain time"],
      ["America/Chicago", "Jan 2, 12:30 AM", "Jan 3, 12:30 AM"],
      ["", "Jan 2, 12:30 AM", "Jan 3, 12:30 AM"],
    ]) {
      const page = await render("report", row, handoff({ notices }), told, timezone);
      const text = page.text.replaceAll("\u202f", " ");
      assert.ok(text.includes(`Approval due${due} · `), text);
      assert.ok(text.includes(`Notified: Manager One, ${sent}.`), text);
      await page.done();
      const board = await render("dashboard", row, handoff(), told, timezone);
      assert.ok(board.text.replaceAll("\u202f", " ").includes(`Notified: Manager One, ${sent}`), board.text);
      await board.done();
    }
  });

  it("the dashboard counts what is overdue and not notified, and flags blanks", async () => {
    const view = await render("dashboard", report(), handoff());
    assert.match(view.text, /1 waiting · 1 overdue · 1 not notified/);
    assert.match(view.text, /Overdue: approval, follow-up, closing\. Nobody has been notified yet/);
    assert.match(view.text, /Incomplete: no immediate actions or witnesses/);
    await view.done();
  });

  it("a failed read never looks like nobody was told", async () => {
    const view = await render("dashboard", report(), handoff(), new Error("offline"));
    assert.match(view.text, /Who was notified could not be loaded/);
    assert.doesNotMatch(view.text, /Nobody has been notified|not notified/);
    await view.done();
  });

  it("T849: one report is one row, in the list for what it needs next", async () => {
    const titles = (view: { container: HTMLElement }) =>
      [...view.container.querySelectorAll(".ger-dashboard-panel")].map((panel) =>
        [panel.querySelector("h2")?.textContent, panel.querySelectorAll("li").length]);
    const waiting = await render("dashboard", report({ resolutionDueOn: "2026-01-05" }), handoff());
    assert.deepEqual(titles(waiting), [["Event reports (GER) awaiting review", 1]]);
    // What the second row used to add is still said.
    assert.match(waiting.text, /1 waiting · 1 overdue · 1 not notified · 1 not assigned/);
    assert.match(waiting.text, /· due Jan 5/);
    assert.match(waiting.text, /Not assigned to anyone/);
    await waiting.done();
    const approved = await render("dashboard", report({ status: "approved" }), handoff());
    assert.deepEqual(titles(approved), [["Event report (GER) follow-up", 1]]);
    await approved.done();
  });

  it("T849: submitting again after a failed submit keeps one report", async () => {
    const made: string[] = [], submitted: string[] = [];
    let failures = 2;
    const api = {
      listGerReports: async () => [], listFallPrompts: async () => [], getGerOverdueNotices: async () => [], getGerHandoff: async () => handoff(),
      createGerReport: async (draft: Partial<GerReport>) => { made.push(`g${made.length + 1}`); return report({ ...draft, id: made.at(-1)!, status: "draft" }); },
      updateGerReport: async (id: string, draft: Partial<GerReport>) => report({ ...draft, id, status: "draft" }),
      submitGerReport: async (id: string) => { if (failures-- > 0) throw new Error("Could not submit the event report."); submitted.push(id); },
    };
    const session = { userId: "me", roleKey: "administrator", agencyId: "a", agencyName: "A", permissions: { "ger.create": true } };
    const workspace = { individuals: [{ id: "p", name: "Person One" }], staff: [], sites: [], branding: {} };
    const draft = { siteId: "s", individualId: "p", linkedIndividualIds: [], eventDate: "2026-01-01", eventTime: "09:00", location: "Kitchen",
      eventType: "Other" as const, severity: "Low" as const, description: "A plate broke.", immediateActions: "Swept it up.", notificationsMade: [],
      witnesses: "", reporterName: "R", reporterSignature: "R", reporterDate: "2026-01-01" };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await React.act(async () => {
      root.render(React.createElement(DataContext.Provider, { value: { api, session, workspace } as never },
        React.createElement(GerTab, { siteId: "s", siteName: "Home A", individuals: [{ id: "p", name: "Person One" }], startWith: draft })));
    });
    for (let press = 0; press < 3; press += 1) {
      await React.act(async () => {
        [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save and submit")!.click();
        await new Promise((done) => setTimeout(done, 0));
      });
    }
    assert.deepEqual(made, ["g1"], "one event, one report");
    assert.deepEqual(submitted, ["g1"]);
    await React.act(async () => root.unmount());
  });

  it("T849: on the phone too, submitting again after a failed submit keeps one report", async () => {
    const { default: MobileGerLog } = await import("../mobile/MobileGerLog");
    const made: string[] = [], updated: string[] = [], submitted: string[] = [];
    let failures = 2;
    const api = {
      listFallPrompts: async () => [],
      createGerReport: async (draft: Partial<GerReport>) => { made.push(`g${made.length + 1}`); return report({ ...draft, id: made.at(-1)!, status: "draft" }); },
      updateGerReport: async (id: string, draft: Partial<GerReport>) => { updated.push(id); return report({ ...draft, id, status: "draft" }); },
      submitGerReport: async (id: string) => { if (failures-- > 0) throw new Error("Could not submit the event report."); submitted.push(id); },
    };
    const session = { userId: "me", roleKey: "administrator", agencyId: "a", agencyName: "A", fullName: "R", permissions: { "ger.create": true } };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await React.act(async () => {
      root.render(React.createElement(DataContext.Provider, { value: { api, session, workspace: null } as never },
        React.createElement(MobileGerLog, { api, session, siteId: "s", siteName: "Home A", people: [{ id: "p", name: "Person One" }],
          reports: [], canCreate: true, canView: true, onLogged: () => {} } as never)));
    });
    const press = (label: RegExp) => React.act(async () => {
      [...container.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""))!.click();
      await new Promise((done) => setTimeout(done, 0));
    });
    const fill = (el: HTMLElement, value: string) => React.act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new dom.window.Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    });
    await press(/File an incident report/);
    await fill(container.querySelector<HTMLTextAreaElement>("textarea[required]")!, "A plate broke.");
    const signature = [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Electronic signature"))!.querySelector("input")!;
    await fill(signature, "R");
    for (let tries = 0; tries < 3; tries += 1) await press(/^File report$/);
    assert.deepEqual(made, ["g1"], container.querySelector('[role="alert"], .msh-error')?.textContent ?? "one event, one report");
    assert.deepEqual(updated, ["g1", "g1"]);
    assert.deepEqual(submitted, ["g1"]);
    await React.act(async () => root.unmount());
  });

  it("T836: an answered fall reads its questions and answers back; one filed before them says so", async () => {
    const answered = await render("report", report({ eventType: "Fall", severity: "Low", typeDetails: {
      hurt: "Yes", injury: "Bruise", bodyPart: "Left knee", head: "No", vitals: "No", vitalsWhy: "She refused",
      nurse: "Yes", nurseWho: "Pat Nurse, 3:20 PM", guardian: "No", guardianWhy: "Left a message",
    } }), handoff());
    assert.match(answered.text, /Did they hit their head\?No/);
    assert.match(answered.text, /Where on the body\?Left knee/);
    assert.match(answered.text, /Nurse or doctor — Pat Nurse, 3:20 PM/);
    assert.match(answered.text, /Guardian or family — not told \(Left a message\)/);
    assert.match(answered.text, /Did anyone see the fall\?Not recorded/, "filed before that question was asked");
    await answered.done();
    const old = await render("report", report({ eventType: "Fall", severity: "Low" }), handoff());
    assert.match(old.text, /Fall questionsNot recorded/);
    await old.done();
  });

  it("T836: choosing Fall adds its questions, and submitting waits for the answers without saving", async () => {
    const view = await render("report", report({ status: "draft", eventType: "Other", severity: "Low" }), handoff());
    await React.act(async () => view.button("Edit report")!.click());
    const form = view.container.querySelector("form.ger-form")!;
    assert.equal(form.querySelectorAll(".ger-asks").length, 0, "Other adds nothing");
    const type = [...form.querySelectorAll("select")].find((s) => s.value === "Other")!;
    await React.act(async () => { type.value = "Fall"; type.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    assert.match(form.textContent ?? "", /Did they hit their head\?/);
    assert.equal(form.querySelectorAll(".ger-asks input:checked").length, 0, "nothing is answered for the reporter");
    // A save would call updateGerReport, which this api does not have.
    await React.act(async () => view.button("Save and submit")!.click());
    assert.equal(form.querySelectorAll(".ger-ask-missing").length, 6);
    assert.match(view.container.querySelector('.ger-form [role="alert"]')?.textContent ?? "", /6 questions still need an answer/);
    assert.equal(document.activeElement?.getAttribute("name")?.endsWith("seen"), true, "the first blank takes focus");
    await React.act(async () => form.querySelector<HTMLInputElement>('.ger-asks input[value="Yes"]')!.click());
    assert.match(form.textContent ?? "", /Where on the body\?/);
    await view.done();
  });

  it("T836: changing the event type clears answers from the previous type", async () => {
    const view = await render("report", report({ status: "draft", eventType: "Fall", severity: "Low", typeDetails: {
      hurt: "No", head: "Yes", vitals: "No", vitalsWhy: "Refused", nurse: "No", guardian: "No guardian or family",
    } }), handoff());
    await React.act(async () => view.button("Edit report")!.click());
    const form = view.container.querySelector("form.ger-form")!;
    assert.ok(form.querySelector(".ger-asks input:checked"), "the original fall has answers");
    const type = [...form.querySelectorAll("select")].find((s) => s.value === "Fall")!;
    await React.act(async () => { type.value = "Injury"; type.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    assert.equal(form.querySelectorAll(".ger-asks input:checked").length, 0, "shared answers must not carry to a different event");
    assert.equal(form.querySelector<HTMLTextAreaElement>(".ger-asks textarea")?.value, "");
    await view.done();
  });

  it("T796: the home's list searches and filters what was loaded, and says when nothing matches", async () => {
    const rows = [
      report({ id: "g1", eventType: "Fall", severity: "Low", description: "Slipped by the sink." }),
      report({ id: "g2", eventType: "Illness", severity: "High", description: "Fever overnight." }),
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const asked: unknown[] = [];
    const api = {
      listGerReports: async (scope: unknown) => { asked.push(scope); return rows; },
      listFallPrompts: async () => [], getGerOverdueNotices: async () => [], getGerHandoff: async () => handoff(),
    };
    const session = { userId: "me", roleKey: "administrator", agencyId: "a", agencyName: "A", permissions: {} };
    const workspace = { individuals: [], staff: [], sites: [], branding: {} };
    await React.act(async () => {
      root.render(React.createElement(DataContext.Provider, { value: { api, session, workspace } as never },
        React.createElement(GerTab, { siteId: "s", siteName: "Home A", individuals: [{ id: "p", name: "Person One" }] })));
    });
    await React.act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    const listed = () => [...container.querySelectorAll(".record-list strong")].map((row) => row.textContent);
    const set = (el: HTMLInputElement | HTMLSelectElement, value: string) => React.act(async () => {
      const proto = el.tagName === "SELECT" ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new dom.window.Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    });
    assert.equal(listed().length, 2);
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search event reports"]');
    assert.ok(search, "a search field");
    await set(search, "fever");
    assert.deepEqual(listed(), ["Illness — Person One"]);
    assert.match(container.textContent ?? "", /1 of 2 reports/);
    await set(container.querySelector<HTMLSelectElement>('select[aria-label="Event type"]')!, "Fall");
    assert.deepEqual(listed(), []);
    assert.match(container.textContent ?? "", /No event reports match/);
    await React.act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Clear filters")!.click());
    assert.equal(listed().length, 2);
    assert.deepEqual(asked, [{ siteId: "s" }], "one read, for this home only");
    await React.act(async () => root.unmount());
  });
});
