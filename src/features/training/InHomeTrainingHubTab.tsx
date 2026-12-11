/**
 * Employee Hub "In-Home Training": the signed-in employee's own in-home
 * sheets (status, progress, hours, site readiness) and — for HR and managers
 * who can view the team — the pipeline across everyone they can see.
 */
import { useEffect, useState } from "react";
import "./inHomeSheet.css";
import { Empty } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { routeHash } from "../../navigation/routes";
import {
  PIPELINE_LABEL,
  pipelineBuckets,
  pipelineCounts,
  sheetItemProgress,
  summarizeSheets,
  type InHomeSheetSummary,
  type PipelineBucket,
} from "./inHomeSheet";
import { formatHours } from "./inHomeTemplate";

const TILE_ORDER: PipelineBucket[] = [
  "awaiting_training",
  "in_progress",
  "hours_short",
  "missing_individual",
  "awaiting_hm",
  "returned",
  "approved",
];

function SheetCard({ sheet }: { sheet: InHomeSheetSummary }) {
  const items = sheetItemProgress(sheet);
  return (
    <li className="inhome-sheet">
      <div className="inhome-sheet-head">
        <div>
          <h3>{sheet.siteName}</h3>
          <p className="muted">
            {items.done} / {items.total} items · {formatHours(sheet.hoursTotal)}h (
            {formatHours(sheet.hoursWithHm)}h with HM)
            {sheet.dueOn && !sheet.hmSignedAt ? ` · due ${sheet.dueOn}` : ""}
          </p>
        </div>
        {sheet.status === "approved" ? (
          <StatusBadge status="compliant" label={sheet.statusLabel} />
        ) : sheet.overdue ? (
          <StatusBadge status="late" label={`${sheet.statusLabel} · overdue`} />
        ) : (
          <StatusBadge status="pending" label={sheet.statusLabel} />
        )}
      </div>
      <div className="inhome-progress" aria-hidden="true">
        <span style={{ width: `${items.percent}%` }} />
      </div>
      <p className="muted">
        {sheet.ready ? "Ready to work in-ratio here." : sheet.readinessReasons.slice(0, 3).join(" · ")}
        {/* D41: the waived shortfall and its reason stay visible. */}
        {sheet.waivedNotes.length > 0 && ` · ${sheet.waivedNotes.join(" · ")}`}
      </p>
    </li>
  );
}

export default function InHomeTrainingHubTab({
  staff,
  showTeam,
}: {
  staff: { userId: string; fullName: string }[];
  showTeam: boolean;
}) {
  const { api, session, workspace } = useData();
  const [mine, setMine] = useState<InHomeSheetSummary[] | null>(null);
  const [team, setTeam] = useState<InHomeSheetSummary[] | null>(null);
  const [filter, setFilter] = useState<PipelineBucket | null>(null);
  const [error, setError] = useState("");
  const siteNames = Object.fromEntries((workspace?.sites ?? []).map((site) => [site.id, site.name]));
  const nameOf = (siteId: string) => siteNames[siteId] ?? "Program site";

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const today = centralTodayIso();
    api
      .getStaffTrainingProfile(session.userId)
      .then((profile) => !cancelled && setMine(summarizeSheets(profile, nameOf, today)))
      .catch((err) => !cancelled && (setMine([]), setError((err as Error).message)));
    if (showTeam) {
      (async () => {
        const out: InHomeSheetSummary[] = [];
        // A few at a time, so a large roster doesn't flood the API.
        const ids = staff.map((row) => row.userId).filter((id) => id !== session.userId);
        for (let i = 0; i < ids.length; i += 6) {
          const batch = await Promise.all(
            ids.slice(i, i + 6).map((id) => api.getStaffTrainingProfile(id).catch(() => null)),
          );
          for (const profile of batch) if (profile) out.push(...summarizeSheets(profile, nameOf, today));
        }
        if (!cancelled) setTeam(out);
      })();
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session?.userId, showTeam, staff.length]);

  const counts = team ? pipelineCounts(team) : null;
  const shown = team && filter ? team.filter((sheet) => pipelineBuckets(sheet).includes(filter)) : team;

  return (
    <div className="hub-section">
      <h2>My in-home training</h2>
      {error && <p className="form-error">{error}</p>}
      {mine === null ? (
        <p className="muted">Loading…</p>
      ) : mine.length === 0 ? (
        <Empty
          mark="none"
          title="No in-home checklist yet"
          text="Your checklist appears here when you're assigned to a program site."
        />
      ) : (
        <ul className="inhome-hub-list" style={{ listStyle: "none", padding: 0 }}>
          {mine.map((sheet) => (
            <SheetCard key={sheet.siteId} sheet={sheet} />
          ))}
        </ul>
      )}
      <p>
        <a className="button" href={routeHash({ page: "Training" })}>
          Open my checklist
        </a>
      </p>

      {showTeam && (
        <>
          <h2>Team pipeline</h2>
          {counts === null ? (
            <p className="muted">Loading team sheets…</p>
          ) : (
            <>
              <div className="inhome-pipeline" role="group" aria-label="Pipeline filters">
                {TILE_ORDER.map((bucket) => (
                  <div key={bucket}>
                    <button
                      type="button"
                      className="link-button"
                      aria-pressed={filter === bucket}
                      onClick={() => setFilter(filter === bucket ? null : bucket)}
                    >
                      <strong>{counts[bucket]}</strong>
                      <span className="muted">{PIPELINE_LABEL[bucket]}</span>
                    </button>
                  </div>
                ))}
              </div>
              {shown && shown.length > 0 ? (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Staff</th>
                        <th>Site</th>
                        <th>Status</th>
                        <th>Progress</th>
                        <th>Hours</th>
                        <th>Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((sheet) => (
                        <tr key={`${sheet.userId}:${sheet.siteId}`}>
                          <td>{sheet.staffName}</td>
                          <td>{sheet.siteName}</td>
                          <td>{sheet.statusLabel}{sheet.overdue && sheet.status !== "approved" ? " · overdue" : ""}</td>
                          <td>{sheetItemProgress(sheet).percent}%</td>
                          <td>
                            {formatHours(sheet.hoursTotal)}h · {formatHours(sheet.hoursWithHm)}h HM
                          </td>
                          <td>{sheet.hmSignedAt ? "—" : sheet.dueOn ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No sheets in this group.</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
