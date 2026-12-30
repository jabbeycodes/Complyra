import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../../data/DataProvider";
import { onThreadRead, unreadMessageNoticeIds } from "../messaging/messageEvents";
import { forgetUnread, rememberedUnread, rememberUnread } from "../../data/bellMemory";
import { settleWithin } from "../../data/settleWithin";
import { unreadCount, type NotificationRow, type UnreadState } from "./notify";

export { forgetUnread, rememberedUnread, rememberUnread };

/** How often the full (swept) read runs while the app is open. */
export const NOTIFICATION_SWEEP_INTERVAL_MS = 60_000;

/**
 * T818: how long one read may hold its slot. Without a limit, a read that
 * never answered was joined by every later open and every later sweep, so the
 * count stayed unknown until a reload. The sweeps can take minutes on a full
 * agency, so theirs is long.
 */
export const NOTIFICATION_READ_LIMIT_MS = 30_000;
export const NOTIFICATION_SWEEP_LIMIT_MS = 5 * 60_000;

/** The badge count: the settled list's count, or the remembered one until then. */
export function badgeUnread(settled: boolean, listUnread: number, remembered: number | null): number {
  return settled ? listUnread : remembered ?? listUnread;
}

/**
 * T818: whether the badge count is known. A remembered count above zero still
 * stands in while the first read runs (T622); a remembered zero does not,
 * because "no unread notifications" must come from a read that answered.
 */
export function unreadStateOf(settled: "pending" | "ok" | "failed", remembered: number | null): UnreadState {
  if (settled === "pending") return remembered ? "ready" : "loading";
  return settled === "failed" ? "failed" : "ready";
}

/**
 * Applies reads this session has already made to a freshly fetched list.
 * A read that was in flight before a mark-read landed can carry the old
 * unread state; without this the badge would bounce back up for a moment.
 */
export function applyLocalReads(
  rows: NotificationRow[],
  localReads: ReadonlyMap<string, string>,
): NotificationRow[] {
  if (localReads.size === 0) return rows;
  return rows.map((row) => {
    const readAt = localReads.get(row.id);
    return readAt && !row.read_at ? { ...row, read_at: readAt } : row;
  });
}

/**
 * The one notifications source for a signed-in session. App calls it once
 * and hands the result to BOTH the desktop bell/panel and the phone shell
 * (T562), so the list and the unread badge are the same everywhere.
 *
 * T562/T577 — loading is never held hostage by the sweeps:
 *   - the FAST read (stored list, no sweeps) runs first on sign-in, so the
 *     badge shows on load, and again whenever the bell or phone list opens;
 *   - the FULL read (sweeps that raise/retire notices, then the list) runs
 *     after the first fast read and then once a minute;
 *   - a refresh never cancels a read already in flight. Opening the list
 *     twice joins the same request instead of restarting it (the old hook
 *     discarded the in-flight read on every open, so a slow agency never
 *     finished loading).
 */
