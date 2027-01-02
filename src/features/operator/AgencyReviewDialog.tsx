import { useState, type FormEvent } from "react";
import { Check, X } from "lucide-react";
import { Modal } from "../../components";
import FormField from "../../components/FormField";
import { AGENCY_REVIEW_REASON_MAX, agencyReviewReason, type AgencyDecision } from "../../data/agencyReview";
import type { PendingAgency } from "../../data/types";

/** One decision on one application. The reason is saved with it and cannot be edited later. */
export default function AgencyReviewDialog({
  agency,
  decision,
  onReview,
  onClose,
}: {
  agency: PendingAgency;
  decision: AgencyDecision;
  onReview: (agency: PendingAgency, decision: AgencyDecision, reason: string) => Promise<void>;
  /** tried: a decision was sent and refused, so the list may be out of date. */
  onClose: (tried: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState("");
  const [refused, setRefused] = useState("");
  const approving = decision === "active";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setRefused("");
    try {
      agencyReviewReason(reason);
    } catch (err) {
      setMissing((err as Error).message);
      return;
    }
    setBusy(true);
    try {
      await onReview(agency, decision, reason);
      onClose(false);
    } catch (err) {
      setRefused(err instanceof Error ? err.message : "Could not update that agency.");
      setBusy(false);
    }
  }

  return (
    <Modal title={`${approving ? "Approve" : "Reject"} ${agency.name}?`} onClose={() => { if (!busy) onClose(Boolean(refused)); }}>
      <form className="op-review" onSubmit={submit} noValidate>
        <p>
          {approving
            ? `${agency.agencyCode} can start using Complyrer right away.`
            : `A rejection is final. ${agency.agencyCode} becomes free for a new application.`}
        </p>
        <FormField
          label="Reason"
          hint="Saved with your name and the time. Write it so the agency can read it."
          error={missing || undefined}
        >
          {(control) => (
            <textarea {...control} rows={3} maxLength={AGENCY_REVIEW_REASON_MAX} value={reason} required disabled={busy}
              onChange={(event) => { setReason(event.target.value); setMissing(""); }} />
          )}
        </FormField>
        {refused && <p className="inline-error" role="alert">{refused}</p>}
        <div className="modal-actions">
          <button className="button" type="button" disabled={busy} onClick={() => onClose(Boolean(refused))}>Cancel</button>
          <button className={`button ${approving ? "primary" : "danger"}`} type="submit" disabled={busy}>
            {approving ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
            {busy ? "Saving…" : approving ? "Approve agency" : "Reject agency"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
