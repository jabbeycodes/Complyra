import { Check, X } from "lucide-react";
import type { PendingAgency } from "../../data/types";

export default function PendingReview({
  agencies,
  busyId,
  onReview,
}: {
  agencies: PendingAgency[];
  busyId: string | null;
  onReview: (agency: PendingAgency, status: "active" | "rejected") => void;
}) {
  return (
    <ul className="op-list">
      {agencies.map((agency) => (
        <li key={agency.id} className="op-row">
          <span className="op-row-main">
            <strong>{agency.name}</strong>
            <small>
              <span>{agency.agencyCode}</span> · {agency.stateCode}
            </small>
            {/* T646: the applicant's own contact details, for the reviewer. */}
            <small>
              {[agency.email, agency.phone].filter(Boolean).join(" · ") || "No email or phone given"}
            </small>
          </span>
          <span className="op-row-actions">
            <button className="button primary" type="button" disabled={busyId !== null} onClick={() => onReview(agency, "active")}>
              <Check size={16} aria-hidden /> Approve
            </button>
            <button className="button" type="button" disabled={busyId !== null} onClick={() => onReview(agency, "rejected")}>
              <X size={16} aria-hidden /> Reject
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}
