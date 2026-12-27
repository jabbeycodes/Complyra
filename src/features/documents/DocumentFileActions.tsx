/**
 * T675: Preview, Print and Download for one document version, wherever a
 * document is shown (the Documents detail and the chart's Documents rows).
 *
 * The file comes through api.getDocumentFile, which checks documents.view
 * and that the caller may read this Individual (row and storage policies on
 * hosted). The stored PDF is handed over as it is, so it prints on white.
 */
import { useState } from "react";
import { Eye, FileText, Info, TriangleAlert } from "lucide-react";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { useData } from "../../data/DataProvider";
import { openBlob } from "../../data/openFile";
import { hasPermission } from "../../data/permissions";
import type { Plan } from "../../domain";
import { isNativeApp } from "../../mobile/native";
import DocumentPreviewDialog, { watermarkText } from "../candidates/DocumentPreviewDialog";
import { readContentWarning } from "./documentContent";
import { documentFileName, earlierNameInTitle } from "./documentRecords";
import ExpiryNote from "./ExpiryNote";
import "./chartDocuments.css";

export default function DocumentFileActions({ plan }: { plan: Plan }) {
  const { api, session } = useData();
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (!session || !hasPermission(session, "documents.view")) return null;
  if (!plan.hasFile) {
    return (
      <p className="document-file-actions muted">
        <FileText size={18} aria-hidden="true" /> No file is stored with this version, only its details.
      </p>
    );
  }

  const what = `${plan.name} ${plan.version}`;
  const name = documentFileName(plan);
  async function load() {
    const blob = await api.getDocumentFile(plan.id);
    if (!blob) throw new Error("This file could not be opened. Try again, or ask your administrator for access.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { name, blob, bytes, note: await readContentWarning(plan, bytes) };
  }

  async function open() {
    setError("");
    // A phone app's web view cannot show a PDF, so the system viewer opens it.
    if (!isNativeApp()) {
      setPreview(watermarkText({ candidateName: plan.person, viewerName: session!.fullName, at: new Date() }));
      return;
    }
    try {
      openBlob(name, (await load()).blob);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "This file could not be opened.");
    }
  }

  return (
    <div className="document-file-actions">
      <button type="button" className="button" aria-label={`Preview ${what}`} onClick={() => void open()}>
        <Eye size={18} aria-hidden="true" /> Preview
      </button>
      <PrintDownloadButtons what={what} load={load} />
      {error && <span className="print-download-note" role="alert">{error}</span>}
      {preview && (
        <DocumentPreviewDialog
          title={plan.name}
          watermark={preview}
          fullScreen
          onClose={() => setPreview(null)}
          details={<ExpiryNote plan={plan} />}
          load={async () => {
            const { blob, bytes, note } = await load();
            return {
              bytes, contentType: blob.type || "application/pdf", fileName: name,
              warning: note && <ContentWarning text={note} />,
            };
          }}
        />
      )}
    </div>
  );
}

/** T785: the file does not read like the document it is filed as. */
export function ContentWarning({ text }: { text: string }) {
  return (
    <p className="document-content-warning" role="alert">
      <TriangleAlert size={20} aria-hidden="true" /> {text}
    </p>
  );
}

/** Says whose document it is when the title still carries an earlier name. */
export function EarlierNameNote({ plan }: { plan: Plan }) {
  const earlier = earlierNameInTitle(plan);
  if (!earlier) return null;
  return (
    <span className="document-earlier-name">
      <Info size={16} aria-hidden="true" /> This is {plan.person}’s document. It was filed under the name {earlier}.
    </span>
  );
}
