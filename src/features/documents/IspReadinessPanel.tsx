/**
 * ISP workflow P1 — the HM readiness view for one published ISP data
 * configuration: who has acknowledged the plan and tasks, who has not, and
 * what still blocks their data entry. Status is always icon + text.
 * Delegation / training blockers join this list in ISP phase 3.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3 } from "lucide-react";
import { formatDate } from "../../components";
import type { IspReadiness } from "../../data/ispConfiguration";
import type { ComplyraApi } from "../../data/localApi";
import { planStaffLine } from "../../data/planStaff";

export default function IspReadinessPanel({
  api,
  programId,
  version = 0,
  sheetUserIds,
}: {
  api: Pick<ComplyraApi, "getIspReadiness">;
  programId: string;
  version?: number;
  /** Who is on this person's open signature sheet; null = none open; absent = not known here. */
  sheetUserIds?: readonly string[] | null;
}) {
  const [readiness, setReadiness] = useState<IspReadiness | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setError("");
    api
      .getIspReadiness(programId)
      .then((next) => {
        if (!cancelled) setReadiness(next);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message ?? "Could not load readiness.");
      });
    return () => {
      cancelled = true;
    };
  }, [api, programId, version]);

  return (
    <div className="isp-readiness" role="region" aria-labelledby={`isp-readiness-${programId}`}>
      <h3 id={`isp-readiness-${programId}`}>Staff readiness</h3>
      <p className="doc-hint">
        {readiness && sheetUserIds !== undefined
          ? planStaffLine(sheetUserIds, readiness.rows.map((row) => row.userId))
          : "Counts staff who confirm the published ISP data. The PCSP signature sheet is counted on its own."}
      </p>
      {error && (
        <p className="doc-error" role="alert">
          <AlertTriangle size={16} aria-hidden /> {error}
        </p>
      )}
      {readiness && (
        <>
          {readiness.rows.length > 0 && (
            <p className="isp-readiness-summary">
              {readiness.acknowledgedCount} acknowledged · {readiness.pendingCount} still pending
            </p>
          )}
          {readiness.blocking.map((reason) => (
            <p key={reason} className="doc-hint">
              <AlertTriangle size={14} aria-hidden /> {reason}
            </p>
          ))}
          {readiness.rows.length === 0 ? (
            // T665: only the roles that write shift notes acknowledge. Others
            // (a program manager, say) may hold a training sheet on the chart,
            // so this never says the house has no staff.
            <p className="doc-hint">
              No direct support staff, nurse or house manager works with this Individual yet. They are the
              staff who acknowledge the plan.
            </p>
          ) : (
            <ul className="isp-readiness-list">
              {readiness.rows.map((row) => (
                <li key={row.userId} data-state={row.state}>
                  {row.state === "acknowledged" ? (
                    <CheckCircle2 size={16} aria-hidden />
                  ) : (
                    <Clock3 size={16} aria-hidden />
                  )}
                  <span className="isp-readiness-name">{row.name}</span>
                  <span className="isp-readiness-state">
                    {row.state === "acknowledged"
                      ? `Acknowledged ${row.acknowledgedAt ? formatDate(row.acknowledgedAt.slice(0, 10)) : ""} — data entry open`
                      : `Pending — ${row.blocking.join(" ")}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
