/**
 * Client-side document reading (frontend workstream).
 *
 * Page by page, IN THE BROWSER:
 *  - a PDF page WITH a text layer -> its plain text is extracted here and
 *    only that text is sent for AI processing;
 *  - a PDF page WITHOUT one (a scan) -> the page is rendered to a bounded
 *    JPEG page image (PAGE_IMAGE_MAX_EDGE_PX) and sent as an image, which
 *    Gemini on Vertex reads under the Google Cloud BAA.
 * The pages travel in document order so the model reads one coherent
 * document. DOCX is text only. The original file goes to the
 * `pcsp-documents` storage bucket for retention and is never forwarded to
 * the model as a file.
 *
 * Heavy parsers (pdfjs-dist, mammoth) are loaded lazily via dynamic import
 * so the main bundle stays small. The loader interfaces are injectable so
 * tests can exercise the dispatch/truncation logic without a DOM or the
 * real parsers.
 */

import type { ExtractionPage } from "../../data/documents";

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

export interface PdfJsViewport {
  width: number;
  height: number;
}

export interface PdfJsPage {
  getTextContent(): Promise<{ items: { str?: string }[] }>;
  /** Present on real pdf.js pages; needed only to render a scanned page. */
  getViewport?(params: { scale: number }): PdfJsViewport;
  render?(params: {
    canvasContext: unknown;
    canvas?: unknown;
    viewport: PdfJsViewport;
    background?: string;
  }): { promise: Promise<void> };
  cleanup?(): unknown;
}

/**
 * A drawing surface for one scanned page. The browser uses a <canvas>;
 * tests inject a Node canvas. `getImageData` feeds the blank-page check.
 */
export interface RasterSurface {
  canvas: unknown;
  canvasContext: unknown;
  getImageData(): { data: ArrayLike<number>; width: number; height: number };
  encodeJpeg(quality: number): Promise<Uint8Array>;
  release(): void;
}

export interface PageRasterizer {
  /** Null when this runtime cannot draw (then scans fall back to the stop). */
  createSurface(width: number, height: number): RasterSurface | null;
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
  /**
   * Renders scanned pages to images. Absent = pages without text cannot be
   * read as images (the document then needs enough text on its own, or it
   * stops with NoReadableTextError).
   */
  rasterizer?: PageRasterizer;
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

/** The browser's <canvas> rasterizer (null where there is no 2D canvas). */
export const browserRasterizer: PageRasterizer = {
  createSurface(width, height) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    if (typeof canvas.getContext !== "function") return null;
    canvas.width = width;
    canvas.height = height;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d", { willReadFrequently: true });
    } catch {
      ctx = null;
    }
    if (!ctx || typeof canvas.toBlob !== "function") return null;
    const context = ctx;
    return {
      canvas,
      canvasContext: context,
      getImageData: () => context.getImageData(0, 0, width, height),
      encodeJpeg: (quality) =>
        new Promise<Uint8Array>((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) return reject(new Error("The page image could not be encoded."));
              blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
            },
            "image/jpeg",
            quality,
          );
        }),
      release() {
        // Frees the bitmap now rather than at garbage collection (matters
        // on phones reading a 40-page scan).
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  },
};

export const defaultLoaders: TextExtractLoaders = {
  rasterizer: browserRasterizer,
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
  /** PDFs: the routed pages, in order. Null for DOCX. */
  pages: ExtractionPage[] | null;
}

/* ------------------------------------------------------------------ */
/* Per-page routing: text page or scanned page image                   */
/* ------------------------------------------------------------------ */

/**
 * Page image size. The longer edge is rendered at 1536 px (a US Letter page
 * becomes 1186 x 1536, about 140 DPI) — comfortably legible for 9–12 pt
 * print, stamps and most handwriting. JPEG at quality 0.75 keeps a scanned
 * page around 150–400 KB.
 *
 * Token cost (input, per scanned page): Gemini 3.x bills a fixed 1,120
 * tokens per image at the default media resolution, whatever the pixel
 * size (Vertex "Image understanding" docs). For Gemini 2.5, Google's
 * tiling rule (768 x 768 tiles, 258 tokens each) puts 1186 x 1536 at
 * 2 x 2 tiles ≈ 1,032 tokens at most; 2048 px would be 3 x 3 ≈ 2,322 for
 * little gain in legibility. So a 20-page scan is ≈ 21–22k input tokens,
 * under 1¢ of input at gemini-2.5-flash's $0.30 / 1M.
 */
export const PAGE_IMAGE_MAX_EDGE_PX = 1536;
export const PAGE_IMAGE_JPEG_QUALITY = 0.75;
/** Retry quality when a dense page comes out over the per-page limit. */
export const PAGE_IMAGE_JPEG_QUALITY_RETRY = 0.5;

/**
 * Payload limits — the SAME numbers extract-pcsp enforces server-side
 * (supabase/functions/extract-pcsp/pages.ts; a parity test pins them).
 */
export const MAX_IMAGE_PAGES = 40;
export const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024;

/** One page of the document as it is sent for AI processing. */
export type { ExtractionPage };

