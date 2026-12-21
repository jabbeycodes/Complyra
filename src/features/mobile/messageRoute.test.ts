/**
 * PR #520 retest (sim + partner, 2026-12-21): phone inbox route state and
 * its companions.
 *   T592/T618 — the phone inbox writes the same #/messages[/<id>] address
 *     as the desktop page; leaving the inbox hands the address back.
 *   T596 follow-up — drafts survive a reload (tab-scoped sessionStorage),
 *     per person + conversation, expire, and clear on send / sign-out.
 *   T621 — a conversation that matched by a person says why.
 *   T622 — the bell keeps the last settled count while a reload's first
 *     read is in flight.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { messagesHash, openedFromList, OPENED_FROM_LIST, shellEntryHash } from "./messageRoute";
import { parseRouteHash } from "../../navigation/routes";
import {
  clearAllMessageDrafts,
  DRAFT_KEY_PREFIX,
  DRAFT_MAX_AGE_MS,
  readMessageDraft,
  writeMessageDraft,
} from "../../data/messageDrafts";
import { threadMatchReason, type MessageThreadView } from "../../data/messaging";
import {
  badgeUnread,
  rememberedUnread,
  rememberUnread,
} from "../notifications/useWorkspaceNotifications";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

const session = new MemoryStorage();
(globalThis as { window?: unknown }).window ??= {} as Window;
Object.defineProperty((globalThis as unknown as { window: Window }).window, "sessionStorage", {
  value: session,
  configurable: true,
});

beforeEach(() => session.clear());

test("T592/T618: the phone inbox address is the desktop's #/messages[/<id>]", () => {
  assert.equal(messagesHash(null), "#/messages");
  assert.equal(messagesHash("t-1"), "#/messages/t-1");
  assert.deepEqual(parseRouteHash(messagesHash("t-1")), { page: "Messages", threadId: "t-1" });
});

test("T618: a shell entry names the conversation on screen, never a stale one", () => {
  // Inbox screen: the address follows the open thread (or the list).
  assert.equal(
    shellEntryHash({ view: "messages", threadId: "t-2", currentHash: "#/messages/t-1", homeHash: "#/overview" }),
    "#/messages/t-2",
  );
  assert.equal(
    shellEntryHash({ view: "messages", threadId: null, currentHash: "#/overview", homeHash: "#/overview" }),
    "#/messages",
  );
  // Leaving the inbox hands the address back to the shell's landing page,
  // so a reload on Home is Home.
  assert.equal(
    shellEntryHash({ view: "home", threadId: "t-2", currentHash: "#/messages/t-2", homeHash: "#/overview" }),
    "#/overview",
  );
  // Any other move keeps the address (a desktop page under a narrow window).
  assert.equal(
    shellEntryHash({ view: "home", threadId: null, currentHash: "#/hub", homeHash: "#/overview" }),
    undefined,
  );
});

test("T592: ‹ Conversations steps back only from a thread opened off the list", () => {
  assert.equal(openedFromList({ mobileView: "messages", [OPENED_FROM_LIST]: true }), true);
  assert.equal(openedFromList({ mobileView: "messages" }), false);
  assert.equal(openedFromList({ mobileView: "home", [OPENED_FROM_LIST]: true }), false);
  assert.equal(openedFromList(null), false);
});

test("T596 follow-up: a draft survives a reload, per person and conversation", () => {
  writeMessageDraft("u1", "t1", "half a sentence");
  writeMessageDraft("u1", "t2", "other");
  // Stored in this tab's sessionStorage (what a reload keeps).
  assert.ok([...Array(session.length).keys()].some((i) => session.key(i)!.startsWith(DRAFT_KEY_PREFIX)));
  assert.equal(readMessageDraft("u1", "t1"), "half a sentence");
  assert.equal(readMessageDraft("u2", "t1"), "", "another person on the device never sees it");
  writeMessageDraft("u1", "t1", "");
  assert.equal(readMessageDraft("u1", "t1"), "", "sending clears it");
  assert.equal(readMessageDraft("u1", "t2"), "other");
});

test("T596 follow-up: drafts expire and sign-out clears every one", () => {
  const now = Date.now();
  writeMessageDraft("u1", "t1", "old text", now - DRAFT_MAX_AGE_MS - 1);
  assert.equal(readMessageDraft("u1", "t1", now), "", "an old draft is dropped");
  writeMessageDraft("u1", "t1", "a");
  writeMessageDraft("u2", "new", "b");
  session.setItem("unrelated", "keep");
  clearAllMessageDrafts();
  assert.equal(readMessageDraft("u1", "t1"), "");
  assert.equal(readMessageDraft("u2", "new"), "");
  assert.equal(session.getItem("unrelated"), "keep", "only draft keys are removed");
});

function thread(overrides: Partial<MessageThreadView> = {}): MessageThreadView {
  return {
    id: "t1",
    agencyId: "a1",
    kind: "direct",
    siteId: null,
    subject: "",
    title: "Staff Member A",
    individualId: null,
    individualName: null,
    createdBy: "u1",
    createdAt: "2026-12-01T00:00:00Z",
    lastMessageAt: "2026-12-01T00:00:00Z",
    lastMessagePreview: "See you at shift change",
    lastMessageSenderName: "Staff Member A",
    participants: [
      { userId: "u1", fullName: "Staff Member A" } as MessageThreadView["participants"][number],
      { userId: "u2", fullName: "Staff Member B" } as MessageThreadView["participants"][number],
    ],
    unreadCount: 0,
    hidden: false,
    ...overrides,
  };
}

test("T621: a conversation matched by a person says why", () => {
  const group = thread({ title: "Night shift", lastMessageSenderName: "House lead" });
  assert.equal(threadMatchReason(group, "member b"), "Staff Member B is in this conversation");
  assert.equal(threadMatchReason(group, "staff member"), "Staff Member A, Staff Member B are in this conversation");
  // Already explained by what the row shows: no extra line.
  assert.equal(threadMatchReason(group, "night"), null);
  assert.equal(threadMatchReason(group, "shift change"), null);
  assert.equal(threadMatchReason(thread({ individualName: "Person X" }), "person x"), null);
  assert.equal(threadMatchReason(group, ""), null);
  assert.equal(threadMatchReason(thread({ title: "Group", subject: "Roster" }), "roster"), "Subject: Roster");
});

test("T622: the bell keeps the last settled count until the reload's first read", () => {
  assert.equal(rememberedUnread("u1"), null);
  rememberUnread("u1", 3);
  assert.equal(rememberedUnread("u1"), 3);
  assert.equal(rememberedUnread("u2"), null, "per person");
  assert.equal(badgeUnread(false, 0, 3), 3, "loading: the remembered count, not a blank");
  assert.equal(badgeUnread(true, 1, 3), 1, "settled: the fresh count wins");
  assert.equal(badgeUnread(false, 0, null), 0, "nothing remembered: as before");
  rememberUnread(undefined, 5);
  assert.equal(rememberedUnread(undefined), null);
});
