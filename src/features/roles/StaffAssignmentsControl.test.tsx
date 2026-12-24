/**
 * T454 / D68 — the "Extra houses and people" list in Manage access, mounted
 * in jsdom against a stub data layer.
 *
 * D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere."
 * Pins: no date input, date text or "ended" list anywhere on the surface;
 * the list shows house- and person-level rows as plain on/off rows; the home
 * house is named and left alone; adding sends exactly one house OR one
 * person and nothing else; Remove (after a confirm) sends only the
 * assignment id and the row leaves the list; the change history (Activity,
 * naming the actor) keeps its timestamps; the Role and home picker is still
 * the untouched AssignRoleControl.
 *
 * T478: the House / Person pickers list what api.listStaffAssignmentOptions
 * returns (the agency's houses and people), never the viewer's own scoped
 * workspace — the stub workspace below holds only the viewer's one house, the
 * granted-house-manager shape that left the live House list empty.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/roles/StaffAssignmentsControl.test.tsx
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import StaffAssignmentsControl from "./StaffAssignmentsControl";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { defaultPermissions } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import type {
  StaffAssignmentView,
  AddStaffAssignmentInput,
  StaffAssignmentOptions,
} from "../../data/staffAssignments";

/** Date wording that must never appear on the assignment surface. */
const DATE_WORDS = /start date|starting|last day|end date|ends for|from (january|february|march|april|may|june|july|august|september|october|november|december)|ended assignments|starts later/i;

function row(over: Partial<StaffAssignmentView>): StaffAssignmentView {
  return {
    id: "asg-1", agencyId: "agency-1", userId: "staff-1", kind: "house", siteId: "site-2",
    siteName: "Willow House", individualId: null, individualName: null,
    createdAt: "", ...over,
  };
}

