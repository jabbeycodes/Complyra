import { useCallback, useEffect, useRef, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { CheckCircle2, History, Pencil, XCircle } from "lucide-react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Badge, Empty, formatDate, formatDateLong } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import { useData } from "../../data/DataProvider";
import { formatHealthDateTime } from "../../data/appointments";
import { centralTodayIso } from "../../data/menuRecords";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { brandedPrintHtml } from "../../data/printHtml";
import {
  HEALTH_TRACK_KINDS,
  HEALTH_TRACK_KIND_LABELS,
  canEditHealthTrackEntryRow,
  canViewHealthTrack,
  dailyIntakeTotals,
  glucoseOutOfRange,
  isImmunizationOverdue,
  isRefusedMeal,
  vitalsConcerns,
  weightReadings,
  type HealthTrackAudit,
  type HealthTrackEntry,
  type HealthTrackKind,
  type HealthTrackVersionView,
  type WeightReading,
} from "../../data/healthTrack";
import { initialHealthDetails } from "../mobile/health";
import {
  HEALTH_DATE_LABELS,
  HEALTH_KIND_FIELDS,
  formatHealthTime,
  healthOptionLabel,
  healthTrackDetailLines,
  shownHealthDetails,
} from "./kindFields";
import { sameValues, useLeaveCheck } from "./leaveCheck";
import { canReviewHealthEntries, healthReviewState } from "../../data/healthReview";
import { HealthReviewForm, HealthReviewedLine } from "./HealthReview";

/**
 * Health trackers on the Individual chart: immunizations, lab results,
 * infection tracking, sleep, intake (meals & fluids with daily totals),
 * elimination, vitals, weight, seizures, menses, skin monitoring, blood glucose,
 * and respiratory treatments — quick-add forms and dated lists beside
 * the Health card's appointments. Overdue immunizations, out-of-range
 * readings, and flagged results are labeled in text (never color alone);
 * significant entries alert the responsible managers when recorded.
 * Auditors read-only.
 *
 * Trust basics (T493): every save says so in words, and every failure is
 * shown in plain language. Each card shows every captured field, the
 * record date and time, and who recorded it and when. Entries are changed
 * through an audited Edit (a stated reason; the earlier version stays in
 * History) and taken off the list with a Void (a stated reason; the entry
 * stays on the record under "Voided") — never a silent delete.
 */

/** Tracker kinds whose staff-set "concerning" flag is offered on the form. */
const FLAGGABLE_KINDS: ReadonlySet<HealthTrackKind> = new Set(["lab", "respiratory"]);

function FieldInputs({
  kind,
  details,
  onChange,
}: {
  kind: HealthTrackKind;
  details: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  return (
    <>
      {HEALTH_KIND_FIELDS[kind]
        .filter((field) => !field.when || field.when(details))
        .map((field) =>
          field.type === "select" ? (
            <label key={field.key}>
              {field.label}
              <select
                value={details[field.key] ?? ""}
                onChange={(e) => onChange({ ...details, [field.key]: e.target.value })}
              >
                <option value="">—</option>
                {(field.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {healthOptionLabel(option)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label key={field.key}>
              {field.label}
              <input
                type={
                  field.type === "date" ? "date" : field.type === "time" ? "time" : "text"
                }
                value={details[field.key] ?? ""}
                onChange={(e) => onChange({ ...details, [field.key]: e.target.value })}
              />
            </label>
          ),
        )}
    </>
  );
}

/** Same values, counting a field typed in and emptied again as untouched. */
function sameDetails(a: Record<string, string>, b: Record<string, string>): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (key) => (a[key] ?? "") === (b[key] ?? ""),
  );
}

/** "Dec 19, 2026 at 3:42 PM" — the record's own date and (when captured) time. */
function whenLabel(entry: Pick<HealthTrackEntry, "occurredOn" | "details">): string {
  const time = entry.details.timeOfDay?.trim();
  return time
    ? `${formatDate(entry.occurredOn)} at ${formatHealthTime(time)}`
    : formatDate(entry.occurredOn);
}

/** Detail lines minus the time, which the card already shows beside the date. */
function cardDetailLines(entry: Pick<HealthTrackEntry, "kind" | "details">) {
  return healthTrackDetailLines(entry.kind, entry.details, formatDate).filter(
    (line) => line.key !== "timeOfDay",
  );
}

function DetailList({ entry }: { entry: Pick<HealthTrackEntry, "kind" | "details"> }) {
  const lines = cardDetailLines(entry);
  if (lines.length === 0) return null;
  return (
    <dl className="health-entry-details">
      {lines.map((line) => (
        <div key={line.key}>
          <dt>{line.label}</dt>
          <dd>{line.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "154.5 lb · up 2.5 lb since Dec 1, 2026 · recorded with vitals" */
function weightLine(reading: WeightReading): string {
  const { changeLb, previousOn } = reading;
  const change =
    changeLb === null || !previousOn
      ? ""
      : changeLb === 0
        ? ` · no change since ${formatDateLong(previousOn)}`
        : ` · ${changeLb > 0 ? "up" : "down"} ${Math.abs(changeLb)} lb since ${formatDateLong(previousOn)}`;
  return `${reading.weightLb} lb${change}${reading.withVitals ? " · recorded with vitals" : ""}`;
}

function VersionLine({ version }: { version: HealthTrackVersionView }) {
  const lines = cardDetailLines(version);
  return (
    <li className="health-history-line">
      <strong>Earlier version:</strong> {version.title} · {whenLabel(version)}
      {lines.length > 0 && ` · ${lines.map((l) => `${l.label}: ${l.value}`).join(" · ")}`}
      {version.note ? ` · Note: ${version.note}` : ""}
      {version.flaggedAbnormal ? " · Flagged concerning" : ""}
      <br />
      <span className="muted">
        Changed {formatHealthDateTime(version.replacedAt)} by {version.replacedByName}
        {version.correctionRationale ? ` — reason: ${version.correctionRationale}` : ""}
      </span>
    </li>
  );
}

export default function HealthTrackSection({
  individualId,
  individualName,
}: {
  individualId: string;
  individualName: string;
}) {
  const { api, session, workspace } = useData();
  const [kind, setKind] = useState<HealthTrackKind>("immunization");
  const [entries, setEntries] = useState<HealthTrackEntry[]>([]);
  // Weight tab only: vitals checks, whose weights belong in the same trend.
  const [vitals, setVitals] = useState<HealthTrackEntry[]>([]);
  const [audit, setAudit] = useState<HealthTrackAudit>({ versions: [], voided: [] });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const today = centralTodayIso();
  const [occurredOn, setOccurredOn] = useState(today);
  const [details, setDetails] = useState<Record<string, string>>(() =>
    initialHealthDetails("immunization"),
  );
  // What the add form held at rest, so Cancel knows if anything was entered.
  const [resting, setResting] = useState({ occurredOn, details });
  const dateInput = useRef<HTMLInputElement>(null);
  const [flaggedAbnormal, setFlaggedAbnormal] = useState(false);
  const [note, setNote] = useState("");

  const [editing, setEditing] = useState<HealthTrackEntry | null>(null);
  const [editOccurredOn, setEditOccurredOn] = useState(today);
  const [editDetails, setEditDetails] = useState<Record<string, string>>({});
  const [editFlaggedAbnormal, setEditFlaggedAbnormal] = useState(false);
  const [editNote, setEditNote] = useState("");
  const [rationale, setRationale] = useState("");

  const [voidTarget, setVoidTarget] = useState<HealthTrackEntry | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [reviewFor, setReviewFor] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [historyOpenFor, setHistoryOpenFor] = useState<string | null>(null);
  const [voidedOpen, setVoidedOpen] = useState(false);
  // What the new entry's fields held before and after typing. A form put back
  // to rest holds another object, so it is untouched again by itself.
  const [typed, setTyped] = useState({ from: details, to: details });

  const visible = canViewHealthTrack(session);
  const canRecord = session?.permissions["health.record"] === true;

  // Another tab's save reads quietly: a read that fails keeps what is on screen.
  const reads = useNewestRead();
  const load = useCallback(async (quiet = false) => {
    if (!visible) return;
    const newest = reads.start();
    try {
      const [rows, vitalsRows] = await Promise.all([
        api.listHealthTrackEntries({ individualId, kind }),
        kind === "weight"
          ? api.listHealthTrackEntries({ individualId, kind: "vitals" })
          : [],
      ]);
      if (!newest()) return;
      setEntries(rows);
      setVitals(vitalsRows);
    } catch (err) {
      if (quiet || !newest()) return;
      setError(err instanceof Error ? err.message : "Could not load health records.");
    }
    setLoaded(true);
    // The audit trail (History + Voided) is read separately: if it cannot
    // load, the entries still show and the failure is said in words.
    try {
      const trail = await api.getHealthTrackAudit({ individualId, kind });
      if (!newest()) return;
      setAudit({
        versions: Array.isArray(trail?.versions) ? trail.versions : [],
        voided: Array.isArray(trail?.voided) ? trail.voided : [],
        reviews: Array.isArray(trail?.reviews) ? trail.reviews : null,
      });
    } catch (err) {
      if (quiet || !newest()) return;
      setAudit({ versions: [], voided: [] });
      setError(
        `History could not load. ${err instanceof Error ? err.message : ""}`.trim(),
      );
    }
  }, [api, individualId, kind, visible, reads]);

  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads]);
  useOnSavedElsewhere((kind) => {
    if (kind === "health") void load(true);
  });

  const enterDetails = (next: Record<string, string>) => {
    setTyped({ from: typed.to === details ? typed.from : details, to: next });
    setDetails(next);
  };
  // The date is not counted: it stays on the form when the tracker changes.
  const entryUnsaved =
    (typed.to === details && !sameValues(typed.from, typed.to)) ||
    flaggedAbnormal ||
    note.trim() !== "";
  const editUnsaved =
    editing !== null &&
    (editOccurredOn !== editing.occurredOn ||
      !sameValues(editDetails, editing.details) ||
      editFlaggedAbnormal !== editing.flaggedAbnormal ||
      editNote !== editing.note ||
      rationale.trim() !== "");
  // An edit or a void gives way to the next one; a new entry stays put.
  const openFormQuestion = editUnsaved
    ? {
        title: "Discard your changes?",
        body: "The record stays as it was. What you changed here will not be kept.",
        confirmLabel: "Discard changes",
      }
    : voidTarget !== null && voidReason.trim() !== ""
      ? {
          title: "Leave without voiding?",
          body: "The record stays on the list. The reason you typed will not be kept.",
          confirmLabel: "Leave without voiding",
        }
      : reviewFor !== null && reviewNote.trim() !== ""
        ? {
            title: "Leave without saving the review?",
            body: "The record still needs review. What you typed will not be kept.",
            confirmLabel: "Leave without saving",
          }
        : null;
  const { leave, leaveWith, onFocus } = useLeaveCheck({
    question: entryUnsaved
      ? {
          title: "Discard this entry?",
          body: "It is not saved. What you entered here will not be kept.",
          confirmLabel: "Discard entry",
        }
      : openFormQuestion,
    busy,
  });

  if (!visible) return null;

  const dirty =
    occurredOn !== resting.occurredOn ||
    !sameDetails(details, resting.details) ||
    flaggedAbnormal ||
    note !== "";

  /** Put the add form back to rest; the time of day is prefilled afresh. */
  const resetForm = (forKind: HealthTrackKind, restingDate: string) => {
    const fresh = initialHealthDetails(forKind);
    setDetails(fresh);
    setResting({ occurredOn: restingDate, details: fresh });
    setFlaggedAbnormal(false);
    setNote("");
  };

  const cancelEntry = async () => {
    const ok = await confirmDialog({
      title: "Clear this entry without saving?",
      body: "What you entered here will not be kept.",
      confirmLabel: "Clear without saving",
      cancelLabel: "Keep editing",
    });
    if (!ok) return;
    const day = centralTodayIso();
    setOccurredOn(day);
    resetForm(kind, day);
    setError("");
    setNotice("Entry cleared. Nothing was saved.");
    // Cancel is off again, so it cannot hold the focus the question hands back.
    dateInput.current?.focus();
  };

  const weights = kind === "weight" ? weightReadings([...entries, ...vitals]) : [];

  const versionsByEntry = new Map<string, HealthTrackVersionView[]>();
  for (const version of audit.versions) {
    const list = versionsByEntry.get(version.entryId) ?? [];
    list.push(version);
    versionsByEntry.set(version.entryId, list);
  }

  const startEdit = (entry: HealthTrackEntry) => {
    setError("");
    setNotice("");
    setVoidTarget(null);
    setReviewFor(null);
    setEditing(entry);
    setEditOccurredOn(entry.occurredOn);
    setEditDetails({ ...entry.details });
    setEditFlaggedAbnormal(entry.flaggedAbnormal);
    setEditNote(entry.note);
    setRationale("");
  };

  const startVoid = (entry: HealthTrackEntry) => {
    setError("");
    setNotice("");
    setEditing(null);
    setReviewFor(null);
    setVoidTarget(entry);
    setVoidReason("");
  };

  const startReview = (entry: HealthTrackEntry) => {
    setError("");
    setNotice("");
    setEditing(null);
    setVoidTarget(null);
    setReviewNote("");
    setReviewFor(entry.id);
  };

  const saveReview = (entry: HealthTrackEntry) => {
    setBusy(true);
    setError("");
    setNotice("");
    api
      .reviewHealthTrackEntry(entry.id, reviewNote)
      .then(() => {
        setReviewFor(null);
        setNotice(`Reviewed: ${entry.title}. Your note is kept with the record.`);
        return load();
      })
      .catch((err) =>
        setError(`Review not saved. ${err instanceof Error ? err.message : "Something went wrong — try again."}`),
      )
      .finally(() => setBusy(false));
  };

  const printFile = async () => {
    const esc = (v: string) =>
      v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const rows = entries
      .map(
        (e) =>
          `<tr><td>${esc(whenLabel(e))}</td><td>${esc(e.title)}</td><td>${esc(
            cardDetailLines(e)
              .map((line) => `${line.label}: ${line.value}`)
              .join("; "),
          )}</td><td>${e.flaggedAbnormal ? "Flagged abnormal" : ""}</td><td>${esc(
            e.note,
          )}</td><td>${esc(
            `${e.recordedByName ?? "Staff member"}, ${formatHealthDateTime(e.createdAt)}`,
          )}</td></tr>`,
      )
      .join("");
    const weightHtml = weights.length
      ? `<h2>Weight over time</h2><table><tr><th>Date</th><th>Weight</th></tr>${weights
          .map((r) => `<tr><td>${esc(formatDateLong(r.occurredOn))}</td><td>${esc(weightLine(r))}</td></tr>`)
          .join("")}</table>`
      : "";
    const html = brandedPrintHtml({
      brand: { agencyName: session?.agencyName ?? "Agency", logoDataUrl: workspace?.branding.logoUrl ?? null },
      title: `${HEALTH_TRACK_KIND_LABELS[kind]} — ${individualName}`,
      styles: `table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:5px 7px;text-align:left}`,
      bodyHtml: `<h1>${HEALTH_TRACK_KIND_LABELS[kind]} — ${esc(individualName)}</h1><table><tr><th>Date</th><th>Record</th><th>Details</th><th>Flag</th><th>Note</th><th>Recorded by</th></tr>${rows}</table>${weightHtml}`,
    });
    return { name: `health-${kind}-${individualId}.html`, blob: new Blob([html], { type: "text/html" }) };
  };

  const voidedForKind = audit.voided;

  return (
    <section
      className="chart-widget health-track-widget"
      aria-labelledby="health-track-heading"
      onFocus={onFocus}
    >
      <h2 id="health-track-heading">Trackers and logs</h2>
      <Tabs
        value={kind}
        onValueChange={(value, change) => {
          const left = leave(() => {
          const next = value as HealthTrackKind;
          setKind(next);
          resetForm(next, resting.occurredOn);
          setEditing(null);
          setVoidTarget(null);
          setReviewFor(null);
          setNotice("");
          setError("");
          setLoaded(false);
          });
          if (!left) change.cancel();
        }}
      >
      <TabsList className="tabs health-track-tabs" aria-label="Health trackers">
        {HEALTH_TRACK_KINDS.map((k) => (
          <TabsTab
            key={k}
            id={`health-track-tab-${k}`}
            value={k}
            className={({ selected }) => (selected ? "selected" : "")}
          >
            {HEALTH_TRACK_KIND_LABELS[k]}
          </TabsTab>
        ))}
      </TabsList>
      {HEALTH_TRACK_KINDS.map((k) => (
        <TabsPanel key={k} id="health-track-panel" value={k}>
          {k === kind && (
            <>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="save-confirm" role="status" aria-live="polite">
        {notice && (
          <>
            <CheckCircle2 size={16} aria-hidden="true" /> {notice}
          </>
        )}
      </p>
      {canRecord && (
        <form
          className="health-track-form"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            setNotice("");
            api
              .addHealthTrackEntry(individualId, {
                kind,
                occurredOn,
                details: shownHealthDetails(kind, details),
                flaggedAbnormal,
                note,
              })
              .then((saved) => {
                resetForm(kind, occurredOn);
                setNotice(
                  `Saved: ${saved.title} — ${whenLabel(saved)}. Recorded by ${
                    saved.recordedByName ?? session?.fullName ?? "you"
                  }.`,
                );
                return load();
              })
              .catch((err) =>
                setError(
                  `Not saved. ${err instanceof Error ? err.message : "Something went wrong — try again."}`,
                ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <div className="form-grid">
            <label>
              {HEALTH_DATE_LABELS[kind]}
              <input
                ref={dateInput}
                type="date"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                required
              />
            </label>
            <FieldInputs kind={kind} details={details} onChange={enterDetails} />
          </div>
          <label>
            Note
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {FLAGGABLE_KINDS.has(kind) && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={flaggedAbnormal}
                onChange={(e) => setFlaggedAbnormal(e.target.checked)}
              />
              Flag this record as concerning (alerts the home's managers)
            </label>
          )}
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : "Add record"}
            </button>
            <button
              type="button"
              className="button ghost"
              disabled={busy || !dirty}
              onClick={() => void cancelEntry()}
            >
              Cancel changes
            </button>
            <PrintDownloadButtons key={kind} what={HEALTH_TRACK_KIND_LABELS[kind]} printOnly load={printFile} />
          </div>
        </form>
      )}
      {editing && (
        <form
          className="health-track-form"
          aria-label="Edit health record"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            setNotice("");
            api
              .correctHealthTrackEntry(
                editing.id,
                {
                  kind: editing.kind,
                  occurredOn: editOccurredOn,
                  details: shownHealthDetails(editing.kind, editDetails),
                  flaggedAbnormal: editFlaggedAbnormal,
                  note: editNote,
                },
                rationale,
              )
              .then((saved) => {
                setEditing(null);
                setNotice(
                  `Changes saved: ${saved.title} — ${whenLabel(saved)}. The earlier version and your reason are kept in History.`,
                );
                return load();
              })
              .catch((err) =>
                setError(
                  `Changes not saved. ${err instanceof Error ? err.message : "Something went wrong — try again."}`,
                ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <h4>Edit this record</h4>
          <p className="muted">
            Editing “{editing.title}” from {whenLabel(editing)}. The earlier
            version, who changed it, and your reason stay on the record — an
            edit never erases what was first written.
          </p>
          <div className="form-grid">
            <label>
              {HEALTH_DATE_LABELS[editing.kind]}
              <input
                type="date"
                value={editOccurredOn}
                onChange={(e) => setEditOccurredOn(e.target.value)}
                required
              />
            </label>
            <FieldInputs
              kind={editing.kind}
              details={editDetails}
              onChange={setEditDetails}
            />
          </div>
          <label>
            Note
            <input value={editNote} onChange={(e) => setEditNote(e.target.value)} />
          </label>
          {FLAGGABLE_KINDS.has(editing.kind) && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={editFlaggedAbnormal}
                onChange={(e) => setEditFlaggedAbnormal(e.target.checked)}
              />
              Flag this record as concerning (alerts the home's managers)
            </label>
          )}
          <label>
            Reason for the change
            <textarea
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              rows={2}
              required
            />
          </label>
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              className="button ghost"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {voidTarget && (
        <form
          className="health-track-form"
          aria-label="Void health record"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            setNotice("");
            const title = voidTarget.title;
            api
              .voidHealthTrackEntry(voidTarget.id, voidReason)
              .then(() => {
                setVoidTarget(null);
                setVoidReason("");
                setNotice(
                  `Voided: ${title}. It stays on the record under “Voided” with your reason.`,
                );
                return load();
              })
              .catch((err) =>
                setError(
                  `Not voided. ${err instanceof Error ? err.message : "Something went wrong — try again."}`,
                ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <h4>Void this record</h4>
          <p className="muted">
            “{voidTarget.title}” from {whenLabel(voidTarget)} leaves this list
            but stays on the record, with who voided it, when, and why.
          </p>
          <label>
            Reason for voiding
            <textarea
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              rows={2}
              placeholder="e.g. Recorded for the wrong Individual"
              required
            />
          </label>
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Voiding…" : "Void record"}
            </button>
            <button
              type="button"
              className="button ghost"
              disabled={busy}
              onClick={() => {
                setVoidTarget(null);
                setVoidReason("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {loaded && weights.length > 0 && (
        <div className="health-daily-totals" role="group" aria-label="Weight over time">
          <h3>Weight over time</h3>
          {weights.map((reading) => (
            <p key={reading.id} className="muted">
              {formatDateLong(reading.occurredOn)} — {weightLine(reading)}
            </p>
          ))}
        </div>
      )}
      {!loaded ? (
        <p className="muted">Loading…</p>
      ) : entries.length === 0 ? (
        weights.length === 0 && (
          <Empty title={`No ${HEALTH_TRACK_KIND_LABELS[kind].toLowerCase()} recorded yet.`} mark="quiet" />
        )
      ) : (
        <>
          {kind === "intake" && (
            <div className="health-daily-totals" aria-label="Daily intake totals">
              <h3>Daily totals</h3>
              {dailyIntakeTotals(entries).map((row) => (
                <p key={row.date} className="muted">
                  {formatDate(row.date)} — fluids {row.fluidOz} oz ·{" "}
                  {row.mealCount} meal{row.mealCount === 1 ? "" : "s"}
                  {row.refusedMeals > 0 && ` · ${row.refusedMeals} refused`}
                </p>
              ))}
            </div>
          )}
          <ul className="record-list">
          {entries.map((entry) => {
            const overdue = isImmunizationOverdue(entry, entries);
            const positive =
              entry.kind === "infection" && entry.details.confirmedPositive === "yes";
            const versions = versionsByEntry.get(entry.id) ?? [];
            const canChange = canEditHealthTrackEntryRow(session, entry);
            const reviews = audit.reviews?.filter((row) => row.entryId === entry.id) ?? [];
            // Unknown while the reviews could not be read: say nothing rather than guess.
            const needsReview = Array.isArray(audit.reviews) && healthReviewState(entry, versions, reviews) === "open";
            const canReview = needsReview && canReviewHealthEntries(session);
            return (
              <li key={entry.id} className="record-row health-entry">
                <div className="health-entry-main">
                  <strong>{entry.title}</strong>
                  <span className="muted"> · {whenLabel(entry)}</span>
                  {entry.kind === "vitals" &&
                    vitalsConcerns(entry.details).length > 0 && (
                      <p className="muted">
                        {vitalsConcerns(entry.details).join(" · ")}
                      </p>
                    )}
                  <DetailList entry={entry} />
                  {entry.note && <p className="muted">Note: {entry.note}</p>}
                  <p className="muted health-entry-stamp">
                    Recorded {formatHealthDateTime(entry.createdAt)} by{" "}
                    {entry.recordedByName ?? "Staff member"}
                    {versions.length > 0 &&
                      ` · Edited ${formatHealthDateTime(versions[0].replacedAt)} by ${versions[0].replacedByName}`}
                  </p>
                  {reviews.map((review) => <HealthReviewedLine key={review.id} review={review} />)}
                  {canReview && reviewFor === entry.id && (
                    <HealthReviewForm
                      entry={entry}
                      note={reviewNote}
                      onNote={setReviewNote}
                      busy={busy}
                      onSave={() => saveReview(entry)}
                      onCancel={() => setReviewFor(null)}
                    />
                  )}
                  {versions.length > 0 && (
                    <Collapsible
                      className="health-entry-history"
                      open={historyOpenFor === entry.id}
                      onOpenChange={(open) => setHistoryOpenFor(open ? entry.id : null)}
                    >
                      <CollapsibleTrigger className="text-button">
                        <History size={14} aria-hidden="true" /> History ({versions.length})
                      </CollapsibleTrigger>
                      <CollapsiblePanel>
                        <ul className="health-history-list">
                          {versions.map((version) => (
                            <VersionLine key={version.id} version={version} />
                          ))}
                        </ul>
                      </CollapsiblePanel>
                    </Collapsible>
                  )}
                </div>
                <div className="health-entry-side">
                {needsReview && <Badge status="Needs review" />}
                {overdue && <Badge status="Overdue" />}
                {entry.flaggedAbnormal && <Badge status="Flagged abnormal" />}
                {positive && <Badge status="Confirmed positive" />}
                {entry.kind === "vitals" &&
                  vitalsConcerns(entry.details).length > 0 && (
                    <Badge status="Out of range" />
                  )}
                {entry.kind === "glucose" && glucoseOutOfRange(entry.details) && (
                  <Badge status="Out of range" />
                )}
                {entry.kind === "skin" &&
                  entry.details.observation === "Open area / breakdown" && (
                    <Badge status="Skin breakdown" />
                  )}
                {entry.kind === "skin" &&
                  entry.details.changeSinceLast === "Worse" && (
                    <Badge status="Getting worse" />
                  )}
                {entry.kind === "intake" && isRefusedMeal(entry.details) && (
                  <Badge status="Meal refused" />
                )}
                {entry.kind === "elimination" &&
                  entry.details.bloodPresent === "yes" && (
                    <Badge status="Blood noted" />
                  )}
                {canReview && reviewFor !== entry.id && (
                  <button
                    type="button"
                    className="button"
                    aria-label={`Mark reviewed: ${entry.title}, ${whenLabel(entry)}`}
                    disabled={busy}
                    onClick={() => leaveWith(openFormQuestion, () => startReview(entry))}
                  >
                    Mark reviewed
                  </button>
                )}
                {canChange && (
                  <span className="health-entry-actions">
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => leaveWith(openFormQuestion, () => startEdit(entry))}
                    >
                      <Pencil size={14} aria-hidden="true" /> Edit
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => leaveWith(openFormQuestion, () => startVoid(entry))}
                    >
                      <XCircle size={14} aria-hidden="true" /> Void
                    </button>
                  </span>
                )}
                </div>
              </li>
            );
          })}
          </ul>
        </>
      )}
      {loaded && voidedForKind.length > 0 && (
        <Collapsible
          className="health-voided"
          open={voidedOpen}
          onOpenChange={(open) => setVoidedOpen(open)}
        >
          <CollapsibleTrigger className="text-button">
            <XCircle size={14} aria-hidden="true" /> Voided ({voidedForKind.length})
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="health-voided-list">
              {voidedForKind.map((row) => (
                <li key={row.id}>
                  <strong>{row.title}</strong> · {whenLabel(row)} · Recorded{" "}
                  {formatHealthDateTime(row.createdAt)} by {row.recordedByName ?? "Staff member"}
                  <br />
                  <span className="muted">
                    Voided {row.voidedAt ? formatHealthDateTime(row.voidedAt) : ""} by{" "}
                    {row.voidedByName}: {row.voidReason}
                  </span>
                </li>
              ))}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      )}
            </>
          )}
        </TabsPanel>
      ))}
      </Tabs>
    </section>
  );
}
