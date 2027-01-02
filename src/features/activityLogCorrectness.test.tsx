/**
 * ACTIVITY-LOG CORRECTNESS bundle — rendered.
 *
 * T148 / F-ISP-3: the Activity page showed only the workspace snapshot taken
 *   at sign-in, so entries written afterwards (ISP editors, grants, ...) did
 *   not appear until a reload. The page now reads its own latest entries on
 *   open and refreshes in place when the tab / window comes back into view;
 *   an active search re-runs on the same trigger.
 * T149 / F-ISP-4: Manage access → PCSP pipeline permissions says "Every
 *   change is logged" but showed no history. It now lists this person's
 *   grant / revoke entries, read from the Activity log (real local API).
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/activityLogCorrectness.test.tsx
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { ActivityLog } from "./ActivityLog";
import PipelineGrantsControl from "./roles/PipelineGrantsControl";
import { DataContext } from "../data/DataProvider";
import { LocalApi, MemoryStore } from "../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../data/seed";
import * as appTypes from "../data/types";
import type { Activity } from "../domain";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
const setNames: string[] = [];

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const setGlobal = (name: string, value: unknown) => {
    setNames.push(name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement", "Element", "Node", "HTMLInputElement", "HTMLButtonElement", "Event", "MouseEvent",
    "FocusEvent", "InputEvent", "MutationObserver",
  ]) {
    setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
  }
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
}

function removeDom() {
  for (const name of setNames) delete (globalThis as Record<string, unknown>)[name];
}

async function mount(node: React.ReactNode) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => {
    root.render(node);
    await settle();
  });
  await React.act(async () => {
    await settle();
  });
  return {
    container,
    async unmount() {
      await React.act(async () => {
        root.unmount();
        await settle();
      });
      container.remove();
    },
  };
}

async function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    (globalThis as unknown as { HTMLInputElement: { prototype: object } }).HTMLInputElement.prototype,
    "value",
  )?.set;
  await React.act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event("input", { bubbles: true }));
    await settle();
  });
}

function entry(id: string, text: string, detail: string, minutesAgo: number): Activity {
  return { id, text, detail, time: new Date(Date.now() - minutesAgo * 60_000).toISOString(), kind: "document" };
}

describe("T148 — the Activity log refreshes in place", () => {
  before(installDom);
  after(removeDom);

  it("shows entries written after the workspace snapshot, on open and when the window comes back into view", async () => {
    const snapshot = [entry("old", "isp configuration_opened", "Hours-old entry.", 300)];
    let server = [entry("new-1", "isp program_task_added", "Added after sign-in.", 2), ...snapshot];
    let loads = 0;
    const load = async () => {
      loads++;
      return server;
    };
    const view = await mount(<ActivityLog activity={snapshot} load={load} />);
    try {
      assert.ok(loads >= 1, "the page reads its own latest entries on open");
      assert.ok(view.container.textContent?.includes("Added after sign-in."),
        "an entry written after the snapshot shows without a reload");

      // A save elsewhere while this tab was in the background.
      server = [entry("new-2", "access permission_granted", "Granted while away.", 0), ...server];
      assert.ok(!view.container.textContent?.includes("Granted while away."));
      await React.act(async () => {
        document.dispatchEvent(new window.Event("visibilitychange"));
        await settle();
      });
      assert.ok(view.container.textContent?.includes("Granted while away."),
        "returning to the tab refreshes the latest entries in place");
    } finally {
      await view.unmount();
    }
  });

  it("re-runs an active search when the window regains focus", async () => {
    let server = [entry("a", "isp configuration_edited", "First save.", 5)];
    const asked: string[] = [];
    const search = async (text: string) => {
      asked.push(text);
      return server;
    };
    const view = await mount(<ActivityLog activity={[]} search={search} load={async () => server} />);
    try {
      const input = view.container.querySelector('input[type="search"]') as HTMLInputElement;
      await typeInto(input, "isp configuration");
      await React.act(async () => {
        await settle(400);
      });
      assert.equal(asked.length, 1);
      assert.ok(view.container.textContent?.includes("1 matching entry"));

      server = [entry("b", "isp configuration_edited", "Second save.", 0), ...server];
      await React.act(async () => {
        window.dispatchEvent(new window.Event("focus"));
        await settle(400);
      });
      assert.equal(asked.length, 2, "the search ran again on return");
      assert.ok(view.container.textContent?.includes("Second save."));
      assert.ok(view.container.textContent?.includes("2 matching entries"));
    } finally {
      await view.unmount();
    }
  });
});

describe("T149 — Manage access shows the permission-change history", () => {
  before(installDom);
  after(removeDom);

  it("a grant and a revoke made in the dialog appear in its history, read from the Activity log", async () => {
    const s = new MemoryStore(structuredClone(createEvergreenSeed()));
    const api = new LocalApi(s);
    const agencyId = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!.agencyId;
    const admin = s.db.memberships.find((m) => m.agencyId === agencyId && (m.roleKey ?? m.role) === "administrator")!;
    const staff = s.db.memberships.find((m) => m.agencyId === agencyId && (m.roleKey ?? m.role) === "dsp")!;
    const staffName = s.db.profiles.find((p) => p.id === staff.userId)!.fullName;
    await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: s.db.profiles.find((p) => p.id === admin.userId)!.username,
      password: PASSWORD,
    });
    const session = (await api.getSession())!;
    const notes: string[] = [];

    const view = await mount(
      <DataContext.Provider value={{ api, session } as never}>
        <PipelineGrantsControl userId={staff.userId} name={staffName} roleKey="dsp" onChanged={(m) => notes.push(m)} />
      </DataContext.Provider>,
    );
    try {
      const text = () => view.container.textContent ?? "";
      assert.ok(text().includes("Change history"), "the dialog has a change history");
      assert.ok(text().includes(`No permission changes for ${staffName} yet.`));

      const box = () =>
        view.container.querySelector('input[aria-describedby="grant-help-documents.review"]') as HTMLInputElement;
      await React.act(async () => {
        box().click();
        await settle(100);
      });
      assert.equal(notes.length, 1, "the grant saved");
      assert.match(text(), new RegExp(`granted ${staffName} the permission`), "the grant is in the history");

      await React.act(async () => {
        box().click();
        await settle(100);
      });
      const items = [...view.container.querySelectorAll(".pipeline-grant-history li")].map((li) => li.textContent ?? "");
      assert.equal(items.length, 2);
      assert.match(items[0], /revoked the permission .* from /, "newest first: the revoke");
      assert.match(items[1], /granted .* the permission/);

      // Same source: the Activity log holds exactly these entries.
      const latest = await api.listActivity(session);
      for (const item of items) assert.ok(latest.some((a) => item.startsWith(a.detail)));
    } finally {
      await view.unmount();
    }
  });
});
