/**
 * Dec 23 sim messaging-unread finding — looking for a conversation is not
 * reading it. Unread clears when the conversation is opened, never when it
 * is searched for (Therap SComm parity, D66).
 *
 * The real inboxes run on the real HostedApi over a slow, recording server,
 * so a write sent by a search would show here, not only a changed badge.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/messaging/unreadSurvivesSearch.test.tsx
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "../../data/hostedApi";
import type { SessionUser } from "../../data/types";

const session = {
  userId: "admin", agencyId: "a", fullName: "Staff One", role: "administrator",
  roleKey: "administrator", permissions: { "messages.use": true }, mustChangePassword: false,
} as unknown as SessionUser;

/** Answers each table after `delay` ms and keeps every write it was sent. */
function slowServer(delay: number) {
  const at = (minute: number) => `2026-12-23T21:${String(minute).padStart(2, "0")}:00.000000+00:00`;
  const participants = ["t1", "t2"].flatMap((thread_id) =>
    ["admin", "dsp"].map((user_id) => ({
      thread_id, user_id, agency_id: "a", added_by: "dsp", added_at: at(0),
      last_read_at: user_id === "admin" && thread_id === "t1" ? at(1) : at(9), hidden_at: null,
    })),
  );
  const tables: Record<string, Array<Record<string, unknown>>> = {
    message_participants: participants,
    message_threads: [
      { id: "t1", subject: "Night shift", last_message_at: at(5) },
      { id: "t2", subject: "Supplies", last_message_at: at(4) },
    ].map((row) => ({ ...row, agency_id: "a", kind: "direct", created_by: "dsp", created_at: at(0) })),
    messages: [
      { id: "m1", thread_id: "t1", body: "Van keys are on the hook", created_at: at(5) },
      { id: "m2", thread_id: "t2", body: "Gloves are in", created_at: at(4) },
    ].map((row) => ({ ...row, agency_id: "a", sender_id: "dsp", kind: "user" })),
    profiles: [{ id: "admin", full_name: "Staff One" }, { id: "dsp", full_name: "Staff Two" }],
  };
  const writes: string[] = [];
  const reads: string[] = [];
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop()!;
    const method = init?.method ?? "GET";
    const matches = (row: Record<string, unknown>) =>
      [...url.searchParams].every(([key, value]) => {
        if (value.startsWith("eq.")) return String(row[key]) === value.slice(3);
        if (value.startsWith("in.(")) return value.slice(4, -1).replaceAll('"', "").split(",").includes(String(row[key]));
        if (value.startsWith("ilike.")) {
          return String(row[key]).toLowerCase().includes(value.slice(6).replace(/[%*]/g, "").toLowerCase());
        }
        return true;
      });
    let rows = (tables[table] ?? []).filter(matches);
    if (method === "GET") reads.push(`${table}?${url.searchParams}`);
    else {
      writes.push(`${method} ${table}`);
      if (method === "PATCH") for (const row of rows) Object.assign(row, JSON.parse(String(init?.body)));
    }
    if (url.searchParams.get("order")?.endsWith(".desc")) rows = [...rows].reverse();
    await new Promise((resolve) => setTimeout(resolve, delay));
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    return new Response(JSON.stringify(single ? rows[0] ?? null : rows), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  const client = createClient("http://server.test", "key", {
    global: { fetch: fetchStub as typeof fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const api = new HostedApi(client);
  api.getSession = async () => session;
  return { api, writes, reads };
}

describe("Dec 23 sim — unread survives search, and clears on open", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "CustomEvent", "sessionStorage"] as const) {
      Object.defineProperty(globalThis, name, {
        value: name === "window" ? dom.window : dom.window[name], configurable: true, writable: true,
      });
    }
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });
    dom.window.Element.prototype.scrollIntoView = () => {};
    ({ createRoot } = await import("react-dom/client"));
    ({ act } = await import("react"));
  });
  after(() => dom.window.close());

  for (const layout of ["desktop", "phone"] as const) {
    it(`${layout}: search and clear send no write; opening marks only that conversation read`, async () => {
      const { DataContext } = await import("../../data/DataProvider");
      const { useMessageUnread } = await import("./useMessageUnread");
      const { default: MessagesPage } = await import("./MessagesPage");
      const { default: MobileMessages } = await import("../mobile/MobileMessages");
      const { api, writes, reads } = slowServer(20);
      const value = { api, session, workspace: { individuals: [] } } as unknown as
        import("../../data/DataProvider").DataContextValue;
      let navBadge = -1;
      function Inbox() {
        const [threadId, setThreadId] = React.useState<string | null>(null);
        navBadge = useMessageUnread();
        const route = { threadId, onThreadChange: (id: string | null) => setThreadId(id) };
        return layout === "desktop"
          ? <MessagesPage {...route} />
          : <MobileMessages {...route} api={api} session={session} individuals={[]} />;
      }
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      const until = async (what: string, ready: () => boolean) => {
        for (let i = 0; i < 150 && !ready(); i++) {
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        }
        assert.ok(ready(), what);
      };
      const rowSelector = layout === "desktop" ? "button.message-thread-row" : "button.msh-row";
      const row = (title: string) =>
        [...host.querySelectorAll<HTMLButtonElement>(rowSelector)].find((node) => node.textContent!.includes(title));
      const type = async (text: string) => {
        const box = host.querySelector<HTMLInputElement>('input[type="search"]')!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(box, text);
          box.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        });
      };
      const assertUnread = async (when: string) => {
        // Long enough for a stray mark-read (three requests) to land first.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
        assert.match(row("Night shift")?.textContent ?? "", /Unread · 1/, `${when}: the row says unread`);
        assert.equal(navBadge, 1, `${when}: the Messages badge agrees`);
        assert.deepEqual(writes, [], `${when}: nothing was written`);
      };

      try {
        await act(async () => root.render(<DataContext.Provider value={value}><Inbox /></DataContext.Provider>));
        await until("the list and badge load", () => Boolean(row("Night shift")) && navBadge === 1);
        await assertUnread("on arrival");

        for (const words of ["Night shift", "van keys"]) {
          const before = reads.length;
          await type(words);
          await until(`“${words}” searches the server`, () => reads.slice(before).some((read) => read.includes("ilike")));
          await until("the search settles", () => /\d+ conversations? · \d+ messages?/.test(host.textContent!));
          assert.equal(row("Supplies"), undefined, "the list is filtered");
          await assertUnread(`after searching “${words}”`);
          await type("");
          await until("the full list is back", () => Boolean(row("Supplies")));
          await assertUnread(`after clearing “${words}”`);
        }

        await act(async () => row("Night shift")!.click());
        await until("opening clears the Messages badge", () => navBadge === 0);
        assert.deepEqual(writes, ["PATCH message_participants"], "one write, from the open");
      } finally {
        // Always: the badge's 60s poll would keep a failed run alive.
        await act(async () => root.unmount());
        host.remove();
      }

      const threads = await api.listMessageThreads();
      assert.deepEqual(threads.map((thread) => [thread.id, thread.unreadCount]), [["t1", 0], ["t2", 0]]);
      const patched = threads.find((thread) => thread.id === "t2")!.participants.find((p) => p.userId === "admin")!;
      assert.match(patched.lastReadAt!, /21:09/, "the other conversation's read point did not move");
    });
  }
});