/** Collapse whitespace the same way for a page and for the whole document. */
function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A page with at least this many letters/digits is a TEXT page. */
export function isTextPage(pageText: string): boolean {
  return countReadableChars(pageText) >= MIN_READABLE_CHARS_PER_PAGE;
}

/**
 * Is this rendered page blank? Samples a grid of pixels, takes the most
 * common brightness as the paper, and counts "ink" — pixels clearly darker
 * or lighter than the paper. A scanned page of text has well over 1% ink; a
 * blank page (even an off-white scan of one) has almost none.
 */
export const BLANK_PAGE_INK_FRACTION = 0.0005;
export function isBlankImage(image: { data: ArrayLike<number>; width: number; height: number }): boolean {
  const { data, width, height } = image;
  if (!width || !height) return true;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 400));
  const histogram = new Array<number>(256).fill(0);
  const lumas: number[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      histogram[luma] += 1;
      lumas.push(luma);
    }
  }
  let paper = 255;
  for (let v = 0, best = -1; v < 256; v++) {
    if (histogram[v] > best) {
      best = histogram[v];
      paper = v;
    }
  }
  let ink = 0;
  for (const luma of lumas) if (Math.abs(luma - paper) > 48) ink += 1;
  return ink / lumas.length < BLANK_PAGE_INK_FRACTION;
}

/** Scale that brings the page's longer edge to PAGE_IMAGE_MAX_EDGE_PX. */
export function pageImageScale(viewportAtScale1: PdfJsViewport): number {
  const longEdge = Math.max(viewportAtScale1.width, viewportAtScale1.height);
  if (!longEdge || longEdge <= 0) return 1;
  return Math.min(PAGE_IMAGE_MAX_EDGE_PX / longEdge, 8);
}

type RenderOutcome =
  | { kind: "image"; bytes: Uint8Array; width: number; height: number }
  | { kind: "blank" }
  | { kind: "unreadable" };

async function renderPageImage(page: PdfJsPage, rasterizer: PageRasterizer): Promise<RenderOutcome> {
  if (typeof page.getViewport !== "function" || typeof page.render !== "function") {
    return { kind: "unreadable" };
  }
  let surface: RasterSurface | null = null;
  try {
    const viewport = page.getViewport({ scale: pageImageScale(page.getViewport({ scale: 1 })) });
    const width = Math.max(1, Math.floor(viewport.width));
    const height = Math.max(1, Math.floor(viewport.height));
    surface = rasterizer.createSurface(width, height);
    if (!surface) return { kind: "unreadable" };
    await page.render({
      canvasContext: surface.canvasContext,
      canvas: surface.canvas,
      viewport,
      background: "#ffffff",
    }).promise;
    if (isBlankImage(surface.getImageData())) return { kind: "blank" };
    let bytes = await surface.encodeJpeg(PAGE_IMAGE_JPEG_QUALITY);
    if (bytes.byteLength > MAX_PAGE_IMAGE_BYTES) {
      bytes = await surface.encodeJpeg(PAGE_IMAGE_JPEG_QUALITY_RETRY);
    }
    return { kind: "image", bytes, width, height };
  } catch {
    return { kind: "unreadable" };
  } finally {
    try {
      surface?.release();
    } catch {
      /* best-effort */
    }
  }
}

/**
 * The document cannot be AI-processed as it stands — a scan with nothing
 * readable, or one over the page-image limits. Not a failure of the file:
 * the flow stops before anything is sent for AI processing, and the
 * document can still be filed without AI.
 */
export class AiPageLimitError extends Error {
  readonly kind: DocumentKind = "pdf";
  readonly pageCount: number | null;
  readonly heading: string;
  readonly readableChars = 0;
  constructor(message: string, heading: string, pageCount: number | null) {
    super(message);
    this.name = "AiPageLimitError";
    this.heading = heading;
    this.pageCount = pageCount;
  }
}

function tooManyScannedPagesError(scanned: number, pageCount: number): AiPageLimitError {
  return new AiPageLimitError(
    `This document has ${scanned} scanned pages. AI processing reads up to ${MAX_IMAGE_PAGES} scanned pages per document, so nothing was sent.`,
    "Too many scanned pages for AI processing.",
    pageCount,
  );
}