describe("StaffAssignmentsControl", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "Element", "Node", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement",
      "HTMLFormElement", "HTMLLabelElement", "HTMLOptionElement", "HTMLFieldSetElement", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "CustomEvent",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => dom.window.close());

  const OPTIONS: StaffAssignmentOptions = {
    houses: [
      { id: "site-3", name: "Birch House" },
      { id: "site-2", name: "Willow House" },
    ],
    people: [
      { id: "ind-1", name: "Test Person", siteId: "site-2", siteName: "Willow House" },
      { id: "ind-2", name: "Other Person", siteId: "site-3", siteName: "Birch House" },
    ],
  };

  type HistoryEntry = { id: string; detail: string; time: string };
  const HISTORY: HistoryEntry[] = [
    { id: "e1", detail: 'A Test Manager added house "Willow House" to Test Staffer\'s assignments.', time: "2026-11-02T15:00:00Z" },
    { id: "e2", detail: 'A Test Manager removed house "Birch House" from Test Staffer\'s assignments.', time: "2026-11-03T15:00:00Z" },
  ];

  async function mount(rows: StaffAssignmentView[], options: StaffAssignmentOptions = OPTIONS, history: HistoryEntry[] = HISTORY) {
    const calls: { add: AddStaffAssignmentInput[]; remove: unknown[][]; options: string[] } = { add: [], remove: [], options: [] };
    const messages: string[] = [];
    let current = [...rows];
    // A granted house manager whose own scope is one house (Cedar, which is
    // also the staffer's home house).
    const session = {
      userId: "hm-1", roleKey: "house_manager", role: "house_manager", agencyId: "agency-1", siteId: "site-1",
      permissions: { ...defaultPermissions("house_manager"), "members.manage_assignments": true },
    } as unknown as SessionUser;
    const api = {
      listStaffAssignments: async () => current,
      listStaffAssignmentOptions: async (userId: string) => {
        calls.options.push(userId);
        return options;
      },
      addStaffAssignment: async (input: AddStaffAssignmentInput) => {
        calls.add.push(input);
        const added = row({ id: "asg-new", siteId: input.siteId ?? null, siteName: "Birch House" });
        current = [added, ...current];
        return added;
      },
      removeStaffAssignment: async (...args: unknown[]) => {
        calls.remove.push(args);
        const gone = current.find((r) => r.id === args[0])!;
        current = current.filter((r) => r.id !== args[0]);
        return gone;
      },
      listActivity: async () => history,
    };
    const value = {
      api, session,
      workspace: {
        sites: [{ id: "site-1", name: "Cedar House" }],
        individuals: [{ id: "ind-0", name: "Own House Person", site: "Cedar House", siteId: "site-1" }],
      },
      loading: false, error: "", usingHostedBackend: false, loadStalled: false,
      signIn: async () => {}, changePassword: async () => {}, signOut: async () => {},
      deleteAccount: async () => {}, refresh: async () => {},
    } as unknown as DataContextValue;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <DataContext.Provider value={value}>
          <StaffAssignmentsControl
            userId="staff-1"
            name="Test Staffer"
            homeSiteName="Cedar House"
            onChanged={(m) => messages.push(m)}
          />
        </DataContext.Provider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    return { container, calls, messages, unmount: () => act(async () => root.unmount()) };
  }

  const buttons = (el: Element, text: string) =>
    [...el.querySelectorAll("button")].filter((b) => b.textContent?.trim().includes(text));

  async function choose(select: HTMLSelectElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(select, value);
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  }

  /** The rendered assignment surface minus the Activity change history (whose timestamps stay). */
  function surfaceText(el: Element) {
    const clone = el.cloneNode(true) as Element;
    clone.querySelector(".pipeline-grant-history")?.remove();
    return clone.textContent ?? "";
  }

  it("lists house and person rows as plain on/off rows — no dates, no status words, no ended list", async () => {
    const view = await mount([
      row({}),
      row({ id: "asg-2", kind: "person", individualId: "ind-1", individualName: "Test Person" }),
      row({ id: "asg-3", siteName: "Birch House" }),
    ]);
    const text = view.container.textContent ?? "";
    assert.match(text, /Home house: Cedar House/);
    assert.match(text, /never replaces it/);
    assert.match(text, /Willow House/);
    assert.match(text, /Test Person \(at Willow House\)/);
    assert.match(text, /Whole house/);
    assert.match(text, /One person/);
    assert.doesNotMatch(surfaceText(view.container), DATE_WORDS, "no date wording on the assignment surface");
    assert.equal(view.container.querySelectorAll('input[type="date"]').length, 0, "no date input anywhere");
    assert.equal(view.container.querySelectorAll(".staff-assignment-status").length, 0, "no Current / Ended / Starts later status");
    assert.equal(buttons(view.container, "Remove").length, 3, "every row can be removed");
    assert.equal(buttons(view.container, "End assignment").length, 0);
    assert.match(text, /Change history/);
    // T478: the House list is the options call's, not the viewer's one-house workspace.
    assert.deepEqual(view.calls.options, ["staff-1"]);
    const houseSelect = view.container.querySelector<HTMLSelectElement>(".staff-assignment-add select")!;
    assert.deepEqual([...houseSelect.options].map((o) => o.textContent), ["Choose a house…", "Birch House", "Willow House"]);
    // History lives in Activity: who added / removed, with its timestamp.
    assert.match(text, /A Test Manager added house "Willow House" to Test Staffer's assignments\./);
    assert.match(text, /A Test Manager removed house "Birch House" from Test Staffer's assignments\./);
    assert.equal(view.container.querySelectorAll(".pipeline-grant-history time").length, 2, "Activity timestamps stay");
    await view.unmount();
  });

  it("D68 retest: legacy Change history entries render with no start / last-day wording; actor and timestamp stay", async () => {
    const view = await mount([row({})], OPTIONS, [
      { id: "l1", detail: 'A Test Manager ended an assignment for Test Staffer: house "Willow House", last day 2026-12-16.', time: "2026-12-16T15:00:00Z" },
      { id: "l2", detail: 'A Test Manager added an assignment for Test Staffer: one person at house "Birch House", starting 2026-12-01, no end date.', time: "2026-12-01T15:00:00Z" },
      { id: "l3", detail: 'Assignment ended for Test Staffer: house "Willow House", last day 2026-11-30.', time: "2026-11-30T15:00:00Z" },
      { id: "l4", detail: 'Assignment added for Test Staffer: house "Willow House", starting 2026-11-01, no end date.', time: "2026-11-01T15:00:00Z" },
    ]);
    const history = view.container.querySelector(".pipeline-grant-history")!;
    const items = [...history.querySelectorAll("li > span")].map((el) => el.textContent);
    assert.deepEqual(items, [
      'A Test Manager ended an assignment for Test Staffer: house "Willow House".',
      'A Test Manager added an assignment for Test Staffer: one person at house "Birch House".',
      'Assignment ended for Test Staffer: house "Willow House".',
      'Assignment added for Test Staffer: house "Willow House".',
    ]);
    assert.doesNotMatch(history.textContent ?? "", /last day|starting|no end date|\d{4}-\d{2}-\d{2}/i,
      "no start / last-day wording and no ISO dates in the change history");
    assert.equal(history.querySelectorAll("time").length, 4, "each entry keeps its recorded timestamp");
    await view.unmount();
  });

  it("adds a house alongside the home house with no date field to fill and none sent", async () => {
    const view = await mount([row({})]);
    const form = view.container.querySelector<HTMLFormElement>(".staff-assignment-add")!;
    assert.equal(form.querySelectorAll("input:not([type=radio])").length, 0, "the add form is a choice and a button");
    await choose(form.querySelector("select")!, "site-3");
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.add, [{ userId: "staff-1", siteId: "site-3", individualId: null }]);
    assert.match(view.messages[0], /Birch House added for Test Staffer/);
    assert.match(view.container.textContent ?? "", /Birch House/);
    assert.doesNotMatch(surfaceText(view.container), DATE_WORDS);
    await view.unmount();
  });

  it("adds one person instead of a house when 'One person' is chosen — still no date", async () => {
    const view = await mount([]);
    assert.match(view.container.textContent ?? "", /No extra houses or people yet/);
    const radios = view.container.querySelectorAll<HTMLInputElement>('.staff-assignment-kind input[type="radio"]');
    await act(async () => radios[1].click());
    const form = view.container.querySelector<HTMLFormElement>(".staff-assignment-add")!;
    const personSelect = form.querySelector("select")!;
    assert.deepEqual([...personSelect.options].map((o) => o.textContent),
      ["Choose a person…", "Test Person — Willow House", "Other Person — Birch House"],
      "agency people from the options call, never only the viewer's own house");
    assert.ok(![...personSelect.options].some((o) => o.textContent?.includes("Own House Person")));
    assert.equal(form.querySelectorAll('input[type="date"]').length, 0);
    await choose(personSelect, "ind-1");
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.add, [{ userId: "staff-1", siteId: null, individualId: "ind-1" }]);
    await view.unmount();
  });

  it("removes an assignment after a confirm — only the id is sent, and the row leaves the list", async () => {
    const view = await mount([row({}), row({ id: "asg-2", siteName: "Birch House" })]);
    await act(async () => buttons(view.container, "Remove")[0].click());
    const panel = view.container.querySelector(".staff-assignment-end")!;
    assert.ok(panel, "the confirm opens");
    assert.equal(panel.querySelectorAll("input").length, 0, "no last-day picker");
    assert.match(panel.textContent ?? "", /loses this right away/);
    assert.doesNotMatch(panel.textContent ?? "", DATE_WORDS);
    // Keep it backs out without a call.
    await act(async () => buttons(panel, "Keep it")[0].click());
    assert.equal(view.calls.remove.length, 0);
    await act(async () => buttons(view.container, "Remove")[0].click());
    await act(async () => {
      buttons(view.container.querySelector(".staff-assignment-end")!, "Remove assignment")[0].click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.remove, [["asg-1"]], "remove sends the assignment id and nothing else");
    assert.match(view.messages[0], /Willow House removed from Test Staffer's assignments\./);
    const list = view.container.querySelector(".staff-assignment-list")!;
    assert.doesNotMatch(list.textContent ?? "", /Willow House/, "gone from the list — no ended row stays behind");
    assert.match(list.textContent ?? "", /Birch House/);
    await view.unmount();
  });

  it("says so plainly when there is no other house to add, and re-reads the choices after an add", async () => {
    const view = await mount([], { houses: [], people: [] });
    assert.match(view.container.textContent ?? "", /No other houses to add/);
    await view.unmount();

    const again = await mount([]);
    const form = again.container.querySelector<HTMLFormElement>(".staff-assignment-add")!;
    await choose(form.querySelector("select")!, "site-3");
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(again.calls.options.length, 2, "the choices refresh after the add");
    await again.unmount();
  });

  it("the Role and home picker stays the untouched AssignRoleControl in Manage access", () => {
    const app = readFileSync(new URL("../../App.tsx", import.meta.url), "utf8");
    assert.match(app, /<AssignRoleControl\s+userId=\{member\.id\}\s+roleKey=\{member\.roleKey\}\s+siteId=\{member\.siteId\}\s+expiresOn=\{member\.expiresOn\}\s+onAssigned=\{notify\}\s+\/>/);
    const roleAndHome = app.indexOf("<h3>Role and home</h3>");
    const extra = app.indexOf("<h3>Extra houses and people</h3>");
    assert.ok(roleAndHome > 0 && extra > roleAndHome, "the new list sits beside, after, the home picker");
    assert.match(app, /canManageAssignments = can\(session, "members\.manage_assignments"\)/,
      "the section opens on the permission, never a role name");
  });
});
