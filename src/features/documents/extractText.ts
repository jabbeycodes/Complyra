/**
 * Client-side document text extraction (frontend workstream).
 *
 * PHI minimization: PDF/DOCX parsing happens IN THE BROWSER. Only the
 * resulting plain text is sent to the server for AI processing — the raw
 * file bytes go to the `pcsp-documents` storage bucket for retention and are
 * never forwarded to the model.
 *
 * Heavy parsers (pdfjs-dist, mammoth) are loaded lazily via dynamic import
 * so the main bundle stays small. The loader interfaces are injectable so
 * tests can exercise the dispatch/truncation logic without a DOM or the
 * real parsers.
 */

/** Hard cap on bytes accepted for upload (also enforced server-side). */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * Hard cap on characters forwarded to the AI model. It equals the
 * extract-pcsp function's own cap (MAX_DOC_CHARS), so the "only the first N
 * characters were sent" notice is accurate.
 */
export const MAX_EXTRACT_CHARS = 120_000;

export type DocumentKind = "pdf" | "docx";

/** Detect the document kind from file name / MIME type. Null = unsupported. */
export function detectDocumentKind(
  fileName: string,
  mimeType: string,
): DocumentKind | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") return "pdf";
  if (
    lower.endsWith(".docx") ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  return null;
}

export type FileValidation =
  | { ok: true; kind: DocumentKind }
  | { ok: false; error: string };

/** Validate a picked file before any bytes are read. */
export function validateUploadFile(file: {
  name: string;
  size: number;
  type: string;
}): FileValidation {
  const kind = detectDocumentKind(file.name, file.type);
  if (!kind) {
    return { ok: false, error: "Choose a PDF or DOCX file." };
  }
  if (!file.size || file.size <= 0) {
    return { ok: false, error: "That file is empty." };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Files must be 15 MB or smaller." };
  }
  return { ok: true, kind };
}

/** Truncate over-long extraction output before it is sent anywhere. */
export function truncateForModel(
  text: string,
  maxChars: number = MAX_EXTRACT_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

/* ------------------------------------------------------------------ */
/* Loader injection                                                    */
/* ------------------------------------------------------------------ */

/**
 * The slice of the pdfjs-dist (v5+/v6) API this module uses.
 *
 * Lifecycle: `getDocument()` returns a LOADING TASK; its `promise` resolves
 * to the document proxy. Teardown belongs to the loading task —
 * `loadingTask.destroy()` destroys the document AND releases the worker
 * transport. The document proxy itself has no `destroy()` in pdfjs-dist 6
 * (calling it was the "a.destroy is not a function" crash); it only has
 * `cleanup()`, which frees page caches and is not a teardown.
 */
export interface PdfJsModule {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean }): PdfJsLoadingTask;
  GlobalWorkerOptions: { workerSrc: string };
  version?: string;
}

export interface PdfJsLoadingTask {
  promise: Promise<PdfJsDocument>;
  destroy(): Promise<void>;
}

export interface PdfJsDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
}

export interface PdfJsPage {
  getTextContent(): Promise<{ items: { str?: string }[] }>;
}

export interface MammothModule {
  extractRawText(input: {
    buffer?: unknown;
    arrayBuffer?: ArrayBuffer;
  }): Promise<{ value: string }>;
}

export interface TextExtractLoaders {
  loadPdfJs(): Promise<PdfJsModule>;
  loadMammoth(): Promise<MammothModule>;
}

async function defaultPdfJsWorkerSrc(
  pdfjs: PdfJsModule,
): Promise<void> {
  try {
    // Vite serves the pdf.js worker as a static asset URL. If the bundler
    // cannot provide it, pdf.js falls back to its fake-worker path. The
    // worker MUST come from the same build as the main module below.
    const mod = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = (mod as { default: string }).default;
  } catch {
    /* leave workerSrc unset — pdf.js degrades gracefully */
  }
}

export const defaultLoaders: TextExtractLoaders = {
  async loadPdfJs() {
    // The LEGACY build: same API, but it does not require very recent
    // browser built-ins (pdfjs-dist 6's modern worker calls
    // Uint8Array.prototype.toHex, missing before Chrome 140 / Safari 18.2 —
    // older tablets and phones would fail every PDF). Case managers' devices
    // vary; the reader must work on all of them.
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModule;
    await defaultPdfJsWorkerSrc(pdfjs);
    return pdfjs;
  },
  async loadMammoth() {
    return (await import("mammoth")) as unknown as MammothModule;
  },
};

/* ------------------------------------------------------------------ */
/* Extraction                                                          */
/* ------------------------------------------------------------------ */

interface RawText {
  text: string;
  /** Page count for PDFs; null for DOCX (mammoth has no page model). */
  pageCount: number | null;
}

/**
 * Tear a loading task down without letting cleanup replace the real
 * outcome: a teardown failure must never surface as the user's error (that
 * is exactly how "a.destroy is not a function" reached the screen).
 */
async function destroyQuietly(loadingTask: PdfJsLoadingTask | null): Promise<void> {
  if (!loadingTask || typeof loadingTask.destroy !== "function") return;
  try {
    await loadingTask.destroy();
  } catch {
    /* teardown is best-effort */
  }
}