export function useWorkspaceNotifications() {
  const { api, session, workspace } = useData();
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // T622: "pending" until this scope's first read lands (the badge shows the
  // remembered count meanwhile). PR #523 review: a FAILED first read also
  // settles ("failed"), so a stale remembered count never shows forever;
  // only a successful read is remembered. The answer names the agency +
  // person it belongs to, so on the render where that changes the old
  // list is already "pending" and is never filed under the new owner.
  const [answer, setAnswer] = useState<{ owner: string; status: "ok" | "failed" } | null>(null);
  const answerOwner = useRef("");
  /** Bumped only when the signed-in scope changes (or on unmount). */
  const scope = useRef(0);
  const fastInFlight = useRef<Promise<void> | null>(null);
  const fullInFlight = useRef<Promise<void> | null>(null);
  const localReads = useRef(new Map<string, string>());
  const userId = session?.userId;
  const agencyId = session?.agencyId;
  const owner = `${agencyId ?? ""}:${userId ?? ""}`;
  const settled = answer?.owner === owner ? answer.status : "pending";
  const ready = Boolean(workspace && session && !session.mustChangePassword);

  const read = useCallback(
    (sweep: boolean): Promise<void> => {
      const slot = sweep ? fullInFlight : fastInFlight;
      if (slot.current) return slot.current;
      const request = scope.current;
      const run: Promise<void> = (async () => {
        try {
          const rows = await settleWithin(
            api.listNotifications({ sweep }),
            sweep ? NOTIFICATION_SWEEP_LIMIT_MS : NOTIFICATION_READ_LIMIT_MS,
          );
          if (scope.current !== request) return;
          setNotifications(applyLocalReads(rows, localReads.current));
          setAnswer({ owner: answerOwner.current, status: "ok" });
          setError(null);
        } catch (err) {
          // A failed sweep is background upkeep — the list already shown
          // stays, and the next open/minute tries again. A failed fast read
          // is what the person asked for, so it says so (with Try again).
          if (!sweep && scope.current === request) {
            setError(err instanceof Error ? err.message : "Could not load notifications.");
            // The remembered count is no longer known to be true.
            setAnswer((current) => current ?? { owner: answerOwner.current, status: "failed" });
          }
        }
      })().finally(() => {
        if (slot.current === run) slot.current = null;
      });
      slot.current = run;
      return run;
    },
    [api],
  );

  /** Fast read — what opening the bell or the phone list calls. */
  const refresh = useCallback(async () => {
    if (!ready) {
      setNotifications([]);
      setLoading(false);
      return;
    }
    const request = scope.current;
    setLoading(true);
    try {
      await read(false);
    } finally {
      if (scope.current === request) setLoading(false);
    }
  }, [read, ready]);

  useEffect(() => {
    scope.current++;
    fastInFlight.current = null;
    fullInFlight.current = null;
    localReads.current = new Map();
    setNotifications([]);
    answerOwner.current = owner;
    setAnswer(null);
    setError(null);
    if (!ready) {
      setLoading(false);
      return;
    }
    const request = scope.current;
    // Badge first, sweeps second.
    void refresh().then(() => {
      if (scope.current === request) void read(true);
    });
    const timer = setInterval(() => void read(true), NOTIFICATION_SWEEP_INTERVAL_MS);
    return () => {
      scope.current++;
      clearInterval(timer);
    };
    // owner (agency + person): a different person or agency is a new scope.
  }, [refresh, read, ready, owner]);

  // T595: reading a conversation clears its "New message" bell entries at
  // once, on every surface reading this hook (desktop bell, phone shell).
  const latestRows = useRef<NotificationRow[]>([]);
  latestRows.current = notifications;
  const markReadRef = useRef<(ids: string[]) => Promise<void>>(async () => {});
  useEffect(
    () =>
      onThreadRead((threadId) => {
        const ids = unreadMessageNoticeIds(latestRows.current, threadId);
        if (ids.length) void markReadRef.current(ids);
      }),
    [],
  );

  async function markRead(ids: string[]) {
    if (ids.length === 0) return;
    const request = scope.current;
    // Optimistic: the badge drops at once on every surface reading this hook,
    // and stays down even if an older read lands afterwards.
    const now = new Date().toISOString();
    for (const id of ids) if (!localReads.current.has(id)) localReads.current.set(id, now);
    setNotifications((rows) => applyLocalReads(rows, localReads.current));
    try {
      await api.markNotificationsRead(ids);
    } catch (err) {
      if (scope.current !== request) return;
      for (const id of ids) localReads.current.delete(id);
      // Nothing was saved: undo the optimistic read here, so the count is right
      // even if the re-read below fails too.
      setNotifications((rows) =>
        rows.map((row) => (row.read_at === now && ids.includes(row.id) ? { ...row, read_at: null } : row)),
      );
      setError(err instanceof Error ? err.message : "Could not mark notifications read.");
      await read(false);
    }
  }

  markReadRef.current = markRead;

  const listUnread = unreadCount(notifications);
  useEffect(() => {
    if (settled === "ok") rememberUnread(agencyId, userId, listUnread);
    else if (settled === "failed") forgetUnread(agencyId, userId);
  }, [settled, listUnread, agencyId, userId]);
  const remembered = useMemo(() => rememberedUnread(agencyId, userId), [agencyId, userId]);

  return {
    notifications,
    unread: badgeUnread(settled !== "pending", listUnread, remembered),
    unreadState: unreadStateOf(settled, remembered),
    loading,
    error,
    refresh,
    markRead: (id: string) => markRead([id]),
    // Grouped bell rows (batches 51/52/58) mark every member read in one
    // API call so per-notice read state stays exact without a refresh storm.
    markManyRead: (ids: string[]) => markRead(ids),
    markAllAsRead: () => markRead(notifications.filter((row) => !row.read_at).map((row) => row.id)),
  };
}

export type WorkspaceNotifications = ReturnType<typeof useWorkspaceNotifications>;
