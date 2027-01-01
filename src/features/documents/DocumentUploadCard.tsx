/**
 * DocumentUploadCard — admin/PM uploads a PCSP (or annual physician order).
 *
 * Flow: pick individual + document type + file (PDF/DOCX) -> the browser
 * reads it page by page (typed pages as text; scanned pages as page images,
 * read by the AI under the Google Cloud BAA) -> raw bytes are stored in the `pcsp-documents` bucket and
 * the `extract-pcsp` edge function runs server-side -> progress stepper
 * (Uploading -> Extracting -> Ready for review) -> hands off to the
 * Extraction review queue.
 *
 * Blocked with the BAA notice when the agency's `ai_processing_enabled` is
 * off. Nothing here is visible to staff — review happens first.
 */
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileUp,
  FolderInput,
  ScanText,
  ShieldAlert,
} from "lucide-react";
import { Badge, Empty, PageHeading } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  AI_BAA_REQUIRED_COPY,
  DOCUMENT_TYPES,
  IDENTITY_DOCUMENTS_ROUTE,
  canUploadDocuments,
  documentTypeLabel,
  getDocumentsApi,
  uploadStatusLabel,
  type AiSettings,
  type DocumentType,
  type UploadStatus,
} from "./documents";
import { fileDocumentWithoutAi, runAiDocumentUpload } from "./aiUpload";
import {
  isNoReadableTextError,
  type DocumentKind,
  type TextExtractLoaders,
} from "./extractText";
import { personLabel } from "../../components/personLabel";

/** A read that succeeded but cannot be AI-processed (nothing readable, or over the scan limits). */
interface NoTextOutcome {
  kind: DocumentKind;
  pageCount: number | null;
  heading: string;
  message: string;
}