function scannedPagesTooLargeError(pageCount: number): AiPageLimitError {
  return new AiPageLimitError(
    `The scanned pages are too large to send for AI processing (over ${Math.round(MAX_TOTAL_IMAGE_BYTES / (1024 * 1024))} MB as page images), so nothing was sent.`,
    "Scanned pages too large for AI processing.",
    pageCount,
  );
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

    // Pass 1: every page's text layer (cheap), so the scanned-page count is
    // known — and checked against the limit — before anything is rendered.
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pageTexts.push(
        cleanText(
          content.items.map((item) => (typeof item.str === "string" ? item.str : "")).join(" "),
        ),
      );
    }
    const text = pageTexts.filter(Boolean).join("\n");
    const rasterizer = loaders.rasterizer;
    const scanned = pageTexts.filter((t) => !isTextPage(t)).length;
    if (rasterizer && scanned > MAX_IMAGE_PAGES) {
      throw tooManyScannedPagesError(scanned, pdf.numPages);
    }

    // Pass 2: route each page. Text pages send text; pages below the
    // threshold are rendered (one at a time, released right away).
    const pages: ExtractionPage[] = [];
    let imageBytes = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const pageText = pageTexts[pageNumber - 1];
      if (isTextPage(pageText)) {
        pages.push({ page: pageNumber, kind: "text", text: pageText });
        continue;
      }
      const outcome = rasterizer
        ? await renderPageImage(await pdf.getPage(pageNumber), rasterizer)
        : ({ kind: "unreadable" } as const);
      if (outcome.kind === "image") {
        if (outcome.bytes.byteLength > MAX_PAGE_IMAGE_BYTES) throw scannedPagesTooLargeError(pdf.numPages);
        imageBytes += outcome.bytes.byteLength;
        if (imageBytes > MAX_TOTAL_IMAGE_BYTES) throw scannedPagesTooLargeError(pdf.numPages);
        pages.push({
          page: pageNumber,
          kind: "image",
          mimeType: "image/jpeg",
          dataBase64: bytesToBase64(outcome.bytes),
          byteLength: outcome.bytes.byteLength,
          width: outcome.width,
          height: outcome.height,
        });
      } else if (pageText) {
        // Could not render (or rendered blank) but there is a little text,
        // e.g. a short typed signature page: keep what it says.
        pages.push({ page: pageNumber, kind: "text", text: pageText });
      } else {
        pages.push({ page: pageNumber, kind: outcome.kind });
      }
    }
    return { text, pageCount: pdf.numPages, pages };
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
  return { text: result.value ?? "", pageCount: null, pages: null };
}

export interface ExtractedText {
  kind: DocumentKind;
  text: string;
  charCount: number;
  truncated: boolean;
  /** Page count for PDFs; null for DOCX. */
  pageCount: number | null;
  /**
   * PDFs: the document page by page, in order (text pages, scanned page
   * images, blank/unreadable markers) — what is sent for AI processing.
   * Null for DOCX (sent as text).
   */
  pages: ExtractionPage[] | null;
  /** Pages sent as page images (scans). 0 for typed documents and DOCX. */
  imagePageCount: number;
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
  "No text could be read from this document. It has no typed text, and its pages could not be read as page images — they may be blank or too faint.";

export const DOCX_NO_TEXT_COPY =
  "This Word document has no readable text, so there is nothing for AI processing to read.";

/**
 * The read succeeded but the document carries no (or almost no) text — a
 * scan. Not a failure of the file: the flow stops before anything is sent
 * for AI processing, and the document can still be filed without AI.
 */
export class NoReadableTextError extends Error {
  readonly heading = "No readable text found.";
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

/**
 * True for every "cannot be AI-processed as it stands" outcome: no readable
 * text or page images, or a scan over the page-image limits. Each offers
 * saving the document without AI processing.
 */
export function isNoReadableTextError(err: unknown): err is NoReadableTextError | AiPageLimitError {
  return err instanceof NoReadableTextError || err instanceof AiPageLimitError;
}

/**
 * Extract plain text from PDF/DOCX bytes.
 *
 * Throws a plain-language Error when the file cannot be opened; an
 * AiPageLimitError when a scan is over the page-image limits; and a
 * NoReadableTextError when no page yields text or a readable page image.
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
    if (err instanceof AiPageLimitError) throw err;
    throw new Error(
      kind === "pdf"
        ? pdfReadFailureMessage(err)
        : "Could not read that Word document. The file may be damaged — try saving it again, then upload it.",
      { cause: err },
    );
  }
  const cleaned = cleanText(raw.text);
  const imagePageCount = raw.pages?.filter((p) => p.kind === "image").length ?? 0;
  // A scanned page that rendered to a readable image is content in its own
  // right. Only a document with NO page images falls back to the
  // whole-document text rule (the #409 stop): neither text nor a readable
  // image means there is nothing to send.
  if (imagePageCount === 0 && !hasReadableText(cleaned, raw.pageCount)) {
    throw new NoReadableTextError(kind, raw.pageCount, countReadableChars(cleaned));
  }
  const { text, truncated } = truncateForModel(cleaned);
  return {
    kind,
    text,
    charCount: cleaned.length,
    truncated,
    pageCount: raw.pageCount,
    pages: raw.pages ? truncatePages(raw.pages) : null,
    imagePageCount,
  };
}

/** Apply MAX_EXTRACT_CHARS across the text pages, in page order. */
function truncatePages(pages: ExtractionPage[]): ExtractionPage[] {
  let budget = MAX_EXTRACT_CHARS;
  const out: ExtractionPage[] = [];
  for (const p of pages) {
    if (p.kind !== "text") {
      out.push(p);
      continue;
    }
    if (budget <= 0) continue;
    const text = p.text.slice(0, budget);
    budget -= text.length;
    out.push({ ...p, text });
  }
  return out;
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
