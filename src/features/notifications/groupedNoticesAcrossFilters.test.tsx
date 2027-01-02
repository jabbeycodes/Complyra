/**
 * Simulator FAIL, Jan 2 2027 07:21-07:28 Central: picking any type in the
 * bell lost the "Unmarked medication (10 notices)" group (All 271 -> 261,
 * Medications 16 -> 6, unread 260 -> 259) until a reload.
 *
 * The filter was not the cause. The bell paints from a fast read; the swept
 * read lands later, and it hid EVERY unmarked-dose notice of a home with no
 * dose overdue today — early in the morning, every home. This mounts the real
 * panel, hook and hosted read, and lands the sweep while a type is picked.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/notifications/groupedNoticesAcrossFilters.test.tsx
 */
import { after, before, it, mock } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "../../data/hostedApi";
import type { NotificationRow } from "./notify";

const NOW = Date.parse("2027-01-02T13:21:00.000Z"); // 07:21 Central
const HOUR = 3_600_000;

function notice(id: string, hoursAgo: number, extra: Partial<NotificationRow>): NotificationRow {
  return {
    id, agency_id: "a", user_id: "u", role_key: null, type: "training.assigned", title: `Notice ${id}`, body: "",
    deep_link: "/", entity_type: "training", entity_id: id, dedupe_key: id,
    created_at: new Date(NOW - hoursAgo * HOUR).toISOString(), read_at: null, ...extra,
  } as NotificationRow;
}

/** The simulator's bell: 271 notices, 260 unread, 16 about medications. */
function simulatorBell(): NotificationRow[] {
  const read = new Date(NOW - HOUR).toISOString();
  return [
    // One a day for ten days about one home; only yesterday's is unread.
    ...Array.from({ length: 10 }, (_, i) => notice(`dose-${i}`, 20 + i * 24, {
      type: "med.unrecorded", title: "Unmarked medication", entity_type: "medication", entity_id: "home-1",
      read_at: i === 0 ? null : read,
    })),
    ...Array.from({ length: 6 }, (_, i) => notice(`stock-${i}`, 30 + i, { type: "med.low_stock", entity_type: "medication" })),
    ...Array.from({ length: 255 }, (_, i) => notice(`training-${i}`, 40 + i, { read_at: i < 2 ? read : null })),
  ];
}

let dom: JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let act: typeof import("react").act;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
  for (const [name, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
    HTMLFieldSetElement: dom.window.HTMLFieldSetElement, HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  ({ createRoot } = await import("react-dom/client"));
  ({ act } = await import("react"));
  mock.timers.enable({ apis: ["Date"], now: NOW });
});
after(() => {
  mock.timers.reset();
  dom.window.close();
});

it("picking types never loses a grouped notice or changes a count when the swept read lands", async () => {
  const { DataContext } = await import("../../data/DataProvider");
  const { useWorkspaceNotifications } = await import("./useWorkspaceNotifications");
  const { default: NotificationsPanel } = await import("./NotificationsPanel");

  let landSweep!: (clearHomes: Set<string>) => void;
  const api = new HostedApi({} as SupabaseClient);
  const session = { userId: "u", agencyId: "a", roleKey: "dsp", permissions: {}, mustChangePassword: false };
  Object.assign(api as object, {
    requireSession: async () => session,
    fetchNotificationWindow: async () => simulatorBell(),
    sweepOperatingReminders: () => new Promise<Set<string>>((resolve) => { landSweep = resolve; }),
  });

  function Bell() {
    const bell = useWorkspaceNotifications();
    return <>
      <output>{bell.unread}</output>
      <NotificationsPanel {...bell} onMarkRead={() => {}} onMarkAllRead={() => {}} onNavigate={() => {}} />
    </>;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const value = { api, session, workspace: {} } as unknown as import("../../data/DataProvider").DataContextValue;
  await act(async () => root.render(<DataContext.Provider value={value}><Bell /></DataContext.Provider>));

  try {
    const select = () => host.querySelector("select")!;
    const pick = (type: string) => act(async () => {
      select().value = type;
      select().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    const seen = () => ({
      types: [...select().options].map((option) => option.textContent),
      unread: host.querySelector("output")!.textContent,
    });
    const group = () => host.querySelector('[aria-label*="Unmarked medication (10 notices"]');

    const onOpen = seen();
    assert.ok(onOpen.types.includes("All types (271)"));
    assert.ok(onOpen.types.includes("Medications (16)"), onOpen.types.join());
    assert.equal(onOpen.unread, "260");
    assert.ok(group(), "the group is listed on open");

    const other = [...select().options].find((option) => /\(255\)/.test(option.textContent!))!.value;
    await pick(other);
    assert.equal(group(), null, "an unrelated type leaves it out of view");
    assert.deepEqual(seen(), onOpen, "picking a type alone changes no count");
    // The sweep answers while that type is picked: nothing is overdue yet today.
    await act(async () => landSweep(new Set(["home-1"])));
    assert.deepEqual(seen(), onOpen, "counts hold while filtered");
    await pick("all");
    assert.deepEqual(seen(), onOpen, "counts hold back on All");
    assert.ok(group(), "the group is still listed on All");
    await pick([...select().options].find((option) => /^Medications/.test(option.textContent!))!.value);
    assert.ok(group(), "and under its own type");
  } finally {
    // Answer the sweep and stop the polling even when a check above fails.
    await act(async () => {
      landSweep(new Set());
      root.unmount();
    });
  }
});
