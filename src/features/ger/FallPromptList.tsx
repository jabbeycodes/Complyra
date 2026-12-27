import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { formatDate } from "../../components";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  canDismissFallPrompt,
  fallPromptDue,
  fallPromptOverdue,
  fallReportStartId,
  FALL_DISMISS_REASON_MAX,
  type FallPrompt,
} from "../../data/fallPrompts";
import { routeHash } from "../../navigation/routes";
import "./fallPrompts.css";

/** Reminders already brought into view, so each one moves the page only once. */
const broughtIntoView = new Set<string>();
const JUST_OPENED_MS = 2 * 60_000;

/**
 * T791: falls with an injury written in a shift note that still need an event
 * report. One tap opens the report form with the person, date and type filled
 * in; setting it aside asks why. Shows nothing when nothing is waiting.
 */
export default function FallPromptList({
  api,
  session,
  people,
  refreshKey,
}: {
  api: ComplyraApi;
  session: SessionUser;
  /** Only these people's reminders. */
  people: ReadonlyArray<{ id: string; name: string }>;
  /** Changes when a note or report was saved. */
  refreshKey?: unknown;
}) {
  const [prompts, setPrompts] = useState<FallPrompt[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setPrompts(await api.listFallPrompts());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check for falls that need an event report.");
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const shown = prompts.flatMap((prompt) => {
    const person = people.find((row) => row.id === prompt.individualId);
    return person ? [{ prompt, name: person.name }] : [];
  });
  if (error) {
    return (
      <div className="fall-prompt" role="alert">
        <p>{error}</p>
        <div className="fall-prompt-actions">
          <button type="button" className="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (shown.length === 0) return null;
  return (
    <div className="fall-prompts" role="region" aria-label="Event reports needed">
      {shown.map(({ prompt, name }) => (
        <FallPromptCard key={prompt.id} api={api} session={session} prompt={prompt} name={name} onClosed={load} />
      ))}
    </div>
  );
}

function FallPromptCard({
  api,
  session,
  prompt,
  name,
  onClosed,
}: {
  api: ComplyraApi;
  session: SessionUser;
  prompt: FallPrompt;
  name: string;
  onClosed: () => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const overdue = fallPromptOverdue(prompt);
  const due = fallPromptDue(prompt.dueAt, session.agencyIdentity?.timezone);
  const canFile = session.permissions["ger.create"] === true;
  const canDismiss = canDismissFallPrompt(prompt, session);
  const card = useRef<HTMLDivElement>(null);

  // The note that asked was just saved, often from further down the page.
  useEffect(() => {
    if (broughtIntoView.has(prompt.id) || Math.abs(Date.now() - Date.parse(prompt.createdAt)) > JUST_OPENED_MS) return;
    broughtIntoView.add(prompt.id);
    card.current?.scrollIntoView?.({ block: "center" });
    card.current?.focus({ preventScroll: true });
  }, [prompt.id, prompt.createdAt]);

  const dismiss = async () => {
    setBusy(true);
    setError("");
    try {
      await api.dismissFallPrompt(prompt.id, reason);
      await onClosed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not close this reminder.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fall-prompt" ref={card} tabIndex={-1}>
      <p className="fall-prompt-title">
        <CircleAlert size={20} aria-hidden="true" />
        {overdue ? "Overdue: event report needed" : "Event report needed"}
      </p>
      <p>
        <strong>{name}</strong>
        {`: the shift note for ${formatDate(prompt.noteDate)}${prompt.authorName ? ` by ${prompt.authorName}` : ""} says this person fell and was hurt.`}
      </p>
      <p>{overdue ? `It was due ${due}.` : `Due ${due}. After that, the managers are told.`}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {asking ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void dismiss();
          }}
        >
          <label>
            Why is no report needed?
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={FALL_DISMISS_REASON_MAX}
              required
              autoFocus
            />
          </label>
          <div className="fall-prompt-actions">
            <button type="submit" className="button primary" disabled={busy || !reason.trim()}>
              {busy ? "Saving…" : "Save reason"}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => setAsking(false)}>
              Go back
            </button>
          </div>
        </form>
      ) : (
        (canFile || canDismiss) && (
          <div className="fall-prompt-actions">
            {canFile && (
              <a className="button primary" href={routeHash({ page: "Event report", reportId: fallReportStartId(prompt.id) })}>
                Start event report
              </a>
            )}
            {canDismiss && (
              <button type="button" className="button" onClick={() => setAsking(true)}>
                No report needed
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}
