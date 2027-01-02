import { useMemo, useRef, useState, type ReactNode } from "react";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  GER_EVENT_TYPES,
  GER_SEVERITIES,
  canReadAllGerReports,
  deriveGerResolutionDisplay,
  gerEventTime,
  gerMissingDetails,
  gerOverdueText,
  validateGerDraft,
  type GerEventType,
  type GerReport,
  type GerReportDraft,
  type GerSeverity,
} from "../../data/ger";
import { gerAsksWhoWasTold, gerDetailRows, gerToldLines, gerUnanswered } from "../../data/gerTypeQuestions";
import { centralNowHhmm, centralTodayIso, formatIsoDay } from "./mar";
import { AppSelect } from "../../components/AppSelect";
import {
  GER_STATUS_LABELS,
  newGerDraft,
  parseNotificationsText,
} from "./fieldLogs";
import { keepOpenRecord, openRecordOn } from "./openRecord";
import { leavePage } from "../../navigation/leaveGuard";
import { sameValues, useLeaveCheck } from "../healthTrack/leaveCheck";
import { reportQuestion, reportValues } from "../ger/reportLeave";
import type { WorkspaceIndividual } from "./types";
import FallPromptList from "../ger/FallPromptList";
import GerTypeQuestions, { GerBlankCount } from "../ger/GerTypeQuestions";
import ReportChartLink from "../ger/ReportChartLink";
import GerReportFilters from "../ger/GerReportFilters";
import { filterGerReports, GER_RESOLUTION_LABELS, gerFiltersActive, NO_GER_FILTERS } from "../ger/gerFilters";
import "../ownership/ownership.css";
import { personLabel } from "../../components/personLabel";

/**
 * Mobile incident reports (GER) — file a general event report from the
 * field and read the home's recent reports. The form is the desktop
 * Reporting tab's form: same fields, same shared draft validation
 * (validateGerDraft — the API re-validates with the site context), same
 * draft → submit lifecycle (Save draft, or File report = create +
 * submit). Filing follows the ger.create permission the API asserts;
 * opening the log follows canViewGerReports, and the reports list
 * itself arrives reporter-scoped from the API — managers and auditors
 * read the home's reports, a DSP reads only the reports they filed.
 */

