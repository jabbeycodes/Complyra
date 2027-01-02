import { useState, type FormEvent } from "react";
import { Check, Pause, X } from "lucide-react";
import { Modal } from "../../components";
import FormField from "../../components/FormField";
import { AGENCY_REVIEW_REASON_MAX, agencyReviewReason } from "../../data/agencyReview";
import type { PendingAgency } from "../../data/types";

const STEPS = {
  approve: { title: "Approve", button: "Approve agency", Icon: Check, explain: (code: string) => `${code} can start using Complyrer right away.` },
  reject: { title: "Reject", button: "Reject agency", Icon: X, explain: (code: string) => `A rejection is final. ${code} becomes free for a new application.` },
  suspend: {
    title: "Suspend", button: "Suspend agency", Icon: Pause,
    explain: (code: string) => `Everyone at ${code} loses access right away, including people signed in now. Nothing is deleted, and you can reactivate it. House time clocks still record hours.`,
  },
  reactivate: { title: "Reactivate", button: "Reactivate agency", Icon: Check, explain: (code: string) => `Everyone at ${code} can sign in and work again, with all their records.` },
} as const;

/** One decision about one agency. The reason is saved with it and cannot be edited later. */
export default function AgencyReviewDialog({
  agency,
  step,
  onSave,
  onClose,
}: {
  agency: PendingAgency;
  step: keyof typeof STEPS;
  onSave: (reason: string) => Promise<void>;
  /** tried: a decision was sent and refused, so the list may be out of date. */
  onClose: (tried: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState("");
  const [refused, setRefused] = useState("");
  const { title, button, Icon, explain } = STEPS[step];
  const opens = step === "approve" || step === "reactivate";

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
      await onSave(reason);
      onClose(false);
    } catch (err) {
      setRefused(err instanceof Error ? err.message : "Could not update that agency.");
      setBusy(false);
    }
  }

  return (
    <Modal title={`${title} ${agency.name}?`} onClose={() => { if (!busy) onClose(Boolean(refused)); }}>
      <form className="op-review" onSubmit={submit} noValidate>
        <p>{explain(agency.agencyCode)}</p>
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
          <button className={`button ${opens ? "primary" : "danger"}`} type="submit" disabled={busy}>
            <Icon size={16} aria-hidden />
            {busy ? "Saving…" : button}
          </button>
        </div>
      </form>
    </Modal>
  );
}
