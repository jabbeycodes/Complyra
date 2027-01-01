/**
 * T562/T577 — the one notifications source loads fast and never restarts
 * itself.
 *
 * Retest (Dec 20): the phone badge was missing after a reload, appeared only
 * after opening and closing the list, and a second open sat on "Loading" for
 * 20+ seconds. Cause: every open called refresh(), which bumped a generation
 * counter and threw away the read already in flight — and that read ran the
 * full reminder/consent sweeps first, so on a busy agency it never finished.
 *
 * Pinned here:
 *   - the first read is the fast one ({ sweep: false }); the badge shows from
 *     it, and the swept read follows;
 *   - opening while a read is in flight joins it instead of restarting it;
 *   - a mark-read stays applied even when an older read lands afterwards;
 *   - LocalApi's fast read and mark-read never run the sweeps.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/notifications/useWorkspaceNotifications.test.tsx
 */
import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import type { NotificationRow } from "./notify";
import { applyLocalReads } from "./useWorkspaceNotifications";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed } from "../../data/seed";

function row(id: string, readAt: string | null = null): NotificationRow {
  return {
    id,
    agency_id: "a",
    user_id: "u",
    role_key: null,
    type: "training.assigned",
    title: `Notice ${id}`,
    body: "",
    deep_link: "/",
    entity_type: null,
    entity_id: null,
    dedupe_key: id,
    created_at: "2026-12-20T12:00:00.000Z",
    read_at: readAt,
  } as unknown as NotificationRow;
}

describe("applyLocalReads", () => {
  it("keeps this session's reads on a list fetched before they landed", () => {
    const reads = new Map([["b", "2026-12-21T09:00:00.000Z"]]);
    const out = applyLocalReads([row("a"), row("b")], reads);
    assert.equal(out[0].read_at, null);
    assert.equal(out[1].read_at, "2026-12-21T09:00:00.000Z");
  });
  it("never overwrites a server read time", () => {
    const reads = new Map([["a", "2026-12-21T09:00:00.000Z"]]);
    const out = applyLocalReads([row("a", "2026-12-20T08:00:00.000Z")], reads);
    assert.equal(out[0].read_at, "2026-12-20T08:00:00.000Z");
  });
});

