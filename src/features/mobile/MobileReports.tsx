import { EmergencySheetGapsFor } from "../emergencySheet/EmergencySheetGaps";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { AppSelect } from "../../components/AppSelect";
import { centralTodayIso } from "./mar";
import { monthLabel } from "../../data/marMonth";
import { printFieldsFor, type PrintChoicesState, type PrintFields } from "../../data/printChoices";
import { usePrintChoices } from "../reports/usePrintChoices";
import {
  canAccessReportLibrary,
  reportsForRole,
  type ReportDefinition,
} from "../reports/reportLibrary";
import {
  listReportRecordOptions,
  type ReportRecordOption,
  reportStaff,
  type ReportRunContext,
} from "../reports/reportRunners";
import { useReportRun, type ReportRunMode } from "../reports/useReportRun";
import { personLabel } from "../../components/personLabel";

/**
 * Mobile Report Library — the desktop Report Library catalog as a
 * phone view: the same role-filtered entries (reportsForRole), the
 * same scope controls each entry declares, and the same runners
 * (REPORT_RUNNERS) producing the same stamped output through
 * openPrintable. Nothing is rebuilt or re-gated here: the catalog's
 * role lists are the gate, exactly as on the desktop page. Site scope
 * follows the workspace the session can already see.
 */
