import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { FileText, Upload } from "lucide-react";
import { showToast } from "../../components/AppToast";
import StatusBadge from "../../components/StatusBadge";
import {
  CERTIFICATE_STATUS_LABELS,
  certificateTypeOptions,
  optionForReadinessItem,
  type CertificateSubmission,
  type CertificateTypeOption,
} from "../../data/certificateSubmissions";
import type { ComplianceStatus } from "../../data/complianceStatus";
import { DataContext } from "../../data/DataProvider";
import type { ReadinessItem, StaffReadiness } from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import DocumentPreviewDialog, { watermarkText } from "../candidates/DocumentPreviewDialog";
import { formatDueDate } from "../personalCompliance/personalCompliance";
import { useReadinessRevision } from "../readiness/useStaffReadiness";
import CertificateUploadDialog from "./CertificateUploadDialog";
import "./certificateUploads.css";

const SHOWN = 4;
export const SUBMISSION_BADGES: Record<CertificateSubmission["status"], ComplianceStatus> = {
  pending: "pending",
  approved: "compliant",
  rejected: "attention",
};

export interface MyCertificates {
  /** The upload button and what was sent, for the top of My Compliance. */
  panel: ReactNode;
  /** What a requirement row offers: upload, or that it is with HR. */
  rowAction: (item: ReadinessItem) => ReactNode;
}

/**
 * The signed-in person's own certificate uploads, shared by My Compliance on
 * the desktop hub and on the phone. Both draw the same list and dialog.
 */
export function useMyCertificates(session: SessionUser, readiness: StaffReadiness | null | undefined): MyCertificates {
  const api = useContext(DataContext)?.api;
  const ready = typeof api?.listMyCertificateSubmissions === "function" ? api : null;
  const revision = useReadinessRevision();
  const [rows, setRows] = useState<CertificateSubmission[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ option: CertificateTypeOption | null } | null>(null);
  const [viewing, setViewing] = useState<CertificateSubmission | null>(null);
  const [showAll, setShowAll] = useState(false);
  const options = useMemo(
    () => certificateTypeOptions(readiness?.requirements.map((r) => r.requirement) ?? [], readiness?.binder ?? null),
    [readiness],
  );

  const load = useCallback(async () => {
    if (!ready) return;
    try {
      setRows(await ready.listMyCertificateSubmissions());
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not load the certificates you sent.");
    }
  }, [ready]);
  useEffect(() => { void load(); }, [load, revision]);

  if (!ready) return { panel: null, rowAction: () => null };

  const waitingFor = (option: CertificateTypeOption) => rows.some((row) => row.status === "pending"
    && (option.requirementId ? row.requirementId === option.requirementId : !row.requirementId && row.typeLabel === option.label));
  const rowAction = (item: ReadinessItem) => {
    if (item.status !== "missing_or_expired" && item.status !== "due_soon") return null;
    const option = optionForReadinessItem(options, item);
    if (!option) return null;
    if (waitingFor(option)) return <span className="cert-row-waiting">Your certificate is waiting for HR.</span>;
    return (
      <button type="button" className="button cert-row-upload" aria-label={`Upload certificate for ${option.label}`}
        onClick={() => setOpen({ option })}>
        <Upload size={18} aria-hidden="true" /> Upload certificate
      </button>
    );
  };

  const shown = showAll ? rows : rows.slice(0, SHOWN);
  const panel = (
    <div className="cert-mine">
      <button type="button" className="button primary cert-mine-open" onClick={() => setOpen({ option: null })}>
        <Upload size={20} aria-hidden="true" /> Upload certificate
      </button>
      {error && <p role="alert">{error}</p>}
      {rows.length > 0 && (
        <section aria-label="Certificates you sent">
          <h3>Certificates you sent</h3>
          <ul className="cert-mine-list">
            {shown.map((row) => (
              <li key={row.id} data-status={row.status}>
                <div className="cert-mine-main">
                  <strong>{row.certName}</strong>
                  <StatusBadge status={SUBMISSION_BADGES[row.status]} label={CERTIFICATE_STATUS_LABELS[row.status]}
                    description={CERTIFICATE_STATUS_LABELS[row.status]} />
                  <span className="cert-mine-when">
                    Sent {formatDueDate(row.submittedAt)}
                    {row.decidedAt && ` · Reviewed ${formatDueDate(row.decidedAt)}`}
                  </span>
                  {row.status === "rejected" && <p className="cert-mine-reason">HR said: {row.decisionReason}</p>}
                </div>
                <button type="button" className="button" aria-label={`View file for ${row.certName}`} onClick={() => setViewing(row)}>
                  <FileText size={18} aria-hidden="true" /> View file
                </button>
              </li>
            ))}
          </ul>
          {rows.length > SHOWN && !showAll && (
            <button type="button" className="button" onClick={() => setShowAll(true)}>Show all {rows.length}</button>
          )}
        </section>
      )}
      {open && (
        <CertificateUploadDialog api={ready} staffName={session.fullName} options={options} startWith={open.option}
          onClose={() => setOpen(null)}
          onSent={() => {
            setOpen(null);
            showToast("Sent to HR. You will get a notice when they review it.");
            void load();
          }} />
      )}
      {viewing && (
        <DocumentPreviewDialog title={viewing.certName} fullScreen load={() => ready.certificateSubmissionFile(viewing.id)}
          watermark={watermarkText({ candidateName: viewing.staffName, viewerName: session.fullName, at: new Date() })}
          onClose={() => setViewing(null)} />
      )}
    </div>
  );
  return { panel, rowAction };
}
