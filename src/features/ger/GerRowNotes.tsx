import { CircleAlert } from "lucide-react";
import { gerDeadlineNames, gerMissingDetails, gerOverdueKinds, type GerReport } from "../../data/ger";
import "../ownership/ownership.css";

/** What a list row must not hide: what is overdue, who was told, what is missing. */
export default function GerRowNotes({ report, told }: { report: GerReport; told: string }) {
  const overdue = gerOverdueKinds(report);
  const missing = report.status === "submitted" ? gerMissingDetails(report) : [];
  return (
    <>
      {overdue.length > 0 && (
        <span className="ger-overdue ger-row-note">
          <CircleAlert size={16} aria-hidden /> {`Overdue: ${gerDeadlineNames(overdue)}${told ? `. ${told}` : ""}`}
        </span>
      )}
      {missing.length > 0 && (
        <span className="ger-overdue ger-row-note">
          <CircleAlert size={16} aria-hidden /> {`Incomplete: no ${missing.join(" or ")}`}
        </span>
      )}
    </>
  );
}
