/**
 * #672 follow-up: Open Shifts reloads its list after each save without
 * holding the buttons, so a manager who answers two bids quickly has two
 * reloads running. The older one landing last must not bring back a bid
 * that was already answered.
 */
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import type { Root } from "react-dom/client";
import type { HrOpenShift, HrOpenShiftResponse } from "../../data/openShifts";

const POSTING = {
  id: "one", agencyId: "a1", siteId: "s1", kind: "permanent", audience: "site", title: "Morning", startsAt: null, endsAt: null,
  days: [1], windowStart: "08:00", windowEnd: "16:00", effectiveFrom: null, weeklyHours: 8, notes: "", slots: 1,
  filledCount: 0, pickupMode: "approval", status: "open", postedBy: "manager", postedByName: "Manager",
  createdAt: "2026-12-01T00:00:00Z",
} as HrOpenShift;

const bid = (id: string, staffName: string): HrOpenShiftResponse => ({
  id, openShiftId: "one", staffId: id, staffName, response: "requested", decision: null, trainedAtSite: true,
  wouldBeOvertime: false, weekHoursBefore: 0, respondedAt: "2026-12-01T00:00:00Z",
});

describe("open shifts reload order", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  let dom: JSDOM;
  let root: Root;
  let host: HTMLElement;
  let answers: HrOpenShiftResponse[];
  /** Each list read, in the order it was asked for, held until released. */
  let reads: { answer: () => Promise<void>; fail: () => Promise<void> }[];

  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const waitingBids = () =>
    [...host.querySelectorAll('[aria-label="Bids for Morning"] > li .hub-item-title')].map((row) =>
      row.textContent!.replace(" · Best fit", ""),
    );
  const deny = (index: number) =>
    act(async () => {
      [...host.querySelectorAll("button")].filter((row) => row.textContent!.trim() === "Deny")[index].click();
      await turn();
    });

  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "https://app.example.test/", pretendToBeVisual: true });
    const win = dom.window as unknown as Record<string, unknown>;
    const values: Record<string, unknown> = { window: win, IS_REACT_ACT_ENVIRONMENT: true };
    for (const key of ["document", "navigator", "HTMLElement", "Element", "Node", "localStorage", "MutationObserver"]) {
      values[key] = win[key];
    }
    for (const [key, value] of Object.entries(values)) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  beforeEach(async () => {
    const { OpenShiftsTab } = await import("./OpenShiftsTab");
    const { DEFAULT_OVERTIME_LINES } = await import("../../data/rules");
    const { createRoot } = await import("react-dom/client");
    answers = [bid("b1", "First bidder"), bid("b2", "Second bidder")];
    reads = [];
    const store = {
      listOpenShifts: async () => [POSTING],
      listResponses: () =>
        new Promise((resolve, reject) => {
          const rows = answers;
          reads.push({
            answer: () => act(async () => { resolve(rows); await turn(); }),
            fail: () => act(async () => { reject(new Error("The connection dropped.")); await turn(); }),
          });
        }),
      decideBid: async (id: string) => {
        answers = answers.map((row) => (row.id === id ? { ...row, decision: "denied" as const } : row));
      },
    };
    host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    root = createRoot(host);
    await act(async () => {
      root.render(
        <OpenShiftsTab
          session={{ userId: "manager", agencyId: "a1", fullName: "Manager", roleKey: "program_manager" } as never}
          store={store as never}
          sites={[{ id: "s1", name: "House" }] as never}
          canPostSite
          canPostAgency={false}
          overtimeLines={DEFAULT_OVERTIME_LINES}
        />,
      );
      await turn();
    });
    await reads[0].answer();
    assert.deepEqual(waitingBids(), ["First bidder", "Second bidder"]);
    // Neither reload has answered: the bids stay listed and pressable.
    await deny(0);
    await deny(1);
    assert.equal(reads.length, 3);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  after(() => {
    dom.window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  });

  test("an older list landing last does not bring back an answered bid", async () => {
    await reads[2].answer();
    assert.deepEqual(waitingBids(), []);
    await reads[1].answer();
    assert.deepEqual(waitingBids(), []);
  });

  test("an older list landing first is not shown as the answer", async () => {
    await reads[1].answer();
    assert.match(host.textContent!, /Loading…/);
    await reads[2].answer();
    assert.deepEqual(waitingBids(), []);
    assert.doesNotMatch(host.textContent!, /Loading…/);
  });

  test("an older reload failing late does not put an error over the current list", async () => {
    await reads[2].answer();
    await reads[1].fail();
    assert.equal(host.querySelector('[role="alert"]')?.textContent, undefined);
  });

  test("the current reload failing still says so", async () => {
    await reads[1].answer();
    await reads[2].fail();
    assert.match(host.querySelector('[role="alert"]')!.textContent!, /The connection dropped/);
  });
});
