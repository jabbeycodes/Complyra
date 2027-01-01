/**
 * Page-by-page document input for extract-pcsp (text pages + scanned page
 * images), kept PURE (no Deno globals, no jsr imports) so node --test can
 * import it directly.
 *
 * The browser reads each PDF page: a page with a text layer is sent as its
 * text; a page without one (a scan) is sent as a bounded JPEG page image.
 * This module validates that mixed payload, enforces the size limits, and
 * turns it into Vertex Gemini `parts` IN PAGE ORDER so the model reads one
 * coherent document.
 *
 * The limits mirror src/features/documents/extractText.ts (the browser
 * enforces them first, with the same numbers; a parity test pins them).
 */

/** Characters of text sent to the model (≈30k tokens). */
export const MAX_DOC_CHARS = 120_000;
/** Scanned pages (page images) per document. */
export const MAX_IMAGE_PAGES = 40;
/** One page image, decoded bytes. */
export const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;
/** All page images together, decoded bytes. */
export const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024;
/** Pages of any kind per document. */
export const MAX_PAGES = 1000;
export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png"] as const;

export type DocumentPage =
  | { page: number; kind: "text"; text: string }
  | { page: number; kind: "image"; mime_type: string; data: string }
  | { page: number; kind: "blank" }
  | { page: number; kind: "unreadable" };

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

export type ParsePagesResult =
  | { ok: true; pages: DocumentPage[] }
  | { ok: false; status: 400 | 413; error: string };

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decoded byte length of a base64 string (no decoding needed). */
export function base64DecodedLength(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function mb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * Validate the caller's `document_pages`. Order is the document's order:
 * page numbers must be positive and strictly increasing. Limit breaches are
 * 413 with a plain-language error; malformed input is 400.
 */
export function parseDocumentPages(raw: unknown): ParsePagesResult {
  const bad = (error: string): ParsePagesResult => ({ ok: false, status: 400, error });
  const tooBig = (error: string): ParsePagesResult => ({ ok: false, status: 413, error });
  if (!Array.isArray(raw) || raw.length === 0) {
    return bad("document_pages must be a non-empty list of pages.");
  }
  if (raw.length > MAX_PAGES) {
    return tooBig(`The document has ${raw.length} pages; AI processing reads up to ${MAX_PAGES}.`);
  }
  const pages: DocumentPage[] = [];
  let lastPage = 0;
  let imageCount = 0;
  let imageBytes = 0;
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return bad("Each page must be an object.");
    const p = entry as Record<string, unknown>;
    const page = p.page;
    if (typeof page !== "number" || !Number.isInteger(page) || page <= lastPage) {
      return bad("Pages must be numbered 1, 2, 3… in document order.");
    }
    lastPage = page;
    switch (p.kind) {
      case "text":
        if (typeof p.text !== "string") return bad(`Page ${page}: text is missing.`);
        pages.push({ page, kind: "text", text: p.text });
        break;
      case "image": {
        const mime = p.mime_type;
        const data = p.data;
        if (typeof mime !== "string" || !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
          return bad(`Page ${page}: the page image must be a JPEG or PNG.`);
        }
        if (typeof data !== "string" || data.length === 0 || !BASE64_RE.test(data)) {
          return bad(`Page ${page}: the page image is not valid base64.`);
        }
        const bytes = base64DecodedLength(data);
        if (bytes > MAX_PAGE_IMAGE_BYTES) {
          return tooBig(`Page ${page}'s image is larger than ${mb(MAX_PAGE_IMAGE_BYTES)}.`);
        }
        imageCount += 1;
        imageBytes += bytes;
        if (imageCount > MAX_IMAGE_PAGES) {
          return tooBig(`AI processing reads up to ${MAX_IMAGE_PAGES} scanned pages per document.`);
        }
        if (imageBytes > MAX_TOTAL_IMAGE_BYTES) {
          return tooBig(`The scanned pages are larger than ${mb(MAX_TOTAL_IMAGE_BYTES)} in total.`);
        }
        pages.push({ page, kind: "image", mime_type: mime, data });
        break;
      }
      case "blank":
        pages.push({ page, kind: "blank" });
        break;
      case "unreadable":
        pages.push({ page, kind: "unreadable" });
        break;
      default:
        return bad(`Page ${page}: unknown page kind.`);
    }
  }
  return { ok: true, pages };
}