/** Shown under the no-text message when saving without AI is possible. */
export const SAVE_WITHOUT_AI_COPY =
  "You can still save the document to the chart without AI processing.";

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
  textLoaders,
}: {
  /** Called with the new upload id once extraction is ready for review. */
  onUploaded: (uploadId: string) => void;
  /** Test seam: the text-extraction loaders (defaults to the browser's). */
  textLoaders?: TextExtractLoaders;
}) {
  const { api, session, workspace, refresh } = useData();
  const docs = useMemo(
    () =>
      getDocumentsApi(api, {
        resolveIndividualName: (id) =>
          workspace?.individuals.find((p) => p.id === id)?.name,
      }),
    [api, workspace],
  );

  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const [individualId, setIndividualId] = useState("");
  const [docType, setDocType] = useState<DocumentType>("pcsp");
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<
    | "idle"
    | "reading"
    | "uploading"
    | "extracting"
    | "done"
    | "error"
    | "no_text"
    | "filing"
    | "filed"
  >("idle");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [noText, setNoText] = useState<NoTextOutcome | null>(null);
  const [filedTitle, setFiledTitle] = useState("");
  // Bumped to clear the (uncontrolled) file input when starting over.
  const [fileInputKey, setFileInputKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    docs
      .getAiSettings()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch((err) => {
        if (!cancelled)
          setSettingsError(
            (err as Error).message ?? "Could not load AI settings.",
          );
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

  const aiDisabled = settings !== null && !settings.aiProcessingEnabled;

  async function handleSubmit() {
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
    setNoText(null);
    try {
      const { uploadId, truncatedNote } = await runAiDocumentUpload(
        docs,
        { individualId, documentType: docType, file },
        setPhase,
        textLoaders ? { loaders: textLoaders } : {},
      );
      if (truncatedNote) setNote(truncatedNote);
      onUploaded(uploadId);
    } catch (err) {
      if (isNoReadableTextError(err)) {
        // A scan: the read worked, there is just no text. Stop here —
        // nothing was sent for AI processing and nothing was stored yet.
        setNoText({ kind: err.kind, pageCount: err.pageCount, heading: err.heading, message: err.message });
        setPhase("no_text");
        return;
      }
      setPhase("error");
      setError((err as Error)?.message || "The upload failed. Try again.");
    }
  }

  async function handleSaveWithoutAi() {
    if (!file || !individualId || !noText) return;
    setError("");
    setPhase("filing");
    try {
      const { title } = await fileDocumentWithoutAi(api, {
        individualId,
        individualName: individualName || "Individual",
        documentType: docType,
        file,
        pageCount: noText.pageCount,
      });
      setFiledTitle(title);
      setPhase("filed");
      // The filing lives in the documents store: reload the workspace so the
      // Documents page and the Activity log show it now, not only after a
      // full page reload. Best-effort — the filing itself already succeeded.
      await refresh?.().catch(() => {});
    } catch (err) {
      setPhase("no_text");
      setError((err as Error)?.message || "The document could not be saved. Try again.");
    }
  }

  function startOver() {
    setPhase("idle");
    setError("");
    setNote("");
    setNoText(null);
    setFiledTitle("");
    setFile(null);
    setFileInputKey((k) => k + 1);
  }

  const busy =
    phase === "reading" || phase === "uploading" || phase === "extracting" || phase === "filing";
  const currentStep = stepIndex(phase);
  const individuals = workspace?.individuals ?? [];
  const individualName = individuals.find((p) => p.id === individualId)?.name ?? "";
  const outsideAiFlow = phase === "no_text" || phase === "filing" || phase === "filed";
  // The chart files PDFs only; a text-less DOCX can only be replaced.
  const canSaveWithoutAi = noText?.kind === "pdf";

  return (
    <>
      <PageHeading
        title="Upload"
        description="A person reviews every proposed item before anything is tracked."
      />
      {settingsError && (
        <section className="panel">
          <div className="doc-error" role="alert">
            <AlertTriangle size={18} />
            <span>{settingsError}</span>
          </div>
        </section>
      )}
      {aiDisabled && (
        <section className="panel">
          <div className="doc-notice" role="alert">
            <ShieldAlert size={20} />
            <span>
              <strong>AI processing is disabled.</strong> {AI_BAA_REQUIRED_COPY}
            </span>
          </div>
        </section>
      )}
      {!aiDisabled && !settingsError && (
        <section className="panel">
          {!outsideAiFlow && (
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

          {phase === "filed" ? (
            <div className="doc-outcome">
              <div className="doc-notice filed" role="status">
                <CheckCircle2 size={20} aria-hidden />
                <span>
                  <strong>Saved to {individualName || "the Individual"}’s chart.</strong>{" "}
                  Filed as “{filedTitle}”. This document was not AI-processed:
                  no text was sent for AI processing and nothing was added to
                  the review queue.
                </span>
              </div>
              <div className="doc-actions">
                <button type="button" className="button" onClick={startOver}>
                  <FileUp size={16} aria-hidden />
                  Upload another document
                </button>
              </div>
            </div>
          ) : phase === "no_text" || phase === "filing" ? (
            <div className="doc-outcome">
              <div className="doc-notice" role="status">
                <ScanText size={20} aria-hidden />
                <span>
                  <strong>{noText?.heading ?? "No readable text found."}</strong> {noText?.message}
                  {canSaveWithoutAi ? ` ${SAVE_WITHOUT_AI_COPY}` : ""}
                </span>
              </div>
              <p className="doc-hint">
                {file?.name}
                {noText?.pageCount
                  ? ` · ${noText.pageCount} ${noText.pageCount === 1 ? "page" : "pages"}`
                  : ""}
                {individualName ? ` · ${individualName}` : ""}
              </p>
              {error && (
                <div className="doc-error" role="alert">
                  <AlertTriangle size={18} aria-hidden />
                  <span>{error}</span>
                </div>
              )}
              <div className="doc-actions">
                {canSaveWithoutAi && (
                  <button
                    type="button"
                    className="button primary"
                    onClick={handleSaveWithoutAi}
                    disabled={busy}
                  >
                    <FolderInput size={16} aria-hidden />
                    {phase === "filing" ? "Saving…" : "Save to chart without AI processing"}
                  </button>
                )}
                <button
                  type="button"
                  className="button"
                  onClick={startOver}
                  disabled={busy}
                >
                  <FileUp size={16} aria-hidden />
                  Choose a different file
                </button>
              </div>
            </div>
          ) : phase === "done" ? (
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
                      {personLabel(p, individuals)}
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
                <span className="stack-help">{IDENTITY_DOCUMENTS_ROUTE}</span>
              </label>
              <label>
                File (PDF or DOCX, up to 15 MB)
                <input
                  key={fileInputKey}
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  disabled={busy}
                />
              </label>
              <p className="doc-hint">
                Your document is read page by page for AI processing — typed
                text is extracted in your browser, and scanned pages are read
                as page images by the AI under our signed privacy agreement
                (BAA). The original file is stored securely for retention.
              </p>
              {error && (
                <div className="doc-error" role="alert">
                  <AlertTriangle size={18} />
                  <span>{error}</span>
                </div>
              )}
              {note && <p className="doc-hint">{note}</p>}
              <div>
                <button
                  className="button primary"
                  onClick={handleSubmit}
                  disabled={busy}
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
      )}
    </>
  );
}
