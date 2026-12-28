/**
 * PDF read + cleanup regression tests — the REAL pdf.js, real PDF bytes.
 *
 * The crash these pin ("Could not read that PDF: a.destroy is not a
 * function"): pdfjs-dist 6 removed PDFDocumentProxy.destroy(); teardown
 * lives on the loading task. The earlier tests mocked a document WITH a
 * destroy(), so they passed while every real PDF upload crashed. These
 * tests run the module the browser runs (pdfjs-dist/legacy/build/pdf.mjs)
 * on hand-built PDFs (src/testSupport/pdfFixtures.ts), so a teardown on the
 * wrong object fails here exactly as it failed in the browser.
 *
 * Also pinned: the caller's bytes survive the read (pdf.js transfers the
 * buffer it is given to its worker), and a scan with no text layer stops
 * with NoReadableTextError before anything is uploaded.
 *
 * Run: node --import tsx --test src/features/documents/pdfRead.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  bytesToBase64,
  extractTextFromBytes,
  hasReadableText,
  isNoReadableTextError,
  MIN_READABLE_CHARS_PER_PAGE,
  NoReadableTextError,
  readableTextThreshold,
  SCANNED_NO_TEXT_COPY,
  type PdfJsLoadingTask,
  type PdfJsModule,
  type TextExtractLoaders,
} from "./extractText";
import { runAiDocumentUpload, type AiUploadPhase } from "./aiUpload";
import type { DocumentsLibraryApi, UploadDocumentInput } from "./documents";
import { scannedPdf, textPdf } from "../../testSupport/pdfFixtures";

const require = createRequire(import.meta.url);

/** Real pdf.js tasks as created, so tests can check they were torn down. */
type RealTask = PdfJsLoadingTask & { destroyed: boolean };

async function realPdfJs(): Promise<PdfJsModule> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModule;
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ).href;
  return pdfjs;
}

/** Loaders over the real pdf.js that record every loading task. */
function recordingLoaders(tasks: RealTask[]): TextExtractLoaders {
  return {
    async loadPdfJs() {
      const pdfjs = await realPdfJs();
      return {
        GlobalWorkerOptions: pdfjs.GlobalWorkerOptions,
        getDocument(src) {
          // verbosity 0: keep pdf.js font warnings out of the test output.
          const task = (pdfjs.getDocument as (s: object) => RealTask)({ ...src, verbosity: 0 });
          tasks.push(task);
          return task;
        },
      };
    },
    async loadMammoth() {
      throw new Error("not a DOCX");
    },
  };
}

test("pdf.js 6 contract: the document has no destroy(); the loading task owns teardown", async () => {
  const pdfjs = await realPdfJs();
  const task = (pdfjs.getDocument as (s: object) => RealTask)({ data: textPdf(1), verbosity: 0 });
  const doc = await task.promise;
  // Calling doc.destroy() is the shipped crash: it is not a function here.
  assert.equal(typeof (doc as unknown as { destroy?: unknown }).destroy, "undefined");
  assert.equal(typeof task.destroy, "function");
  await task.destroy();
  assert.equal(task.destroyed, true);
});

test("a real multi-page PDF reads every page in order and tears the loading task down", async () => {
  const tasks: RealTask[] = [];
  const bytes = textPdf(3);
  const result = await extractTextFromBytes(bytes, "pdf", recordingLoaders(tasks));
  assert.equal(result.kind, "pdf");
  assert.equal(result.pageCount, 3);
  const lines = result.text.split("\n");
  assert.equal(lines.length, 3, "one line of text per page");
  assert.match(lines[0], /^Person-Centered Support Plan - page 1 /);
  assert.match(lines[1], /^Person-Centered Support Plan - page 2 /);
  assert.match(lines[2], /^Person-Centered Support Plan - page 3 /);
  assert.match(result.text, /seizure response protocol requires RN delegation/);
  assert.equal(result.truncated, false);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].destroyed, true, "the loading task (document + worker) is destroyed after the read");
});

test("a real single-page PDF reads and tears down", async () => {
  const tasks: RealTask[] = [];
  const result = await extractTextFromBytes(textPdf(1), "pdf", recordingLoaders(tasks));
  assert.equal(result.pageCount, 1);
  assert.match(result.text, /Diet: mechanical soft texture/);
  assert.equal(tasks[0].destroyed, true);
});

test("the caller's bytes survive the read (pdf.js gets its own copy to transfer)", async () => {
  const bytes = textPdf(2);
  const before = bytesToBase64(bytes);
  await extractTextFromBytes(bytes, "pdf", recordingLoaders([]));
  assert.equal(bytes.byteLength > 0, true, "the buffer was not detached");
  assert.equal(bytesToBase64(bytes), before, "the stored original is byte-identical");
});

test("a 20-page scan with no text layer stops with NoReadableTextError, and still tears down", async () => {
  const tasks: RealTask[] = [];
  await assert.rejects(
    extractTextFromBytes(scannedPdf(20), "pdf", recordingLoaders(tasks)),
    (err: unknown) => {
      assert.ok(err instanceof NoReadableTextError);
      assert.equal(err.message, SCANNED_NO_TEXT_COPY);
      assert.equal(err.pageCount, 20);
      assert.equal(err.readableChars, 0);
      return true;
    },
  );
  assert.equal(tasks[0].destroyed, true);
});