export interface DocumentParts {
  parts: Part[];
  /** Page numbers sent as images. */
  imagePages: number[];
  /** Pages the browser could not read at all (no text, no image). */
  unreadablePages: number[];
  /** Every page number in the document. */
  allPages: number[];
  /** True when text was cut at MAX_DOC_CHARS. */
  textTruncated: boolean;
}

/**
 * Model parts for a page-by-page document, in page order. Each page opens
 * with a short marker so the model knows where it is and whether it is
 * reading typed text or a scanned page image. Text is capped at maxChars
 * across all pages (PHI minimization, same cap as before).
 */
export function buildDocumentParts(pages: DocumentPage[], maxChars = MAX_DOC_CHARS): DocumentParts {
  const parts: Part[] = [];
  const imagePages: number[] = [];
  const unreadablePages: number[] = [];
  let budget = maxChars;
  let textTruncated = false;
  for (const p of pages) {
    switch (p.kind) {
      case "text": {
        if (budget <= 0) {
          textTruncated = true;
          parts.push({ text: `[Page ${p.page}: typed text not included — over the processing limit]` });
          break;
        }
        const text = p.text.slice(0, budget);
        if (text.length < p.text.length) textTruncated = true;
        budget -= text.length;
        parts.push({ text: `[Page ${p.page}: typed text]\n${text}` });
        break;
      }
      case "image":
        imagePages.push(p.page);
        parts.push({ text: `[Page ${p.page}: scanned page image]` });
        parts.push({ inlineData: { mimeType: p.mime_type, data: p.data } });
        break;
      case "blank":
        parts.push({ text: `[Page ${p.page}: blank page]` });
        break;
      case "unreadable":
        unreadablePages.push(p.page);
        parts.push({ text: `[Page ${p.page}: could not be read]` });
        break;
    }
  }
  return { parts, imagePages, unreadablePages, allPages: pages.map((p) => p.page), textTruncated };
}

/** Prompt lines added when the document includes scanned page images. */
export const IMAGE_PAGES_INSTRUCTION = [
  "The document is given page by page, in order. Pages marked 'scanned page image'",
  "are pictures of the page: read all of the text in them, including tables, stamps",
  "and legible handwriting, exactly as written. If a scanned page image is too",
  "blurred, faint or cut off to read, list its page number in unreadable_pages and",
  "do not guess what it says.",
].join(" ");

export interface AttentionInput {
  /** Pages sent as images. */
  imagePages: number[];
  /** Pages the browser could not read. */
  unreadablePages: number[];
  /** Every page number in the document (to reject invented page numbers). */
  allPages: number[];
  /** The model's `unreadable_pages`, if any. */
  modelUnreadable: unknown;
  /** The proposed items mapped from the model's output. */
  items: unknown[];
}

export interface AttentionResult {
  items: unknown[];
  needsAttention: boolean;
  unreadablePages: number[];
}

function pageList(pages: number[]): string {
  return pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.join(", ")}`;
}

/**
 * Scanned pages must never produce an EMPTY success. Adds a needs-human-check
 * item (it lands in the review queue like every other proposal; nothing is
 * filed) when:
 *  - any page could not be read (by the browser, or by the model), or
 *  - the document had scanned pages and nothing at all was proposed.
 */
export function addAttentionItems(input: AttentionInput): AttentionResult {
  const known = new Set(input.allPages);
  const fromModel = Array.isArray(input.modelUnreadable)
    ? input.modelUnreadable.filter((n): n is number => typeof n === "number" && known.has(n))
    : [];
  const unreadable = [...new Set([...input.unreadablePages, ...fromModel])].sort((a, b) => a - b);
  const items = [...input.items];
  let needsAttention = false;
  if (unreadable.length > 0) {
    needsAttention = true;
    items.push({
      item_type: "other",
      title: `Check ${pageList(unreadable)} — could not be read`,
      detail: {
        description: `The AI could not read ${pageList(unreadable)} of this document. Read ${unreadable.length === 1 ? "that page" : "those pages"} in the original file and add any trackable items by hand.`,
        unreadable_pages: unreadable,
      },
      due_date: null,
      confidence: 0,
      needs_human_check: true,
    });
  }
  if (input.imagePages.length > 0 && input.items.length === 0) {
    needsAttention = true;
    items.push({
      item_type: "other",
      title: "Manual review required — nothing was read from the scanned pages",
      detail: {
        description:
          "The AI found no trackable items in this scanned document. A reviewer must read the original file and enter the trackable items by hand.",
        image_pages: input.imagePages,
      },
      due_date: null,
      confidence: 0,
      needs_human_check: true,
    });
  }
  return { items, needsAttention, unreadablePages: unreadable };
}
