import { useCallback, useEffect, useRef, useState } from "react";
import { useData } from "../../data/DataProvider";
import { announceUnreadTotal, onThreadRead, onUnreadTotal } from "./messageEvents";

/**
 * MESSAGING: total unread message count for the nav badge. Polls on the
 * same 60s cadence as the workspace notifications hook; best-effort (a
 * failed poll keeps the last known count instead of blanking the badge).
 *
 * T595: it also recounts at once when a conversation is read (desktop
 * page, phone view or chart card) and when the tab comes back into view,
 * so the badge never waits for a reload to drop.
 *
 * T784: it trades counts with an open inbox (see announceUnreadTotal).
 */
export function useMessageUnread() {
  const { api, session, workspace } = useData();
  const [unread, setUnread] = useState(0);
  const generation = useRef(0);
  const userId = session?.userId;
  const agencyId = session?.agencyId;
  const ready = Boolean(workspace && session && !session.mustChangePassword);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!ready) {
      setUnread(0);
      return;
    }
    try {
      const total = await api.getMessageUnreadTotal();
      if (generation.current !== request) return;
      setUnread(total);
      announceUnreadTotal("badge", total);
    } catch {
      /* badge is best-effort */
    }
  }, [api, userId, agencyId, ready]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    const stopReadListener = onThreadRead(() => void refresh());
    const stopInboxListener = onUnreadTotal("inbox", (total) => {
      generation.current++; // the list is newer than any count in flight
      setUnread(total);
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      generation.current++;
      clearInterval(timer);
      stopReadListener();
      stopInboxListener();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);
  return unread;
}
