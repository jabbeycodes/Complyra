/**
 * T812: Timecards and My Timecard never show an answer they do not have.
 *
 * - "No pay periods yet" waits for the pay periods to be read, and a failed
 *   read says so with a way to try again.
 * - A card belongs to one person and one pay period. When the next person's
 *   card cannot be read, the last person's hours do not stay under their name.
 *
 * Test people are generic.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import React from "react";
import { installDom, settle } from "../dashboards/dashboardTestHarness";
import { EmployeeHubShell, type HubStaffEntry } from "./EmployeeHubPage";
import { installSharedHrBucket, workedAndSubmitted } from "../../testSupport/sharedHrBucket";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";

const REVIEWER = "user-reviewer-load";
const ALPHA = "user-alpha-load";
const BRAVO = "user-bravo-load";
const staffList: HubStaffEntry[] = [
  { userId: REVIEWER, fullName: "Reviewer One", email: "r@example.invalid", roleKey: "hr", siteId: null },
  { userId: ALPHA, fullName: "Person Alpha", email: "a@example.invalid", roleKey: "dsp", siteId: "site-1" },
  { userId: BRAVO, fullName: "Person Bravo", email: "b@example.invalid", roleKey: "dsp", siteId: "site-1" },
];
const session = {
  userId: REVIEWER, email: "r@example.invalid", username: "reviewer", fullName: "Reviewer One", jobTitle: "HR",
  role: "hr", roleKey: "hr", agencyId: "agency-timecard-load", agencyName: "Test Agency", agencyCode: "TEST01",
  siteId: null, mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active",
  permissions: { "hub.access": true, "hub.view_team": true, "hub.review_timecards": true, "hub.approve_payroll": true },
} as unknown as SessionUser;

/** The real local store with some reads replaced. */
const withReads = (store: HrStore, reads: Partial<HrStore>): HrStore =>
  new Proxy(store, {
    get(target, prop) {
      if (prop in reads) return reads[prop as keyof HrStore];
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

describe("T812: timecards while they load", () => {
  let dom: JSDOM;
  let shared: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    dom = installDom();
    const define = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define("AbortController", dom.window.AbortController);
    define("AbortSignal", dom.window.AbortSignal);
    define("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const element = dom.window.HTMLElement.prototype as unknown as Record<string, unknown>;
    element.showPopover = () => {};
    element.hidePopover = () => {};
    element.checkVisibility = () => true;
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    shared = installSharedHrBucket(session.agencyId, [REVIEWER, ALPHA, BRAVO]);
  });
  after(() => {
    shared.uninstall();
    dom.window.close();
  });

  async function open(store: HrStore, tab: string, label: string) {
    const { createRoot } = await import("react-dom/client");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(<EmployeeHubShell session={session} store={store} staffList={staffList} sites={[]} initialTab={tab} />);
    });
    await settle();
    const card = () => container.querySelector(`[aria-label="${label}"]`) as HTMLElement;
    const press = async (el: Element | undefined) => {
      assert.ok(el, "control to press");
      await React.act(async () => (el as HTMLElement).click());
      await settle();
    };
    return {
      card,
      text: () => card().textContent ?? "",
      tryAgain: () => press([...card().querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again")),
      async pick(name: string) {
        await press([...card().querySelectorAll('[data-slot="select-trigger"]')]
          .find((el) => el.closest("label")?.textContent?.includes("Staff")));
        await press([...container.querySelectorAll('[data-slot="select-item"]')].find((el) => el.textContent === name));
      },
      async close() {
        await React.act(async () => root.unmount());
        container.remove();
      },
    };
  }

  for (const [tab, label] of [["timecards", "Timecard review"], ["timecard", "My timecard"]] as const) {
    it(`${label}: says it is loading, not "No pay periods yet", until the periods are read`, async () => {
      const store = withReads(shared.as(REVIEWER), {
        listPayPeriods: () => new Promise(() => {}),
      });
      const view = await open(store, tab, label);
      assert.doesNotMatch(view.text(), /No pay periods yet/);
      assert.match(view.text(), /Loading/);
      await view.close();
    });

    it(`${label}: a failed read of the periods says so, and Try again reads them`, async () => {
      let fail = true;
      const store = withReads(shared.as(REVIEWER), {
        listPayPeriods: async () => {
          if (fail) throw new Error("offline");
          return [];
        },
      });
      const view = await open(store, tab, label);
      assert.doesNotMatch(view.text(), /No pay periods yet|Loading/);
      assert.match(view.text(), /Pay periods could not be loaded/);
      fail = false;
      await view.tryAgain();
      assert.match(view.text(), /No pay periods yet/, "a real empty answer still says so");
      await view.close();
    });
  }

  it("the last person's hours never stay under the next person's name", async () => {
    const period = await shared.as(REVIEWER).createPayPeriod("2026-12-04", "2026-12-17");
    for (const staffId of [ALPHA, BRAVO]) {
      await workedAndSubmitted(shared.as, { reviewerId: REVIEWER, staffId, periodId: period.id, day: "2026-12-08" });
    }
    const real = shared.as(REVIEWER);
    let bravo: "waits" | "fails" | "answers" = "waits";
    const store = withReads(real, {
      listPunches: ((staffId: string, ...range: [string, string]) => {
        if (staffId === BRAVO && bravo === "waits") return new Promise(() => {});
        if (staffId === BRAVO && bravo === "fails") return Promise.reject(new Error("The timecard could not be read."));
        return real.listPunches(staffId, ...range);
      }) as HrStore["listPunches"],
    });
    const view = await open(store, "timecards", "Timecard review");
    const approve = () => [...view.card().querySelectorAll("button")].some((b) => b.textContent?.includes("Approve timecard"));
    await view.pick("Person Alpha");
    assert.match(view.text(), /Person Alpha · \S+.* total/);
    assert.equal(approve(), true);

    await view.pick("Person Bravo");
    assert.match(view.text(), /Loading timecard…/);
    assert.doesNotMatch(view.text(), / total ·/);

    await view.pick("Person Alpha");
    bravo = "fails";
    await view.pick("Person Bravo");
    assert.match(view.text(), /The timecard could not be read\./);
    assert.doesNotMatch(view.text(), / total ·|Loading/, "no figures and no loading line beside the error");
    assert.equal(approve(), false, "nothing to approve on a card that was not read");

    bravo = "answers";
    await view.tryAgain();
    assert.match(view.text(), /Person Bravo · \S+.* total/);
    assert.doesNotMatch(view.text(), /could not be read/);
    await view.close();
  });
});
