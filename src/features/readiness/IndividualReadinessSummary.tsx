/**
 * IndividualReadinessSummary — the one rendering of an Individual's chart
 * readiness (D63). Wherever the percentage appears it is shown as
 * "x of y" with the missing items named beside it, and any Not-applicable
 * items listed with their reasons. Status is icon + text, never colour
 * alone. The figures come only from computeIndividualReadiness.
 */
import { agencyDay } from "../../data/agencyDay";
import { useState } from "react";
import { sectionClickHandler } from "../sectionLinks";
import {
  EXCLUSION_REASON_MIN,
  isAllExcluded,
  readinessTone,
  type IndividualReadiness,
  type ReadinessItem,
} from "../../data/individualReadiness";

const TONE_BADGE: Record<ReturnType<typeof readinessTone>["tone"], string> = {
  ok: "on-track",
  warn: "due-soon",
  bad: "overdue",
  unknown: "pending",
  // All items N/A: neutral, never the green "on-track" of a clean pass.
  excluded: "pending",
};

function ReadinessBadge({ readiness }: { readiness: IndividualReadiness }) {
  const tone = readinessTone(readiness);
  return (
    <span className={`badge individual-readiness-badge ${TONE_BADGE[tone.tone]}`} data-tone={tone.tone}>
      <span aria-hidden="true">{tone.icon}</span>
      {` ${tone.label}`}
    </span>
  );
}

/*
 * T526: each sentence after the bold label is built as ONE string, so it is
 * one text node. Split JSX pieces ("— Reason: " + {reason}, "approved by X"
 * + " on DATE") left the spaces at node edges, and readers that trim each
 * node (assistive tech, text extraction, copy tools) ran the words
 * together: "Donovanon", "Reason:QA", "exam —Missing:".
 */
export function missingLine(item: ReadinessItem): string {
  // T774: a detail that already opens with the word is not told twice.
  const detail = item.detail.replace(/^Overdue since /, "since ");
  return ` — ${stateWord(item)}: ${detail}`;
}

/** The one word for an item that is not done, the same on every surface (T774). */
function stateWord(item: ReadinessItem): string {
  return item.state === "overdue" ? "Overdue" : "Missing";
}

export function excludedLine(item: ReadinessItem): string {
  const exclusion = item.exclusion!;
  const by = exclusion.recordedByName ? ` · approved by ${exclusion.recordedByName}` : "";
  const on = exclusion.recordedAt ? ` on ${agencyDay(exclusion.recordedAt)}` : "";
  return ` — Reason: ${exclusion.reason}${by}${on}`;
}

const DUE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Dec 19, 2026" for an ISO date; "" when there is none. */
function dueText(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return DUE.format(new Date(`${iso}T00:00:00Z`));
}

/** "Not due yet: Annual physical (due Jan 30, 2027)" */
function notDueLine(items: ReadinessItem[]): string {
  return `Not due yet: ${items.map((item) => `${item.label} (due ${dueText(item.dueOn)})`).join("; ")}`;
}

/** Owner, due date and the link to the exact chart section (admission command center). */
function ItemMeta({ item, planOwner }: { item: ReadinessItem; planOwner?: string }) {
  const due = dueText(item.dueOn);
  return (
    <span className="individual-readiness-meta">
      <span>{`Owner: ${item.group === "plan" && planOwner ? planOwner : item.owner}`}</span>
      {due && <span>{`${item.state === "overdue" ? "Was due" : "Due"} ${due}`}</span>}
      <a href={`#${item.anchor}`} onClick={sectionClickHandler(item.anchor)} className="individual-readiness-go">
        Go to it<span className="sr-only">{`: ${item.label}`}</span>
      </a>
    </span>
  );
}