describe("useWorkspaceNotifications (jsdom)", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      // A real origin, so sessionStorage (the T622 remembered count) works.
      url: "http://localhost/",
    });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    ({ createRoot } = await import("react-dom/client"));
    ({ act } = await import("react"));
  });
  after(() => dom.window.close());

  type Call = {
    sweep: boolean;
    resolve: (rows: NotificationRow[]) => void;
    reject: (err: Error) => void;
  };

  async function mount({ failMarks = false }: { failMarks?: boolean } = {}) {
    const { DataContext } = await import("../../data/DataProvider");
    const { useWorkspaceNotifications } = await import("./useWorkspaceNotifications");
    const calls: Call[] = [];
    const marks: string[][] = [];
    /** With failMarks, each save stays open until the test fails it here. */
    const openMarks: ((err: Error) => void)[] = [];
    const api = {
      listNotifications: (options?: { sweep?: boolean }) =>
        new Promise<NotificationRow[]>((resolve, reject) => {
          calls.push({ sweep: options?.sweep !== false, resolve, reject });
        }),
      markNotificationsRead: async (ids: string[]) => {
        marks.push(ids);
        if (!failMarks) return;
        await new Promise<void>((_resolve, reject) => openMarks.push(reject));
      },
    };
    const valueFor = (agencyId: string) =>
      ({
        api,
        session: { userId: "u", agencyId, mustChangePassword: false },
        workspace: {},
      }) as unknown as import("../../data/DataProvider").DataContextValue;
    const state: { current: ReturnType<typeof useWorkspaceNotifications> | null } = { current: null };
    function Probe() {
      state.current = useWorkspaceNotifications();
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const show = (agencyId: string) =>
      act(async () => {
        root.render(
          <DataContext.Provider value={valueFor(agencyId)}>
            <Probe />
          </DataContext.Provider>,
        );
      });
    await show("a");
    // Answers whatever is still open, so no read's time limit outlives the test.
    const unmount = () =>
      act(async () => {
        root.unmount();
        for (const call of calls) call.resolve([]);
      });
    return { calls, marks, openMarks, state, show, unmount };
  }

  it("reads fast first (badge on load), then runs the swept read", async () => {
    const { calls, state, unmount } = await mount();
    assert.equal(calls.length, 1, "one read on load");
    assert.equal(calls[0].sweep, false, "the first read skips the sweeps");
    await act(async () => calls[0].resolve([row("a"), row("b")]));
    assert.equal(state.current!.unread, 2, "badge shows from the fast read");
    assert.equal(calls.length, 2, "the swept read follows");
    assert.equal(calls[1].sweep, true);
    await act(async () => calls[1].resolve([row("a"), row("b"), row("c")]));
    assert.equal(state.current!.unread, 3);
    await unmount();
  });

  it("T622 / PR #523: shows the remembered count while loading; a failed first read drops it", async () => {
    // Same agency + person ("a"/"u") as the mounted session; another
    // agency's count for the same person is never read.
    window.localStorage.setItem("complyrer.bellUnread:other-agency:u", "9");
    window.localStorage.setItem("complyrer.bellUnread:a:u", "4");
    const first = await mount();
    assert.equal(first.state.current!.unread, 4, "loading: this agency's remembered count");
    await act(async () => first.calls[0].reject(new Error("offline")));
    assert.equal(first.state.current!.unread, 0, "a failed first read never keeps a stale count");
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:a:u"), null, "and forgets it");
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:other-agency:u"), "9");
    await first.unmount();
    window.localStorage.clear();
  });

  it("PR #523: changing agency under a mounted bell never files one agency's count under the other", async () => {
    window.localStorage.clear();
    const { calls, state, show, unmount } = await mount();
    await act(async () => calls[0].resolve([row("a"), row("b")]));
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:a:u"), "2");
    await show("b");
    assert.equal(state.current!.unread, 0, "agency b starts with nothing remembered");
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:b:u"), null);
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:a:u"), "2");
    await unmount();
    window.localStorage.clear();
  });

  it("opening while a read is in flight joins it instead of restarting it", async () => {
    const { calls, state, unmount } = await mount();
    // Open the list twice before the first read answers.
    await act(async () => void state.current!.refresh());
    await act(async () => void state.current!.refresh());
    assert.equal(calls.length, 1, "no second request, no discarded first one");
    await act(async () => calls[0].resolve([row("a")]));
    assert.equal(state.current!.loading, false, "loading ends when the one read lands");
    assert.equal(state.current!.notifications.length, 1);
    await unmount();
  });

  it("a mark-read stays applied when an older read lands afterwards", async () => {
    const { calls, marks, state, unmount } = await mount();
    await act(async () => calls[0].resolve([row("a"), row("b")]));
    // The swept read (calls[1]) is in flight with the old unread state.
    await act(async () => void state.current!.markRead("a"));
    assert.deepEqual(marks, [["a"]]);
    assert.equal(state.current!.unread, 1, "badge drops at once");
    await act(async () => calls[1].resolve([row("a"), row("b")]));
    assert.equal(state.current!.unread, 1, "the stale read does not bring it back");
    await unmount();
  });

  /** Runs `body` with the reads' own time limits held, to be fired by hand. */
  async function withHeldLimits(ms: number, body: (fire: () => Promise<void>) => Promise<void>) {
    const real = globalThis.setTimeout;
    const limits: (() => void)[] = [];
    const patched = mock.method(globalThis, "setTimeout", ((fn: () => void, wait?: number, ...rest: unknown[]) => {
      if (wait !== ms) return real(fn, wait, ...rest);
      limits.push(fn);
      return real(() => {}, 0);
    }) as never);
    try {
      await body(async () => {
        assert.ok(limits.length > 0, "the read has a time limit");
        await act(async () => limits.splice(0).forEach((fn) => fn()));
      });
    } finally {
      patched.mock.restore();
    }
  }

  it("T818: nothing remembered and no answer yet is 'loading', never a known zero", async () => {
    window.localStorage.clear();
    const { calls, state, unmount } = await mount();
    assert.equal(state.current!.unreadState, "loading");
    await act(async () => calls[0].resolve(Array.from({ length: 254 }, (_, i) => row(`n${i}`))));
    assert.equal(state.current!.unreadState, "ready");
    assert.equal(state.current!.unread, 254);
    assert.equal(state.current!.notifications.filter((n) => !n.read_at).length, 254, "badge and list agree");
    await unmount();
  });

  it("T818: a remembered zero is not proof of zero while the first read runs", async () => {
    window.localStorage.setItem("complyrer.bellUnread:a:u", "0");
    const { calls, state, unmount } = await mount();
    assert.equal(state.current!.unreadState, "loading");
    await act(async () => calls[0].resolve([]));
    assert.equal(state.current!.unreadState, "ready", "an empty answer is a real zero");
    assert.equal(state.current!.unread, 0);
    await unmount();
    window.localStorage.clear();
  });

  it("T818: a failed first read says so, and the next good read clears it", async () => {
    window.localStorage.clear();
    const { calls, state, unmount } = await mount();
    await act(async () => calls[0].reject(new Error("offline")));
    assert.equal(state.current!.unreadState, "failed");
    await act(async () => calls[1].resolve([row("a")]));
    assert.equal(state.current!.unreadState, "ready");
    assert.equal(state.current!.unread, 1);
    await unmount();
  });

  it("T818: a first read that never answers ends as failed, and opening the bell reads again", async () => {
    window.localStorage.clear();
    const { NOTIFICATION_READ_LIMIT_MS } = await import("./useWorkspaceNotifications");
    await withHeldLimits(NOTIFICATION_READ_LIMIT_MS, async (fire) => {
      const { calls, state, unmount } = await mount();
      await fire();
      assert.equal(state.current!.unreadState, "failed");
      assert.equal(state.current!.loading, false, "the list stops saying Loading");
      assert.ok(state.current!.error);
      const before = calls.length;
      await act(async () => void state.current!.refresh());
      assert.equal(calls.length, before + 1, "a new read, not the stuck one");
      assert.equal(calls[before].sweep, false);
      await act(async () => calls[before].resolve([row("a"), row("b")]));
      assert.equal(state.current!.unread, 2);
      await unmount();
    });
  });

  it("T818: a mark-read that fails puts the count back even when the re-read fails too", async () => {
    window.localStorage.clear();
    const { calls, openMarks, state, unmount } = await mount({ failMarks: true });
    await act(async () => calls[0].resolve([row("a"), row("b"), row("c", "2026-12-20T13:00:00.000Z")]));
    await act(async () => void state.current!.markAllAsRead());
    assert.equal(state.current!.unread, 0, "optimistic");
    const before = calls.length;
    assert.equal(openMarks.length, 1, "one save, still unanswered");
    await act(async () => openMarks[0](new Error("offline")));
    assert.equal(calls.length, before + 1, "the failed save reads the list again");
    await act(async () => calls[before].reject(new Error("offline")));
    assert.equal(state.current!.unread, 2, "nothing was saved, so nothing is read");
    assert.equal(window.localStorage.getItem("complyrer.bellUnread:a:u"), "2");
    await unmount();
    window.localStorage.clear();
  });
});