test("a scan whose only text is a scanner's page stamp is still treated as a scan", async () => {
  await assert.rejects(
    extractTextFromBytes(scannedPdf(20, { stamp: true }), "pdf", recordingLoaders([])),
    (err: unknown) => {
      assert.ok(isNoReadableTextError(err));
      assert.equal(err.pageCount, 20);
      assert.ok(err.readableChars > 0, "the stamp text was read");
      assert.ok(err.readableChars < readableTextThreshold(20));
      return true;
    },
  );
});

test("a file that is not a valid PDF gives a plain-language error, never a lifecycle error", async () => {
  const tasks: RealTask[] = [];
  const garbage = new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf\n%%EOF");
  await assert.rejects(
    extractTextFromBytes(garbage, "pdf", recordingLoaders(tasks)),
    (err: unknown) => {
      const message = (err as Error).message;
      assert.match(message, /^Could not read that PDF\. The file may be damaged/);
      assert.doesNotMatch(message, /destroy|is not a function|undefined/);
      assert.equal(isNoReadableTextError(err), false);
      return true;
    },
  );
  assert.equal(tasks[0].destroyed, true, "a failed parse still releases the worker");
});

test("a teardown failure never replaces the read result", async () => {
  const loaders: TextExtractLoaders = {
    async loadPdfJs() {
      const pdfjs = await realPdfJs();
      return {
        GlobalWorkerOptions: pdfjs.GlobalWorkerOptions,
        getDocument(src) {
          const task = (pdfjs.getDocument as (s: object) => RealTask)({ ...src, verbosity: 0 });
          return {
            promise: task.promise,
            destroy: async () => {
              await task.destroy();
              throw new Error("teardown exploded");
            },
          };
        },
      };
    },
    async loadMammoth() {
      throw new Error("not a DOCX");
    },
  };
  const result = await extractTextFromBytes(textPdf(2), "pdf", loaders);
  assert.equal(result.pageCount, 2);
});

/* ------------------------------------------------------------------ */
/* Through the upload pipeline                                          */
/* ------------------------------------------------------------------ */

function recordingDocs() {
  const uploads: UploadDocumentInput[] = [];
  const docs = {
    async uploadDocument(input: UploadDocumentInput) {
      uploads.push(input);
      return { uploadId: "upload-1" };
    },
    async getExtraction() {
      return { status: "ready_for_review" };
    },
  } as unknown as DocumentsLibraryApi;
  return { docs, uploads };
}

const pdfFile = (bytes: Uint8Array, name = "pcsp.pdf") =>
  new File([bytes as BlobPart], name, { type: "application/pdf" });

test("pipeline: a real text PDF uploads the full original file and its text", async () => {
  const { docs, uploads } = recordingDocs();
  const bytes = textPdf(4);
  const phases: AiUploadPhase[] = [];
  const { uploadId } = await runAiDocumentUpload(
    docs,
    { individualId: "ind-1", documentType: "pcsp", file: pdfFile(bytes) },
    (p) => phases.push(p),
    { intervalMs: 1, loaders: recordingLoaders([]) },
  );
  assert.equal(uploadId, "upload-1");
  assert.deepEqual(phases, ["reading", "uploading", "extracting", "done"]);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].fileBytesBase64, bytesToBase64(bytes), "stored file is the whole original");
  assert.match(uploads[0].extractedText, /page 4/);
});

test("pipeline: a real scanned PDF stops before upload — nothing is stored or sent", async () => {
  const { docs, uploads } = recordingDocs();
  const phases: AiUploadPhase[] = [];
  await assert.rejects(
    runAiDocumentUpload(
      docs,
      { individualId: "ind-1", documentType: "pcsp", file: pdfFile(scannedPdf(20)) },
      (p) => phases.push(p),
      { intervalMs: 1, loaders: recordingLoaders([]) },
    ),
    NoReadableTextError,
  );
  assert.deepEqual(phases, ["reading"], "never reaches uploading/extracting");
  assert.equal(uploads.length, 0, "no upload record, no empty extraction");
});

/* ------------------------------------------------------------------ */
/* Threshold                                                            */
/* ------------------------------------------------------------------ */

test("readable-text threshold: 50 letters/digits per page, 100 minimum", () => {
  assert.equal(MIN_READABLE_CHARS_PER_PAGE, 50);
  assert.equal(readableTextThreshold(1), 100);
  assert.equal(readableTextThreshold(null), 100);
  assert.equal(readableTextThreshold(20), 1000);
  // Whitespace and punctuation never count.
  assert.equal(hasReadableText(" .,;- \n".repeat(500), 1), false);
  // A fax header on every page of a 20-page scan is not readable text.
  const faxHeaders = Array.from({ length: 20 }, (_, i) => `FAX 555-0100 12/01/2026 P.${i + 1}`).join("\n");
  assert.equal(hasReadableText(faxHeaders, 20), false);
  // One short sentence is not enough for a one-page document (60 chars)…
  assert.equal(hasReadableText("Outcome: build independent living skills with daily prompts from staff.", 1), false);
  // …a few real sentences are (109 chars).
  assert.equal(
    hasReadableText(
      "Outcome: build independent living skills with daily verbal prompts from staff. Diet: mechanical soft, thin liquids. Review annually.",
      1,
    ),
    true,
  );
  // Every page of the typed fixture is far above the per-page bar.
  assert.equal(hasReadableText("x".repeat(49 * 20), 20), false);
  assert.equal(hasReadableText("x".repeat(50 * 20), 20), true);
});
