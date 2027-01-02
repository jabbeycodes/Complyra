import { useState } from "react";
import { Check, X } from "lucide-react";
import type { AgencyDecision } from "../../data/agencyReview";
import type { PendingAgency } from "../../data/types";
import AgencyReviewDialog from "./AgencyReviewDialog";

export default function PendingReview({
  agencies,
  onReview,
  onStale,
}: {
  agencies: PendingAgency[];
  onReview: (agency: PendingAgency, decision: AgencyDecision, reason: string) => Promise<void>;
  /** A decision was refused, so the list may be out of date. */
  onStale: () => void;
}) {
  const [asking, setAsking] = useState<{ agency: PendingAgency; decision: AgencyDecision } | null>(null);
  return (
    <>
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
              <button className="button primary" type="button" onClick={() => setAsking({ agency, decision: "active" })}>
                <Check size={16} aria-hidden /> Approve
              </button>
              <button className="button" type="button" onClick={() => setAsking({ agency, decision: "rejected" })}>
                <X size={16} aria-hidden /> Reject
              </button>
            </span>
          </li>
        ))}
      </ul>
      {asking && (
        <AgencyReviewDialog
          agency={asking.agency}
          step={asking.decision === "active" ? "approve" : "reject"}
          onSave={(reason) => onReview(asking.agency, asking.decision, reason)}
          onClose={(tried) => {
            setAsking(null);
            if (tried) onStale();
          }}
        />
      )}
    </>
  );
}
