/**
 * PR #105: records that raised an alert wait here until someone who oversees
 * care says what they did about them. The list is used on the Overview and on
 * the phone's Health pages; the form is also used beside the record itself.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { formatDate } from "../../components";
import { formatHealthDateTime } from "../../data/appointments";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { canReviewHealthEntries, type HealthTrackReview } from "../../data/healthReview";
import { HEALTH_TRACK_KIND_LABELS, healthEntryNeedsAlert, vitalsConcerns, type HealthTrackEntry } from "../../data/healthTrack";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { formatHealthTime } from "./kindFields";
import { useLeaveCheck } from "./leaveCheck";
import "./healthReview.css";

export function HealthReviewForm({
  entry,
  note,
  onNote,
  busy,
  onSave,
  onCancel,
}: {
  entry: Pick<HealthTrackEntry, "title">;
  note: string;
  onNote: (next: string) => void;
  busy: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="health-review-form"
      aria-label={`Mark ${entry.title} reviewed`}
      onSubmit={(event) => {
        event.preventDefault();
        if (note.trim() && !busy) onSave();
      }}
    >
      <label>
        What was done (required)
        <textarea rows={2} maxLength={500} value={note} onChange={(event) => onNote(event.target.value)} />
      </label>
      <div className="health-review-actions">
        <button type="submit" className="button primary" disabled={busy || !note.trim()}>
          {busy ? "Saving…" : "Save review"}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function HealthReviewedLine({ review }: { review: HealthTrackReview }) {
  return (
    <p className="health-review-line is-done">
      <CircleCheck size={16} aria-hidden="true" />
      <span>
        Reviewed {formatHealthDateTime(review.reviewedAt)} by {review.reviewedByName}: {review.note}
      </span>
    </p>
  );
}

/** Renders nothing while there is nothing to review, or for people who cannot. */
export function HealthReviewList({
  api,
  session,
  individualId,
  siteId = null,
  people,
  onOpenPerson,
  onReviewed,
  className = "",
  refreshKey,
}: {
  api: ComplyraApi;
  session: SessionUser | null;
  /** One person's records; left out, everyone the viewer oversees. */
  individualId?: string;
  siteId?: string | null;
  people: { id: string; name: string; siteId?: string | null }[];
  onOpenPerson?: (individualId: string) => void;
  onReviewed?: () => void;
  className?: string;
  /** Changes when records on the same page were saved, so the list is read again. */
  refreshKey?: unknown;
}) {
  const headingId = useId();
  const [rows, setRows] = useState<HealthTrackEntry[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const visible = canReviewHealthEntries(session);
  const reads = useNewestRead();

  const load = useCallback(async () => {
    if (!visible) return;
    const newest = reads.start();
    try {
      const next = await api.listHealthEntriesToReview({ individualId });
      if (!newest()) return;
      setRows(next);
      setError("");
    } catch {
      if (newest()) setError("Health records to review could not load. This is not an all-clear.");
    }
  }, [api, individualId, visible, reads]);
  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads, refreshKey]);
  useOnSavedElsewhere((kind) => {
    if (kind === "health") void load();
  });

  const question = openId && note.trim()
    ? {
        title: "Leave without saving the review?",
        body: "The record stays on the list. What you typed will not be kept.",
        confirmLabel: "Leave without saving",
      }
    : null;
  const { leaveWith, onFocus } = useLeaveCheck({ question, busy });

  if (!visible) return null;
  const personOf = (id: string) => people.find((person) => person.id === id);
  const shown = (rows ?? []).filter((row) => !siteId || personOf(row.individualId)?.siteId === siteId);
  if (shown.length === 0 && !error && !notice) return null;

  async function save(entry: HealthTrackEntry) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.reviewHealthTrackEntry(entry.id, note);
      setOpenId(null);
      setNote("");
      setNotice(`Reviewed: ${entry.title}. Your note is kept with the record.`);
      await load();
      onReviewed?.();
    } catch (err) {
      setError(`Not saved. ${err instanceof Error ? err.message : "Try again."}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`health-review ${className}`.trim()} aria-labelledby={headingId} onFocus={onFocus}>
      <div className="panel-heading">
        <h2 id={headingId}>Health records to review</h2>
        {shown.length > 0 && <span className="muted">{shown.length} waiting</span>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="health-review-notice" role="status" aria-live="polite">{notice}</p>
      <ul className="health-review-list">
        {shown.map((entry) => {
          const name = personOf(entry.individualId)?.name ?? "An Individual";
          const time = entry.details.timeOfDay?.trim();
          const concerns = entry.kind === "vitals" ? vitalsConcerns(entry.details) : [];
          return (
            <li key={entry.id}>
              <p className="health-review-line is-open">
                <CircleAlert size={16} aria-hidden="true" />
                <span>
                  <strong>{individualId ? entry.title : `${name}: ${entry.title}`}</strong>
                  <small>
                    {HEALTH_TRACK_KIND_LABELS[entry.kind]} · {formatDate(entry.occurredOn)}
                    {time ? ` at ${formatHealthTime(time)}` : ""} · recorded by {entry.recordedByName ?? "Staff member"}
                  </small>
                  {concerns.length > 0 && <small>{concerns.join(" · ")}</small>}
                  {entry.note && <small>Note: {entry.note}</small>}
                  {!healthEntryNeedsAlert(entry) && <small>Changed since. An earlier version raised the alert.</small>}
                </span>
              </p>
              {openId === entry.id ? (
                <HealthReviewForm
                  entry={entry}
                  note={note}
                  onNote={setNote}
                  busy={busy}
                  onSave={() => void save(entry)}
                  onCancel={() => {
                    setOpenId(null);
                    setNote("");
                  }}
                />
              ) : (
                <div className="health-review-actions">
                  <button
                    type="button"
                    className="button"
                    aria-label={`Mark reviewed: ${name}, ${entry.title}`}
                    disabled={busy}
                    onClick={() =>
                      leaveWith(question, () => {
                        setNotice("");
                        setNote("");
                        setOpenId(entry.id);
                      })
                    }
                  >
                    Mark reviewed
                  </button>
                  {onOpenPerson && (
                    <button type="button" className="button" aria-label={`Open ${name}'s chart`} onClick={() => onOpenPerson(entry.individualId)}>
                      Open chart
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
