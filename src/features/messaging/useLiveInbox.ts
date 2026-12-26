import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ComplyraApi } from "../../data/localApi";
import { unreadTotal, type MessageThreadDetail, type MessageThreadView } from "../../data/messaging";
import { announceThreadRead, onUnreadTotal } from "./messageEvents";

/**
 * T784 — keeps an open inbox (desktop page or phone view) current without a
 * poll of its own. When the badge's count differs from the list, the list
 * reloads; when the conversation on screen has newer messages, they appear
 * in it and are marked read. A hidden tab reads nothing, and a failed
 * refresh changes nothing on screen: the next one tries again.
 */
export function useLiveInbox({
  api,
  threads,
  detail,
  setDetail,
  loadGeneration,
  reloadThreads,
}: {
  api: ComplyraApi;
  threads: MessageThreadView[];
  /** The conversation on screen, if any. */
  detail: MessageThreadDetail | null;
  setDetail: Dispatch<SetStateAction<MessageThreadDetail | null>>;
  /** The page's own "newest load wins" counter. */
  loadGeneration: MutableRefObject<number>;
  reloadThreads: () => Promise<void>;
}) {
  const catchUp = async () => {
    if (!detail || document.visibilityState !== "visible") return;
    const row = threads.find((thread) => thread.id === detail.id);
    if (!row || row.lastMessageAt <= detail.lastMessageAt) return;
    const generation = loadGeneration.current;
    try {
      const fresh = await api.getMessageThread(detail.id);
      if (generation !== loadGeneration.current) return;
      setDetail(fresh);
      await api.markThreadRead(fresh.id);
      announceThreadRead(fresh.id);
      await reloadThreads();
    } catch {
      /* what is on screen stays; the next count tries again */
    }
  };
  const latest = useRef({ threads, catchUp });
  latest.current = { threads, catchUp };

  useEffect(
    () =>
      onUnreadTotal("badge", (total) => {
        if (total !== unreadTotal(latest.current.threads)) void reloadThreads();
        else void latest.current.catchUp();
      }),
    [reloadThreads],
  );
  useEffect(() => {
    void latest.current.catchUp();
  }, [threads]);
}
