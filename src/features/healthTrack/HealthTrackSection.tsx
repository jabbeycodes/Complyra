import { useCallback, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Badge, Empty, formatDate } from "../../components";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { openPrintable } from "../../data/openFile";
import { brandedPrintHtml } from "../../data/printHtml";
import {
  HEALTH_TRACK_KINDS,
  HEALTH_TRACK_KIND_LABELS,
  canCorrectHealthTrackEntry,
  canEditHealthTrackEntry,
  canViewHealthTrack,
  dailyIntakeTotals,
  glucoseOutOfRange,
  isImmunizationOverdue,
  isRefusedMeal,
  vitalsConcerns,
  type HealthTrackEntry,
  type HealthTrackKind,
} from "../../data/healthTrack";
import {
  HEALTH_DATE_LABELS,
  HEALTH_KIND_FIELDS,
  healthTrackDetailLines,
  shownHealthDetails,
} from "./kindFields";

/**
 * Health trackers on the Individual chart: immunizations, lab results,
 * infection tracking, sleep, intake (meals & fluids with daily totals),
 * elimination, vitals, weight, seizures, menses, skin monitoring, blood
 * glucose, and respiratory treatments — quick-add forms and dated lists
 * beside the Health card's appointments. Each history row shows every
 * value that was entered, not only its one-line title. The author (or a
 * manager/nurse) can Edit an entry in place — the replaced version is
 * kept in its history — and oversight roles can still Record a
 * correction with a stated reason. Overdue immunizations, out-of-range
 * readings, and flagged results are labeled in text (never color alone);
 * significant entries alert the responsible managers when recorded.
 * Auditors read-only.
 */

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
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const today = centralTodayIso();
  const [occurredOn, setOccurredOn] = useState(today);
  const [details, setDetails] = useState<Record<string, string>>({});
  const [flaggedAbnormal, setFlaggedAbnormal] = useState(false);
  const [note, setNote] = useState("");

  const [correcting, setCorrecting] = useState<HealthTrackEntry | null>(null);
  // "edit": in-place edit (author or manager/nurse, home scope, history
  // kept). "correct": the correction path with a mandatory reason.
  const [reviseMode, setReviseMode] = useState<"edit" | "correct">("correct");
  const [corrOccurredOn, setCorrOccurredOn] = useState(today);
  const [corrDetails, setCorrDetails] = useState<Record<string, string>>({});
  const [corrFlaggedAbnormal, setCorrFlaggedAbnormal] = useState(false);
  const [corrNote, setCorrNote] = useState("");
  const [rationale, setRationale] = useState("");

  const visible = canViewHealthTrack(session);
  const canRecord = session?.permissions["health.record"] === true;
  const canCorrect = canRecord && canCorrectHealthTrackEntry(session?.roleKey);

  const startCorrection = (
    entry: HealthTrackEntry,
    mode: "edit" | "correct" = "correct",
  ) => {
    setReviseMode(mode);
    setCorrecting(entry);
    setCorrOccurredOn(entry.occurredOn);
    setCorrDetails({ ...entry.details });
    setCorrFlaggedAbnormal(entry.flaggedAbnormal);
    setCorrNote(entry.note);
    setRationale("");
  };

  const load = useCallback(async () => {
    if (!visible) return;
    try {
      setEntries(await api.listHealthTrackEntries({ individualId, kind }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load health records.");
    } finally {
      setLoaded(true);
    }
  }, [api, individualId, kind, visible]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!visible) return null;

  const printKind = () => {
    const esc = (v: string) =>
      v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const rows = entries
      .map(
        (e) =>
          `<tr><td>${esc(e.occurredOn)}</td><td>${esc(e.title)}</td><td>${esc(
            healthTrackDetailLines(e.kind, e.details)
              .map((line) => `${line.label}: ${line.value}`)
              .join("; "),
          )}</td><td>${e.flaggedAbnormal ? "Flagged abnormal" : ""}</td><td>${esc(e.note)}</td></tr>`,
      )
      .join("");
    const html = brandedPrintHtml({
      brand: { agencyName: session?.agencyName ?? "Agency", logoDataUrl: workspace?.branding.logoUrl ?? null },
      title: `${HEALTH_TRACK_KIND_LABELS[kind]} — ${individualName}`,
      styles: `table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:5px 7px;text-align:left}`,
      bodyHtml: `<h1>${HEALTH_TRACK_KIND_LABELS[kind]} — ${esc(individualName)}</h1><table><tr><th>Date</th><th>Record</th><th>Details</th><th>Flag</th><th>Note</th></tr>${rows}</table>`,
    });
    void openPrintable(
      `health-${kind}-${individualId}.html`,
      new Blob([html], { type: "text/html" }),
      "print",
    );
  };

  return (
    <section
      className="chart-widget health-track-widget"
      aria-labelledby="health-track-heading"
    >
      <h2 id="health-track-heading">Trackers and logs</h2>
      <Tabs
        value={kind}
        onValueChange={(value) => {
          setKind(value as HealthTrackKind);
          setDetails({});
          setFlaggedAbnormal(false);
          setNote("");
          setLoaded(false);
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
      {canRecord && (
        <form
          className="health-track-form"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            api
              .addHealthTrackEntry(individualId, {
                kind,
                occurredOn,
                details: shownHealthDetails(kind, details),
                flaggedAbnormal,
                note,
              })
              .then(() => {
                setDetails({});
                setFlaggedAbnormal(false);
                setNote("");
                return load();
              })
              .catch((err) =>
                setError(err instanceof Error ? err.message : "Could not save."),
              )
              .finally(() => setBusy(false));
          }}
        >
          <div className="form-grid">
            <label>
              {HEALTH_DATE_LABELS[kind]}
              <input
                type="date"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                required
              />
            </label>
            {HEALTH_KIND_FIELDS[kind]
              .filter((field) => !field.when || field.when(details))
              .map((field) =>
              field.type === "select" ? (
                <label key={field.key}>
                  {field.label}
                  <select
                    value={details[field.key] ?? ""}
                    onChange={(e) =>
                      setDetails({ ...details, [field.key]: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label key={field.key}>
                  {field.label}
                  <input
                    type={
                      field.type === "date"
                        ? "date"
                        : field.type === "time"
                          ? "time"
                          : "text"
                    }
                    value={details[field.key] ?? ""}
                    onChange={(e) =>
                      setDetails({ ...details, [field.key]: e.target.value })
                    }
                  />
                </label>
              ),
            )}
          </div>
          <label>
            Note
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {(kind === "lab" || kind === "respiratory") && (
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
              Add record
            </button>
            <button type="button" className="button" onClick={printKind}>
              <Printer size={15} aria-hidden /> Print
            </button>
          </div>
        </form>
      )}
      {!loaded ? (
        <p className="muted">Loading…</p>
      ) : entries.length === 0 ? (
        <Empty title={`No ${HEALTH_TRACK_KIND_LABELS[kind].toLowerCase()} recorded yet.`} mark="quiet" />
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
            // Every entered value, labeled — the title alone leaves fields out.
            const detailLines = healthTrackDetailLines(
              entry.kind,
              entry.details,
              formatDate,
            );
            return (
              <li key={entry.id} className="record-row" data-entry-id={entry.id}>
                <div>
                  <strong>{entry.title}</strong>
                  <span className="muted"> · {formatDate(entry.occurredOn)}</span>
                  {detailLines.length > 0 && (
                    <p className="muted health-track-details">
                      {detailLines
                        .map((line) => `${line.label}: ${line.value}`)
                        .join(" · ")}
                    </p>
                  )}
                  {entry.kind === "vitals" &&
                    vitalsConcerns(entry.details).length > 0 && (
                      <p className="muted">
                        {vitalsConcerns(entry.details).join(" · ")}
                      </p>
                    )}
                  {entry.note && <p className="muted">{entry.note}</p>}
                </div>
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
                {canRecord && entry.recordedByUserId === session?.userId && (
                  <button
                    type="button"
                    className="button ghost"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      api
                        .deleteHealthTrackEntry(entry.id)
                        .then(load)
                        .catch((err) =>
                          setError(
                            err instanceof Error ? err.message : "Could not remove.",
                          ),
                        )
                        .finally(() => setBusy(false));
                    }}
                  >
                    Remove
                  </button>
                )}
                {canRecord &&
                  canEditHealthTrackEntry(session?.roleKey, session?.userId, entry) && (
                    <button
                      type="button"
                      className="button ghost"
                      disabled={busy}
                      onClick={() => startCorrection(entry, "edit")}
                    >
                      Edit
                    </button>
                  )}
                {canCorrect && (
                  <button
                    type="button"
                    className="button ghost"
                    disabled={busy}
                    onClick={() => startCorrection(entry)}
                  >
                    Record correction
                  </button>
                )}
              </li>
            );
          })}
          </ul>
        </>
      )}
      {correcting && (
        <form
          className="health-track-form"
          aria-label={reviseMode === "edit" ? "Edit record" : "Record a correction"}
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const revised = {
              kind: correcting.kind,
              occurredOn: corrOccurredOn,
              details: shownHealthDetails(correcting.kind, corrDetails),
              flaggedAbnormal: corrFlaggedAbnormal,
              note: corrNote,
            };
            (reviseMode === "edit"
              ? api.updateHealthTrackEntry(correcting.id, revised)
              : api.correctHealthTrackEntry(correcting.id, revised, rationale)
            )
              .then(() => {
                setCorrecting(null);
                return load();
              })
              .catch((err) =>
                setError(err instanceof Error ? err.message : "Could not save."),
              )
              .finally(() => setBusy(false));
          }}
        >
          {reviseMode === "edit" ? (
            <>
              <h4>Edit record</h4>
              <p className="muted">
                Editing “{correcting.title}” from{" "}
                {formatDate(correcting.occurredOn)}. The version you replace
                stays in the record’s history with who changed it and when.
              </p>
            </>
          ) : (
            <>
              <h4>Record a correction</h4>
              <p className="muted">
                Correcting “{correcting.title}” from{" "}
                {formatDate(correcting.occurredOn)}. The original version and your
                reason stay on the record — a correction never erases what was
                first written.
              </p>
            </>
          )}
          <div className="form-grid">
            <label>
              {HEALTH_DATE_LABELS[correcting.kind]}
              <input
                type="date"
                value={corrOccurredOn}
                onChange={(e) => setCorrOccurredOn(e.target.value)}
                required
              />
            </label>
            {HEALTH_KIND_FIELDS[correcting.kind]
              .filter((field) => !field.when || field.when(corrDetails))
              .map((field) =>
              field.type === "select" ? (
                <label key={field.key}>
                  {field.label}
                  <select
                    value={corrDetails[field.key] ?? ""}
                    onChange={(e) =>
                      setCorrDetails({ ...corrDetails, [field.key]: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label key={field.key}>
                  {field.label}
                  <input
                    type={
                      field.type === "date"
                        ? "date"
                        : field.type === "time"
                          ? "time"
                          : "text"
                    }
                    value={corrDetails[field.key] ?? ""}
                    onChange={(e) =>
                      setCorrDetails({ ...corrDetails, [field.key]: e.target.value })
                    }
                  />
                </label>
              ),
            )}
          </div>
          <label>
            Note
            <input value={corrNote} onChange={(e) => setCorrNote(e.target.value)} />
          </label>
          {(correcting.kind === "lab" || correcting.kind === "respiratory") && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={corrFlaggedAbnormal}
                onChange={(e) => setCorrFlaggedAbnormal(e.target.checked)}
              />
              Flag this record as concerning (alerts the home's managers)
            </label>
          )}
          {reviseMode === "correct" && (
            <label>
              Reason for the correction
              <textarea
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                rows={2}
                required
              />
            </label>
          )}
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {reviseMode === "edit" ? "Save changes" : "Save correction"}
            </button>
            <button
              type="button"
              className="button ghost"
              onClick={() => setCorrecting(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
            </>
          )}
        </TabsPanel>
      ))}
      </Tabs>
    </section>
  );
}
