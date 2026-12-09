/**
 * The Activity log page: the latest entries, plus a search that asks the
 * server (#437 remainder / T136). The page used to show only the newest 40
 * entries with no search, so a timecard approval made a few dozen clock
 * punches ago could not be found at all. The search reads the same rows the
 * caller may read (audit_events policies + the shared activityAccess scope),
 * so a match is never something the reader could not already see.
 */
import { useEffect, useState } from "react";
import { Check, CircleAlert, FileText } from "lucide-react";
import type { Activity } from "../domain";
import { Empty } from "../components";

export const ACTIVITY_SEARCH_MIN = 2;

export function ActivityLog({
  activity,
  search,
}: {
  activity: Activity[];
  /** Server search; absent when the API cannot search. */
  search?: (text: string) => Promise<Activity[]>;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Activity[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const text = query.trim();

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
  }, [search, text]);

  const rows = results ?? activity;
  return (
    <>
      {search && (
        <label className="activity-search">
          Search activity
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by action or detail, e.g. timecard"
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
      <section className="panel timeline-panel">
        {rows.length === 0 &&
          (results ? (
            <Empty title="No matching activity" text="Try another word." mark="quiet" />
          ) : (
            <Empty title="No activity yet" text="Completed work, documents and alerts appear here." mark="quiet" />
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
