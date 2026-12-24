/**
 * The one upload-and-extract pipeline, shared by the Document upload page
 * and Intake (Add an individual):
 *
 *   validate -> read bytes -> read the document page by page in the
 *   browser (typed pages as TEXT; scanned pages as bounded page IMAGES,
 *   read by the AI under the Google Cloud BAA) -> store the file + run
 *   extract-pcsp with the pages in order -> poll until the extraction is
 *   ready for review.
 *
 * Nothing becomes tracked here: every proposed item waits for a manager's
 * review, edits and approval on the Extraction review page.
 */
import type { ComplyraApi } from "../../data/localApi";
import { todayStamp } from "../../data/status";
import type { DocumentsLibraryApi, DocumentType } from "./documents";
import {
  bytesToBase64,
  extractTextFromBytes,
  readFileBytes,
  validateUploadFile,
  type TextExtractLoaders,
} from "./extractText";

export type AiUploadPhase = "reading" | "uploading" | "extracting" | "done";

export interface AiUploadResult {
  uploadId: string;
  /** Set when the text was cut to the processing limit. */
  truncatedNote: string | null;
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 120_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntilReady(docs: DocumentsLibraryApi, uploadId: string, intervalMs: number, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const extraction = await docs.getExtraction(uploadId);
    const status = extraction?.status;
    if (status === "ready_for_review" || status === "approved" || status === "rejected") return;
    if (Date.now() > deadline) {
      throw new Error(
        "The extraction is taking longer than expected. It is still running — check the Extraction review queue in a minute.",
      );
    }
    await sleep(intervalMs);
  }
}

export async function runAiDocumentUpload(
  docs: DocumentsLibraryApi,
  input: { individualId: string; documentType: DocumentType; file: File },
  onPhase: (phase: AiUploadPhase) => void = () => {},
  timing: { intervalMs?: number; timeoutMs?: number; loaders?: TextExtractLoaders } = {},
): Promise<AiUploadResult> {
  const { file } = input;
  const validation = validateUploadFile({ name: file.name, size: file.size, type: file.type });
  if (!validation.ok) throw new Error(validation.error);

  onPhase("reading");
  const bytes = await readFileBytes(file);
  // Client-side read: typed pages leave the browser as text, scanned pages
  // as page images; the original file only goes to storage.
  const extracted = timing.loaders
    ? await extractTextFromBytes(bytes, validation.kind, timing.loaders)
    : await extractTextFromBytes(bytes, validation.kind);
  const truncatedNote = extracted.truncated
    ? `The document text was longer than the processing limit, so only the first ${extracted.text.length.toLocaleString()} characters were sent for AI extraction. The full file is retained in storage.`
    : null;

  onPhase("uploading");
  const { uploadId } = await docs.uploadDocument({
    individualId: input.individualId,
    documentType: input.documentType,
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    fileBytesBase64: bytesToBase64(bytes),
    extractedText: extracted.text,
    extractedCharCount: extracted.charCount,
    textTruncated: extracted.truncated,
    pages: extracted.pages,
  });

  onPhase("extracting");
  await pollUntilReady(docs, uploadId, timing.intervalMs ?? POLL_INTERVAL_MS, timing.timeoutMs ?? POLL_TIMEOUT_MS);
  onPhase("done");
  return { uploadId, truncatedNote };
}

/** Marker carried in the chart title so a filed scan is never mistaken for AI output. */
export const NOT_AI_PROCESSED_LABEL = "not AI-processed";

/** Chart title for a document filed without AI processing. */
export function notAiProcessedTitle(individualName: string, documentType: DocumentType): string {
  const label = documentType === "pcsp" ? "PCSP" : "Annual physician order";
  return `${individualName} · ${label} · ${NOT_AI_PROCESSED_LABEL}`;
}

/**
 * Save-without-AI: file the original PDF on the Individual's chart (the same
 * chart binder Intake files into) and skip AI extraction entirely. Used when
 * the document has no readable text (a scan). Nothing is sent to the model
 * and no extraction/upload-queue row is created — the review queue only
 * ever holds real AI extractions.
 */
export async function fileDocumentWithoutAi(
  api: Pick<ComplyraApi, "uploadDocument">,
  input: {
    individualId: string;
    individualName: string;
    documentType: DocumentType;
    file: File;
    pageCount: number | null;
    now?: Date;
  },
): Promise<{ title: string }> {
  const title = notAiProcessedTitle(input.individualName, input.documentType);
  await api.uploadDocument({
    individualId: input.individualId,
    file: input.file,
    title,
    kind: input.documentType === "pcsp" ? "pcsp" : "physician_orders",
    pageCount: input.pageCount && input.pageCount > 0 ? input.pageCount : 1,
    effectiveOn: todayStamp(input.now),
  });
  return { title };
}
