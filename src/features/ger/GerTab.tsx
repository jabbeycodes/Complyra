import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, Plus } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Badge, Empty, formatDate, formatDateLong } from "../../components";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { brandedPrintHtml, type PrintHtmlBrand } from "../../data/printHtml";
import {
  GER_EVENT_TYPES,
  GER_SEVERITIES,
  canEditGerReportBody,
  canReadAllGerReports,
  deriveGerResolutionDisplay,
  formatGerDue,
  gerEventTime,
  gerDeadlineNames,
  gerDeadlines,
  gerMissingDetails,
  gerNeedsFollowUp,
  gerOverdueKinds,
  isGerReporter,
  GER_DEADLINE_STATE,
  GER_OWN_REPORT,
  type GerReport,
  type GerReportDraft,
  type GerSeverity,
} from "../../data/ger";
import { gerAsksWhoWasTold, gerDetailRows, gerToldLines, gerUnanswered } from "../../data/gerTypeQuestions";
import {
  gerNoticeLines,
  gerOwnerText,
  gerSomeoneElseText,
  gerToldText,
  gerWhoCanText,
  ownerOptionLabel,
  type GerHandoffView,
} from "../../data/ownership";
import { everyStaff } from "../../data/staffDeactivation";
import { GER_STATUS_LABELS } from "../mobile/fieldLogs";
import GerRowNotes from "./GerRowNotes";
import GerReportFilters from "./GerReportFilters";
import { filterGerReports, GER_RESOLUTION_LABELS, gerFiltersActive, NO_GER_FILTERS } from "./gerFilters";
import FallPromptList from "./FallPromptList";
import GerTypeQuestions, { GerBlankCount } from "./GerTypeQuestions";
import ReportChartLink from "./ReportChartLink";
import { useGerOverdueNotices } from "./useGerOverdueNotices";
import { sameValues, useLeaveCheck } from "../healthTrack/leaveCheck";
import { followUpQuestion, reportQuestion, reportValues } from "./reportLeave";
import "../ownership/ownership.css";
import { personLabel } from "../../components/personLabel";

/**
 * Reporting tab (program site): event reports for the people at this home.
 * List + filters, the report form, reviewer decisions, and the follow-up
 * lifecycle (assign a manager, set a due date, investigate, resolve with a
 * closure note). Approved reports lock; drafts can be deleted by their
 * author. Auditors read everything here and change nothing.
 */

type SitePerson = { id: string; name: string };

function emptyDraft(siteId: string, individualId: string): GerReportDraft {
  const today = centralTodayIso();
  return {
    siteId,
    individualId,
    linkedIndividualIds: [],
    eventDate: today,
    eventTime: "",
    location: "",
    eventType: "Other",
    severity: "Moderate",
    description: "",
    immediateActions: "",
    notificationsMade: [],
    witnesses: "",
    reporterName: "",
    reporterSignature: "",
    reporterDate: today,
  };
}

function reportToDraft(report: GerReport): GerReportDraft {
  return {
    siteId: report.siteId,
    individualId: report.individualId,
    linkedIndividualIds: report.linkedIndividualIds,
    eventDate: report.eventDate,
    eventTime: report.eventTime,
    location: report.location,
    eventType: report.eventType,
    severity: report.severity,
    description: report.description,
    immediateActions: report.immediateActions,
    notificationsMade: report.notificationsMade,
    witnesses: report.witnesses,
    typeDetails: report.typeDetails,
    reporterName: report.reporterName,
    reporterSignature: report.reporterSignature,
    reporterDate: report.reporterDate,
  };
}

/** The follow-up as the report holds it, which the form starts from. */
function followUpOf(report: GerReport) {
  return {
    resolutionStatus:
      report.resolutionStatus === "resolved" || report.resolutionStatus === "in_progress"
        ? report.resolutionStatus
        : ("unaddressed" as const),
    assignedManagerUserId: report.assignedManagerUserId ?? "",
    resolutionDueOn: report.resolutionDueOn ?? "",
    investigationRequired: report.investigationRequired,
    investigationNotes: report.investigationNotes,
    closureNote: report.closureNote,
  };
}

const asText = (values: Record<string, string | boolean>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value).trim()]));