export default function MobileGerLog({
  api,
  session,
  siteId,
  siteName,
  people,
  reports,
  canCreate,
  canView,
  onBack,
  onLogged,
  listNotice,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  siteName: string;
  people: WorkspaceIndividual[];
  reports: GerReport[];
  canCreate: boolean;
  canView: boolean;
  /** Back to Quick log. Absent when the screen was opened from More. */
  onBack?: () => void;
  onLogged: () => void;
  /** Said above the list while it is loading or could not be read. */
  listNotice?: ReactNode;
}) {
  const [mode, setMode] = useState<"list" | "form">("list");
  const [selectedId, setSelectedId] = useState(() => openRecordOn("openEventReport", onBack ? "quicklog" : "eventreports"));
  const open = (id: string | null) => {
    setSelectedId(id);
    keepOpenRecord("openEventReport", id);
  };

  const personOf = useMemo(() => {
    const byId = new Map(people.map((person) => [person.id, person]));
    return (id: string) => byId.get(id);
  }, [people]);
  const knownName = (id: string) => personOf(id)?.name ?? null;
  const nameOf = (id: string) => knownName(id) ?? "An Individual";

  const selected = reports.find((report) => report.id === selectedId) ?? null;
  const [find, setFind] = useState(NO_GER_FILTERS);
  const finding = gerFiltersActive(find);
  // The short list is for a glance; a search looks through every report.
  const recent = finding ? filterGerReports(reports, find, knownName) : reports.slice(0, 8);

  if (mode === "form") {
    return (
      <GerReportForm
        api={api}
        session={session}
        siteId={siteId}
        people={people}
        onCancel={() => setMode("list")}
        onSaved={(reportId) => {
          setMode("list");
          open(reportId);
          onLogged();
        }}
      />
    );
  }

  return (
    <div>
      {onBack && (
        <button type="button" className="msh-text-button" onClick={onBack}>
          ‹ Quick log
        </button>
      )}
      <h3 className="msh-pass-title">Event reports (GER) — {siteName}</h3>
      <FallPromptList api={api} session={session} people={people} refreshKey={reports} />
      {canCreate && (
        <button
          type="button"
          className="msh-button primary block"
          onClick={() => setMode("form")}
        >
          File an incident report
        </button>
      )}
      {!canView && (
        <p className="msh-section-note">
          Filed reports are reviewed by the home's managers. Your role
          files reports but does not read the home's report list.
        </p>
      )}
      {canView && (
        <>
          <h4 className="msh-pass-title">{finding ? "Matching reports" : "Recent reports"}</h4>
          {reports.length > 0 && (
            <GerReportFilters reports={reports} shown={recent.length} filters={find} onChange={setFind} nameOf={knownName} personOf={personOf} />
          )}
          <div className="msh-list">
            {listNotice}
            {recent.length === 0 && !listNotice && (
              <p className="msh-empty">
                {finding
                  ? "No event reports match your search and filters."
                  : canReadAllGerReports(session)
                  ? "No reports filed at this home yet."
                  : "You have not filed a report at this home yet. Managers review the reports other staff file."}
              </p>
            )}
            {recent.map((report) => (
              <button
                key={report.id}
                type="button"
                className="msh-row"
                onClick={() =>
                  open(selectedId === report.id ? null : report.id)
                }
              >
                <span className="msh-row-main">
                  <strong>
                    {report.eventType} — {nameOf(report.individualId)}
                  </strong>
                  <small>
                    <span className="ger-when">
                      {formatIsoDay(report.eventDate)}
                      {report.eventTime ? ` · ${gerEventTime(report.eventTime)}` : ""}
                    </span>{" "}
                    ·
                    Severity: {report.severity}
                  </small>
                  <small className="msh-status-text">
                    {GER_STATUS_LABELS[report.status]} · Follow-up:{" "}
                    {GER_RESOLUTION_LABELS[deriveGerResolutionDisplay(report)]}
                    {gerOverdueText(report)}
                  </small>
                </span>
                <span className="msh-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            ))}
          </div>
          {!finding && reports.length > recent.length && (
            <p className="msh-section-note">
              Showing {recent.length} of {reports.length}, most urgent first. Search or
              filter to find the rest.
            </p>
          )}
          {selected && (
            <GerReportDetail report={selected} person={personOf(selected.individualId)} roleKey={session.roleKey} />
          )}
          {!canCreate && (
            <p className="msh-section-note">
              Read-only — your role can review reports but not file new
              ones.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function GerReportDetail({
  report,
  person,
  roleKey,
}: {
  report: GerReport;
  person: WorkspaceIndividual | undefined;
  roleKey: string;
}) {
  const notifications = [
    ...gerToldLines(report.eventType, report.typeDetails),
    ...report.notificationsMade.map((n) => `${n.party} — ${n.name}${n.atTime ? ` (${n.atTime})` : ""}`),
  ].join("; ") || "None recorded";
  return (
    <section className="msh-ger-detail" aria-label="Report detail">
      <h4 className="msh-pass-title">
        {report.eventType} — {person?.name ?? "An Individual"}
      </h4>
      <ReportChartLink className="msh-button secondary msh-chart-link" person={person} roleKey={roleKey} />
      <div className="msh-facts">
        <div>
          <h4>Severity</h4>
          <p>{report.severity}</p>
        </div>
        <div>
          <h4>When</h4>
          <p>
            {formatIsoDay(report.eventDate)}
            {report.eventTime ? ` at ${gerEventTime(report.eventTime)}` : ""}
            {report.location ? ` · ${report.location}` : ""}
          </p>
        </div>
        <div>
          <h4>What happened</h4>
          <p>{report.description}</p>
        </div>
        {gerDetailRows(report.eventType, report.typeDetails, report.status).map(([label, value]) => (
          <div key={label}>
            <h4>{label}</h4>
            <p>{value}</p>
          </div>
        ))}
        <div>
          <h4>Immediate actions</h4>
          <p>{report.immediateActions || "—"}</p>
        </div>
        <div>
          <h4>Notifications</h4>
          <p>{notifications}</p>
        </div>
        <div>
          <h4>Witnesses</h4>
          <p>{report.witnesses || "—"}</p>
        </div>
        <div>
          <h4>Reported by</h4>
          <p>
            {report.reporterName} — signed {formatIsoDay(report.reporterDate)}
          </p>
        </div>
        <div>
          <h4>Status</h4>
          <p>
            {GER_STATUS_LABELS[report.status]} · Follow-up:{" "}
            {GER_RESOLUTION_LABELS[deriveGerResolutionDisplay(report)]}
          </p>
        </div>
      </div>
    </section>
  );
}

function GerReportForm({
  api,
  session,
  siteId,
  people,
  onCancel,
  onSaved,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  people: WorkspaceIndividual[];
  onCancel: () => void;
  onSaved: (reportId: string) => void;
}) {
  const todayIso = centralTodayIso();
  const [draft, setDraft] = useState<GerReportDraft>(() =>
    newGerDraft({
      siteId,
      individualId: people[0]?.id ?? "",
      reporterName: session.fullName,
      todayIso,
      nowTime: centralNowHhmm(),
    }),
  );
  const [notificationsText, setNotificationsText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // T836: times filing was tried while the type's questions had blanks.
  const [blankTries, setBlankTries] = useState(0);

  const missing = gerMissingDetails({ ...draft, witnesses: draft.witnesses ?? "" });

  // What is kept if the person leaves now: the form as it opened, or as last saved.
  const [kept, setKept] = useState({ draft, onFile: false });
  const { closeSaved, onFocus } = useLeaveCheck({
    question: sameValues(reportValues(kept.draft, kept.onFile), reportValues(draft, kept.onFile))
      ? null
      : reportQuestion(kept.onFile, "incident report"),
    busy,
  });

  const set = (patch: Partial<GerReportDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const toggleLinked = (id: string) =>
    setDraft((current) => {
      const linked = current.linkedIndividualIds ?? [];
      return {
        ...current,
        linkedIndividualIds: linked.includes(id)
          ? linked.filter((row) => row !== id)
          : [...linked, id],
      };
    });

  // T849: saved but not submitted; trying again updates it, never a second one.
  const savedId = useRef<string | null>(null);

  const save = async (submitAfter: boolean) => {
    const full: GerReportDraft = {
      ...draft,
      notificationsMade: parseNotificationsText(notificationsText),
    };
    if (submitAfter && gerUnanswered(full.eventType, full.typeDetails).length > 0) {
      setError("");
      setBlankTries((tries) => tries + 1);
      return;
    }
    const errors = validateGerDraft(full);
    if (errors.length > 0) {
      setError(errors[0]);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = savedId.current
        ? await api.updateGerReport(savedId.current, full)
        : await api.createGerReport(full);
      savedId.current = saved.id;
      setKept({ draft: full, onFile: true });
      if (submitAfter) await api.submitGerReport(saved.id);
      closeSaved(() => onSaved(saved.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      setBusy(false);
    }
  };

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={() => leavePage(onCancel)}>
        ‹ Event reports
      </button>
      <h3 className="msh-pass-title">New incident report</h3>
      <form
        onFocus={onFocus}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void save(false);
        }}
      >
        <label className="msh-field">
          <span>Individual</span>
          <AppSelect
            value={draft.individualId}
            onChange={(next) => set({ individualId: next })}
            required
            options={people.map((person) => ({
              value: person.id,
              label: personLabel(person, people),
            }))}
          />
        </label>
        <fieldset className="msh-fieldset">
          <legend>Other Individuals involved (optional)</legend>
          {people
            .filter((person) => person.id !== draft.individualId)
            .map((person) => (
              <label key={person.id} className="msh-confirm">
                <input
                  type="checkbox"
                  checked={(draft.linkedIndividualIds ?? []).includes(person.id)}
                  onChange={() => toggleLinked(person.id)}
                />
                <span>{personLabel(person, people)}</span>
              </label>
            ))}
          {people.length <= 1 && (
            <p className="msh-empty">No other Individuals at this home.</p>
          )}
        </fieldset>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Event date</span>
            <input
              type="date"
              value={draft.eventDate}
              onChange={(event) => set({ eventDate: event.target.value })}
              required
            />
          </label>
          <label className="msh-field">
            <span>Event time</span>
            <input
              type="time"
              value={draft.eventTime}
              onChange={(event) => set({ eventTime: event.target.value })}
            />
          </label>
        </div>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Event type</span>
            <AppSelect
              value={draft.eventType}
              onChange={(next) => {
                set({ eventType: next as GerEventType, typeDetails: {} });
                setBlankTries(0);
              }}
              options={GER_EVENT_TYPES.map((type) => ({
                value: type,
                label: type,
              }))}
            />
          </label>
          <label className="msh-field">
            <span>Severity</span>
            <AppSelect
              value={draft.severity}
              onChange={(next) =>
                set({ severity: next as GerSeverity })
              }
              options={GER_SEVERITIES.map((severity) => ({
                value: severity,
                label: severity,
              }))}
            />
          </label>
        </div>
        <GerTypeQuestions
          type={draft.eventType}
          details={draft.typeDetails}
          onChange={(typeDetails) => set({ typeDetails })}
          checked={blankTries}
        />
        <label className="msh-field">
          <span>Location</span>
          <input
            type="text"
            value={draft.location}
            onChange={(event) => set({ location: event.target.value })}
          />
        </label>
        <label className="msh-field">
          <span>What happened</span>
          <textarea
            value={draft.description}
            onChange={(event) => set({ description: event.target.value })}
            rows={4}
            required
          />
        </label>
        <label className="msh-field">
          <span>Immediate actions / first aid</span>
          <textarea
            value={draft.immediateActions}
            onChange={(event) => set({ immediateActions: event.target.value })}
            rows={3}
          />
        </label>
        <label className="msh-field">
          <span>{gerAsksWhoWasTold(draft.eventType) ? "Anyone else told" : "Notifications made"} (one per line: who — name — time)</span>
          <textarea
            value={notificationsText}
            onChange={(event) => {
              setNotificationsText(event.target.value);
              setDraft((current) => ({
                ...current,
                notificationsMade: parseNotificationsText(event.target.value),
              }));
            }}
            rows={3}
          />
        </label>
        <label className="msh-field">
          <span>Witnesses</span>
          <input
            type="text"
            value={draft.witnesses ?? ""}
            onChange={(event) => set({ witnesses: event.target.value })}
          />
        </label>
        <label className="msh-field">
          <span>Reporting staff name</span>
          <input
            type="text"
            value={draft.reporterName}
            onChange={(event) => set({ reporterName: event.target.value })}
            required
          />
        </label>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Electronic signature (type full name)</span>
            <input
              type="text"
              value={draft.reporterSignature}
              onChange={(event) => set({ reporterSignature: event.target.value })}
              required
            />
          </label>
          <label className="msh-field">
            <span>Report date</span>
            <input
              type="date"
              value={draft.reporterDate}
              onChange={(event) => set({ reporterDate: event.target.value })}
              required
            />
          </label>
        </div>
        {missing.length > 0 && (
          <p className="msh-section-note">
            {`A Critical report needs ${missing.join(" and ")} before it is approved. Write "None" if there were none.`}
          </p>
        )}
        <GerBlankCount type={draft.eventType} details={draft.typeDetails} checked={blankTries} />
        {error && (
          <p className="msh-alert" role="alert">
            {error}
          </p>
        )}
        <div className="msh-form-actions">
          <button
            type="button"
            className="msh-button secondary"
            onClick={() => leavePage(onCancel)}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className="msh-button secondary" disabled={busy}>
            Save draft
          </button>
          <button
            type="button"
            className="msh-button primary"
            disabled={busy}
            onClick={() => void save(true)}
          >
            {busy ? "Saving…" : "File report"}
          </button>
        </div>
      </form>
    </div>
  );
}