/** Compact form for cards and rows: figure, bar, and the missing items by name. */
export function IndividualReadinessCompact({
  readiness,
  limit = 3,
}: {
  readiness: IndividualReadiness;
  limit?: number;
}) {
  if (readiness.status === "unknown") {
    return (
      <div className="individual-readiness is-compact" data-readiness="unknown">
        <div className="person-card-progress">
          <span>Chart readiness</span>
          <strong>—</strong>
        </div>
        <p className="stack-help">Readiness appears once every chart record it counts has loaded.</p>
      </div>
    );
  }
  if (isAllExcluded(readiness)) {
    return (
      <div className="individual-readiness is-compact" data-readiness="all-excluded" title={readiness.summary}>
        <div className="person-card-progress">
          <span>Chart readiness</span>
          <strong>{readiness.countText}</strong>
        </div>
        <ReadinessBadge readiness={readiness} />
        <p className="stack-help">
          {`${readiness.notDue.length ? "" : "All "}${readiness.excluded.length} required items are marked not applicable: ${readiness.excluded
            .map((item) => `${item.label} (${item.exclusion!.reason})`)
            .join("; ")}`}
        </p>
        {readiness.notDue.length > 0 && <p className="stack-help">{notDueLine(readiness.notDue)}</p>}
      </div>
    );
  }
  const shown = readiness.missing.slice(0, limit);
  const hidden = readiness.missing.length - shown.length;
  return (
    <div className="individual-readiness is-compact" data-readiness="ready" title={readiness.summary}>
      <div className="person-card-progress">
        <span>Chart readiness</span>
        <strong>{`${readiness.countText} · ${readiness.percent}%`}</strong>
      </div>
      <div className="progress-track" aria-hidden="true">
        <span style={{ width: `${readiness.percent}%` }} />
      </div>
      <ReadinessBadge readiness={readiness} />
      {shown.length > 0 && (
        <ul className="readiness-reasons" aria-label="Missing or overdue items">
          {shown.map((item) => (
            <li key={item.key} data-item={item.key} data-state={item.state}>
              {`${item.label}${missingLine(item)}`}
            </li>
          ))}
          {hidden > 0 && <li className="readiness-reasons-more">{`+${hidden} more`}</li>}
        </ul>
      )}
      {readiness.notDue.length > 0 && <p className="stack-help">{notDueLine(readiness.notDue)}</p>}
      {readiness.excluded.length > 0 && (
        <p className="stack-help">
          {`Not applicable: ${readiness.excluded.map((item) => `${item.label} (${item.exclusion!.reason})`).join("; ")}`}
        </p>
      )}
    </div>
  );
}

/** One-line text for dense rows (dashboard By Individual). */
export function individualReadinessLine(readiness: IndividualReadiness): string {
  if (readiness.status === "unknown") return "Readiness —";
  if (isAllExcluded(readiness)) return `Readiness: nothing counted — all ${readiness.excluded.length} items not applicable`;
  const missing = readiness.missing.length
    ? ` · ${stateWord(readiness.missing[0])}: ${readiness.missing[0].label}${readiness.missing.length > 1 ? ` +${readiness.missing.length - 1} more` : ""}`
    : "";
  return `Readiness ${readiness.countText} (${readiness.percent}%)${missing}`;
}

/**
 * Full form for the Individual chart: every missing item with its detail,
 * every N/A item with its reason, and (for PM / administrator) the control
 * to mark an item not applicable — a reason is required — or count it again.
 */