function gerPrintHtml(report: GerReport, individualName: string, brand: PrintHtmlBrand, appNotices: string[]): string {
  const esc = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const notifications = notificationLines(report, appNotices).map(esc).join("<br>") || "None recorded";
  return brandedPrintHtml({
    brand,
    title: `Event report (GER) — ${individualName}`,
    styles: `body{line-height:1.45}h1{font-size:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:6px 8px;text-align:left;vertical-align:top}th{width:200px;background:#eee}`,
    bodyHtml: `<h1>Event report (GER)</h1>
<p><strong>${esc(individualName)}</strong> · ${esc(report.eventType)} · Severity: ${esc(report.severity)}</p>
<table>
<tr><th>Event date / time</th><td>${esc(`${formatDateLong(report.eventDate)}${report.eventTime ? ` at ${gerEventTime(report.eventTime)}` : ""}`)}</td></tr>
<tr><th>Location</th><td>${esc(report.location)}</td></tr>
<tr><th>What happened</th><td>${esc(report.description)}</td></tr>
${gerDetailRows(report.eventType, report.typeDetails, report.status).map(([label, value]) => `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`).join("\n")}
<tr><th>Immediate actions</th><td>${esc(report.immediateActions)}</td></tr>
<tr><th>Notifications made</th><td>${notifications}</td></tr>
<tr><th>Witnesses</th><td>${esc(report.witnesses)}</td></tr>
<tr><th>Reported by</th><td>${esc(report.reporterName)} — signed ${esc(report.reporterSignature)} on ${esc(report.reporterDate && formatDateLong(report.reporterDate))}</td></tr>
<tr><th>Status</th><td>${esc(GER_STATUS_LABELS[report.status])}</td></tr>
<tr><th>Follow-up</th><td>${esc(GER_RESOLUTION_LABELS[deriveGerResolutionDisplay(report)] ?? report.resolutionStatus)}${report.closureNote ? ` — ${esc(report.closureNote)}` : ""}</td></tr>
</table>`,
  });
}

/** What the reporter wrote down, then what the app sent (T777). */
function notificationLines(report: GerReport, appNotices: string[]): string[] {
  return [...gerToldLines(report.eventType, report.typeDetails), ...report.notificationsMade.map((n) => `${n.party} — ${n.name} (${n.atTime})`), ...appNotices];
}

