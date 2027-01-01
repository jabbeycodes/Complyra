/**
 * The in-home checklists a staff member has on Individuals' charts
 * (training_checklists), as the profile reads them: items checked off and
 * both signatures, with a link back to the chart where they are signed.
 * Read-only — the chart's "Assigned staff" card stays the one place they are
 * checked off and signed. Reuses the sheet's list styling and the shared
 * StatusBadge (icon + text), so it adds no new visual language.
 */
import { formatDate } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { centralTodayIso } from "../../data/menuRecords";
import type { ChartTrainingChecklistView } from "../../data/types";
import { routeHash } from "../../navigation/routes";

/** A signature timestamp on the agency (Central) day, as the app dates everything. */
function signedDay(iso: string): string {
  const parsed = new Date(iso);
  return formatDate(Number.isNaN(parsed.getTime()) ? iso : centralTodayIso(parsed));
}

function checklistBadge(row: ChartTrainingChecklistView) {
  if (row.staffSignedAt && row.hmSignedAt) {
    return <StatusBadge status="compliant" size="sm" label="Signed · both signatures" />;
  }
  if (row.staffSignedAt) {
    return <StatusBadge status="pending" size="sm" label="Awaiting House Manager" />;
  }
  return <StatusBadge status="attention" size="sm" label="Checklist not signed yet" />;
}

export default function ChartChecklistList({
  checklists,
  heading = "Chart checklists",
}: {
  checklists: readonly ChartTrainingChecklistView[];
  heading?: string;
}) {
  if (checklists.length === 0) return null;
  return (
    <div className="inhome-individuals" aria-label={heading}>
      <h4>{heading}</h4>
      <ul>
        {checklists.map((row) => {
          const done = row.lines.filter((line) => line.initialedAt).length;
          return (
            <li key={row.id}>
              <span>
                <strong>{row.individualName}</strong>{" "}
                <span className="muted">
                  {done} / {row.lines.length} items checked
                </span>
                <br />
                <small className="muted">
                  Staff:{" "}
                  {row.staffSignedAt
                    ? `${row.staffSignatureName ?? "Signed"} · ${signedDay(row.staffSignedAt)}`
                    : "not signed"}
                  {" · "}House Manager:{" "}
                  {row.hmSignedAt
                    ? `${row.hmSignatureName ?? "Signed"} · ${signedDay(row.hmSignedAt)}`
                    : "not countersigned"}
                </small>
              </span>
              <span className="inhome-resource-links">
                {checklistBadge(row)}
                <a
                  href={routeHash({
                    page: "Individual chart",
                    individualId: row.individualId,
                    anchor: "staff-heading",
                  })}
                >
                  Open chart
                </a>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
