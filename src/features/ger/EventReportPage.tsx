import { useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Empty, PageHeading } from "../../components";
import { useData } from "../../data/DataProvider";
import { individualsAtSite } from "../../data/dashboard";
import { centralTodayIso } from "../../data/menuRecords";
import { fallPromptIdOf, fallReportDraft, reportCoversFall, type FallPrompt } from "../../data/fallPrompts";
import { routeHash } from "../../navigation/routes";
import GerTab from "./GerTab";

/**
 * T663: one event report (GER) on its own page, at `#/event-reports/<id>`.
 * Notices used to open the person's chart, where the report was not shown.
 * The record, its review and its follow-up are the home's Reporting tab
 * (GerTab) narrowed to this report, so there is one set of rules for both.
 *
 * T791: `#/event-reports/fall-<id>` starts a report from a fall in a shift
 * note. Once that fall is answered, the same address says how.
 */
export default function EventReportPage({
  reportId,
  homes,
  onHome,
  onBack,
  onSeeAll,
}: {
  reportId: string;
  /** The homes this person can open; the report's own home may not be one. */
  homes: { id: string; name: string }[];
  /** The report's home once known, for the breadcrumb. */
  onHome: (siteId: string | null) => void;
  onBack: () => void;
  onSeeAll: (siteId: string) => void;
}) {
  const { api, session, workspace } = useData();
  const promptId = fallPromptIdOf(reportId);
  const [prompt, setPrompt] = useState<FallPrompt | null>(null);
  // A report already begun for this fall is picked up again, not started twice.
  const [begunId, setBegunId] = useState<string | null>(null);
  // Its report may be a colleague's, which a DSP cannot open.
  const [canOpenReported, setCanOpenReported] = useState(false);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState("loading");
    const found = promptId
      ? api.getFallPrompt(promptId).then(async (row) => {
          const person = [...(workspace?.individuals ?? []), ...(workspace?.dischargedIndividuals ?? [])]
            .find((entry) => entry.id === row?.individualId);
          const site = workspace?.sites.find((entry) => entry.id === person?.siteId || entry.name === person?.site);
          if (!row || !site) return null;
          const mine = row.status === "open" ? await api.listGerReports({ siteId: site.id, individualId: row.individualId }) : [];
          const reported = row.status === "reported" && row.gerReportId ? await api.getGerReport(row.gerReportId) : null;
          if (!live) return null;
          setPrompt(row);
          setCanOpenReported(reported !== null);
          setBegunId(mine.find((report) => report.status === "draft" && report.createdByUserId === session?.userId &&
            reportCoversFall({ ...report, status: "submitted" }, row.individualId, row.noteDate))?.id ?? null);
          return { siteId: site.id };
        })
      : api.getGerReport(reportId);
    found
      .then((report) => {
        if (!live) return;
        setSiteId(report?.siteId ?? null);
        onHome(report?.siteId ?? null);
        setState(report ? "ready" : "missing");
      })
      .catch(() => {
        if (live) setState("error");
      });
    return () => {
      live = false;
    };
    // onHome only records the home; a new callback is not a new report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, reportId, attempt]);

  const home = homes.find((row) => row.id === siteId) ?? null;
  const site = workspace?.sites.find((row) => row.id === siteId) ?? null;

  return (
    <div className="event-report-page">
      <button
        type="button"
        className="text-button event-report-back"
        onClick={() => (home ? onSeeAll(home.id) : onBack())}
      >
        <ArrowLeft size={16} aria-hidden="true" />{" "}
        {home ? `All event reports at ${home.name}` : "Back"}
      </button>
      <PageHeading title="Event report (GER)" description={site?.name} />
      {state === "loading" && <p role="status">Loading the event report…</p>}
      {state === "missing" && (
        <Empty
          mark="quiet"
          title="This event report is not available"
          text="It may have been deleted, or it is not one you can open."
        />
      )}
      {state === "error" && (
        <div className="panel" role="alert">
          <p>The event report could not be loaded.</p>
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCw size={16} aria-hidden="true" /> Try again
          </button>
        </div>
      )}
      {state === "ready" && prompt && prompt.status !== "open" && (
        <div className="panel" role="status">
          <h2>{prompt.status === "reported" ? "This fall has an event report" : "No event report was needed"}</h2>
          {prompt.status === "dismissed" ? (
            <p>
              {prompt.dismissedByName || "A staff member"} gave this reason: {prompt.dismissReason}
            </p>
          ) : canOpenReported ? (
            prompt.gerReportId && (
              <a className="button" style={{ minHeight: 48 }} href={routeHash({ page: "Event report", reportId: prompt.gerReportId })}>
                Open event report
              </a>
            )
          ) : (
            prompt.gerReportId && <p>Another staff member filed it. Managers and nurses can open it.</p>
          )}
        </div>
      )}
      {state === "ready" && siteId && session && (!promptId || prompt?.status === "open") && (
        <GerTab
          key={reportId}
          startWith={prompt && promptId && !begunId ? fallReportDraft(prompt, siteId, session.fullName, centralTodayIso()) : null}
          reportId={begunId ?? reportId}
          onReportGone={() => (home ? onSeeAll(home.id) : onBack())}
          siteId={siteId}
          siteName={site?.name ?? "this home"}
          individuals={individualsAtSite(workspace?.individuals ?? [], site)}
        />
      )}
    </div>
  );
}