export default function MobileReports({
  api,
  session,
  workspace,
}: {
  api: ComplyraApi;
  session: SessionUser;
  workspace: WorkspaceView;
}) {
  const [query, setQuery] = useState("");
  // T691/T732: what is chosen in one report carries over to the next, and is
  // still here after leaving. The report left open is open again too.
  const { state: choices, chosen, choose, show, clear } = usePrintChoices(session, workspace);
  const entries = useMemo(
    () => reportsForRole(session.roleKey),
    [session.roleKey],
  );

  if (!canAccessReportLibrary(session.roleKey)) {
    return (
      <p className="msh-empty">
        Report Library is not available for your role. It is available
        to agency administrators, program and house managers, nurses,
        and auditors.
      </p>
    );
  }

  const visible = entries.filter((entry) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.title.toLowerCase().includes(q) ||
      entry.description.toLowerCase().includes(q) ||
      entry.module.toLowerCase().includes(q)
    );
  });
  const groups: { module: string; entries: ReportDefinition[] }[] = [];
  for (const entry of visible) {
    const group = groups.find((row) => row.module === entry.module);
    if (group) group.entries.push(entry);
    else groups.push({ module: entry.module, entries: [entry] });
  }
  const ctx: ReportRunContext = { api, session, workspace };

  return (
    <div>
      <p className="msh-section-note">
        Every report in the app, in one place. Your home, Individual and
        dates carry over to the next report.
      </p>
      {chosen && (
        <div className="msh-print-for">
          <p>
            <strong>Print for</strong>
            <span>{chosenText(choices.shared, workspace)}</span>
          </p>
          <button type="button" className="msh-button secondary" onClick={clear}>
            Clear choices
          </button>
        </div>
      )}
      <label className="msh-search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search reports"
          aria-label="Search reports"
        />
      </label>
      {groups.length === 0 && (
        <p className="msh-empty">No reports match. Try a different search.</p>
      )}
      {groups.map((group) => (
        <div key={group.module}>
          <h3 className="msh-pass-title">{group.module}</h3>
          <div className="msh-list">
            {group.entries.map((entry) =>
              choices.openReport === entry.id ? (
                <ReportScopeForm
                  key={entry.id}
                  def={entry}
                  ctx={ctx}
                  choices={choices}
                  onChoose={(patch) =>
                    // "All homes" belongs to the one report that offers it.
                    choose(patch, patch.siteId === "" ? entry.id : undefined)
                  }
                  onClose={() => show({ openReport: "" })}
                />
              ) : (
                <button
                  key={entry.id}
                  type="button"
                  className="msh-row"
                  onClick={() => show({ openReport: entry.id })}
                >
                  <span className="msh-row-main">
                    <strong>{entry.title}</strong>
                    <small>{entry.description}</small>
                  </span>
                  <span className="msh-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              ),
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The kept choices in words: home, person, month, dates. */
function chosenText(fields: PrintFields, workspace: WorkspaceView): string {
  const parts = [
    workspace.sites.find((site) => site.id === fields.siteId)?.name,
    workspace.individuals.find((person) => person.id === fields.individualId)?.name,
    fields.monthKey && monthLabel(fields.monthKey),
    fields.from && `from ${shortDay(fields.from)}`,
    fields.to && `to ${shortDay(fields.to)}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "All homes, in one report";
}

const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * One entry's scope form + run buttons — the desktop ReportEntryCard's
 * controls, stacked for the phone. The scope object is built exactly
 * as the desktop card builds it.
 */
function ReportScopeForm({
  def,
  ctx,
  choices,
  onChoose,
  onClose,
}: {
  def: ReportDefinition;
  ctx: ReportRunContext;
  choices: PrintChoicesState;
  onChoose: (patch: Partial<PrintFields>) => void;
  onClose: () => void;
}) {
  const { workspace } = ctx;
  const has = (kind: ReportDefinition["scopes"][number]) => def.scopes.includes(kind);
  const siteOptional = has("agency");
  const sites = workspace.sites;
  const { siteId, individualId, monthKey, from, to } = printFieldsFor(def, choices, workspace);
  const individuals = useMemo(
    () =>
      workspace.individuals.filter((person) => !siteId || person.siteId === siteId),
    [workspace.individuals, siteId],
  );
  const [recordId, setRecordId] = useState<string>("");
  const [recordOptions, setRecordOptions] = useState<ReportRecordOption[]>([]);
  const [staffUserId, setStaffUserId] = useState<string>("");
  const [allMonths, setAllMonths] = useState(false);
  const [year, setYear] = useState<number>(() => Number(centralTodayIso().slice(0, 4)));
  const { run: make, busy, error, done, preview } = useReportRun(def, ctx);

  const recordDeps = `${siteId}|${individualId}`;
  useEffect(() => {
    if (!def.recordKind) return;
    let live = true;
    listReportRecordOptions(ctx, def, {
      siteId: siteId || null,
      individualId: individualId || null,
    })
      .then((options) => {
        if (!live) return;
        setRecordOptions(options);
        setRecordId((current) =>
          options.some((option) => option.id === current)
            ? current
            : (options[0]?.id ?? ""),
        );
      })
      .catch(() => {
        if (live) setRecordOptions([]);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.id, def.recordKind, recordDeps]);

  // T726: the opened card starts below the header, with its choices in view.
  const cardRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    cardRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);

  const run = (mode: ReportRunMode) => make(mode, {
    siteId: siteId || null,
    individualId: individualId || null,
    recordId: recordId || null,
    staffUserId: staffUserId || null,
    from,
    to,
    monthKey: allMonths ? null : monthKey,
    year,
  });

  const monthOptional = def.id === "hm-checklists" || def.id === "service-logs";
  const recordLabel =
    def.recordKind === "packet"
      ? "Packet"
      : def.recordKind === "weeklyChecklist"
        ? "Week"
        : def.recordKind === "qaAudit"
          ? "Audit"
          : def.recordKind === "appointment"
            ? "Appointment"
            : def.recordKind === "delegation"
              ? "Delegation"
              : "Checklist";

  return (
    <>
    <form
      ref={cardRef}
      className="msh-record-card report-scope-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void run("print");
      }}
    >
      <div className="report-scope-head">
        <strong>{def.title}</strong>
        <button type="button" className="msh-button secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <p>{def.description}</p>
      {has("site") && (
        <label className="msh-field">
          <span>Home</span>
          <AppSelect
            value={siteId}
            onChange={(next) => onChoose({ siteId: next })}
            options={[
              ...(siteOptional
                ? [{ value: "", label: "All homes" }]
                : []),
              ...sites.map((site) => ({
                value: site.id,
                label: site.name,
              })),
            ]}
          />
        </label>
      )}
      {has("individual") && (
        <label className="msh-field">
          <span>Individual</span>
          <AppSelect
            value={individualId}
            onChange={(next) => onChoose({ individualId: next })}
            options={[
              ...(individuals.length === 0
                ? [{ value: "", label: "No Individuals in this home" }]
                : []),
              ...individuals.map((person) => ({
                value: person.id,
                label: personLabel(person, individuals),
              })),
            ]}
          />
        </label>
      )}
      {has("staff") && (
        <label className="msh-field">
          <span>Staff member</span>
          <AppSelect
            value={staffUserId}
            onChange={(next) => setStaffUserId(next)}
            options={[
              { value: "", label: "Choose a staff member" },
              ...reportStaff(ctx).map((member) => ({
                value: member.id,
                label: `${personLabel(member, reportStaff(ctx), ["role"])} · ${member.role}`,
              })),
            ]}
          />
        </label>
      )}
      {has("record") && (
        <label className="msh-field">
          <span>{recordLabel}</span>
          <AppSelect
            value={recordId}
            onChange={(next) => setRecordId(next)}
            options={[
              ...(recordOptions.length === 0
                ? [{ value: "", label: "Nothing on file yet" }]
                : []),
              ...recordOptions.map((option) => ({
                value: option.id,
                label: option.label,
              })),
            ]}
          />
        </label>
      )}
      {has("month") && (
        <label className="msh-field">
          <span>Month</span>
          <input
            type="month"
            value={monthKey}
            disabled={monthOptional && allMonths}
            onChange={(event) => { if (event.target.value) onChoose({ monthKey: event.target.value }); }}
          />
        </label>
      )}
      {has("month") && monthOptional && (
        <label className="msh-field">
          <span>All months</span>
          <input
            type="checkbox"
            checked={allMonths}
            onChange={(event) => setAllMonths(event.target.checked)}
          />
        </label>
      )}
      {has("year") && (
        <label className="msh-field">
          <span>Year</span>
          <input
            type="number"
            value={year}
            onChange={(event) => setYear(Number(event.target.value))}
          />
        </label>
      )}
      {has("dateRange") && (
        <>
          <label className="msh-field">
            <span>From</span>
            <input
              type="date"
              value={from}
              onChange={(event) => { if (event.target.value) onChoose({ from: event.target.value }); }}
            />
          </label>
          <label className="msh-field">
            <span>To</span>
            <input
              type="date"
              value={to}
              onChange={(event) => { if (event.target.value) onChoose({ to: event.target.value }); }}
            />
          </label>
        </>
      )}
      {def.id === "emergency-sheet" && <EmergencySheetGapsFor workspace={workspace} individualId={individualId} />}
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      {done && <p className="msh-status-text" role="status">{done}</p>}
      <div className="msh-form-actions report-run-actions clear-of-nav">
        <button
          type="button"
          className="msh-button secondary"
          disabled={busy !== null}
          onClick={() => void run("preview")}
        >
          {busy === "preview" ? "Preparing…" : "Preview"}
        </button>
        <button
          type="button"
          className="msh-button secondary"
          disabled={busy !== null}
          onClick={() => void run("download")}
        >
          {busy === "download" ? "Preparing…" : "Download"}
        </button>
        <button type="submit" className="msh-button primary" disabled={busy !== null}>
          {busy === "print" ? "Preparing…" : "Print"}
        </button>
      </div>
    </form>
    {/* Outside the form, so the preview takes none of the card's styles. */}
    {preview}
    </>
  );
}
