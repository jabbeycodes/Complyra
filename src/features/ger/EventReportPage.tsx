import { useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Empty, PageHeading } from "../../components";
import { useData } from "../../data/DataProvider";
import { individualsAtSite } from "../../data/dashboard";
import GerTab from "./GerTab";

/**
 * T663: one event report (GER) on its own page, at `#/event-reports/<id>`.
 * Notices used to open the person's chart, where the report was not shown.
 * The record, its review and its follow-up are the home's Reporting tab
 * (GerTab) narrowed to this report, so there is one set of rules for both.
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
  const { api, workspace } = useData();
  const [siteId, setSiteId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState("loading");
    api
      .getGerReport(reportId)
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
          text="It may have been deleted, or it belongs to a home you do not work with."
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
      {state === "ready" && siteId && (
        <GerTab
          key={reportId}
          reportId={reportId}
          onReportGone={() => (home ? onSeeAll(home.id) : onBack())}
          siteId={siteId}
          siteName={site?.name ?? "this home"}
          individuals={individualsAtSite(workspace?.individuals ?? [], site)}
          staff={(workspace?.staff ?? []).filter((member) => member.siteId === siteId)}
        />
      )}
    </div>
  );
}
