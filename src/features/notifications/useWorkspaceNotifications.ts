import { useCallback, useEffect, useRef, useState } from "react";
import { useData } from "../../data/DataProvider";
import { unreadCount, type NotificationRow } from "./notify";

/**
 * The one notifications source for a signed-in session. App calls it once
 * and hands the result to BOTH the desktop bell/panel and the phone shell
 * (T562), so the list and the unread badge are the same everywhere.
 */
export function useWorkspaceNotifications() {
  const { api, session, workspace } = useData();
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const userId = session?.userId;
  const agencyId = session?.agencyId;
  const ready = Boolean(workspace && session && !session.mustChangePassword);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!ready) { setNotifications([]); setLoading(false); return; }
    setLoading(true);
    try {
      const rows = await api.listNotifications();
      if (generation.current !== request) return;
      setNotifications(rows);
      setError(null);
    } catch (err) {
      if (generation.current === request) setError(err instanceof Error ? err.message : "Could not load notifications.");
    } finally {
      if (generation.current === request) setLoading(false);
    }
  }, [api, userId, agencyId, ready]);
  useEffect(() => {
    setNotifications([]);
    setError(null);
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    return () => { generation.current++; clearInterval(timer); };
  }, [refresh]);
  async function markRead(ids: string[]) {
    if (ids.length === 0) return;
    const request = generation.current;
    // Optimistic: the badge drops at once on every surface reading this hook.
    const now = new Date().toISOString();
    setNotifications((rows) =>
      rows.map((row) => (ids.includes(row.id) && !row.read_at ? { ...row, read_at: now } : row)),
    );
    try {
      await api.markNotificationsRead(ids);
      if (request === generation.current) await refresh();
    } catch (err) {
      if (request === generation.current) {
        setError(err instanceof Error ? err.message : "Could not mark notifications read.");
        await refresh();
      }
    }
  }
  return { notifications, unread: unreadCount(notifications), loading, error, refresh,
    markRead: (id: string) => markRead([id]),
    // Grouped bell rows (batches 51/52/58) mark every member read in one
    // API call so per-notice read state stays exact without a refresh storm.
    markManyRead: (ids: string[]) => markRead(ids),
    markAllAsRead: () => markRead(notifications.filter((row) => !row.read_at).map((row) => row.id)),
  };
}

export type WorkspaceNotifications = ReturnType<typeof useWorkspaceNotifications>;
