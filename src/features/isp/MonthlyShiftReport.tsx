/**
 * Issue #96 — Monthly shift notes report.
 *
 * One calendar month against the ISP plan(s) its notes were written on: score
 * totals by month and week, a day grid with staff initials, the staff behind
 * the initials, and the manager's summary (draft, signed, re-opened). Print
 * and Download make the same PDF.
 *
 * Complyrer's own wording and layout — not a replica of any third-party form.
 * Wording: "Individual/Individuals" only — never client/patient, never T-Log.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, Download, FileSpreadsheet, PencilLine, Printer } from "lucide-react";
import { confirmDialog } from "../../components/ConfirmDialog";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";
import type { ComplyraApi } from "../../data/localApi";
import { centralTodayIso } from "../../data/menuRecords";
import { planScaleNames } from "../../data/ispConfiguration";
import { downloadBlob, runPrintable } from "../../data/openFile";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { ispScheduleLabel, MONTHLY_SUMMARY_CHANGED, type ShiftNoteMonthlyReport } from "../../data/shiftNotes";
import type { ReportBrand } from "../../pdf/brandHeader";
import { printedStamp } from "../../pdf/printText";
import { useLeaveCheck } from "../healthTrack/leaveCheck";
import {
  bucketNotesByDay,
  buildNotesCsv,
  buildObjectiveScoreSummary,
  canReopenMonthlySummary,
  collectSignatureLog,
  dayCellEntries,
  daysInMonth,
  isValidMonthKey,
  monthDisplayLabel,
  monthEndOf,
  monthStartOf,
  notesInMonth,
  otherCell,
  plansForMonth,
  reportLevels,
  yesShare,
  type ObjectiveScoreSummary,
} from "./monthlyReport";
import type { IspChartData } from "./useIspData";

function ScoreTables({ summary }: { summary: ObjectiveScoreSummary[] }) {
  return (
    <>
      <div className="table-scroll" role="region" aria-label="Whole month scores" tabIndex={0}>
        <table className="isp-report-table">
          <thead>
            <tr>
              <th scope="col">Objective</th>
              <th scope="col">Yes</th>
              <th scope="col">No</th>
              <th scope="col">Refused</th>
              <th scope="col">Other</th>
              <th scope="col">Days scored</th>
              <th scope="col">Days unscored</th>
              <th scope="col">Yes %</th>
            </tr>
          </thead>
          <tbody>
            {summary.map((row) => (
              <tr key={row.taskId}>
                <th scope="row">{row.taskNumber}. {row.taskTitle}</th>
                <td>{row.yes}</td>
                <td>{row.no}</td>
                <td>{row.refused}</td>
                <td>{otherCell(row)}</td>
                <td>{row.daysScored}</td>
                <td>{row.daysUnscored}</td>
                <td>{yesShare(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {summary.map((row) => (
        <div key={row.taskId}>
          <h6>{row.taskNumber}. {row.taskTitle} — weekly breakdown</h6>
          <div className="table-scroll" role="region" aria-label={`Weekly scores for ${row.taskTitle}`} tabIndex={0}>
            <table className="isp-report-table">
              <thead>
                <tr>
                  <th scope="col">Week</th>
                  <th scope="col">Days</th>
                  <th scope="col">Yes</th>
                  <th scope="col">No</th>
                  <th scope="col">Refused</th>
                  <th scope="col">Other</th>
                </tr>
              </thead>
              <tbody>
                {row.weeks.filter((week) => week.dayRange).map((week) => (
                  <tr key={week.week}>
                    <th scope="row">Week {week.week}</th>
                    <td>{week.dayRange}</td>
                    <td>{week.yes}</td>
                    <td>{week.no}</td>
                    <td>{week.refused}</td>
                    <td>{otherCell(week)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </>
  );
}

interface Loaded {
  monthKey: string;
  data: IspChartData;
  readAt: string;
}

export default function MonthlyShiftReport({
  individualId,
  individualName,
  individualIdLabel,
  siteName,
  loadBrand,
  api,
  runIsp,
  sessionName,
  roleKey,
  canWriteSummary,
  staffTitles,
  refreshKey,
  onClose,
}: {
  individualId: string;
  individualName: string;
  individualIdLabel: string;
  siteName: string;
  /** The agency's name, details and logo for the printed page. */
  loadBrand: () => Promise<ReportBrand>;
  api: ComplyraApi;
  /** The chart's save runner: false when the save failed. */
  runIsp: (action: () => Promise<unknown>) => Promise<boolean>;
  sessionName: string;
  roleKey: string;
  canWriteSummary: boolean;
  staffTitles: Record<string, string>;
  /** Changes when the chart reads its notes again, so a new or edited note shows here. */
  refreshKey?: unknown;
  onClose: () => void;
}) {
  const [monthKey, setMonthKey] = useState(() => centralTodayIso().slice(0, 7));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  /** The saved summary the words on screen started from. */
  const [report, setReport] = useState<ShiftNoteMonthlyReport | null>(null);
  /** A newer copy saved by someone else while words here were unsaved. */
  const [newer, setNewer] = useState<ShiftNoteMonthlyReport | null>(null);
  const [narrative, setNarrative] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const typed = narrative.trim() !== (report?.narrative ?? "");
  const now = useRef({ monthKey, typed, report });
  now.current = { monthKey, typed, report };
  const reads = useRef(0);

  const show = useCallback((saved: ShiftNoteMonthlyReport | null) => {
    setReport(saved);
    setNarrative(saved?.narrative ?? "");
    setNewer(null);
  }, []);

  /** Reads the month again. Words being typed are never replaced. */
  const read = useCallback(async (month: string) => {
    const turn = ++reads.current;
    try {
      const [data, saved] = await Promise.all([
        api.getIspData(individualId, { from: monthStartOf(month), to: monthEndOf(month) }),
        api.getShiftNoteMonthlyReport(individualId, month),
      ]);
      if (turn !== reads.current) return;
      setError("");
      setLoaded({ monthKey: month, data, readAt: new Date().toISOString() });
      if (!now.current.typed) show(saved);
      else if ((saved?.updatedAt ?? null) !== (now.current.report?.updatedAt ?? null)) setNewer(saved);
    } catch (err) {
      if (turn === reads.current) setError((err as Error).message);
    }
  }, [api, individualId, show]);

  useEffect(() => {
    void read(monthKey);
    return () => { reads.current += 1; };
  }, [read, monthKey, refreshKey]);
  useOnSavedElsewhere((kind) => { if (kind === "workspace") void read(monthKey); });

  const { leave, onFocus } = useLeaveCheck({
    question: typed && canWriteSummary
      ? {
          title: "Leave without saving the summary?",
          body: `What you wrote for ${monthDisplayLabel(monthKey)} will be lost.`,
          confirmLabel: "Leave without saving",
        }
      : null,
    busy,
  });

  const ready = loaded?.monthKey === monthKey ? loaded : null;
  const notes = ready ? notesInMonth(ready.data.notes, monthKey) : [];
  const { main, plans, objectives, hiddenNotes } = plansForMonth(
    ready?.data.programs ?? [], ready?.data.scoringMethods ?? [], individualId, monthKey, notes,
  );
  const levels = reportLevels(plans, ready?.data.scoringMethods ?? []);
  const named = objectives.map((objective) => ({
    ...objective,
    title: plans.length > 1 ? `${objective.title} (${objective.planName})` : objective.title,
  }));
  const signatures = collectSignatureLog(notes, new Map(Object.entries(staffTitles)));
  const shortById = new Map(levels.map((level) => [level.id, level.shortLabel]));
  const scoreSummary = buildObjectiveScoreSummary(
    notes, named, new Map(levels.map((level) => [level.id, level.caption])), monthKey,
  );
  const buckets = bucketNotesByDay(notes);
  const grid = named.map((objective) =>
    Array.from({ length: daysInMonth(monthKey) }, (_, index) =>
      dayCellEntries(objective.id, buckets.get(index + 1) ?? [], shortById, signatures)),
  );
  const missing = hiddenNotes
    ? `${hiddenNotes} ${hiddenNotes === 1 ? "note is" : "notes are"} on an earlier plan you cannot open. Those scores are not in this report. A program manager can open the full report.`
    : "";

  const planFacts = plans.map((plan) => ({
    name: plan.name,
    schedule: ispScheduleLabel(plan.schedule),
    scales: planScaleNames(plan, ready?.data.scoringMethods ?? []) || plan.scoringMethod?.name || "—",
  }));

  async function save(action: () => Promise<ShiftNoteMonthlyReport>) {
    if (busy) return;
    setBusy(true);
    setError("");
    let refused = "";
    const ok = await runIsp(async () => {
      try {
        show(await action());
      } catch (err) {
        refused = (err as Error).message;
        throw err;
      }
    });
    if (!ok) {
      // Someone saved first: read theirs so both can be seen, keeping the words here.
      await read(monthKey);
      setError(refused === MONTHLY_SUMMARY_CHANGED ? "" : refused);
    }
    setBusy(false);
  }

  const draft = () =>
    api.saveShiftNoteMonthlyReport({
      individualId, programId: main!.id, monthKey, narrative, basedOn: report?.updatedAt ?? null,
    });

  async function sign() {
    const ok = await confirmDialog({
      title: `Sign the ${monthDisplayLabel(monthKey)} summary?`,
      body: "It will be locked with your name, title and the time. A program manager or administrator can re-open it later.",
      confirmLabel: "Sign summary",
    });
    if (!ok) return;
    await save(async () => {
      // Sign the words on screen, not an older saved copy of them.
      const saved = typed || !report ? await draft() : report;
      return api.signShiftNoteMonthlyReport(saved.id, saved.updatedAt);
    });
  }

  async function reopen(signed: ShiftNoteMonthlyReport) {
    const ok = await confirmDialog({
      title: "Re-open this signed summary?",
      body: "It can then be changed, and must be signed again. The signed version is kept.",
      confirmLabel: "Re-open summary",
    });
    if (ok) await save(() => api.reopenShiftNoteMonthlyReport(signed.id));
  }

  async function open(mode: "print" | "download") {
    setError("");
    try {
      await runPrintable(mode, async () => {
        const [brand, { buildShiftNoteMonthlyReportPdf, shiftNoteMonthlyReportFileName }] = await Promise.all([
          loadBrand(),
          import("../../pdf/shiftNoteMonthlyReportPdf"),
        ]);
        const doc = buildShiftNoteMonthlyReportPdf({
          brand, individualName, individualIdLabel, siteName,
          monthLabel: monthDisplayLabel(monthKey),
          monthKey,
          generatedBy: sessionName,
          generatedAt: new Date().toISOString(),
          plans: planFacts,
          objectives: named,
          missing,
          scoreSummary,
          grid,
          signatures,
          summary: report || narrative.trim()
            ? {
                narrative,
                signedByName: report?.signedByName ?? "",
                signedByTitle: report?.signedByTitle ?? "",
                signedAt: report?.signedAt ?? "",
              }
            : null,
        });
        return { name: shiftNoteMonthlyReportFileName(individualName, monthKey), blob: doc.output("blob") as Blob };
      }, { toast: true });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const signed = report?.signedAt ? report : null;
  return (
    <div className="isp-monthly-report" role="region" aria-labelledby="monthly-report-heading">
      <div className="isp-report-bar">
        <h3 id="monthly-report-heading">Monthly report</h3>
        <button type="button" className="button" onClick={() => leave(onClose)}>Close report</button>
      </div>
      <div className="isp-report-bar">
        <label>
          Report month
          <input
            type="month"
            value={monthKey}
            max={centralTodayIso().slice(0, 7)}
            onChange={(event) => {
              const next = event.target.value;
              if (isValidMonthKey(next)) leave(() => { show(null); setError(""); setMonthKey(next); });
            }}
          />
        </label>
        {ready && plans.length > 0 && (
          <div className="chart-actions">
            <button type="button" className="button" onClick={() => void open("print")}>
              <Printer size={16} aria-hidden="true" /> Print report
            </button>
            <button type="button" className="button" onClick={() => void open("download")}>
              <Download size={16} aria-hidden="true" /> Download PDF
            </button>
            <button
              type="button"
              className="button"
              onClick={() =>
                downloadBlob(
                  `complyrer-shift-notes-raw-${monthKey}.csv`,
                  new Blob(["\ufeff", buildNotesCsv(notes, main?.name ?? "", levels, scoreSummary)], { type: "text/csv;charset=utf-8" }),
                )}
            >
              <FileSpreadsheet size={16} aria-hidden="true" /> Download CSV
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}{" "}
          {!ready && <button type="button" className="button" onClick={() => void read(monthKey)}>Try again</button>}
        </p>
      )}
      {!ready && !error && <p className="muted" role="status">Loading {monthDisplayLabel(monthKey)}…</p>}
      {ready && plans.length === 0 && (
        <p className="muted">
          {missing || `No approved ISP program covered ${monthDisplayLabel(monthKey)}, so there is nothing to report.`}
        </p>
      )}
      {ready && plans.length > 0 && (
        <>
          <dl className="isp-report-fields">
            <div><dt>Individual</dt><dd>{individualName}</dd></div>
            <div><dt>Individual ID</dt><dd>{individualIdLabel}</dd></div>
            <div><dt>Site</dt><dd>{siteName}</dd></div>
            <div><dt>Notes read</dt><dd>{printedStamp(ready.readAt)}</dd></div>
          </dl>
          {missing && <p className="form-error" role="status">{missing}</p>}

          <section>
            <h4>{plans.length > 1 ? "ISP programs" : "ISP program"}</h4>
            {planFacts.map((plan, index) => (
              <dl className="isp-report-fields" key={plans[index].id}>
                <div><dt>Program</dt><dd>{plan.name}</dd></div>
                <div><dt>Schedule</dt><dd>{plan.schedule}</dd></div>
                <div><dt>Scoring</dt><dd>{plan.scales}</dd></div>
              </dl>
            ))}
            <ol className="isp-report-objectives">
              {named.map((objective) => (
                <li key={objective.id}>
                  <strong>{objective.title}</strong>
                  {objective.instructions && <span className="muted"> — {objective.instructions}</span>}
                </li>
              ))}
            </ol>
          </section>

          <section>
            <h4>Monthly score summary</h4>
            <p className="muted">
              The whole month first, then week by week. Refused and other scores are counted separately, never folded
              into Yes or No. Days with no score are shown, never dropped.
            </p>
            <ScoreTables summary={scoreSummary} />
          </section>

          <section>
            <h4>Daily scores</h4>
            <p className="muted">
              Each cell shows the score and the staff initials for that day. Several notes stack in the cell.
            </p>
            <p className="isp-report-attestation">
              STAFF PROVIDING SERVICE/ACTION MUST INITIAL THE DATE THE SERVICE/ACTION WAS PROVIDED.
            </p>
            <div className="table-scroll" role="region" aria-label="Daily scores" tabIndex={0}>
              <table className="isp-report-table isp-report-grid">
                <thead>
                  <tr>
                    <th scope="col">Objective</th>
                    {Array.from({ length: daysInMonth(monthKey) }, (_, index) => (
                      <th key={index} scope="col">{index + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {named.map((objective, row) => (
                    <tr key={objective.id}>
                      <th scope="row">{row + 1}. {objective.title}</th>
                      {grid[row].map((entries, day) => (
                        <td key={day}>
                          {entries.map((entry, index) => <div key={index}>{entry}</div>)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h4>Staff signature log</h4>
            {signatures.length === 0 ? (
              <p className="muted">No notes recorded this month.</p>
            ) : (
              <div className="table-scroll" role="region" aria-label="Staff signature log" tabIndex={0}>
                <table className="isp-report-table">
                  <thead>
                    <tr>
                      <th scope="col">Print name</th>
                      <th scope="col">Initials</th>
                      <th scope="col">Title</th>
                    </tr>
                  </thead>
                  <tbody>
                    {signatures.map((row) => (
                      <tr key={row.staffUserId}>
                        <td>{row.name}</td>
                        <td>{row.initials}</td>
                        <td>{row.title || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h4>Data collection monthly summary note</h4>
            {newer && (
              <div className="isp-report-newer" role="alert">
                <p>
                  <strong>{MONTHLY_SUMMARY_CHANGED}</strong> Their version:
                </p>
                <p className="isp-report-narrative">{newer.narrative || "(empty)"}</p>
                <div className="chart-actions">
                  <button type="button" className="button" onClick={() => show(newer)}>Use their version</button>
                  {!newer.signedAt && (
                    <button type="button" className="button" onClick={() => { setReport(newer); setNewer(null); }}>
                      Keep my words instead
                    </button>
                  )}
                </div>
              </div>
            )}
            {signed ? (
              <>
                <p className="isp-report-narrative">{signed.narrative}</p>
                <p className="isp-report-status">
                  <CircleCheck size={18} aria-hidden="true" /> Signed by {signed.signedByName}
                  {signed.signedByTitle && `, ${signed.signedByTitle}`} on {printedStamp(signed.signedAt)}
                </p>
                {canReopenMonthlySummary(roleKey, signed.signedAt) && (
                  <button type="button" className="button" disabled={busy} onClick={() => void reopen(signed)}>
                    Re-open summary
                  </button>
                )}
              </>
            ) : canWriteSummary && main ? (
              <form
                onFocus={onFocus}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!newer) void save(draft);
                }}
              >
                <label>
                  Describe the Individual&apos;s response to services this month, plus any issues or concerns.
                  <textarea
                    value={narrative}
                    onChange={(event) => setNarrative(event.target.value)}
                    rows={6}
                    maxLength={20000}
                    readOnly={busy}
                  />
                </label>
                {report && (
                  <p className="isp-report-status">
                    <PencilLine size={18} aria-hidden="true" /> {typed ? "Draft with changes not saved yet" : "Draft saved, not signed"}
                  </p>
                )}
                <div className="chart-actions">
                  <button type="submit" className="button" disabled={busy || !typed || newer !== null}>
                    {busy ? "Saving…" : "Save draft"}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy || !narrative.trim() || newer !== null}
                    onClick={() => void sign()}
                  >
                    Sign summary
                  </button>
                </div>
              </form>
            ) : report?.narrative ? (
              <>
                <p className="isp-report-narrative">{report.narrative}</p>
                <p className="isp-report-status">
                  <PencilLine size={18} aria-hidden="true" /> Draft, not signed
                </p>
              </>
            ) : (
              <p className="muted">No summary written yet.</p>
            )}
            {(report?.signedVersions.length ?? 0) > 0 && (
              <details className="isp-report-earlier">
                <summary>Earlier signed versions ({report!.signedVersions.length})</summary>
                {report!.signedVersions.map((version) => (
                  <div key={version.reopenedAt}>
                    <p className="isp-report-narrative">{version.narrative}</p>
                    <p className="muted">
                      Signed by {version.signedByName}{version.signedByTitle && `, ${version.signedByTitle}`} on{" "}
                      {printedStamp(version.signedAt)}. Re-opened by {version.reopenedByName} on {printedStamp(version.reopenedAt)}.
                    </p>
                  </div>
                ))}
              </details>
            )}
          </section>
          <ComplyrerRecordMark documentId={`shift-notes-monthly-${monthKey}`} generatedAt={ready.readAt} />
        </>
      )}
    </div>
  );
}
