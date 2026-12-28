/**
 * D69 (Josh, 2026-12-18: "No need for behavior logs or pain logs." /
 * "Pull it out.") — the behavior log is gone from the Individual chart.
 *
 * Renders the real BehaviorSection and HealthTrackSection over a stubbed
 * data layer (jsdom, same harness shape as TabsMigration.test.tsx):
 *   - no behavior-log entry point renders (entry form, history list,
 *     "Last 30 days" line, Print log, corrections), for a recorder AND a
 *     plan owner;
 *   - the Behavior supports card still shows the plan, and a plan owner
 *     can still edit and save it;
 *   - the chart's Health section is intact alongside it;
 *   - the Roles & access editor no longer offers the retired
 *     "Record behavior data" toggle.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";
import type { SessionUser } from "../../data/types";
import type { BehaviorPlan, BehaviorPlanDraft } from "../../data/behavior";
import { PERMISSION_GROUPS, searchPermissionGroups } from "../roles/permissionGroups";

const PLAN: BehaviorPlan = {
  id: "plan-1",
  agencyId: "a1",
  individualId: "i1",
  targetBehaviors: "Verbal outbursts\nLeaving the area",
  interventions: "Offer a break and a quiet space.",
  crisisSteps: "Step back, give space, call the house manager.",
  active: true,
  createdByUserId: "u-hm",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

function sessionFor(roleKey: string, permissions: Record<string, boolean>): SessionUser {
  return {
    userId: `u-${roleKey}`,
    agencyId: "a1",
    roleKey,
    name: "Test Staff",
    permissions: { "individuals.view": true, ...permissions },
  } as unknown as SessionUser;
}

const LOG_TEXT = [
  /Behavior log/i,
  /Last 30 days/i,
  /Print log/i,
  /Record behavior/i,
  /Record a correction/i,
  /No behaviors recorded/i,
  /Antecedent/i,
  /Intensity/i,
];

describe("D69: behavior log removed from the chart", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let BehaviorSection: typeof import("./BehaviorSection").default;
  let HealthTrackSection: typeof import("../healthTrack/HealthTrackSection").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLCanvasElement",
      "Element",
      "Node",
      "ShadowRoot",
      "DocumentFragment",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
      "getComputedStyle",
    ]) {
      const value = (dom.window as unknown as Record<string, unknown>)[name];
      setGlobal(name, typeof value === "function" && name === "getComputedStyle" ? value.bind(dom.window) : value);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    BehaviorSection = (await import("./BehaviorSection")).default;
    HealthTrackSection = (await import("../healthTrack/HealthTrackSection")).default;
  });

  after(() => dom.window.close());

  function stubApi(plan: BehaviorPlan | null, saved: BehaviorPlanDraft[] = [], called: string[] = []) {
    let current = plan;
    const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
      getBehaviorPlan: async () => current,
      saveBehaviorPlan: async (_id, draft) => {
        saved.push(draft as BehaviorPlanDraft);
        current = { ...PLAN, ...(draft as BehaviorPlanDraft) };
        return current;
      },
      listHealthTrackEntries: async () => [],
    };
    return new Proxy(known, {
      get: (target, prop: string) => {
        if (target[prop]) return target[prop];
        called.push(prop);
        return async () => [];
      },
    }) as unknown as import("../../data/localApi").ComplyraApi;
  }

  async function mount(session: SessionUser, api: ReturnType<typeof stubApi>) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        <DataContext.Provider
          value={
            {
              api,
              session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never
          }
        >
          <HealthTrackSection individualId="i1" individualName="Test Person" />
          <BehaviorSection individualId="i1" />
        </DataContext.Provider>,
      );
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return { container, root };
  }

  it("a DSP (old log recorder) sees the plan read-only and no log entry point", async () => {
    const called: string[] = [];
    const { container, root } = await mount(
      sessionFor("dsp", { "behavior.record": true, "health.record": true }),
      stubApi(PLAN, [], called),
    );
    const card = container.querySelector(".behavior-widget")!;
    assert.ok(card, "Behavior supports card renders");
    assert.equal(card.querySelector("h2")?.textContent, "Behavior supports");
    const text = card.textContent ?? "";
    assert.match(text, /Verbal outbursts/);
    assert.match(text, /Offer a break and a quiet space\./);
    assert.match(text, /Step back, give space/);
    for (const pattern of LOG_TEXT) assert.doesNotMatch(text, pattern);
    assert.equal(card.querySelector(".behavior-entry-form"), null);
    assert.equal(card.querySelector(".record-list"), null);
    assert.equal(card.querySelectorAll("form").length, 0);
    assert.equal(
      Array.from(card.querySelectorAll("button")).some((b) => /Edit plan/.test(b.textContent ?? "")),
      false,
      "a DSP cannot edit the plan",
    );
    assert.ok(
      !called.some((m) => /BehaviorEntr/.test(m)),
      `no behavior-log API call is made (saw: ${called.join(", ")})`,
    );
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("a plan owner can still edit and save the plan; still no log", async () => {
    const saved: BehaviorPlanDraft[] = [];
    const { container, root } = await mount(
      sessionFor("house_manager", { "behavior.record": true, "behavior.plan": true, "health.record": true }),
      stubApi(PLAN, saved),
    );
    const card = container.querySelector(".behavior-widget")!;
    for (const pattern of LOG_TEXT) assert.doesNotMatch(card.textContent ?? "", pattern);
    const edit = Array.from(card.querySelectorAll("button")).find((b) => b.textContent === "Edit plan")!;
    assert.ok(edit, "Edit plan offered to a plan owner");
    await React.act(async () => edit.click());
    const form = card.querySelector("form.behavior-plan-form") as HTMLFormElement;
    assert.ok(form, "plan form opens");
    assert.equal(card.querySelectorAll("form").length, 1, "the plan form is the only form");
    await React.act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].targetBehaviors, PLAN.targetBehaviors);
    assert.equal(card.querySelector("form"), null, "back to the plan view after save");
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("with no plan yet, an owner gets the Add plan form and nothing else", async () => {
    const { container, root } = await mount(
      sessionFor("nurse", { "behavior.record": true, "behavior.plan": true }),
      stubApi(null),
    );
    const card = container.querySelector(".behavior-widget")!;
    assert.match(card.textContent ?? "", /Add behavior plan/);
    assert.equal(card.querySelectorAll("form").length, 1);
    for (const pattern of LOG_TEXT) assert.doesNotMatch(card.textContent ?? "", pattern);
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("the chart's Health section renders intact beside Behavior supports", async () => {
    const { container, root } = await mount(
      sessionFor("house_manager", { "health.record": true, "behavior.plan": true }),
      stubApi(PLAN),
    );
    const health = container.querySelector(".health-track-widget");
    assert.ok(health, "Health section renders");
    assert.equal(health!.querySelectorAll('[role="tab"]').length, 12, "all 12 health trackers present");
    assert.ok(container.querySelector("#health-track-panel"), "tracker panel present");
    await React.act(async () => root.unmount());
    container.remove();
  });

  it("the chart mounts both sections and no behavior-log copy remains in the chart source", () => {
    const chart = readFileSync(new URL("../IndividualChart.tsx", import.meta.url), "utf8");
    assert.match(chart, /<HealthTrackSection individualId=\{individualId\}/);
    assert.match(chart, /<BehaviorSection individualId=\{individualId\} \/>/);
    const section = readFileSync(new URL("./BehaviorSection.tsx", import.meta.url), "utf8");
    for (const needle of ["listBehaviorEntries", "addBehaviorEntry", "printLog", "Print log", "Last 30 days:"]) {
      assert.ok(!section.includes(needle), `${needle} is gone from BehaviorSection`);
    }
  });

  it("the Roles & access editor no longer offers the retired behavior-log permission", () => {
    assert.ok(!PERMISSION_GROUPS.some((g) => g.keys.includes("behavior.record")));
    assert.deepEqual(searchPermissionGroups("record behavior data"), []);
    const clinical = PERMISSION_GROUPS.find((g) => g.title === "Clinical and health")!;
    assert.ok(clinical.keys.includes("behavior.plan"), "the plan permission stays editable");
  });
});