export function IndividualReadinessPanel({
  readiness,
  planOwner,
  canExclude,
  onExclude,
}: {
  readiness: IndividualReadiness;
  /** T777: the named ISP admission owner, shown on the care plan item. */
  planOwner?: string;
  canExclude: boolean;
  onExclude: (itemKey: string, reason: string | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  async function save(item: ReadinessItem, value: string | null) {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      // onExclude resolves only after the server confirmed the stored row.
      await onExclude(item.key, value);
      setEditing(null);
      setReason("");
      setSaved(value === null ? `Saved. ${item.label} counts again.` : `Saved. ${item.label} is marked not applicable.`);
    } catch (err) {
      setError((err as Error).message || "Not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="chart-widget individual-readiness" id="chart-readiness" aria-labelledby="chart-readiness-heading">
      <h2 id="chart-readiness-heading">Chart readiness</h2>
      {readiness.status === "unknown" ? (
        <p className="muted">{readiness.summary}</p>
      ) : (
        <>
          {isAllExcluded(readiness) ? (
            <p className="individual-readiness-figure" data-readiness="all-excluded">
              <strong>{readiness.countText}</strong>
              {` — ${readiness.notDue.length ? "" : "all "}${readiness.excluded.length} required items are marked not applicable, so there is no score. `}
              <ReadinessBadge readiness={readiness} />
            </p>
          ) : (
            <>
              <p className="individual-readiness-figure">
                <strong>{readiness.countText}</strong>
                {` required items complete (${readiness.percent}%) `}
                <ReadinessBadge readiness={readiness} />
              </p>
              <div className="progress-track" aria-hidden="true">
                <span style={{ width: `${readiness.percent}%` }} />
              </div>
            </>
          )}
          <p className="stack-help">
            One required set for every Individual: care plan, rights (counted once), each required consent, the
            annual health items, and the admission setup essentials (diagnoses, allergies, a guardian or emergency
            contact, a physician, and assigned staff with a training sheet). Each item names who owns it and links
            to where it is done. An annual item with nothing on file joins the count when its due date passes.
            Only a program manager or administrator can mark an item not applicable, and
            only with a reason. Training hours are never part of this score.
          </p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {saved && !error && <p className="signed-flag" role="status">{saved}</p>}
          {readiness.missing.length > 0 && (
            <>
              <h3>{`Missing or overdue (${readiness.missing.length})`}</h3>
              <ul className="individual-readiness-list" aria-label="Missing or overdue items">
                {readiness.missing.map((item) => (
                  <li key={item.key} data-item={item.key} data-state={item.state}>
                    <span>
                      <span aria-hidden="true">{item.state === "overdue" ? "✕ " : "! "}</span>
                      <strong>{item.label}</strong>
                      {missingLine(item)}
                      <ItemMeta item={item} planOwner={planOwner} />
                    </span>
                    {canExclude && editing !== item.key && (
                      <button type="button" className="button ghost small" onClick={() => { setEditing(item.key); setReason(""); setError(""); setSaved(""); }}>
                        Mark not applicable
                      </button>
                    )}
                    {canExclude && editing === item.key && (
                      <form
                        className="individual-readiness-na"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void save(item, reason);
                        }}
                      >
                        <label>
                          Reason this does not apply (required)
                          <textarea
                            value={reason}
                            required
                            minLength={EXCLUSION_REASON_MIN}
                            onChange={(event) => setReason(event.target.value)}
                          />
                        </label>
                        <button type="submit" className="button primary small" disabled={busy || reason.trim().length < EXCLUSION_REASON_MIN}>
                          Save
                        </button>
                        <button type="button" className="button ghost small" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {readiness.notDue.length > 0 && (
            <>
              <h3>{`Not due yet (${readiness.notDue.length}) — not in the count`}</h3>
              <ul className="individual-readiness-list" aria-label="Items not due yet">
                {readiness.notDue.map((item) => (
                  <li key={item.key} data-item={item.key} data-state="not_due">
                    <span>
                      <strong>{item.label}</strong>
                      {` — ${item.detail}`}
                      <ItemMeta item={item} />
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {readiness.excluded.length > 0 && (
            <>
              <h3>{`Not applicable (${readiness.excluded.length}) — excluded from the count`}</h3>
              <ul className="individual-readiness-list" aria-label="Not applicable items">
                {readiness.excluded.map((item) => (
                  <li key={item.key} data-item={item.key} data-state="excluded">
                    <span>
                      <strong>{item.label}</strong>
                      {excludedLine(item)}
                    </span>
                    {canExclude && (
                      <button type="button" className="button ghost small" disabled={busy} onClick={() => void save(item, null)}>
                        Count again
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
