import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { installDom } from "../dashboards/dashboardTestHarness";
import type { ComplyraApi } from "../../data/localApi";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { checklistErrorMessage } from "./HmWeeklyChecklistPage";
import { DEMO_READ_ONLY_MESSAGE } from "../../data/demoReadOnly";
import { buildChecklistItems, weekOfSundayIso, weekRangeLabel } from "../../data/hmChecklist";
import { todayIso } from "../../data/chart";
import type { HmWeeklyChecklist } from "../../data/types";

/**
 * Simulation pass 16, batch 213: the Weekly checklist page printed the
 * raw database error `new row violates row-level security policy for
 * table "hm_weekly_checklists"` to the house manager when the load
 * failed (the underlying 403 is PR #202's migration territory — out of
 * scope here). The rendering must show the surface's human error state
 * instead, and must not claim "No open checklist for this week" when
 * the load never succeeded. These tests render the real page in jsdom
 * with a rejecting API and assert exactly that.
 */

const RLS_TEXT =
  'new row violates row-level security policy for table "hm_weekly_checklists"';

describe("HmWeeklyChecklistPage load failure rendering", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Page: typeof import("./HmWeeklyChecklistPage").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

  before(async () => {
    dom = installDom();

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    Page = (await import("./HmWeeklyChecklistPage")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => {
    dom.window.close();
  });

  const session = {
    userId: "hm-1",
    fullName: "Jordan Reyes",
    roleKey: "house_manager",
    agencyId: "agency-1",
  } as unknown as SessionUser;

  const workspace = {
    sites: [{ id: "site-1", name: "Juniper House" }],
  } as unknown as WorkspaceView;

  async function renderWithApi(
    api: Partial<ComplyraApi>,
    as: { session: SessionUser; workspace: WorkspaceView } = { session, workspace },
    read: (container: HTMLElement) => string = (container) => container.textContent ?? "",
  ): Promise<string> {
    const act = React.act;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const value = {
      api: api as ComplyraApi,
      ...as,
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
      root.render(
        React.createElement(
          DataContext.Provider,
          { value },
          React.createElement(Page),
        ),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const text = read(container);
    await act(async () => root.unmount());
    container.remove();
    return text;
  }

  it("rollover rejected with raw RLS text renders the human error state only", async () => {
    const text = await renderWithApi({
      rolloverWeeklyChecklists: async () => {
        throw new Error(RLS_TEXT);
      },
      listWeeklyChecklists: async () => [],
    });
    assert.match(text, /Could not load your weekly checklist/);
    assert.doesNotMatch(text, /row-level security/);
    assert.doesNotMatch(text, /hm_weekly_checklists/);
    assert.doesNotMatch(text, /No open checklist for this week/);
  });

  it("list rejected with a raw permission error renders the human error state only", async () => {
    const text = await renderWithApi({
      rolloverWeeklyChecklists: async () => ({ created: 0, locked: 0 }),
      listWeeklyChecklists: async () => {
        throw new Error("permission denied for table hm_weekly_checklists");
      },
    });
    assert.match(text, /Could not load your weekly checklist/);
    assert.doesNotMatch(text, /permission denied/);
    assert.doesNotMatch(text, /hm_weekly_checklists/);
    assert.doesNotMatch(text, /No open checklist for this week/);
  });

  it("an administrator can pick every house, and one without a checklist says why", async () => {
    const admin = {
      session: { ...session, role: "administrator", roleKey: "administrator" } as SessionUser,
      workspace: {
        sites: [{ id: "site-1", name: "Juniper House" }, { id: "site-2", name: "Maple House" }],
        staff: [{ id: "hm-2", roleKey: "house_manager", siteId: "site-2" }],
      } as unknown as WorkspaceView,
    };
    const api = {
      rolloverWeeklyChecklists: async () => ({ created: 0, locked: 0 }),
      listWeeklyChecklists: async () => [],
    };
    const options = await renderWithApi(api, admin, (container) =>
      [...container.querySelectorAll('select[aria-label="Home"] option')].map((o) => o.textContent).join("|"));
    assert.equal(options, "Juniper House|Maple House");
    const text = await renderWithApi(api, admin);
    assert.match(text, /Juniper House has no house manager, so no checklist opened this week/);
    assert.doesNotMatch(text, /ask your PM/);
  });

  it("a genuinely empty load still shows the plain no-checklist state", async () => {
    const text = await renderWithApi({
      rolloverWeeklyChecklists: async () => ({ created: 0, locked: 0 }),
      listWeeklyChecklists: async () => [],
    });
    assert.match(text, /No open checklist for this week/);
    assert.doesNotMatch(text, /Could not load your weekly checklist/);
  });

  // F-720-1: opening the page starts the new week, which is a save. The
  // shared demo refuses it, and the page stopped there with nothing on it.
  const demoRefuses = async (): Promise<never> => {
    throw new Error(DEMO_READ_ONLY_MESSAGE);
  };
  const week = (weekOf: string, status: HmWeeklyChecklist["status"]) => ({
    id: `list-${weekOf}`, agencyId: "agency-1", siteId: "site-1", weekOf, weekStart: weekOf, dueAt: null,
    late: false, lateFlaggedAt: null, assignedToUserId: "hm-1", assignedByUserId: null, status,
    submittedAt: null, items: buildChecklistItems(), serviceLogs: [], attestation: null, createdAt: "", updatedAt: "",
  }) as HmWeeklyChecklist;

  it("the shared demo with no checklist says why instead of a blank page", async () => {
    const api = { rolloverWeeklyChecklists: demoRefuses, listWeeklyChecklists: async () => [] };
    const text = await renderWithApi(api);
    assert.match(text, /No open checklist for this week/);
    assert.ok(text.includes(DEMO_READ_ONLY_MESSAGE), text);
    assert.match(text, /new weekly checklist does not open here/);
    assert.doesNotMatch(text, /ask your PM|Assign/, "nothing it suggests can be done in the demo");
    const errors = await renderWithApi(api, undefined, (container) => String(container.querySelectorAll(".form-error").length));
    assert.equal(errors, "0", "looking at the page is not an error");
  });

  it("the shared demo still shows the past weeks on file", async () => {
    const text = await renderWithApi({
      rolloverWeeklyChecklists: demoRefuses,
      listWeeklyChecklists: async () => [week("2026-09-06", "overdue")],
    });
    assert.match(text, /Past weeks/);
    assert.ok(text.includes(weekRangeLabel("2026-09-06")), text);
  });

  it("the shared demo shows this week's checklist when one is on file", async () => {
    const text = await renderWithApi({
      rolloverWeeklyChecklists: async () => ({ created: 0, locked: 0 }),
      refreshChecklistItem21: demoRefuses,
      listWeeklyChecklists: async () => [week(weekOfSundayIso(todayIso()), "open")],
    });
    assert.ok(text.includes(buildChecklistItems()[0].prompt), text.slice(0, 300));
    assert.doesNotMatch(text, /No open checklist for this week/);
  });
});

describe("checklistErrorMessage", () => {
  it("replaces raw database text with the fallback", () => {
    assert.equal(
      checklistErrorMessage(new Error(RLS_TEXT), "fallback"),
      "fallback",
    );
    assert.equal(
      checklistErrorMessage(
        new Error("Cannot read properties of undefined (reading 'client')"),
        "fallback",
      ),
      "fallback",
    );
    assert.equal(checklistErrorMessage("not an error", "fallback"), "fallback");
    assert.equal(checklistErrorMessage(null, "fallback"), "fallback");
  });

  it("passes deliberate app messages through untouched", () => {
    const human =
      "Only the assigned house manager can fill in this checklist.";
    assert.equal(checklistErrorMessage(new Error(human), "fallback"), human);
  });
});
