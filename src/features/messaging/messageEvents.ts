/**
 * T595 — one signal for "the signed-in user just read a conversation".
 *
 * The Messages nav badge and the bell used to recount only on their 60s
 * poll or a reload, so opening a conversation left "3" on the nav and a
 * "New message" bell entry for a thread already on screen. Both hooks now
 * listen for this event: the nav badge re-reads the unread total at once,
 * and the bell marks that thread's message notices read (one write, the
 * same optimistic path a tap on the bell row takes).
 *
 * A same-window CustomEvent keeps the hooks decoupled from the pages that
 * open threads (desktop page, phone view, chart card) without adding a
 * global store for one number.
 */
import type { NotificationRow } from "../notifications/notify";

export const MESSAGE_THREAD_READ_EVENT = "complyrer:message-thread-read";

/** Announce that `threadId` was opened and marked read by this user. */
export function announceThreadRead(threadId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MESSAGE_THREAD_READ_EVENT, { detail: { threadId } }));
}

/** Subscribe to thread-read announcements; returns the unsubscribe. */
export function onThreadRead(handler: (threadId: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const threadId = (event as CustomEvent<{ threadId?: unknown }>).detail?.threadId;
    if (typeof threadId === "string" && threadId) handler(threadId);
  };
  window.addEventListener(MESSAGE_THREAD_READ_EVENT, listener);
  return () => window.removeEventListener(MESSAGE_THREAD_READ_EVENT, listener);
}

/** The unread bell rows that announce messages in this conversation. */
export function unreadMessageNoticeIds(
  rows: ReadonlyArray<Pick<NotificationRow, "id" | "type" | "entity_type" | "entity_id" | "read_at">>,
  threadId: string,
): string[] {
  return rows
    .filter(
      (row) =>
        !row.read_at &&
        row.type === "message.received" &&
        row.entity_type === "message_thread" &&
        row.entity_id === threadId,
    )
    .map((row) => row.id);
}
