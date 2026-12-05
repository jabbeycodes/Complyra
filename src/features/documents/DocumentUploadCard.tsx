/**
 * DocumentUploadCard — admin/PM uploads a PCSP (or annual physician order).
 *
 * Flow: pick individual + document type + file (PDF/DOCX) -> the browser
 * extracts plain text client-side (PHI minimization: only TEXT is sent for
 * AI processing) -> raw bytes are stored in the `pcsp-documents` bucket and
 * the `extract-pcsp` edge function runs server-side -> progress stepper
 * (Uploading -> Extracting -> Ready for review) -> hands off to the
 * Extraction review queue.
 *
 * When AI processing is off, the original document is filed without extraction.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileUp,
  ShieldAlert,
} from "lucide-react";
import { Badge, Empty, PageHeading } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  AI_BAA_REQUIRED_COPY,
  DOCUMENT_TYPES,
  canUploadDocuments,
  documentTypeLabel,
  getDocumentsApi,
  uploadStatusLabel,
  type AiSettings,
  type DocumentType,
  type UploadStatus,
} from "./documents";
import { runAiDocumentUpload } from "./aiUpload";
import { validateUploadFile } from "./extractText";

const STEPS: { key: UploadStatus; label: string }[] = [
  { key: "uploading", label: "Uploading" },
  { key: "extracting", label: "Extracting" },
  { key: "ready_for_review", label: "Ready for review" },
];

function stepIndex(phase: string): number {
  if (phase === "uploading") return 0;
  if (phase === "extracting") return 1;
  if (phase === "done") return 3;
  return -1;
}

export default function DocumentUploadCard({
  onUploaded,
}: {
  /** Called with the new upload id once extraction is ready for review. */
  onUploaded: (uploadId: string) => void;
}) {
  const { api, session, workspace } = useData();
  const docs = useMemo(
    () =>
      getDocumentsApi(api, {
        resolveIndividualName: (id) =>
          workspace?.individuals.find((p) => p.id === id)?.name,
      }),
    [api, workspace],
  );

  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [individualId, setIndividualId] = useState("");
  const [docType, setDocType] = useState<DocumentType>("pcsp");
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "reading" | "uploading" | "extracting" | "done" | "filed" | "error"
  >("idle");
  const [fileError, setFileError] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    docs
      .getAiSettings()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch(() => {
        if (!cancelled) setSettingsFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canUploadDocuments(session)) {
    return (
      <>
        <PageHeading title="Documents" />
        <section className="panel">
          <Empty
            title="No access"
            text="Document upload is limited to administrators and program managers."
          />
        </section>
      </>
    );
  }

  const aiEnabled = settings?.aiProcessingEnabled === true;
  const checkingSettings = settings === null && !settingsFailed;

  async function handleSubmit() {
    if (fileError || checkingSettings) return;
    setError("");
    setNote("");
    if (!individualId) {
      setError("Choose the individual this document belongs to.");
      return;
    }
    if (!file) {
      setError("Choose a PDF or DOCX file to upload.");
      return;
    }
    try {
      if (!aiEnabled) {
        const validation = validateUploadFile(file);
        if (!validation.ok) throw new Error(`${file.name} — ${validation.error}`);
        setPhase("uploading");
        await api.registerDocumentUpload({
          individualId,
          documentType: docType,
          originalFilename: file.name,
          fileOnly: true,
          mimeType: validation.kind === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          file,
        });
        if (fileInput.current) fileInput.current.value = "";
        setFile(null);
        setPhase("filed");
        return;
      }
      const { uploadId, truncatedNote } = await runAiDocumentUpload(
        docs,
        { individualId, documentType: docType, file },
        setPhase,
      );
      if (truncatedNote) setNote(truncatedNote);
      onUploaded(uploadId);
    } catch (err) {
      setPhase("error");
      setError((err as Error).message ?? "The upload failed. Try again.");
    }
  }

  const busy = phase === "reading" || phase === "uploading" || phase === "extracting";
  const currentStep = stepIndex(phase);
  const individuals = workspace?.individuals ?? [];

  return (
    <>
      <PageHeading
        title="Upload"
        description={aiEnabled ? "A person reviews every proposed item before anything is tracked." : undefined}
      />
      <section className="panel">
        {checkingSettings && <p className="doc-hint" role="status">Checking agency AI settings…</p>}
        {!checkingSettings && !aiEnabled && (
          <div className="doc-notice" role="status">
            <ShieldAlert size={20} />
            <span>
              {settingsFailed ? (
                <>AI settings could not be loaded. You can still file documents without AI extraction.</>
              ) : (
                <><strong>AI processing is off for this agency.</strong> Documents are filed without AI extraction. {AI_BAA_REQUIRED_COPY}</>
              )}
            </span>
          </div>
        )}
        {aiEnabled && (
          <ol className="doc-steps" aria-label="Upload progress">
            {STEPS.map((step, i) => {
              const state =
                currentStep > i || phase === "done"
                  ? "done"
                  : currentStep === i
                    ? "current"
                    : "";
              const Icon =
                state === "done" ? CheckCircle2 : step.key === "extracting" ? Cpu : FileUp;
              return (
                <li key={step.key} className={`doc-step ${state}`} aria-current={state === "current" ? "step" : undefined}>
                  <Icon size={16} aria-hidden />
                  {uploadStatusLabel(step.key)}
                </li>
              );
            })}
          </ol>
        )}

        {phase === "filed" && (
          <p className="doc-notice" role="status">
            <CheckCircle2 size={20} /> Document filed successfully.
          </p>
        )}
        {phase === "done" ? (
          <div className="doc-notice" style={{ background: "#dafbe1", borderColor: "#9edcb0", color: "#1a7f37" }}>
            <CheckCircle2 size={20} />
            <span>
              <strong>Extraction is ready for review.</strong> Nothing is
              tracked or visible to staff until a reviewer approves it.{" "}
              {note}
            </span>
          </div>
        ) : (
          <div className="doc-form">
            <label>
              Individual
              <select
                value={individualId}
                onChange={(e) => setIndividualId(e.target.value)}
                disabled={busy}
              >
                <option value="">Select…</option>
                {individuals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Document type
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as DocumentType)}
                disabled={busy}
              >
                {DOCUMENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              File (PDF or DOCX, up to 15 MB)
              <input
                ref={fileInput}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => {
                  const chosen = e.currentTarget.files?.[0];
                  setFile(null);
                  setError("");
                  setFileError("");
                  if (phase === "filed") setPhase("idle");
                  if (!chosen) return;
                  const validation = validateUploadFile(chosen);
                  if (!validation.ok) {
                    setFileError(`${chosen.name} — ${validation.error}`);
                    e.currentTarget.value = "";
                    return;
                  }
                  setFile(chosen);
                }}
                disabled={busy}
              />
            </label>
            {aiEnabled && (
              <p className="doc-hint">
                The document text is extracted in your browser — only the text
                is sent for AI processing. The original file is stored securely
                for retention.
              </p>
            )}
            {(fileError || error) && (
              <div className="doc-error" role="alert">
                <AlertTriangle size={18} />
                <span>{fileError || error}</span>
              </div>
            )}
            {note && <p className="doc-hint">{note}</p>}
            <div>
              <button
                className="button primary"
                onClick={handleSubmit}
                disabled={busy || checkingSettings || !!fileError || phase === "filed"}
              >
                <FileUp size={16} />
                {phase === "reading"
                  ? "Reading document…"
                  : phase === "uploading"
                    ? "Uploading…"
                    : phase === "extracting"
                      ? "Extracting…"
                      : `Upload ${documentTypeLabel(docType).split(" (")[0]}`}
              </button>
            </div>
          </div>
        )}
        {phase === "idle" && individuals.length === 0 && (
          <p className="doc-hint" style={{ marginTop: 12 }}>
            <Badge status="No individuals found" /> Add an individual before
            uploading a plan document.
          </p>
        )}
      </section>
    </>
  );
}
