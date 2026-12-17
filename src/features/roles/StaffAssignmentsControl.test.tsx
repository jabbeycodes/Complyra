/**
 * T454 — the "Extra houses and people" list in Manage access, mounted in
 * jsdom against a stub data layer.
 *
 * Pins: the list shows house- and person-level rows with start and end
 * dates and an icon + text status; the home house is named and left alone;
 * adding sends exactly one house OR one person with a start date (today by
 * default); ending sends a last day (today by default) and never a delete;
 * the Role and home picker is still the untouched AssignRoleControl.
 *
 * T478: the House / Person pickers list what api.listStaffAssignmentOptions
 * returns (the agency's houses and people), never the viewer's own scoped
 * workspace — the stub workspace below holds only the viewer's one house, the
 * granted-house-manager shape that left the live House list empty.
 * T477: the Change history shows the entry text, which names the actor.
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
import { todayStamp } from "../../data/status";
import type { SessionUser } from "../../data/types";
import type {
  StaffAssignmentView,
  AddStaffAssignmentInput,
  StaffAssignmentOptions,
} from "../../data/staffAssignments";

const TODAY = todayStamp();

function row(over: Partial<StaffAssignmentView>): StaffAssignmentView {
  return {
    id: "asg-1", agencyId: "agency-1", userId: "staff-1", kind: "house", siteId: "site-2",
    siteName: "Willow House", individualId: null, individualName: null,
    startsOn: "2026-11-02", endsOn: null, createdAt: "", ...over,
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

  async function mount(rows: StaffAssignmentView[], options: StaffAssignmentOptions = OPTIONS) {
    const calls: { add: AddStaffAssignmentInput[]; end: { id: string; endsOn?: string | null }[]; options: string[] } = { add: [], end: [], options: [] };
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
        const added = row({ id: "asg-new", siteId: input.siteId ?? null, siteName: "Birch House", startsOn: input.startsOn ?? TODAY });
        current = [added, ...current];
        return added;
      },
      endStaffAssignment: async (id: string, endsOn?: string | null) => {
        calls.end.push({ id, endsOn });
        current = current.map((r) => (r.id === id ? { ...r, endsOn: endsOn ?? TODAY } : r));
        return current.find((r) => r.id === id)!;
      },
      listActivity: async () => [
        { id: "e1", detail: 'A Test Manager added an assignment for Test Staffer: house "Willow House", starting 2026-11-02, no end date.', time: "2026-11-02T15:00:00Z" },
      ],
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

  it("lists house and person rows with dates and an icon + text status, and names the home house", async () => {
    const view = await mount([
      row({}),
      row({ id: "asg-2", kind: "person", individualId: "ind-1", individualName: "Test Person", startsOn: "2026-10-01" }),
      row({ id: "asg-3", siteName: "Birch House", startsOn: "2026-01-01", endsOn: "2026-06-30" }),
    ]);
    const text = view.container.textContent ?? "";
    assert.match(text, /Home house: Cedar House/);
    assert.match(text, /never replaces it/);
    assert.match(text, /Willow House/);
    assert.match(text, /Test Person \(at Willow House\)/);
    assert.match(text, /From November 2, 2026/);
    assert.match(text, /No end date/);
    assert.match(text, /Ended assignments/);
    assert.match(text, /Last day June 30, 2026/);
    const statuses = [...view.container.querySelectorAll(".staff-assignment-status")];
    assert.ok(statuses.length === 3);
    for (const s of statuses) {
      assert.ok(s.querySelector("svg"), "every status has an icon");
      assert.match(s.textContent ?? "", /Current|Ended|Starts later/, "…and words");
    }
    assert.equal(buttons(view.container, "End assignment").length, 2, "ended rows cannot be ended again");
    assert.match(text, /Change history/);
    // T478: the House list is the options call's, not the viewer's one-house workspace.
    assert.deepEqual(view.calls.options, ["staff-1"]);
    const houseSelect = view.container.querySelector<HTMLSelectElement>(".staff-assignment-add select")!;
    assert.deepEqual([...houseSelect.options].map((o) => o.textContent), ["Choose a house…", "Birch House", "Willow House"]);
    // T477: the Change history names who made the change.
    assert.match(text, /A Test Manager added an assignment for Test Staffer/);
    await view.unmount();
  });

  it("adds a house with today's start date by default", async () => {
    const view = await mount([row({})]);
    const form = view.container.querySelector<HTMLFormElement>(".staff-assignment-add")!;
    const date = form.querySelector<HTMLInputElement>('input[type="date"]')!;
    assert.equal(date.value, TODAY);
    assert.equal(date.max, TODAY, "no future starts");
    await choose(form.querySelector("select")!, "site-3");
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.add, [{ userId: "staff-1", siteId: "site-3", individualId: null, startsOn: TODAY }]);
    assert.match(view.messages[0], /Birch House added for Test Staffer/);
    assert.match(view.container.textContent ?? "", /Birch House/);
    await view.unmount();
  });

  it("adds one person instead of a house when 'One person' is chosen", async () => {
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
    await choose(personSelect, "ind-1");
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.add, [{ userId: "staff-1", siteId: null, individualId: "ind-1", startsOn: TODAY }]);
    await view.unmount();
  });

  it("ends an assignment with a last day (today by default) — an end date, never a delete", async () => {
    const view = await mount([row({})]);
    await act(async () => buttons(view.container, "End assignment")[0].click());
    const panel = view.container.querySelector(".staff-assignment-end")!;
    assert.ok(panel, "the last-day panel opens");
    const last = panel.querySelector<HTMLInputElement>('input[type="date"]')!;
    assert.equal(last.value, TODAY);
    assert.match(panel.textContent ?? "", /pick yesterday/);
    await act(async () => {
      buttons(panel, "End assignment")[0].click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(view.calls.end, [{ id: "asg-1", endsOn: TODAY }]);
    assert.match(view.messages[0], /Willow House ends for Test Staffer/);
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
