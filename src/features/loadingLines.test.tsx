/**
 * T745: a read that fails or never answers must end its "Loading…" line and
 * offer the next step, not leave the line on screen beside (or instead of)
 * the error. Test people are generic.
 */
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { apiWith, click, installDom, renderWithData } from "./dashboards/dashboardTestHarness";
import type { WorkspaceView } from "../data/localApi";
import type { SessionUser } from "../data/types";

let dom: JSDOM;
before(() => { dom = installDom(); });
after(() => dom.window.close());

const session = {
  userId: "u1", agencyId: "a1", fullName: "Test Manager", roleKey: "administrator", agencyStatus: "active",
} as unknown as SessionUser;
const workspace = {
  staff: [], sites: [], individuals: [], planStacks: [], plans: [], requirements: [], assignmentSiteIds: [],
  branding: { logoUrl: null },
} as unknown as WorkspaceView;
const button = (root: Element, name: string) =>
  [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === name);

test("menu records: a failed week says so once, and Try again loads it", async () => {
  const { default: MenuSection } = await import("./MenuSection");
  let fail = true;
  const api = apiWith({
    getMenuEntries: async () => {
      if (fail) throw new Error("The menu could not be read.");
      return [];
    },
    getMenuEntryHistory: async () => ({ versions: [], voided: [] }),
  });
  const view = await renderWithData(
    <MenuSection individualId="p1" individualName="Test Person" siteName="Test House" />,
    { api, session, workspace },
  );
  assert.match(view.container.textContent ?? "", /The menu could not be read\./);
  assert.doesNotMatch(view.container.textContent ?? "", /Loading menu records/);
  fail = false;
  await click(button(view.container, "Try again"));
  assert.doesNotMatch(view.container.textContent ?? "", /could not be read|Loading menu records/);
  assert.ok(view.container.querySelector(".menu-grid"), "the week shows after the retry");
  await view.cleanup();
});

test("binder: a failed read ends the loading line, and Try again reads it again", async () => {
  const { BinderTab } = await import("./newHireBinder/BinderPanel");
  let reads = 0;
  const store = apiWith({
    getBinder: async () => {
      reads += 1;
      throw new Error("The binder could not be read.");
    },
  });
  const view = await renderWithData(
    <BinderTab
      session={session}
      store={store as never}
      staffList={[{ userId: "u1", fullName: "Test Manager", roleKey: "administrator", siteId: null }] as never}
      onJumpToTab={() => {}}
    />,
    { api: apiWith({}), session, workspace },
  );
  assert.match(view.container.textContent ?? "", /The binder could not be read\./);
  assert.doesNotMatch(view.container.textContent ?? "", /Loading binder/);
  const before = reads;
  await click(button(view.container, "Try again"));
  assert.equal(reads, before + 1);
  await view.cleanup();
});

test("team readiness: a read that never answers is reported as failed, not loading forever", async () => {
  const React = await import("react");
  const { useTeamComplianceBySiteState } = await import("./overview/teamCompliance");
  const { READINESS_LIMIT_MS, resetReadinessCache } = await import("./readiness/useStaffReadiness");
  resetReadinessCache();
  const staff = [{ userId: "s1", roleKey: "dsp", siteId: "h1" }];
  const sites = [{ id: "h1", name: "Test House" }];
  let state: { loaded: boolean; failed: boolean } | null = null;
  function Probe() {
    state = useTeamComplianceBySiteState(session, staff, sites);
    return null;
  }
  const never = () => new Promise<never>(() => {});
  const realSetTimeout = globalThis.setTimeout;
  const limits: (() => void)[] = [];
  const patched = mock.method(globalThis, "setTimeout", ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === READINESS_LIMIT_MS) {
      limits.push(fn);
      return realSetTimeout(() => {}, 0);
    }
    return realSetTimeout(fn, ms, ...rest);
  }) as never);
  const view = await renderWithData(<Probe />, { api: apiWith({}), session, workspace }, {
    listReadinessRequirements: never, getComplianceEvidence: never, getBinder: never,
  });
  assert.deepEqual([state!.loaded, state!.failed], [false, false]);
  assert.equal(limits.length, 1, "the read has a time limit");
  await React.act(async () => limits[0]());
  await view.settle(2);
  assert.deepEqual([state!.loaded, state!.failed], [true, true]);
  patched.mock.restore();
  await view.cleanup();
  resetReadinessCache();
});
