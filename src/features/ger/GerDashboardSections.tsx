import EventReportSource from "./EventReportSource";
import { useEffect, useState } from "react";
import { Badge, Empty, formatDate } from "../../components";
import { useData } from "../../data/DataProvider";
import { canSeeGerDashboardRows } from "../../data/dashboard";
import {
  deriveGerResolutionDisplay,
  gerNeedsFollowUp,
  gerOverdueKinds,
  gerQueue,
  type GerReport,
} from "../../data/ger";
import { gerOwnerText } from "../../data/ownership";
import GerRowNotes from "./GerRowNotes";
import { useGerOverdueNotices } from "./useGerOverdueNotices";
import type { ChartPerson } from "../../navigation/routes";

/**
 * Overview dashboard sections for event reports: what is waiting for a
 * reviewer's decision, and what follow-up is still open on approved reports
 * (unaddressed or overdue first). A report is in one of them, never both.
 * Data comes from listAgencyGerReports, which is already site-scoped per
 * session; rows open the Individual's chart.
 */
export default function GerDashboardSections({
  onOpenPerson,
  onOpenReport,
  siteId = null,
}: {
  onOpenPerson: (person: ChartPerson) => void;
  onOpenReport?: (reportId: string) => void;
  siteId?: string | null;
}) {
  const { api, session, workspace } = useData();
  const [error, setError] = useState("");
  const [reports, setReports] = useState<GerReport[] | null>(null);

  const visible = canSeeGerDashboardRows(session);
  const toldAbout = useGerOverdueNotices(reports);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setReports(null);
    setError("");
    api
      .listAgencyGerReports()
      .then((rows) => {
        if (!cancelled) setReports(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Event reports unavailable. This is not an all-clear result.");
      });
    return () => {
      cancelled = true;
    };
  }, [api, visible, session?.agencyId, session?.userId, workspace]);

  if (!visible) return null;
  if (error) return <section className="panel" role="alert">{error}</section>;
  if (reports === null) return <p role="status">Loading event reports…</p>;
  const scopedReports = reports.filter(row => !siteId || row.siteId === siteId);

  const nameOf = (id: string) =>
    workspace?.individuals.find((p) => p.id === id)?.name ?? "An Individual";
  const siteNameOf = (siteId: string) =>
    workspace?.sites.find((s) => s.id === siteId)?.name ?? "";

  const awaitingReview = scopedReports.filter((r) => gerQueue(r) === "review");
  const followUp = scopedReports.filter((r) => gerQueue(r) === "followUp");

  const headingNotes = (rows: GerReport[]) => {
    const late = rows.filter((r) => gerOverdueKinds(r).length > 0);
    const untold = late.filter((r) => !toldAbout(r).complete).length;
    const unassigned = rows.filter((r) => gerNeedsFollowUp(r) && !gerOwnerText(r, workspace).assigned).length;
    return `${late.length ? ` · ${late.length} overdue` : ""}${untold ? ` · ${untold} not notified` : ""}${unassigned ? ` · ${unassigned} not assigned` : ""}`;
  };
  const dueAndOwner = (report: GerReport) => gerNeedsFollowUp(report) && (
    <>
      {report.resolutionDueOn && (
        <> · <span className="ger-when">due {formatDate(report.resolutionDueOn)}</span></>
      )}
      {` · ${gerOwnerText(report, workspace).text}`}
    </>
  );

  if (awaitingReview.length === 0 && followUp.length === 0) return null;

  return (
    <>
      {awaitingReview.length > 0 && (
        <section className="panel ger-dashboard-panel">
          <div className="panel-heading">
            <h2>Event reports (GER) awaiting review</h2>
            <span className="muted">{`${awaitingReview.length} waiting${headingNotes(awaitingReview)}`}</span>
          </div>
          <ul className="record-list">
            {awaitingReview.map((report) => (
              <li key={report.id} className="record-row">
                <EventReportSource report={report} personName={nameOf(report.individualId)} siteName={siteNameOf(report.siteId)} onOpenPerson={() => onOpenPerson(report)} onOpenReport={onOpenReport && (() => onOpenReport(report.id))}>
                  <strong>
                    {report.eventType} — {nameOf(report.individualId)}
                  </strong>
                  <span className="muted">
                    {" "}
                    · {siteNameOf(report.siteId)} · <span className="ger-when">{formatDate(report.eventDate)}</span>
                    {dueAndOwner(report)}
                  </span>
                  <GerRowNotes report={report} told={toldAbout(report).text} />
                </EventReportSource>
                <Badge status={`Severity: ${report.severity}`} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {followUp.length > 0 && (
        <section className="panel ger-dashboard-panel">
          <div className="panel-heading">
            <h2>Event report (GER) follow-up</h2>
            <span className="muted">{`${followUp.length} open${headingNotes(followUp)}`}</span>
          </div>
          <ul className="record-list">
            {followUp.map((report) => {
              const display = deriveGerResolutionDisplay(report);
              return (
                <li key={report.id} className="record-row">
                  <EventReportSource report={report} personName={nameOf(report.individualId)} siteName={siteNameOf(report.siteId)} onOpenPerson={() => onOpenPerson(report)} onOpenReport={onOpenReport && (() => onOpenReport(report.id))}>
                    <strong>
                      {report.eventType} — {nameOf(report.individualId)}
                    </strong>
                    <span className="muted">
                      {" "}
                      · {siteNameOf(report.siteId)} · <span className="ger-when">{formatDate(report.eventDate)}</span>
                      {dueAndOwner(report)}
                    </span>
                    <GerRowNotes report={report} told={toldAbout(report).text} />
                  </EventReportSource>
                  <Badge
                    status={
                      display === "overdue"
                        ? "Overdue"
                        : display === "unaddressed"
                          ? "Unaddressed"
                          : "In progress"
                    }
                  />
                </li>
              );
            })}
          </ul>
          {followUp.length === 0 && <Empty title="Nothing needs follow-up." mark="quiet" />}
        </section>
      )}
    </>
  );
}