async function extractPdfText(
  bytes: Uint8Array,
  loaders: TextExtractLoaders,
): Promise<RawText> {
  const pdfjs = await loaders.loadPdfJs();
  let loadingTask: PdfJsLoadingTask | null = null;
  try {
    // pdf.js TRANSFERS the data buffer to its worker (it is detached on
    // this side afterwards). The caller still needs the bytes to store the
    // original file, so hand pdf.js its own copy.
    loadingTask = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    const pdf = await loadingTask.promise;
    const parts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const line = content.items
        .map((item) => (typeof item.str === "string" ? item.str : ""))
        .join(" ");
      if (line.trim()) parts.push(line.trim());
    }
    return { text: parts.join("\n"), pageCount: pdf.numPages };
  } finally {
    // Destroying the loading task destroys the document and frees the
    // worker — on success, on a parse failure, and on a mid-read failure.
    await destroyQuietly(loadingTask);
  }
}

/** Plain-language reason a PDF could not be opened (no library jargon). */
function pdfReadFailureMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? "";
  if (name === "PasswordException") {
    return "Could not read that PDF: it is password-protected. Remove the password, then upload it again.";
  }
  return "Could not read that PDF. The file may be damaged or not a real PDF — try saving or exporting it again, then upload it.";
}

async function extractDocxText(
  bytes: Uint8Array,
  loaders: TextExtractLoaders,
): Promise<RawText> {
  const mammoth = await loaders.loadMammoth();
  // Node build wants { buffer }; the browser build (Vite resolves mammoth's
  // "browser" field) wants { arrayBuffer }. Pass whichever fits this runtime.
  const input =
    typeof Buffer !== "undefined"
      ? { buffer: Buffer.from(bytes) }
      : {
          arrayBuffer: bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        };
  const result = await mammoth.extractRawText(input);
  return { text: result.value ?? "", pageCount: null };
}

export interface ExtractedText {
  kind: DocumentKind;
  text: string;
  charCount: number;
  truncated: boolean;
  /** Page count for PDFs; null for DOCX. */
  pageCount: number | null;
}

/* ------------------------------------------------------------------ */
/* Near-empty (scanned) documents                                      */
/* ------------------------------------------------------------------ */

/**
 * "Readable text" threshold. Only letters and digits count — whitespace and
 * punctuation say nothing about content.
 *
 * A typed PCSP page carries roughly 1,500–3,000 letters/digits; even a sparse
 * form or signature page carries a few hundred. A SCAN carries none, or only
 * what a scanner/fax stamps into a thin text layer: "Page 3 of 20" (~8),
 * "Scanned with CamScanner" (~20), a fax header line (~30–45 per page).
 *
 * So a document is treated as having no readable text when it averages
 * fewer than 50 letters/digits per page (under 10 words a page — below any
 * real plan page, above any stamp), with a 100-character floor so a one-page
 * document still needs a couple of real sentences. DOCX has no page model,
 * so only the floor applies. At this level there is nothing the model could
 * extract a plan from, and sending it would present an empty result as AI
 * output.
 */
export const MIN_READABLE_CHARS_PER_PAGE = 50;
export const MIN_READABLE_CHARS_TOTAL = 100;

/** Letters and digits in any script. */
export function countReadableChars(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}

export function readableTextThreshold(pageCount: number | null): number {
  const pages = pageCount && pageCount > 0 ? pageCount : 1;
  return Math.max(MIN_READABLE_CHARS_TOTAL, MIN_READABLE_CHARS_PER_PAGE * pages);
}

export function hasReadableText(text: string, pageCount: number | null): boolean {
  return countReadableChars(text) >= readableTextThreshold(pageCount);
}

export const SCANNED_NO_TEXT_COPY =
  "This document looks like a scanned document with no readable text. AI processing needs a document where the text can be selected and copied.";

export const DOCX_NO_TEXT_COPY =
  "This Word document has no readable text, so there is nothing for AI processing to read.";

/**
 * The read succeeded but the document carries no (or almost no) text — a
 * scan. Not a failure of the file: the flow stops before anything is sent
 * for AI processing, and the document can still be filed without AI.
 */
export class NoReadableTextError extends Error {
  readonly kind: DocumentKind;
  readonly pageCount: number | null;
  readonly readableChars: number;
  constructor(kind: DocumentKind, pageCount: number | null, readableChars: number) {
    super(kind === "pdf" ? SCANNED_NO_TEXT_COPY : DOCX_NO_TEXT_COPY);
    this.name = "NoReadableTextError";
    this.kind = kind;
    this.pageCount = pageCount;
    this.readableChars = readableChars;
  }
}

export function isNoReadableTextError(err: unknown): err is NoReadableTextError {
  return err instanceof NoReadableTextError;
}

/**
 * Extract plain text from PDF/DOCX bytes.
 *
 * Throws a plain-language Error when the file cannot be opened, and a
 * NoReadableTextError when it opens but has no readable text (a scan).
 * Never resolves with an empty or near-empty extraction.
 */
export async function extractTextFromBytes(
  bytes: Uint8Array,
  kind: DocumentKind,
  loaders: TextExtractLoaders = defaultLoaders,
): Promise<ExtractedText> {
  let raw: RawText;
  try {
    raw = kind === "pdf" ? await extractPdfText(bytes, loaders) : await extractDocxText(bytes, loaders);
  } catch (err) {
    throw new Error(
      kind === "pdf"
        ? pdfReadFailureMessage(err)
        : "Could not read that Word document. The file may be damaged — try saving it again, then upload it.",
      { cause: err },
    );
  }
  const cleaned = raw.text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!hasReadableText(cleaned, raw.pageCount)) {
    throw new NoReadableTextError(kind, raw.pageCount, countReadableChars(cleaned));
  }
  const { text, truncated } = truncateForModel(cleaned);
  return { kind, text, charCount: cleaned.length, truncated, pageCount: raw.pageCount };
}

/** Read a browser File's bytes as a Uint8Array. */
export function readFileBytes(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then((buf) => new Uint8Array(buf));
}

/** Base64-encode bytes for the upload payload (chunked to avoid stack limits). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
