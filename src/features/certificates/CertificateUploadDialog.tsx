import { useRef, useState, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { Modal } from "../../components";
import FormField, { FieldError } from "../../components/FormField";
import {
  CertificateFieldError,
  certificateNameDiffers,
  renewalRuleText,
  ruleExpiry,
  suggestOption,
  validateSubmission,
  type CertificateField,
  type CertificateReading,
  type CertificateTypeOption,
} from "../../data/certificateSubmissions";
import { todayIso } from "../../data/chart";
import type { ComplyraApi } from "../../data/localApi";
import { fileContentType, readCertificateFile } from "./readCertificateFile";
import "./certificateUploads.css";

const OTHER = "other";
type Typed = Partial<Record<"type" | "certName" | "issuedOn" | "expiresOn" | "issuer", string>>;

/**
 * A staff member sends their own certificate. What is read from a PDF only
 * fills empty boxes: anything typed wins, and nothing is saved until Send.
 */
export default function CertificateUploadDialog({ api, staffName, options, startWith, onClose, onSent }: {
  api: Pick<ComplyraApi, "submitCertificate">;
  staffName: string;
  options: CertificateTypeOption[];
  startWith: CertificateTypeOption | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState<CertificateReading | null>(null);
  const [readState, setReadState] = useState<"none" | "reading" | "filled" | "unread">("none");
  const [typed, setTyped] = useState<Typed>(startWith ? { type: startWith.id } : {});
  const [problem, setProblem] = useState<{ field: CertificateField | "type" | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const latestFile = useRef<File | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const suggested = reading?.title ? suggestOption(options, reading.title) : null;
  const type = typed.type ?? suggested?.id ?? "";
  const option = options.find((o) => o.id === type) ?? null;
  const certName = typed.certName ?? reading?.title ?? "";
  const issuedOn = typed.issuedOn ?? reading?.issuedOn ?? "";
  const expiresOn = typed.expiresOn ?? reading?.expiresOn ?? ruleExpiry(option, issuedOn) ?? "";
  const issuer = typed.issuer ?? reading?.issuer ?? "";
  const set = (field: keyof Typed) => (event: { target: { value: string } }) => {
    setTyped((now) => ({ ...now, [field]: event.target.value }));
    setProblem((now) => (now?.field === field ? null : now));
  };

  async function choose(next: File | null) {
    if (!next) return;
    latestFile.current = next;
    setFile(next);
    setReading(null);
    setProblem(null);
    setReadState("reading");
    const found = await next.arrayBuffer()
      .then((buffer) => readCertificateFile(new Uint8Array(buffer), fileContentType(next)))
      .catch(() => null);
    // A second file chosen meanwhile wins.
    if (latestFile.current !== next) return;
    setReading(found);
    setReadState(found ? "filled" : "unread");
  }

  function fail(field: CertificateField | "type" | null, message: string) {
    setProblem({ field, message });
    if (field) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const input = {
      file, certName, issuedOn, expiresOn: expiresOn || null, issuer: issuer.trim() || null,
      requirementId: option?.requirementId ?? null, typeLabel: option?.label ?? null,
    };
    if (file && !type) return fail("type", "Choose what this certificate is for.");
    setProblem(null);
    setBusy(true);
    try {
      validateSubmission(input, todayIso());
      await api.submitCertificate({ ...input, file: file! });
      onSent();
    } catch (error) {
      fail(error instanceof CertificateFieldError ? error.field : null,
        error instanceof Error ? error.message : "Could not send the certificate.");
    } finally {
      setBusy(false);
    }
  }

  const errorFor = (field: CertificateField | "type") => (problem?.field === field ? problem.message : undefined);
  return (
    <Modal title="Upload certificate" onClose={onClose}>
      <form className="cert-send" onSubmit={send} noValidate ref={form}>
        <FormField label="Certificate file" hint="A PDF or a clear photo, up to 10 MB." error={errorFor("file")}>
          {(control) => (
            <input {...control} name="file" type="file" accept="application/pdf,image/png,image/jpeg" required
              onChange={(event) => void choose(event.target.files?.[0] ?? null)} />
          )}
        </FormField>
        <p className="cert-send-note" role="status" hidden={readState === "none"}>
          {readState === "reading" && "Reading your certificate…"}
          {readState === "filled" && "We filled in what we could read. Check every box before you send."}
          {readState === "unread" && "We could not read this file, so please fill in the boxes below."}
        </p>
        {certificateNameDiffers(reading?.personName ?? null, staffName) && (
          <p className="cert-flag">
            The name on this certificate is {reading?.personName}. That does not match your name here.
            You can still send it, and HR will check.
          </p>
        )}
        <FormField label="What is it for?" error={errorFor("type")}>
          {(control) => (
            <select {...control} name="type" value={type} onChange={set("type")} required>
              <option value="" disabled>Choose one</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              <option value={OTHER}>Something else</option>
            </select>
          )}
        </FormField>
        <FormField label="Name on the certificate" hint="The course or certification, as printed." error={errorFor("certName")}>
          {(control) => <input {...control} name="certName" value={certName} maxLength={200} onChange={set("certName")} required />}
        </FormField>
        <FormField label="Date completed" error={errorFor("issuedOn")}>
          {(control) => <input {...control} name="issuedOn" type="date" value={issuedOn} max={todayIso()} onChange={set("issuedOn")} required />}
        </FormField>
        <FormField label="Expiry date" optional error={errorFor("expiresOn")}
          hint={option?.dueEveryDays
            ? `Your agency renews this ${renewalRuleText(option.dueEveryDays)}. Change it if the certificate says otherwise.`
            : "Leave blank if none is printed. HR will set it."}>
          {(control) => <input {...control} name="expiresOn" type="date" value={expiresOn} onChange={set("expiresOn")} />}
        </FormField>
        <FormField label="Who issued it" optional hint="For example, the Red Cross.">
          {(control) => <input {...control} name="issuer" value={issuer} maxLength={200} onChange={set("issuer")} />}
        </FormField>
        {problem && !problem.field && <div role="alert"><FieldError id="cert-send-problem">{problem.message}</FieldError></div>}
        <div className="modal-actions cert-send-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="button primary" disabled={busy || readState === "reading"}>
            <Upload size={18} aria-hidden="true" /> {busy ? "Sending…" : "Send to HR"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
