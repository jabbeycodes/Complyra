import { plainText } from "../../data/plainText";
import { EmergencySheetGapsFor } from "../emergencySheet/EmergencySheetGaps";
import { useEffect, useMemo, useState } from "react";
import { Download, Eye, Printer, Search } from "lucide-react";
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { monthKeyFrom } from "../../data/monthlyChecks";
import { Empty, PageHeading } from "../../components";
import {
  canAccessReportLibrary,
  reportMatches,
  reportsForRole,
  type ReportDefinition,
} from "./reportLibrary";
import {
  listReportRecordOptions,
  type ReportRecordOption,
  reportStaff,
  type ReportRunContext,
} from "./reportRunners";
import { printFieldsFor, type PrintChoicesState, type PrintFields } from "../../data/printChoices";
import PrintChoices from "./PrintChoices";
import { usePrintChoices } from "./usePrintChoices";
import { useReportRun, type ReportRunMode } from "./useReportRun";
import { personLabel } from "../../components/personLabel";

/**
 * Report Library — one catalog over the reports that already exist across
 * the app. Pick a report, set its scope (home / Individual / dates), and
 * download or print it. Every run goes through the same builder or API
 * download as the report's home surface (see reportRunners.ts).
 */

export default function ReportLibraryPage() {
  const { api, session, workspace } = useData();
  const [query, setQuery] = useState("");
  const thisMonth = monthKeyFrom(centralTodayIso());
  const { state: choices, chosen, choose, show, clear } = usePrintChoices(session, workspace);

  const entries = useMemo(
    () => (session ? reportsForRole(session.roleKey) : []),
    [session],
  );
  const modules = useMemo(
    () => ["All reports", ...new Set(entries.map((entry) => entry.module))],
    [entries],
  );
  const moduleFilter = modules.includes(choices.group) ? choices.group : "All reports";
  const visible = entries.filter((entry) => {
    if (moduleFilter !== "All reports" && entry.module !== moduleFilter) return false;
    return reportMatches(entry, query);
  });
  const groups = useMemo(() => {
    const out: { module: string; entries: ReportDefinition[] }[] = [];
    for (const entry of visible) {
      const group = out.find((row) => row.module === entry.module);
      if (group) group.entries.push(entry);
      else out.push({ module: entry.module, entries: [entry] });
    }
    return out;
  }, [visible]);

  if (!session || !workspace) return null;

  if (!canAccessReportLibrary(session.roleKey)) {
    return (
      <>
        <PageHeading title="Report Library" />
        <section className="panel">
          <Empty
            mark="quiet"
            title="Report Library is not available for your role"
            text="It is available to agency administrators, program and house managers, nurses, and auditors."
          />
        </section>
      </>
    );
  }

  const ctx: ReportRunContext = { api, session, workspace };

  return (
    <>
      <PageHeading
        title="Report Library"
        description="Every report in the app, in one place. Preview, print or download it."
      />

      <PrintChoices workspace={workspace} value={choices.shared} onChange={choose} onClear={chosen ? clear : undefined} maxMonth={thisMonth} />

      <div className="report-library-tools">
        <label className="report-library-search">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search reports — try “mileage” or “GER”"
            aria-label="Search reports"
          />
        </label>
        <Tabs
          value={moduleFilter}
          onValueChange={(value) => show({ group: String(value) })}
        >
          <TabsList className="tabs" aria-label="Report groups">
            {modules.map((name) => (
              <TabsTab
                key={name}
                value={name}
                className={({ selected }) => (selected ? "selected" : "")}
              >
                {name}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {groups.length === 0 && (
        <section className="panel">
          <Empty mark="quiet" title="No reports match" text="Try a different search or group." />
        </section>
      )}

      {groups.map((group) => (
        <section key={group.module} className="report-library-group">
          <h2>{group.module}</h2>
          <div className="report-library-grid">
            {group.entries.map((entry) => (
              <ReportEntryCard
                key={entry.id}
                def={entry}
                ctx={ctx}
                choices={choices}
                onChoose={(patch) => choose(patch, entry.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function ReportEntryCard({
  def,
  ctx,
  choices,
  onChoose,
}: {
  def: ReportDefinition;
  ctx: ReportRunContext;
  choices: PrintChoicesState;
  /** Changes this report alone. */
  onChoose: (patch: Partial<PrintFields>) => void;
}) {
  const { workspace } = ctx;
  const has = (kind: ReportDefinition["scopes"][number]) => def.scopes.includes(kind);
  const siteOptional = has("agency"); // agency reports may run for all homes
  const sites = workspace.sites;
  const { siteId, individualId, monthKey, from, to } = printFieldsFor(def, choices, workspace);
  const individuals = useMemo(
    () =>
      workspace.individuals.filter((person) => !siteId || person.siteId === siteId),
    [workspace.individuals, siteId],
  );
  const [recordId, setRecordId] = useState<string>("");
  const [recordOptions, setRecordOptions] = useState<ReportRecordOption[]>([]);
  // Empty-states journey: "Nothing on file yet" is only said once the
  // record list has answered; until then the picker is still loading.
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  const [staffUserId, setStaffUserId] = useState<string>("");
  const [allMonths, setAllMonths] = useState(false);
  const [year, setYear] = useState<number>(() => Number(centralTodayIso().slice(0, 4)));
  const { run: make, busy, error, done, preview } = useReportRun(def, ctx);

  // Load the record picker for this entry whenever its inputs change.
  const recordDeps = `${siteId}|${individualId}`;
  useEffect(() => {
    if (!def.recordKind) return;
    let live = true;
    setRecordsLoaded(false);
    listReportRecordOptions(ctx, def, { siteId: siteId || null, individualId: individualId || null })
      .then((options) => {
        if (!live) return;
        setRecordOptions(options);
        setRecordsLoaded(true);
        setRecordId((current) =>
          options.some((option) => option.id === current) ? current : (options[0]?.id ?? ""),
        );
      })
      .catch(() => {
        if (live) {
          setRecordOptions([]);
          setRecordsLoaded(true);
        }
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.id, def.recordKind, recordDeps]);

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

  const monthOptional = (def.id === "hm-checklists" || def.id === "service-logs");
  // Empty-states journey: a record report with nothing on file has nothing
  // to download or print, so its buttons say so instead of looking ready.
  const recordReport = has("record") && Boolean(def.recordKind);
  const nothingOnFile = recordReport && recordsLoaded && recordOptions.length === 0;
  const recordsPending = recordReport && !recordsLoaded;
  const blocked = busy !== null || nothingOnFile || recordsPending;

  return (
    <article className="panel report-card">
      <h3>{def.title}</h3>
      <p className="muted">{def.description}</p>

      <div className="report-card-controls">
        {has("site") && (
          <label>
            Home
            <select value={siteId} onChange={(event) => onChoose({ siteId: event.target.value })}>
              {siteOptional && <option value="">All homes</option>}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {has("individual") && (
          <label>
            Individual
            <select value={individualId} onChange={(event) => onChoose({ individualId: event.target.value })}>
              {individuals.length === 0 && <option value="">No Individuals in this home</option>}
              {individuals.map((person) => (
                <option key={person.id} value={person.id}>
                  {personLabel(person, individuals)}
                </option>
              ))}
            </select>
          </label>
        )}

        {has("staff") && (
          <label>
            Staff member
            <select value={staffUserId} onChange={(event) => setStaffUserId(event.target.value)}>
              <option value="">Choose a staff member</option>
              {reportStaff(ctx).map((member) => (
                <option key={member.id} value={member.id}>
                  {personLabel(member, reportStaff(ctx), ["role"])} · {member.role}
                </option>
              ))}
            </select>
          </label>
        )}

        {has("record") && (
          <label>
            {def.recordKind === "packet"
              ? "Packet"
              : def.recordKind === "weeklyChecklist"
                ? "Week"
                : def.recordKind === "qaAudit"
                  ? "Audit"
                  : def.recordKind === "appointment"
                    ? "Appointment"
                    : def.recordKind === "delegation"
                      ? "Delegation"
                      : "Checklist"}
            <select value={recordId} onChange={(event) => setRecordId(event.target.value)}>
              {recordOptions.length === 0 && (
                <option value="">{recordsLoaded ? "Nothing on file yet" : "Loading…"}</option>
              )}
              {recordOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {plainText(option.label)}
                </option>
              ))}
            </select>
          </label>
        )}

        {has("month") && (
          <label>
            Month
            <input
              type="month"
              value={monthKey}
              disabled={monthOptional && allMonths}
              onChange={(event) => { if (event.target.value) onChoose({ monthKey: event.target.value }); }}
            />
          </label>
        )}
        {has("month") && monthOptional && (
          <label className="report-card-check">
            <input
              type="checkbox"
              checked={allMonths}
              onChange={(event) => setAllMonths(event.target.checked)}
            />
            All months
          </label>
        )}

        {has("year") && (
          <label>
            Year
            <input
              type="number"
              value={year}
              min={2000}
              max={2100}
              onChange={(event) => setYear(Number(event.target.value))}
            />
          </label>
        )}

        {has("dateRange") && (
          <>
            <label>
              From
              <input type="date" value={from} onChange={(event) => { if (event.target.value) onChoose({ from: event.target.value }); }} />
            </label>
            <label>
              To
              <input type="date" value={to} onChange={(event) => { if (event.target.value) onChoose({ to: event.target.value }); }} />
            </label>
          </>
        )}
      </div>

      {def.id === "emergency-sheet" && <EmergencySheetGapsFor workspace={workspace} individualId={individualId} />}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {done && !error && <p className="quiet-note" role="status">{done}</p>}

      {nothingOnFile && (
        <p className="quiet-note">
          Nothing is on file for this choice yet, so there is nothing to download or print. Pick
          another home or Individual, or file one first.
        </p>
      )}
      <div className="report-card-actions clear-of-nav">
        <button className="button" disabled={blocked} onClick={() => void run("preview")}>
          <Eye size={18} aria-hidden="true" /> {busy === "preview" ? "Preparing…" : "Preview"}
        </button>
        <button className="button" disabled={blocked} onClick={() => void run("print")}>
          <Printer size={18} aria-hidden="true" /> {busy === "print" ? "Preparing…" : "Print"}
        </button>
        <button className="button primary" disabled={blocked} onClick={() => void run("download")}>
          <Download size={18} aria-hidden="true" /> {busy === "download" ? "Preparing…" : "Download PDF"}
        </button>
      </div>
      {preview}
    </article>
  );
}
