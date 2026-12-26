import { useEffect, useState, type ReactNode } from "react";
import { Download, Maximize2 } from "lucide-react";
import { Modal } from "../../components";
import PdfPages from "../../components/PdfPages";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { downloadBlob, openBlob } from "../../data/openFile";
import { isBlankPdf } from "./blankPdf";
import "./candidateIntake.css";

export interface LoadedDocument {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
  /** Said above the document: something to check about this file. */
  warning?: ReactNode;
}

export const HEIC_PREVIEW_NOTE = "This HEIC photo cannot be previewed here. Download it to view it.";
export const BLANK_PDF_NOTE = "This file opened, but every page in it is blank. Check the original, then upload it again.";

/** Watermark text: whose document, who is viewing it, and when. */
export function watermarkText(input: { candidateName: string; viewerName: string; at: Date }) {
  const when = input.at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return `${input.candidateName} · Viewed by ${input.viewerName} · ${when}`;
}

const WATERMARK_REPEAT = 40;

/**
 * Preview of one candidate document in the house Modal (a ui-sdk Dialog).
 * The file comes through the caller's `load`, which uses the gated preview
 * action (audit-logged as candidate.preview), and lives in an object URL that
 * is revoked when the dialog closes (it is mounted only while open). Image
 * and PDF previews carry a low-opacity watermark naming the candidate, the
 * viewer and the time. Browsers generally cannot render HEIC, so those show a
 * note and keep the Download button. PDFs are drawn by PdfPages, never the
 * browser's own viewer, whose Print button froze this dialog (T788).
 */
export default function DocumentPreviewDialog({ title, details, load, onClose, watermark, fullScreen = false }: {
  title: string;
  /** Facts about the document, under its file name. */
  details?: ReactNode;
  load: () => Promise<LoadedDocument>;
  onClose: () => void;
  watermark: string;
  /** Offer the file in its own tab. */
  fullScreen?: boolean;
}) {
  const [loaded, setLoaded] = useState<{ url: string; bytes: Uint8Array; blob: Blob; contentType: string; fileName: string; blank: boolean; warning?: ReactNode } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    load().then(async (document) => {
      // T700: a file with nothing on its pages showed as a white sheet under the watermark.
      const blank = document.contentType === "application/pdf" && await isBlankPdf(document.bytes);
      if (!live) return;
      const blob = new Blob([document.bytes as BlobPart], { type: document.contentType });
      url = URL.createObjectURL(blob);
      setLoaded({ url, bytes: document.bytes, blob, contentType: document.contentType, fileName: document.fileName, blank, warning: document.warning });
    }).catch((failure: unknown) => {
      if (live) setError(failure instanceof Error ? failure.message : "Could not open this document.");
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // The loader is fixed for the life of the dialog; it is reopened to load another file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const note = !loaded ? null
    : loaded.blank ? BLANK_PDF_NOTE
    : loaded.contentType === "image/heic" ? HEIC_PREVIEW_NOTE : null;
  return (
    <Modal title={title} wide onClose={onClose}>
      <div className="candidate-preview">
        {error && <p role="alert">{error}</p>}
        {!loaded && !error && <p role="status">Opening document…</p>}
        {loaded && <>
          <p className="candidate-preview-name">{loaded.fileName}</p>
          {details}
          {loaded.warning}
          {note
            ? <p className="candidate-preview-note" role="status">{note}</p>
            : <div className="candidate-preview-frame">
              {loaded.contentType.startsWith("image/")
                ? <img src={loaded.url} alt={title} />
                : <PdfPages bytes={loaded.bytes} title={title} />}
              <div className="candidate-watermark" aria-hidden="true">
                {Array.from({ length: WATERMARK_REPEAT }, (_, index) => <span key={index}>{watermark}</span>)}
              </div>
            </div>}
          <span className="candidate-actions">
            {fullScreen && <button type="button" className="button candidate-action" onClick={() => openBlob(loaded.fileName, loaded.blob)}>
              <Maximize2 size={18} aria-hidden="true" /> Open full screen
            </button>}
            {loaded.contentType === "image/heic"
              ? <button type="button" className="button candidate-action" onClick={() => downloadBlob(loaded.fileName, loaded.blob)}>
                <Download size={18} aria-hidden="true" /> Download
              </button>
              : <PrintDownloadButtons what={title} className="button candidate-action"
                load={async () => ({ name: loaded.fileName, blob: loaded.blob })} />}
          </span>
        </>}
      </div>
    </Modal>
  );
}