describe("LocalApi fast notifications read", () => {
  function fixture() {
    const db = createEvergreenSeed();
    const store = new MemoryStore(db);
    const api = new LocalApi(store);
    const admin = db.memberships.find((m) => m.roleKey === "agency_admin") ?? db.memberships[0];
    store.sessionUserId = admin.userId;
    return { db, api };
  }

  it("{ sweep: false } reads the stored list without raising or retiring notices", async () => {
    const { db, api } = fixture();
    const before = JSON.stringify(db.notifications ?? []);
    await api.listNotifications({ sweep: false });
    assert.equal(JSON.stringify(db.notifications ?? []), before, "the store is untouched");
  });

  it("after a full read, the fast read returns the same rows", async () => {
    const { api } = fixture();
    const full = await api.listNotifications();
    const fast = await api.listNotifications({ sweep: false });
    assert.deepEqual(fast.map((r) => r.id), full.map((r) => r.id));
  });

  it("marking read does not run the sweeps", async () => {
    const { db, api } = fixture();
    const rows = await api.listNotifications({ sweep: false });
    const ids = new Set((db.notifications ?? []).map((n) => n.id));
    const target = rows.find((r) => !r.read_at);
    if (!target) return; // nothing unread in this seed — nothing to mark
    await api.markNotificationsRead([target.id]);
    assert.deepEqual(new Set((db.notifications ?? []).map((n) => n.id)), ids, "no notice raised by the mark");
    const after = await api.listNotifications({ sweep: false });
    assert.ok(after.find((r) => r.id === target.id)?.read_at, "the mark landed");
  });
});
