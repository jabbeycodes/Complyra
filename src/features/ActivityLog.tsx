/**
 * The Activity log page: the latest entries, plus a search that asks the
 * server (#437 remainder / T136). The page used to show only the newest 40
 * entries with no search, so a timecard approval made a few dozen clock
 * punches ago could not be found at all. The search reads the same rows the
 * caller may read (audit_events policies + the shared activityAccess scope),
 * so a match is never something the reader could not already see.
 *
 * T148: the latest entries used to be only the workspace snapshot taken at
 * sign-in (refreshed solely by the few saves that reload the whole
 * workspace), so entries written by self-loading surfaces (ISP editors,
 * grants, ...) never reached this page until a full reload. The page now
 * reads its own latest entries, like the chart surfaces do (useIspData):
 * on open, whenever the workspace snapshot changes (post-save refresh), and
 * when the tab or window comes back into view (visibilitychange / focus).
 * No polling. An active search re-runs on the same triggers.
 */
import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, FileText } from "lucide-react";
import type { Activity } from "../domain";
import { Empty } from "../components";

export const ACTIVITY_SEARCH_MIN = 2;
/** Focus and visibilitychange often fire together; one refresh covers both. */
const RETURN_REFRESH_GAP_MS = 1000;

/**
 * A counter that ticks when the page comes back into view (tab shown again
 * or window refocused) — the trigger for an in-place refresh.
 */
function useReturnTick(): number {
  const [tick, setTick] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    const onReturn = () => {
      if (globalThis.document?.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - last.current < RETURN_REFRESH_GAP_MS) return;
      last.current = now;
      setTick((value) => value + 1);
    };
    globalThis.document?.addEventListener("visibilitychange", onReturn);
    globalThis.window?.addEventListener("focus", onReturn);
    return () => {
      globalThis.document?.removeEventListener("visibilitychange", onReturn);
      globalThis.window?.removeEventListener("focus", onReturn);
    };
  }, []);
  return tick;
}

export function ActivityLog({
  activity,
  search,
  load,
  searchLabel = "Search activity",
  searchHint = "Search by action or detail, e.g. timecard",
  emptyText = "Completed work, documents and alerts appear here.",
  loadError,
}: {
  /** The workspace snapshot's latest entries (shown until the page's own read lands). */
  activity: Activity[];
  /** Server search; absent when the API cannot search. */
  search?: (text: string) => Promise<Activity[]>;
  /** Reads the latest entries; absent when the API cannot (snapshot only). */
  load?: () => Promise<Activity[]>;
  searchLabel?: string;
  searchHint?: string;
  emptyText?: string;
  /** Shown when the entries cannot be read, for a list with no snapshot to fall back on. */
  loadError?: string;
}) {
  const [query, setQuery] = useState("");
  const [latest, setLatest] = useState<Activity[]>(activity);
  const [results, setResults] = useState<Activity[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const text = query.trim();
  const returnTick = useReturnTick();

  // A new workspace snapshot (a save elsewhere reloaded it) is newer than
  // what the page holds.
  useEffect(() => {
    setLatest(activity);
  }, [activity]);

  // The page's own read: on open, after a snapshot change, and on return.
  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    load()
      .then((rows) => {
        if (cancelled) return;
        setLatest(rows);
        setLoadFailed(false);
      })
      .catch(() => {
        // Keep the entries already shown; the next trigger retries.
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [load, activity, returnTick]);

  useEffect(() => {
    if (!search || text.length < ACTIVITY_SEARCH_MIN) {
      setResults(null);
      setError("");
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      search(text)
        .then((rows) => {
          if (cancelled) return;
          setResults(rows);
          setError("");
        })
        .catch((err) => {
          if (cancelled) return;
          setResults([]);
          setError(err instanceof Error && err.message ? err.message : "Could not search the Activity log.");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search, text, returnTick]);

  const rows = results ?? latest;
  const unread = Boolean(loadError) && loadFailed && !results;
  return (
    <>
      {search && (
        <label className="activity-search">
          {searchLabel}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchHint}
            aria-describedby="activity-search-help"
          />
          <span className="quiet-note" id="activity-search-help" aria-live="polite">
            {searching
              ? "Searching…"
              : results
                ? `${results.length} matching ${results.length === 1 ? "entry" : "entries"}`
                : "Showing the latest entries."}
          </span>
        </label>
      )}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {unread && <p className="inline-error" role="alert">{loadError}</p>}
      <section className="panel timeline-panel">
        {rows.length === 0 && !unread &&
          (results ? (
            <Empty title="No matching activity" text="Try another word." mark="quiet" />
          ) : (
            <Empty title="No activity yet" text={emptyText} mark="quiet" />
          ))}
        {rows.map((a) => (
          <div className="timeline-row" key={a.id}>
            <span
              className={`activity-icon ${a.kind === "complete" ? "green" : a.kind === "alert" ? "red" : "purple"}`}
            >
              {a.kind === "complete" ? (
                <Check size={17} />
              ) : a.kind === "alert" ? (
                <CircleAlert size={17} />
              ) : (
                <FileText size={17} />
              )}
            </span>
            <div>
              <h3>{a.text}</h3>
              <p>{a.detail}</p>
            </div>
            <time>
              {new Date(a.time).toLocaleString("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </time>
          </div>
        ))}
      </section>
    </>
  );
}