export default function GerTab({
  siteId,
  siteName,
  individuals,
  reportId = null,
  onReportGone,
  startWith = null,
}: {
  siteId: string;
  siteName: string;
  individuals: SitePerson[];
  /** T663: show only this report, without the home's list (EventReportPage). */
  reportId?: string | null;
  /** T791: open on the form, filled in with this. Cancel leaves through onReportGone. */
  startWith?: GerReportDraft | null;
  /** The shown report was deleted. */
  onReportGone?: () => void;
}) {
  const { api, session, workspace } = useData();
  const agencyTimezone = session?.agencyIdentity?.timezone;
  const [reports, setReports] = useState<GerReport[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"all" | "overdue" | "review" | "followup" | "unassigned" | "resolved">("all");
  const [find, setFind] = useState(NO_GER_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(reportId);
  const [draft, setDraft] = useState<GerReportDraft | null>(startWith);
  const [editingId, setEditingId] = useState<string | null>(null);
  // What is kept if the person leaves now: the draft as it opened, or as last saved.
  const [kept, setKept] = useState<{ draft: GerReportDraft | null; onFile: boolean }>({ draft: startWith, onFile: false });
  const openDraft = (next: GerReportDraft, id: string | null) => {
    setDraft(next);
    setKept({ draft: next, onFile: id !== null });
    setEditingId(id);
  };
  // T836: times submitting was tried while the type's questions had blanks.
  const [blankTries, setBlankTries] = useState(0);
  const [reviewNote, setReviewNote] = useState("");
  const [resolution, setResolution] = useState({
    resolutionStatus: "unaddressed" as "unaddressed" | "in_progress" | "resolved",
    assignedManagerUserId: "",
    resolutionDueOn: "",
    investigationRequired: false,
    investigationNotes: "",
    closureNote: "",
  });
  // Someone has worked on the follow-up since it was filled in or saved.
  const [followUpEdited, setFollowUpEdited] = useState(false);

  const canCreate = session?.permissions["ger.create"] === true;
  const canReview = session?.permissions["ger.review"] === true;
  const canResolve = session?.permissions["ger.resolve"] === true;
  // Reporter-only readers (DSPs) see just their own filed reports here;
  // the API list already arrives scoped that way.
  const reporterOnly = !canReadAllGerReports(session);

  const load = useCallback(async () => {
    try {
      setReports(await api.listGerReports({ siteId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load event reports.");
    }
  }, [api, siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const personOf = useCallback(
    (id: string) =>
      // A discharged person's report is still worked until it is closed.
      [...individuals, ...(workspace?.individuals ?? []), ...(workspace?.dischargedIndividuals ?? [])]
        .find((p) => p.id === id),
    [individuals, workspace],
  );
  const knownName = useCallback((id: string) => personOf(id)?.name ?? null, [personOf]);
  const nameOf = useCallback((id: string) => knownName(id) ?? "An Individual", [knownName]);

  const selected = useMemo(
    () => reports?.find((r) => r.id === selectedId) ?? null,
    [reports, selectedId],
  );

  useEffect(() => {
    if (selected) {
      setResolution(followUpOf(selected));
      setFollowUpEdited(false);
    }
  }, [selected]);

  // T777: who can own the follow-up and who was told. Read again after every
  // save (a new list), because saving an owner is what sends the notice.
  const [handoff, setHandoff] = useState<{ id: string; view: GerHandoffView | null } | null>(null);
  useEffect(() => {
    if (!selected) return;
    let live = true;
    const id = selected.id;
    api.getGerHandoff(id).then(
      (view) => { if (live) setHandoff({ id, view }); },
      () => { if (live) setHandoff({ id, view: null }); },
    );
    return () => { live = false; };
  }, [api, selected, reports]);
  const handoffView = handoff && handoff.id === selected?.id ? handoff.view : null;
  const handoffFailed = handoff !== null && handoff.id === selected?.id && !handoff.view;
  const toldAbout = useGerOverdueNotices(reports);
  const appNotices = handoffView ? gerNoticeLines(handoffView, agencyTimezone) : [];

  // T663: opened from a notice or a link, the report itself takes focus, so
  // a screen reader starts at the event instead of the top of the app.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shown = selected !== null;
  useEffect(() => {
    if (reportId && shown) headingRef.current?.focus({ preventScroll: true });
  }, [reportId, shown]);

  const inView = useMemo(() => {
    if (!reports) return [];
    switch (filter) {
      case "overdue":
        return reports.filter((r) => gerOverdueKinds(r).length > 0);
      case "review":
        return reports.filter((r) => r.status === "submitted");
      case "followup":
        return reports.filter(
          (r) =>
            (r.status === "submitted" || r.status === "approved") &&
            r.resolutionStatus !== "resolved",
        );
      case "unassigned":
        return reports.filter((r) => gerNeedsFollowUp(r) && !gerOwnerText(r, workspace).assigned);
      case "resolved":
        return reports.filter((r) => r.resolutionStatus === "resolved");
      default:
        return reports;
    }
  }, [reports, filter, workspace]);
  const visible = useMemo(() => filterGerReports(inView, find, knownName), [inView, find, knownName]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  // T849: a report that saved but did not submit. Trying again updates it;
  // it used to create the same event a second and third time.
  const savedId = useRef<string | null>(null);

  const saveDraft = async (submitAfter: boolean) => {
    if (!draft) return;
    if (submitAfter && gerUnanswered(draft.eventType, draft.typeDetails).length > 0) {
      setBlankTries((tries) => tries + 1);
      return;
    }
    await run(async () => {
      const existing = editingId ?? savedId.current;
      const saved = existing
        ? await api.updateGerReport(existing, draft)
        : await api.createGerReport(draft);
      savedId.current = saved.id;
      setKept({ draft, onFile: true });
      if (submitAfter) await api.submitGerReport(saved.id);
      savedId.current = null;
      setDraft(null);
      setBlankTries(0);
      setEditingId(null);
      setSelectedId(saved.id);
    });
  };

  const { leave, onFocus } = useLeaveCheck({
    question: draft
      ? kept.draft && sameValues(reportValues(kept.draft, kept.onFile), reportValues(draft, kept.onFile))
        ? null
        : reportQuestion(kept.onFile, "event report")
      : selected
        ? followUpQuestion(
            reviewNote.trim() !== "",
            followUpEdited && !sameValues(asText(followUpOf(selected)), asText(resolution)),
          )
        : null,
    busy,
  });

  if (!session) return null;

  const overdue = selected ? gerOverdueKinds(selected) : [];
  const told = handoffView ? gerToldText(overdue, handoffView.notices, agencyTimezone) : null;
  const missing = selected && selected.status !== "approved" ? gerMissingDetails(selected) : [];
  // Whoever reported an event cannot approve or close it.
  const isReporter = selected !== null && isGerReporter(selected, session);
  const draftMissing = draft ? gerMissingDetails({ ...draft, witnesses: draft.witnesses ?? "" }) : [];
  const reviewer = selected?.reviewedByUserId
    ? workspace?.staff.find((member) => member.id === selected.reviewedByUserId)?.name
    : undefined;

  return (
    <div className="ger-tab" onFocus={onFocus}>
      {reportId && !draft && (
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {reports === null && !error && <p role="status">Loading the event report…</p>}
        </>
      )}
      {(!reportId || draft) && (
      <div className="panel">
        <div className="panel-heading">
          <h2>Event reports (GER) — {siteName}</h2>
          {canCreate && !draft && (
            <button
              type="button"
              className="button primary"
              onClick={() =>
                leave(() => {
                  setReviewNote("");
                  openDraft(emptyDraft(siteId, individuals[0]?.id ?? ""), null);
                })
              }
            >
              <Plus size={15} aria-hidden /> New report
            </button>
          )}
        </div>
        <p className="muted">
          {reporterOnly
            ? "Significant events you have reported at this home — what happened, who was told, and the follow-up until it is resolved. Reports filed by other staff are reviewed by managers."
            : "Significant events for the people at this home — what happened, who was told, and the follow-up until it is resolved."}
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {!draft && (
          <>
            <FallPromptList api={api} session={session} people={individuals} refreshKey={reports} />
            {reports !== null && reports.length > 0 && (
              <GerReportFilters reports={reports} shown={visible.length} filters={find} onChange={setFind} nameOf={knownName} personOf={personOf} />
            )}
            <ToggleGroup
              className="ger-filters"
              aria-label="Filter reports"
              deselectable={false}
              value={[filter]}
              onValueChange={(next) => {
                const v = next[0];
                if (v) setFilter(v as typeof filter);
              }}
            >
              {(
                [
                  ["all", "All"],
                  ["overdue", "Overdue"],
                  ["review", "Awaiting review"],
                  ["followup", "Follow-up open"],
                  ["unassigned", "Not assigned"],
                  ["resolved", "Resolved"],
                ] as const
              ).map(([id, label]) => (
                <Toggle
                  key={id}
                  value={id}
                  className={({ pressed }) =>
                    pressed ? "chip selected" : "chip"
                  }
                >
                  {label}
                </Toggle>
              ))}
            </ToggleGroup>
            {reports === null ? (
              // A failed read is said above; it is neither loading nor empty.
              error ? null : <p className="muted">Loading…</p>
            ) : reports.length === 0 ? (
              <Empty
                title={reporterOnly ? "You have not filed an event report at this home yet." : "No event reports at this home yet."}
                mark="quiet"
              />
            ) : visible.length === 0 ? (
              <Empty
                title={gerFiltersActive(find) ? "No event reports match your search and filters." : "No event reports match this view."}
                mark="quiet"
              />
            ) : (
              <ul className="record-list">
                {visible.map((report) => {
                  const display = deriveGerResolutionDisplay(report);
                  return (
                    <li key={report.id} className={`record-row${report.id === selectedId ? " is-open" : ""}`}>
                      <button
                        type="button"
                        className="record-row-main"
                        aria-current={report.id === selectedId ? "true" : undefined}
                        onClick={() => {
                          if (report.id === selectedId) return;
                          leave(() => {
                            setReviewNote("");
                            setSelectedId(report.id);
                          });
                        }}
                      >
                        <strong>
                          {report.eventType} — {nameOf(report.individualId)}
                        </strong>
                        <span className="muted">
                          {" "}
                          ·{" "}
                          <span className="ger-when">
                            {formatDate(report.eventDate)}
                            {report.eventTime ? `, ${gerEventTime(report.eventTime)}` : ""}
                          </span>
                        </span>
                        <span className="muted">
                          {" "}
                          · Follow-up: {GER_RESOLUTION_LABELS[display]}
                        </span>
                        {gerNeedsFollowUp(report) && (
                          <span className="muted">{` · ${gerOwnerText(report, workspace).text}`}</span>
                        )}
                        <GerRowNotes report={report} told={toldAbout(report).text} />
                      </button>
                      <Badge status={`Severity: ${report.severity}`} />
                      <Badge status={GER_STATUS_LABELS[report.status]} />
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {draft && (
          <form
            className="ger-form"
            onSubmit={(e) => {
              e.preventDefault();
              void saveDraft(false);
            }}
          >
            <h3>{editingId ? "Edit event report" : "New event report"}</h3>
            <label>
              Individual
              <select
                value={draft.individualId}
                onChange={(e) => setDraft({ ...draft, individualId: e.target.value })}
                required
              >
                {individuals.map((person) => (
                  <option key={person.id} value={person.id}>
                    {personLabel(person, individuals)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Other Individuals involved (optional)
              <select
                multiple
                value={draft.linkedIndividualIds ?? []}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    linkedIndividualIds: [...e.target.selectedOptions].map((o) => o.value),
                  })
                }
              >
                {individuals
                  .filter((p) => p.id !== draft.individualId)
                  .map((person) => (
                    <option key={person.id} value={person.id}>
                      {personLabel(person, individuals)}
                    </option>
                  ))}
              </select>
            </label>
            <div className="form-grid">
              <label>
                Event date
                <input
                  type="date"
                  value={draft.eventDate}
                  onChange={(e) => setDraft({ ...draft, eventDate: e.target.value })}
                  required
                />
              </label>
              <label>
                Event time
                <input
                  type="time"
                  value={draft.eventTime}
                  onChange={(e) => setDraft({ ...draft, eventTime: e.target.value })}
                />
              </label>
              <label>
                Event type
                <select
                  value={draft.eventType}
                  onChange={(e) => {
                    setDraft({ ...draft, eventType: e.target.value as GerReportDraft["eventType"], typeDetails: {} });
                    setBlankTries(0);
                  }}
                >
                  {GER_EVENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Severity
                <select
                  value={draft.severity}
                  onChange={(e) =>
                    setDraft({ ...draft, severity: e.target.value as GerSeverity })
                  }
                >
                  {GER_SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {severity}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <GerTypeQuestions
              type={draft.eventType}
              details={draft.typeDetails}
              onChange={(typeDetails) => setDraft({ ...draft, typeDetails })}
              checked={blankTries}
            />
            <label>
              Location
              <input
                value={draft.location}
                onChange={(e) => setDraft({ ...draft, location: e.target.value })}
              />
            </label>
            <label>
              What happened
              <textarea
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                rows={4}
                required
              />
            </label>
            <label>
              Immediate actions / first aid
              <textarea
                value={draft.immediateActions}
                onChange={(e) => setDraft({ ...draft, immediateActions: e.target.value })}
                rows={3}
              />
            </label>
            <label>
              {gerAsksWhoWasTold(draft.eventType) ? "Anyone else told" : "Notifications made"} (one per line: who — name — time)
              <textarea
                value={(draft.notificationsMade ?? [])
                  .map((n) => `${n.party} — ${n.name} — ${n.atTime}`)
                  .join("\n")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    notificationsMade: e.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean)
                      .map((line) => {
                        const [party = "", name = "", atTime = ""] = line
                          .split("—")
                          .map((part) => part.trim());
                        return { party, name, atTime };
                      }),
                  })
                }
                rows={3}
              />
            </label>
            <label>
              Witnesses
              <input
                value={draft.witnesses}
                onChange={(e) => setDraft({ ...draft, witnesses: e.target.value })}
              />
            </label>
            <div className="form-grid">
              <label>
                Reporting staff name
                <input
                  value={draft.reporterName}
                  onChange={(e) => setDraft({ ...draft, reporterName: e.target.value })}
                  required
                />
              </label>
              <label>
                Electronic signature (type full name)
                <input
                  value={draft.reporterSignature}
                  onChange={(e) =>
                    setDraft({ ...draft, reporterSignature: e.target.value })
                  }
                  required
                />
              </label>
              <label>
                Report date
                <input
                  type="date"
                  value={draft.reporterDate}
                  onChange={(e) => setDraft({ ...draft, reporterDate: e.target.value })}
                  required
                />
              </label>
            </div>
            {draftMissing.length > 0 && (
              <p className="ger-overdue">
                <CircleAlert size={16} aria-hidden /> {`A Critical report needs ${draftMissing.join(" and ")} before it is approved. Write "None" if there were none.`}
              </p>
            )}
            <GerBlankCount type={draft.eventType} details={draft.typeDetails} checked={blankTries} />
            <div className="form-actions">
              <button type="submit" className="button" disabled={busy}>
                Save draft
              </button>
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => void saveDraft(true)}
              >
                Save and submit
              </button>
              <button
                type="button"
                className="button ghost"
                onClick={() =>
                  leave(() => {
                    savedId.current = null;
                    setDraft(null);
                    setBlankTries(0);
                    setEditingId(null);
                    if (startWith && !editingId) onReportGone?.();
                  })
                }
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
      )}

      {selected && !draft && (
        <div className={`panel ger-detail${reportId ? " is-opened" : ""}`}>
          <div className="panel-heading">
            <h3 ref={headingRef} tabIndex={-1}>
              {selected.eventType} — {nameOf(selected.individualId)}
            </h3>
            <PrintDownloadButtons
              key={selected.id}
              what="event report"
              printOnly
              load={async () => ({
                name: `event-report-${selected.id}.html`,
                blob: new Blob([gerPrintHtml(selected, nameOf(selected.individualId), { agencyName: session?.agencyName ?? "Agency", logoDataUrl: workspace?.branding.logoUrl ?? null }, appNotices)], { type: "text/html" }),
              })}
            />
          </div>
          <p className="ger-status-line">
            <Badge status={GER_STATUS_LABELS[selected.status]} />
            <Badge status={`Severity: ${selected.severity}`} />
            {missing.length > 0 && (
              <span className="ger-overdue">
                <CircleAlert size={16} aria-hidden /> {`Incomplete: no ${missing.join(" or ")}`}
              </span>
            )}
            {gerNeedsFollowUp(selected) && !gerOwnerText(selected, workspace).assigned && (
              <span className="ger-overdue">
                <CircleAlert size={16} aria-hidden /> {gerOwnerText(selected, workspace).text}
              </span>
            )}
          </p>
          {overdue.length > 0 && (
            <div className="ger-escalation" role="status">
              <p>
                <span className="ger-overdue">
                  <CircleAlert size={16} aria-hidden /> {`Overdue: ${gerDeadlineNames(overdue)}`}
                </span>
                <span>{told ? `${told.text}.` : handoffFailed ? "Who was notified could not be loaded." : "Checking who was notified…"}</span>
              </p>
              {told && !told.complete && handoffView?.canNotify && (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() => void run(async () => { await api.notifyGerOverdue(selected.id); })}
                >
                  Notify them now
                </button>
              )}
            </div>
          )}
          <div className="ger-handoff">
            <p>
              {handoffView && (
                <>
                  ISP admission owner: <strong>{handoffView.admissionOwner?.name ?? "no one named yet"}</strong>
                </>
              )}
            </p>
            <ReportChartLink className="button" person={personOf(selected.individualId)} roleKey={session.roleKey} />
          </div>
          <dl className="ger-fields">
            <dt>Severity</dt>
            <dd>{selected.severity}</dd>
            <dt>When</dt>
            <dd>
              {formatDate(selected.eventDate)}
              {selected.eventTime ? ` at ${gerEventTime(selected.eventTime)}` : ""} · {selected.location || "—"}
            </dd>
            <dt>What happened</dt>
            <dd>{selected.description}</dd>
            {gerDetailRows(selected.eventType, selected.typeDetails, selected.status).map(([label, value]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
            <dt>Immediate actions</dt>
            <dd>{selected.immediateActions || "—"}</dd>
            <dt>Notifications</dt>
            <dd>
              {notificationLines(selected, appNotices).length > 0 ? (
                <ul className="ger-notices">
                  {notificationLines(selected, appNotices).map((line, index) => <li key={index}>{line}</li>)}
                </ul>
              ) : handoffFailed ? (
                "Could not be loaded"
              ) : handoffView ? (
                "None recorded"
              ) : (
                "Loading…"
              )}
            </dd>
            <dt>Witnesses</dt>
            <dd>{selected.witnesses || "—"}</dd>
            {selected.linkedIndividualIds.length > 0 && (
              <>
                <dt>Also involved</dt>
                <dd>{selected.linkedIndividualIds.map(nameOf).join(", ")}</dd>
              </>
            )}
            <dt>Reported by</dt>
            <dd>
              {selected.reporterName} — signed {selected.reporterSignature} on{" "}
              {formatDate(selected.reporterDate)}
            </dd>
            <dt>Status</dt>
            <dd>
              {GER_STATUS_LABELS[selected.status]}
              {selected.reviewedAt
                ? `${reviewer ? ` by ${reviewer}` : ""}, ${formatGerDue(selected.reviewedAt, agencyTimezone)}`
                : ""}
              {selected.reviewNote ? ` — ${selected.reviewNote}` : ""}
            </dd>
            {gerDeadlines(selected).map((deadline) => (
              <Fragment key={deadline.kind}>
                <dt>{deadline.label} due</dt>
                <dd>
                  {formatGerDue(deadline.dueAt, agencyTimezone)} · {GER_DEADLINE_STATE[deadline.state]}
                </dd>
              </Fragment>
            ))}
          </dl>

          {canEditGerReportBody(selected, session) && canCreate && (
            <div className="form-actions">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() =>
                  leave(() => {
                    setReviewNote("");
                    openDraft(reportToDraft(selected), selected.id);
                  })
                }
              >
                Edit report
              </button>
              {selected.status !== "submitted" && selected.status !== "approved" && (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.submitGerReport(selected.id);
                    })
                  }
                >
                  Submit for review
                </button>
              )}
              {selected.status === "draft" && (
                <button
                  type="button"
                  className="button danger"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.deleteGerReport(selected.id);
                      setSelectedId(null);
                      onReportGone?.();
                    })
                  }
                >
                  Delete draft
                </button>
              )}
            </div>
          )}

          {selected.status === "submitted" && !canReview && handoffView && (
            <p>{`Waiting for approval. ${isReporter ? gerSomeoneElseText(handoffView.approvers, "approve") : gerWhoCanText(handoffView.approvers, "approve")}`}</p>
          )}

          {selected.status === "submitted" && canReview && (
            <form className="ger-review" onSubmit={(e) => e.preventDefault()}>
              <h4>Review</h4>
              {isReporter && (
                <p>{handoffView ? gerSomeoneElseText(handoffView.approvers, "approve") : GER_OWN_REPORT.approve}</p>
              )}
              {!isReporter && missing.length > 0 && (
                <p className="ger-overdue">
                  <CircleAlert size={16} aria-hidden /> {`This Critical report has no ${missing.join(" or ")}. Return it to be completed, or say in the review note why it can be approved.`}
                </p>
              )}
              <label>
                Review note
                <input
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder={isReporter ? "What you will correct" : missing.length > 0 ? "Required for this report" : "Required context for a return; optional on approval"}
                />
              </label>
              <div className="form-actions">
                {!isReporter && <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.reviewGerReport(selected.id, "approved", reviewNote);
                      setReviewNote("");
                    })
                  }
                >
                  Approve
                </button>}
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.reviewGerReport(selected.id, "returned", reviewNote);
                      setReviewNote("");
                    })
                  }
                >
                  {isReporter ? "Take back to correct" : "Return for corrections"}
                </button>
              </div>
            </form>
          )}

          {(selected.status === "submitted" || selected.status === "approved") && (
            <div className="ger-resolution">
              <h4>
                Follow-up — {GER_RESOLUTION_LABELS[deriveGerResolutionDisplay(selected)]}
              </h4>
              {canResolve ? (
                <form
                  onChange={() => setFollowUpEdited(true)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      await api.updateGerResolution(selected.id, {
                        resolutionStatus: resolution.resolutionStatus,
                        assignedManagerUserId: resolution.assignedManagerUserId || null,
                        resolutionDueOn: resolution.resolutionDueOn || null,
                        investigationRequired: resolution.investigationRequired,
                        investigationNotes: resolution.investigationNotes,
                        closureNote: resolution.closureNote,
                      });
                      setFollowUpEdited(false);
                    });
                  }}
                >
                  <div className="form-grid">
                    <label>
                      Follow-up status
                      <select
                        value={resolution.resolutionStatus}
                        onChange={(e) =>
                          setResolution({
                            ...resolution,
                            resolutionStatus: e.target.value as typeof resolution.resolutionStatus,
                          })
                        }
                      >
                        <option value="unaddressed">Unaddressed</option>
                        <option value="in_progress">In progress</option>
                        <option value="resolved" disabled={isReporter}>Resolved</option>
                      </select>
                    </label>
                    <label>
                      Assigned manager
                      <select
                        value={resolution.assignedManagerUserId}
                        onChange={(e) =>
                          setResolution({
                            ...resolution,
                            assignedManagerUserId: e.target.value,
                          })
                        }
                      >
                        <option value="">Unassigned</option>
                        {/* Someone who can no longer own it stays named until it is changed. */}
                        {selected.assignedManagerUserId &&
                          !handoffView?.candidates.some((c) => c.userId === selected.assignedManagerUserId) && (
                          <option value={selected.assignedManagerUserId}>
                            {everyStaff(workspace).find((row) => row.id === selected.assignedManagerUserId)?.name ?? "Current manager"}
                          </option>
                        )}
                        {handoffView?.candidates.map((candidate) => (
                          <option key={candidate.userId} value={candidate.userId}>
                            {ownerOptionLabel(candidate, handoffView.admissionOwner?.userId)}
                          </option>
                        ))}
                      </select>
                      {handoffFailed && <span role="alert">The list of managers could not be loaded. Open the report again.</span>}
                    </label>
                    <label>
                      Due date
                      <input
                        type="date"
                        value={resolution.resolutionDueOn}
                        onChange={(e) =>
                          setResolution({ ...resolution, resolutionDueOn: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={resolution.investigationRequired}
                      onChange={(e) =>
                        setResolution({
                          ...resolution,
                          investigationRequired: e.target.checked,
                        })
                      }
                    />
                    Investigation required
                  </label>
                  {resolution.investigationRequired && (
                    <label>
                      Investigation notes
                      <textarea
                        value={resolution.investigationNotes}
                        onChange={(e) =>
                          setResolution({
                            ...resolution,
                            investigationNotes: e.target.value,
                          })
                        }
                        rows={3}
                      />
                    </label>
                  )}
                  {isReporter && (
                    <p>{handoffView ? gerSomeoneElseText(handoffView.closers, "close") : GER_OWN_REPORT.close}</p>
                  )}
                  {isReporter && selected.closureNote && <p>{`Closure note: ${selected.closureNote}`}</p>}
                  {!isReporter && <label>
                    Closure note (required to resolve)
                    <textarea
                      value={resolution.closureNote}
                      onChange={(e) =>
                        setResolution({ ...resolution, closureNote: e.target.value })
                      }
                      rows={2}
                    />
                  </label>}
                  <div className="form-actions">
                    <button type="submit" className="button primary" disabled={busy || (isReporter && resolution.resolutionStatus === "resolved")}>
                      Save follow-up
                    </button>
                  </div>
                </form>
              ) : (
                <p className="muted">
                  {gerOwnerText(selected, workspace).text}
                  {selected.resolutionDueOn
                    ? ` · due ${formatDate(selected.resolutionDueOn)}`
                    : ""}
                  {selected.closureNote ? ` · ${selected.closureNote}` : ""}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
