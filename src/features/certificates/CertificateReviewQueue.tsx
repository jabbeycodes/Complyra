import { useCallback, useEffect, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { ClipboardCheck } from "lucide-react";
import { showToast } from "../../components/AppToast";
import StatusBadge from "../../components/StatusBadge";
import { CERTIFICATE_STATUS_LABELS, OWN_CERTIFICATE, type CertificateSubmission } from "../../data/certificateSubmissions";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { formatDueDate } from "../personalCompliance/personalCompliance";
import CertificateReviewDialog from "./CertificateReviewDialog";
import { SUBMISSION_BADGES } from "./MyCertificateUploads";
import "./certificateUploads.css";

/** Certificates staff sent, for whoever holds certificates.manage. */
export default function CertificateReviewQueue({ api, session, roleKeyOf, onApproved }: {
  api: ComplyraApi;
  session: SessionUser;
  roleKeyOf: (userId: string) => string;
  onApproved: () => void;
}) {
  const [rows, setRows] = useState<CertificateSubmission[] | null>(null);
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState<CertificateSubmission | null>(null);

  const reads = useNewestRead();
  const load = useCallback(async (quiet = false) => {
    const newest = reads.start();
    try {
      const next = await api.listCertificateSubmissions();
      if (!newest()) return;
      setRows(next);
      setError("");
    } catch (failure) {
      if (quiet || !newest()) return;
      setError(failure instanceof Error ? failure.message : "Could not load certificates to review.");
    }
  }, [api, reads]);
  useEffect(() => { void load(); }, [load]);
  useOnSavedElsewhere((kind) => {
    if (kind === "certificates") void load(true);
  });

  const waiting = rows?.filter((row) => row.status === "pending") ?? [];
  const decided = rows?.filter((row) => row.status !== "pending") ?? [];
  return (
    <section className="panel cert-review" aria-label="Certificates to review">
      <div className="panel-heading">
        <h2>Certificates to review{waiting.length > 0 && ` (${waiting.length})`}</h2>
        <p>Staff sent these. Nothing changes on their record until you approve it.</p>
      </div>
      {error ? (
        <div role="alert">
          <p>{error} This does not mean nothing is waiting.</p>
          <button type="button" className="button" onClick={() => void load()}>Try again</button>
        </div>
      ) : !rows ? <p className="muted">Loading certificates…</p>
        : waiting.length === 0 ? <p className="muted">Nothing is waiting for review.</p>
        : (
          <ul className="cert-review-list">
            {waiting.map((row) => (
              <li key={row.id}>
                <div>
                  <strong>{row.staffName}</strong>
                  <span>{row.certName}</span>
                  <small>
                    {row.typeLabel && row.typeLabel !== row.certName ? `For ${row.typeLabel} · ` : ""}Sent {formatDueDate(row.submittedAt)}
                  </small>
                </div>
                {row.userId === session.userId ? <p className="cert-review-own">{OWN_CERTIFICATE}</p> : (
                  <button type="button" className="button primary" aria-label={`Review ${row.certName} from ${row.staffName}`}
                    onClick={() => setReviewing(row)}>
                    <ClipboardCheck size={18} aria-hidden="true" /> Review
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      {decided.length > 0 && (
        <details className="cert-review-past">
          <summary>Recent decisions</summary>
          <ul className="cert-review-list">
            {decided.map((row) => (
              <li key={row.id}>
                <div>
                  <strong>{row.staffName}</strong>
                  <span>{row.certName}</span>
                  <small>
                    Reviewed {formatDueDate(row.decidedAt ?? row.submittedAt)}
                    {row.decisionReason ? ` · ${row.decisionReason}` : ""}
                  </small>
                </div>
                <StatusBadge status={SUBMISSION_BADGES[row.status]} label={CERTIFICATE_STATUS_LABELS[row.status]}
                  description={CERTIFICATE_STATUS_LABELS[row.status]} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {reviewing && (
        <CertificateReviewDialog api={api} session={session} submission={reviewing} roleKey={roleKeyOf(reviewing.userId)}
          onClose={() => setReviewing(null)}
          onDecided={(approved) => {
            setReviewing(null);
            showToast(approved ? `Approved. It is on ${reviewing.staffName}'s record.` : `${reviewing.staffName} was told why.`);
            void load();
            if (approved) onApproved();
          }} />
      )}
    </section>
  );
}
