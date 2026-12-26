/**
 * Messaging journey (sim, 2026-12-21) — T591–T596.
 *
 *   T591 a message notification opens its conversation (deep link + the
 *        entity-id fallback for rows stored before the link existed).
 *   T592 a conversation has its own address (#/messages/<id>).
 *   T593 the phone composer clears the floating pill.
 *   T594 conversation + message search (participants only).
 *   T595 reading a thread recounts the nav badge and clears its bell
 *        entries at once, no reload.
 *   T596 nothing typed is cut or lost; the Individual picker carries a
 *        privacy note.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/messaging/messagingJourney.test.tsx
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { JSDOM } from "jsdom";
import { initialPageForHash, parseRouteHash, routeHash } from "../../navigation/routes";
import {
  messageNoticeThreadId,
  messageThreadDeepLink,
  notificationDestination,
  type NotificationRow,
} from "../notifications/notify";
import {
  MESSAGE_BODY_MAX,
  escapeLikePattern,
  filterThreads,
  messageSearchHits,
  searchSnippet,
  type MessageThreadView,
} from "../../data/messaging";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_NURSE_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { canSendText, clearAllDrafts, composerLength, readDraft, writeDraft } from "./composer";
import { unreadMessageNoticeIds } from "./messageEvents";
import { messagePrivacyText } from "./MessagePrivacyNote";
import { canSendReply, canStartConversation } from "../mobile/messages";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

function notice(partial: Partial<NotificationRow>): NotificationRow {
  return {
    id: "n1",
    agency_id: "a",
    user_id: "u",
    role_key: null,
    type: "message.received",
    title: "New message",
    body: "",
    deep_link: "/messages",
    entity_type: "message_thread",
    entity_id: "t1",
    dedupe_key: null,
    created_at: "2026-12-21T10:00:00.000Z",
    read_at: null,
    ...partial,
  } as NotificationRow;
}

function thread(partial: Partial<MessageThreadView>): MessageThreadView {
  return {
    id: "t1",
    agencyId: "a",
    kind: "direct",
    siteId: null,
    subject: "",
    title: "Night shift",
    individualId: null,
    individualName: null,
    createdBy: "u1",
    createdAt: "2026-12-20T10:00:00.000Z",
    lastMessageAt: "2026-12-20T10:00:00.000Z",
    lastMessagePreview: "",
    lastMessageSenderName: "",
    participants: [
      { userId: "u1", fullName: "Staff One", roleKey: "dsp", addedBy: null, addedAt: "", lastReadAt: null },
      { userId: "u2", fullName: "Staff Two", roleKey: "nurse", addedBy: null, addedAt: "", lastReadAt: null },
    ],
    unreadCount: 0,
    hidden: false,
    ...partial,
  };
}

describe("T592 — a conversation has its own address", () => {
  it("parses #/messages/<id> to the Messages page with that thread", () => {
    assert.deepEqual(parseRouteHash("#/messages/abc-123"), { page: "Messages", threadId: "abc-123" });
    assert.equal(initialPageForHash("#/messages/abc-123"), "Messages");
  });

  it("the list keeps its plain address", () => {
    assert.deepEqual(parseRouteHash("#/messages"), { page: "Messages", anchor: undefined });
    assert.equal(routeHash({ page: "Messages" }), "#/messages");
  });

  it("round-trips ids, encoding what needs encoding", () => {
    const hash = routeHash({ page: "Messages", threadId: "a b/c" });
    assert.equal(hash, "#/messages/a%20b%2Fc");
    assert.equal(parseRouteHash(hash)?.threadId, "a b/c");
  });

  it("a malformed id is not a route", () => {
    assert.equal(parseRouteHash("#/messages/%E0%A4%A"), null);
  });
});

describe("T591 — a message notice opens its conversation", () => {
  it("builds and reads the thread link", () => {
    assert.equal(messageThreadDeepLink("t-9"), "/messages/t-9");
    const target = notificationDestination("/messages/t-9");
    assert.equal(target?.page, "Messages");
    assert.equal(target?.threadId, "t-9");
  });

  it("rows stored with the bare /messages link fall back to their thread entity", () => {
    assert.equal(messageNoticeThreadId(notice({ deep_link: "/messages", entity_id: "old-thread" })), "old-thread");
  });

  it("the link wins over the entity id, and other notices name no thread", () => {
    assert.equal(messageNoticeThreadId(notice({ deep_link: "/messages/new", entity_id: "other" })), "new");
    assert.equal(
      messageNoticeThreadId(notice({ type: "training.assigned", deep_link: "/training", entity_type: null, entity_id: null })),
      null,
    );
  });

  it("LocalApi writes the thread link on new message notices", async () => {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    await api.signIn(login(DEMO_ADMIN_USERNAME));
    const contacts = await api.listMessageContacts();
    const dsp = contacts.find((row) => row.roleKey === "dsp")!;
    const threadId = await api.createMessageThread({ recipientUserIds: [dsp.userId], body: "Door code changed" });
    await api.signOut();
    await api.signIn(login(DEMO_DSP_USERNAME));
    const rows = (await api.listNotifications()).filter(
      (row) => row.type === "message.received" && row.entity_id === threadId,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].deep_link, `/messages/${threadId}`);
    assert.equal(messageNoticeThreadId(rows[0]), threadId);
  });
});

describe("T593 — the phone composer clears the floating pill", () => {
  it("lifts the composer's content above the pill whenever the pill shows", () => {
    const css = readFileSync(join(process.cwd(), "src/features/mobile/mobile.css"), "utf8");
    const rule = /\.msh-main\.with-nav \.msh-msg-composer\s*\{([^}]*)\}/.exec(css);
    assert.ok(rule, "a with-nav composer rule exists");
    // The bar's own size comes from the shared token; the rule adds to it.
    const tokens = readFileSync(join(process.cwd(), "src/tokens.css"), "utf8");
    const room = /--nav-room:\s*calc\((\d+)px \+ env\(safe-area-inset-bottom/.exec(tokens);
    const pad = /padding-bottom:\s*calc\(var\(--nav-room\) \+ (\d+)px\)/.exec(rule![1]);
    assert.ok(room && pad, "it sets a bottom clearance");
    // The pill sits 10px up and is ~84px tall; the MAR tab bar uses 102px.
    const clearance = Number(room![1]) + Number(pad![1]);
    assert.ok(clearance >= 102, `clearance ${clearance}px clears the pill`);
  });
});

describe("T594 — search", () => {
  it("filters conversations by title, people, Individual and latest message", () => {
    const rows = [
      thread({ id: "a", title: "Night shift" }),
      thread({ id: "b", title: "Supplies", individualName: "Person Alpha" }),
      thread({ id: "c", title: "Weekend", lastMessagePreview: "Bring the van keys" }),
    ];
    assert.deepEqual(filterThreads(rows, "night").map((r) => r.id), ["a"]);
    assert.deepEqual(filterThreads(rows, "ALPHA").map((r) => r.id), ["b"]);
    assert.deepEqual(filterThreads(rows, "van keys").map((r) => r.id), ["c"]);
    assert.equal(filterThreads(rows, "staff two").length, 3, "participant names match");
    assert.equal(filterThreads(rows, "   ").length, 3, "blank keeps all");
  });

  it("snippets centre on the match and escape LIKE wildcards", () => {
    const body = `${"x".repeat(100)} the medication cart key ${"y".repeat(100)}`;
    const snippet = searchSnippet(body, "cart key");
    assert.ok(snippet.startsWith("…") && snippet.endsWith("…"));
    assert.ok(snippet.includes("medication cart key"));
    assert.equal(escapeLikePattern("50%_off\\"), "50\\%\\_off\\\\");
  });

  it("hits stay inside the threads the viewer can see and skip system notes", () => {
    const visible = [thread({ id: "t1" })];
    const hits = messageSearchHits(
      visible,
      [
        { id: "m1", threadId: "t1", senderId: "u2", kind: "user", body: "Van keys are on the hook", createdAt: "2026-12-20T09:00:00Z" },
        { id: "m2", threadId: "t2", senderId: "u2", kind: "user", body: "Van keys elsewhere", createdAt: "2026-12-20T10:00:00Z" },
        { id: "m3", threadId: "t1", senderId: null, kind: "system", body: "Van keys added", createdAt: "2026-12-20T11:00:00Z" },
      ],
      "van keys",
    );
    assert.deepEqual(hits.map((h) => h.messageId), ["m1"]);
    assert.equal(hits[0].senderName, "Staff Two");
    assert.equal(messageSearchHits(visible, [], "v").length, 0, "one character does not search text");
  });

  it("LocalApi.searchMessages finds text only for participants", async () => {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    await api.signIn(login(DEMO_ADMIN_USERNAME));
    const contacts = await api.listMessageContacts();
    const dsp = contacts.find((row) => row.roleKey === "dsp")!;
    const threadId = await api.createMessageThread({
      recipientUserIds: [dsp.userId],
      body: "Zebra-protocol reminder for tonight",
    });
    const mine = await api.searchMessages("zebra-protocol");
    assert.equal(mine.length, 1);
    assert.equal(mine[0].threadId, threadId);
    await api.signOut();
    await api.signIn(login(DEMO_NURSE_USERNAME));
    assert.equal((await api.searchMessages("zebra-protocol")).length, 0, "a non-participant finds nothing");
  });
});

describe("T596 — nothing typed is cut or lost; picker privacy note", () => {
  it("counts down near the limit and holds Send over it, without cutting", () => {
    assert.equal(composerLength("hi").label, null);
    assert.equal(composerLength("x".repeat(MESSAGE_BODY_MAX - 5)).label, "5 characters left");
    const over = composerLength("x".repeat(MESSAGE_BODY_MAX + 12));
    assert.equal(over.over, true);
    assert.match(over.label!, /Too long by 12 characters\. Shorten it to send\. Nothing has been cut\./);
    assert.equal(canSendText("x".repeat(MESSAGE_BODY_MAX)), true);
    assert.equal(canSendText("x".repeat(MESSAGE_BODY_MAX + 1)), false);
    assert.equal(canSendText("   "), false);
    assert.equal(canSendReply("x".repeat(MESSAGE_BODY_MAX + 1)), false, "phone uses the same rule");
    assert.equal(canStartConversation(["u"], "x".repeat(MESSAGE_BODY_MAX + 1)), false);
  });

  it("keeps a draft per person and conversation, in memory", () => {
    clearAllDrafts();
    writeDraft({ agencyId: "a1", userId: "u1" }, "t1", "half a sentence");
    writeDraft({ agencyId: "a1", userId: "u1" }, "t2", "other");
    assert.equal(readDraft({ agencyId: "a1", userId: "u1" }, "t1"), "half a sentence");
    assert.equal(readDraft({ agencyId: "a1", userId: "u2" }, "t1"), "", "another person never sees it");
    writeDraft({ agencyId: "a1", userId: "u1" }, "t1", "");
    assert.equal(readDraft({ agencyId: "a1", userId: "u1" }, "t1"), "", "sending clears it");
    assert.equal(readDraft({ agencyId: "a1", userId: "u1" }, "t2"), "other");
  });

  it("the composers no longer truncate with maxLength", () => {
    for (const file of ["src/features/messaging/MessagesPage.tsx", "src/features/mobile/MobileMessages.tsx"]) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      const textareas = source.match(/<textarea[\s\S]*?\/>/g) ?? [];
      assert.ok(textareas.length >= 2, `${file} has its message boxes`);
      for (const box of textareas) assert.ok(!/maxLength/.test(box), `${file}: no silent cut`);
    }
  });

  it("the privacy note speaks plainly and names the linked person", () => {
    assert.match(messagePrivacyText(null), /everyone in this conversation will see who it is about/i);
    const named = messagePrivacyText("Person Alpha");
    assert.match(named, /it is about Person Alpha/);
    assert.match(named, /Share only the health details they need/);
  });
});

describe("T595 — badges recount without a reload (jsdom)", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("CustomEvent", dom.window.CustomEvent);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    ({ createRoot } = await import("react-dom/client"));
    ({ act } = await import("react"));
  });
  after(() => dom.window.close());

  it("picks only this thread's unread message notices", () => {
    const rows = [
      notice({ id: "a", entity_id: "t1" }),
      notice({ id: "b", entity_id: "t1", read_at: "2026-12-21T10:01:00Z" }),
      notice({ id: "c", entity_id: "t2" }),
      notice({ id: "d", type: "training.assigned", entity_type: null, entity_id: "t1" }),
    ];
    assert.deepEqual(unreadMessageNoticeIds(rows, "t1"), ["a"]);
  });

  it("reading a thread marks its bell notices read and recounts the nav badge", async () => {
    const { DataContext } = await import("../../data/DataProvider");
    const { useWorkspaceNotifications } = await import("../notifications/useWorkspaceNotifications");
    const { useMessageUnread } = await import("./useMessageUnread");
    const { announceThreadRead } = await import("./messageEvents");
    const marks: string[][] = [];
    let unreadTotal = 3;
    let totalCalls = 0;
    const api = {
      listNotifications: async () => [
        notice({ id: "a", entity_id: "t1" }),
        notice({ id: "b", entity_id: "t1" }),
        notice({ id: "c", entity_id: "t2" }),
      ],
      markNotificationsRead: async (ids: string[]) => {
        marks.push(ids);
      },
      getMessageUnreadTotal: async () => {
        totalCalls++;
        return unreadTotal;
      },
    };
    const value = {
      api,
      session: { userId: "u", agencyId: "a", mustChangePassword: false },
      workspace: {},
    } as unknown as import("../../data/DataProvider").DataContextValue;
    const state: {
      bell: ReturnType<typeof useWorkspaceNotifications> | null;
      badge: number;
    } = { bell: null, badge: -1 };
    function Probe() {
      state.bell = useWorkspaceNotifications();
      state.badge = useMessageUnread();
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <DataContext.Provider value={value}>
          <Probe />
        </DataContext.Provider>,
      );
    });
    await act(async () => {});
    assert.equal(state.bell!.unread, 3);
    assert.equal(state.badge, 3);
    const callsBefore = totalCalls;

    unreadTotal = 1;
    await act(async () => announceThreadRead("t1"));
    await act(async () => {});
    assert.deepEqual(marks.at(-1), ["a", "b"], "the thread's bell notices are marked read in one call");
    assert.equal(state.bell!.unread, 1, "bell drops at once");
    assert.ok(totalCalls > callsBefore, "nav badge re-read the total");
    assert.equal(state.badge, 1, "nav badge drops at once");
    await act(async () => root.unmount());
  });
});
