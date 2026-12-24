import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Download, Maximize2 } from "lucide-react";
import { Modal } from "../../components";
import FormField, { FieldError } from "../../components/FormField";
import {
  CertificateFieldError,
  certificateNameDiffers,
  certificateRecordName,
  certificateToRenew,
  certificateTypeOptions,
  renewalRuleText,
  ruleExpiry,
  validateDecision,
  type CertificateField,
  type CertificateFile,
  type CertificateReading,
  type CertificateSubmission,
  type DecideCertificateInput,
} from "../../data/certificateSubmissions";
import { todayIso } from "../../data/chart";
import type { ComplyraApi } from "../../data/localApi";
import { downloadBlob, openBlob } from "../../data/openFile";
import type { SessionUser, StaffCertificate } from "../../data/types";
import { formatDueDate } from "../personalCompliance/personalCompliance";
import { useStaffReadiness } from "../readiness/useStaffReadiness";
import { readCertificateFile } from "./readCertificateFile";
import "./certificateUploads.css";

const NONE = "none";
const NEW = "new";

/**
 * HR checks one certificate against its file. This screen reads the file
 * itself; it never relies on what the sender's browser said it read.
 */
export default function CertificateReviewDialog({ api, session, submission, roleKey, onClose, onDecided }: {
  api: Pick<ComplyraApi, "certificateSubmissionFile" | "listCertificates" | "decideCertificateSubmission">;
  session: SessionUser;
  submission: CertificateSubmission;
  roleKey: string;
  onClose: () => void;
  onDecided: (approved: boolean) => void;
}) {
  const [file, setFile] = useState<(CertificateFile & { url: string; blob: Blob }) | null>(null);
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState<CertificateReading | null | undefined>(undefined);
  const [records, setRecords] = useState<StaffCertificate[] | null>(null);
  const [recordsError, setRecordsError] = useState("");
  const [typed, setTyped] = useState<Partial<Record<"counts" | "certName" | "issuedOn" | "expiresOn" | "issuer" | "saveAs", string>>>({});
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<{ field: CertificateField | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const subject = useStaffReadiness(session, [{ userId: submission.userId, roleKey }]);
  const readiness = subject.byStaff.get(submission.userId);
  const options = useMemo(
    () => certificateTypeOptions(readiness?.requirements.map((r) => r.requirement) ?? [], readiness?.binder ?? null),
    [readiness],
  );

  useEffect(() => {
    let live = true;
    let url = "";
    api.certificateSubmissionFile(submission.id).then(async (loaded) => {
      if (!live) return;
      const blob = new Blob([loaded.bytes as BlobPart], { type: loaded.contentType });
      url = URL.createObjectURL(blob);
      setFile({ ...loaded, url, blob });
      const found = await readCertificateFile(loaded.bytes, loaded.contentType);
      if (live) setReading(found);
    }).catch((failure: unknown) => {
      if (live) setFileError(failure instanceof Error ? failure.message : "Could not open the certificate file.");
    });
    api.listCertificates(submission.userId)
      .then((list) => { if (live) setRecords(list); })
      .catch(() => { if (live) setRecordsError("Could not load the certificates already on record. Close this and try again."); });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, submission.id, submission.userId]);

  const sentFor = options.find((o) => (submission.requirementId
    ? o.requirementId === submission.requirementId
    : !o.requirementId && o.label === submission.typeLabel));
  const counts = typed.counts ?? sentFor?.id ?? NONE;
  const option = options.find((o) => o.id === counts) ?? null;
  const certName = typed.certName ?? certificateRecordName(option, submission.certName);
  const issuedOn = typed.issuedOn ?? submission.issuedOn;
  const expiresOn = typed.expiresOn ?? submission.expiresOn ?? reading?.expiresOn ?? ruleExpiry(option, issuedOn) ?? "";
  const issuer = typed.issuer ?? submission.issuer ?? "";
  // A certificate that already runs longer cannot be renewed by this one.
  const renewable = (records ?? []).filter((cert) => !expiresOn || cert.expiresOn <= expiresOn);
  const suggested = certificateToRenew(renewable, { certName, issuedOn }, option
    ? { id: option.requirementId ?? "", key: option.matchKeys[0] ?? option.label } : null);
  const saveAs = typed.saveAs && (typed.saveAs === NEW || renewable.some((c) => c.id === typed.saveAs))
    ? typed.saveAs : suggested?.id ?? NEW;
  const loading = subject.loading || (!records && !recordsError);

  const set = (field: keyof typeof typed) => (event: { target: { value: string } }) => {
    setTyped((now) => ({ ...now, [field]: event.target.value }));
    setProblem(null);
  };

  async function decide(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const input: DecideCertificateInput = refusing
      ? { submissionId: submission.id, approve: false, reason }
      : {
          submissionId: submission.id, approve: true, certName, issuedOn, expiresOn, issuer: issuer.trim() || null,
          requirementId: option?.requirementId ?? null, replaceCertificateId: saveAs === NEW ? null : saveAs,
        };
    setProblem(null);
    setBusy(true);
    try {
      validateDecision(input, todayIso());
      await api.decideCertificateSubmission(input);
      onDecided(input.approve);
    } catch (error) {
      const field = error instanceof CertificateFieldError ? error.field : null;
      setProblem({ field, message: error instanceof Error ? error.message : "Could not save your decision." });
      if (field) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
    } finally {
      setBusy(false);
    }
  }

  const errorFor = (field: CertificateField) => (problem?.field === field ? problem.message : undefined);
  const compare = (entered: string | null, read: string | null | undefined, date = false): ReactNode => {
    const show = (value: string | null | undefined) => (value ? (date ? formatDueDate(value) : value) : null);
    const plain = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const differs = Boolean(read) && plain(read ?? "") !== plain(entered ?? "");
    return (
      <span className="cert-compare">
        <span>Staff entered: {show(entered) ?? "nothing"}</span>
        <span className={differs ? "is-different" : undefined}>
          Read from file: {show(read) ?? "not found"}{differs && " (different)"}
        </span>
      </span>
    );
  };
  const noPdfViewer = file?.contentType === "application/pdf" && navigator.pdfViewerEnabled === false;

  return (
    <Modal title={`Review certificate: ${submission.staffName}`} wide onClose={onClose}>
      <form className="cert-send cert-check" onSubmit={decide} noValidate ref={form}>
        <div className="cert-check-file">
          {fileError && <p role="alert">{fileError}</p>}
          {!file && !fileError && <p role="status">Opening the certificate…</p>}
          {file && <>
            {noPdfViewer ? <p>This device cannot show the PDF here. Open it below.</p>
              : file.contentType.startsWith("image/")
                ? <img src={file.url} alt={`Certificate from ${submission.staffName}`} />
                : <iframe src={file.url} title={`Certificate from ${submission.staffName}`} />}
            <div className="cert-check-file-actions">
              <button type="button" className="button" onClick={() => openBlob(file.fileName, file.blob)}>
                <Maximize2 size={18} aria-hidden="true" /> Open full screen
              </button>
              <button type="button" className="button" onClick={() => downloadBlob(file.fileName, file.blob)}>
                <Download size={18} aria-hidden="true" /> Download
              </button>
            </div>
          </>}
        </div>
        <div className="cert-check-fields">
          {certificateNameDiffers(reading?.personName ?? null, submission.staffName) && (
            <p className="cert-flag" role="status">
              Check the name. The certificate says {reading?.personName}, and it was sent by {submission.staffName}.
            </p>
          )}
          {submission.sameFileAsOther && (
            <p className="cert-flag" role="status">Another staff member already sent this same file.</p>
          )}
          {reading === null && <p className="cert-send-note">This file has no text to read. Compare the details with the picture.</p>}
          {refusing ? (
            <FormField label="Why is it not approved?" hint={`${submission.staffName} will see this.`} error={errorFor("reason")}>
              {(control) => (
                <textarea {...control} name="reason" rows={4} maxLength={500} value={reason} required
                  onChange={(event) => { setReason(event.target.value); setProblem(null); }} />
              )}
            </FormField>
          ) : <>
            <FormField label="Counts toward" hint={submission.typeLabel ? `Staff chose: ${submission.typeLabel}` : "Staff chose: Something else"}>
              {(control) => (
                <select {...control} name="counts" value={counts} onChange={set("counts")}>
                  {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  <option value={NONE}>No requirement, keep on record only</option>
                </select>
              )}
            </FormField>
            <FormField label="Certificate name" hint={compare(submission.certName, reading?.title)} error={errorFor("certName")}>
              {(control) => <input {...control} name="certName" value={certName} maxLength={200} onChange={set("certName")} required />}
            </FormField>
            <FormField label="Date completed" hint={compare(submission.issuedOn, reading?.issuedOn, true)} error={errorFor("issuedOn")}>
              {(control) => <input {...control} name="issuedOn" type="date" value={issuedOn} max={todayIso()} onChange={set("issuedOn")} required />}
            </FormField>
            <FormField label="Expires or due again" error={errorFor("expiresOn")} hint={<>
              {compare(submission.expiresOn, reading?.expiresOn, true)}
              {option?.dueEveryDays && <span>Your agency renews this {renewalRuleText(option.dueEveryDays)}.</span>}
            </>}>
              {(control) => <input {...control} name="expiresOn" type="date" value={expiresOn} onChange={set("expiresOn")} required />}
            </FormField>
            <FormField label="Who issued it" optional hint={compare(submission.issuer, reading?.issuer)}>
              {(control) => <input {...control} name="issuer" value={issuer} maxLength={200} onChange={set("issuer")} />}
            </FormField>
            <FormField label="Save as" hint="A renewal updates the certificate already on record.">
              {(control) => (
                <select {...control} name="saveAs" value={saveAs} onChange={set("saveAs")}>
                  <option value={NEW}>A new certificate</option>
                  {renewable.map((cert) => (
                    <option key={cert.id} value={cert.id}>Renewal of {cert.certName} (expires {formatDueDate(cert.expiresOn)})</option>
                  ))}
                </select>
              )}
            </FormField>
          </>}
          {(recordsError || subject.error) && <p role="alert">{recordsError || subject.error}</p>}
          {problem && !problem.field && <div role="alert"><FieldError id="cert-check-problem">{problem.message}</FieldError></div>}
          <div className="modal-actions cert-send-actions">
            {refusing ? <>
              <button type="button" className="button" disabled={busy} onClick={() => { setRefusing(false); setProblem(null); }}>Back</button>
              <button type="submit" className="button danger" disabled={busy}>{busy ? "Saving…" : "Send back to staff"}</button>
            </> : <>
              <button type="button" className="button" disabled={busy} onClick={() => { setRefusing(true); setProblem(null); }}>Do not approve</button>
              {/* The file must have opened: nobody approves what they could not see. */}
              <button type="submit" className="button primary" disabled={busy || loading || !file || Boolean(recordsError || subject.error)}>
                <Check size={18} aria-hidden="true" /> {busy ? "Saving…" : "Approve"}
              </button>
            </>}
          </div>
        </div>
      </form>
    </Modal>
  );
}
