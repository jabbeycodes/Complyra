/**
 * Per-page routing — typed pages send TEXT, scanned pages send PAGE IMAGES,
 * in document order. Runs the REAL pdf.js (the legacy build the browser
 * loads) on hand-built PDFs, and renders scanned pages for real on a Node
 * canvas (@napi-rs/canvas, the canvas pdfjs-dist itself uses under Node) in
 * place of the browser's <canvas>.
 *
 * Also pins: blank pages send nothing; a document with neither text nor a
 * readable page image still stops (the #409 fallback); the scanned-page
 * limits stop BEFORE anything is rendered or sent; and the client limits
 * equal extract-pcsp's server limits.
 *
 * Run: node --import tsx --test src/features/documents/pageRouting.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  AiPageLimitError,
  extractTextFromBytes,
  isBlankImage,
  isNoReadableTextError,
  MAX_EXTRACT_CHARS,
  MAX_IMAGE_PAGES,
  MAX_PAGE_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  NoReadableTextError,
  PAGE_IMAGE_MAX_EDGE_PX,
  pageImageScale,
  type PageRasterizer,
  type PdfJsModule,
  type RasterSurface,
  type TextExtractLoaders,
} from "./extractText";
import { runAiDocumentUpload } from "./aiUpload";
import type { DocumentsLibraryApi, UploadDocumentInput } from "./documents";
import { toDocumentPagesPayload } from "../../data/documents";
import { mixedPdf, scannedPdf, textPdf } from "../../testSupport/pdfFixtures";
import * as serverPages from "../../../supabase/functions/extract-pcsp/pages";

const require = createRequire(import.meta.url);

async function realPdfJs(): Promise<PdfJsModule> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModule;
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ).href;
  return pdfjs;
}

/** A real rasterizer on a Node canvas; counts the surfaces it creates. */
function nodeRasterizer(stats = { surfaces: 0, released: 0 }): PageRasterizer & { stats: typeof stats } {
  const { createCanvas } = require("@napi-rs/canvas") as {
    createCanvas(w: number, h: number): {
      getContext(kind: "2d"): { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray; width: number; height: number } };
      encode(format: "jpeg", quality: number): Promise<Buffer>;
      width: number;
      height: number;
    };
  };
  return {
    stats,
    createSurface(width, height): RasterSurface {
      stats.surfaces += 1;
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d");
      return {
        canvas,
        canvasContext: ctx,
        getImageData: () => ctx.getImageData(0, 0, width, height),
        encodeJpeg: async (quality) => new Uint8Array(await canvas.encode("jpeg", Math.round(quality * 100))),
        release() {
          stats.released += 1;
        },
      };
    },
  };
}

function loaders(rasterizer?: PageRasterizer): TextExtractLoaders {
  return {
    async loadPdfJs() {
      const pdfjs = await realPdfJs();
      return {
        GlobalWorkerOptions: pdfjs.GlobalWorkerOptions,
        getDocument: (src) => (pdfjs.getDocument as (s: object) => ReturnType<PdfJsModule["getDocument"]>)({ ...src, verbosity: 0 }),
      };
    },
    async loadMammoth() {
      throw new Error("not a DOCX");
    },
    rasterizer,
  };
}

const isJpeg = (b64: string) => {
  const head = Buffer.from(b64.slice(0, 8), "base64");
  return head[0] === 0xff && head[1] === 0xd8;
};

test("routing: text page -> text, scanned page -> JPEG page image, in page order", async () => {
  const raster = nodeRasterizer();
  const out = await extractTextFromBytes(mixedPdf(["text", "scan", "text"]), "pdf", loaders(raster));
  assert.equal(out.pageCount, 3);
  assert.deepEqual(out.pages!.map((p) => [p.page, p.kind]), [[1, "text"], [2, "image"], [3, "text"]]);
  assert.equal(out.imagePageCount, 1);
  const text1 = out.pages![0];
  assert.ok(text1.kind === "text" && /page 1/.test(text1.text));
  const image = out.pages![1];
  assert.ok(image.kind === "image");
  assert.equal(image.mimeType, "image/jpeg");
  assert.ok(isJpeg(image.dataBase64), "page image is a real JPEG");
  // US Letter at the bounded resolution: long edge 1536 px.
  assert.equal(Math.max(image.width, image.height), PAGE_IMAGE_MAX_EDGE_PX);
  assert.equal(image.width, 1186);
  assert.equal(image.byteLength, Buffer.from(image.dataBase64, "base64").length);
  // Only the scanned page was rendered, and its surface was released.
  assert.equal(raster.stats.surfaces, 1);
  assert.equal(raster.stats.released, 1);
});

test("routing: a blank page sends neither text nor an image, and keeps its place", async () => {
  const out = await extractTextFromBytes(mixedPdf(["text", "blank", "scan"]), "pdf", loaders(nodeRasterizer()));
  assert.deepEqual(out.pages!.map((p) => [p.page, p.kind]), [[1, "text"], [2, "blank"], [3, "image"]]);
});

test("routing: a 20-page scan with no text layer is READ as 20 page images (no stop)", async () => {
  const out = await extractTextFromBytes(scannedPdf(20), "pdf", loaders(nodeRasterizer()));
  assert.equal(out.imagePageCount, 20);
  assert.deepEqual(out.pages!.map((p) => p.page), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(out.pages!.every((p) => p.kind === "image"));
  assert.equal(out.text, "");
});

test("routing: a scan with only 'Page n of N' stamps is still read as page images", async () => {
  const out = await extractTextFromBytes(scannedPdf(3, { stamp: true }), "pdf", loaders(nodeRasterizer()));
  assert.deepEqual(out.pages!.map((p) => p.kind), ["image", "image", "image"]);
});

test("routing: a typed document sends text only — nothing is rendered", async () => {
  const raster = nodeRasterizer();
  const out = await extractTextFromBytes(textPdf(3), "pdf", loaders(raster));
  assert.deepEqual(out.pages!.map((p) => p.kind), ["text", "text", "text"]);
  assert.equal(out.imagePageCount, 0);
  assert.equal(raster.stats.surfaces, 0);
});

test("fallback: all-blank pages (neither text nor a readable image) still stop with NoReadableTextError", async () => {
  await assert.rejects(
    extractTextFromBytes(mixedPdf(["blank", "blank"]), "pdf", loaders(nodeRasterizer())),
    (err: unknown) => err instanceof NoReadableTextError && err.pageCount === 2,
  );
});

test("fallback: a scan whose pages cannot be rendered stops with NoReadableTextError", async () => {
  const noCanvas: PageRasterizer = { createSurface: () => null };
  await assert.rejects(
    extractTextFromBytes(scannedPdf(4), "pdf", loaders(noCanvas)),
    (err: unknown) => err instanceof NoReadableTextError,
  );
});

test("fallback: a typed document with one unrenderable empty page marks that page unreadable", async () => {
  const noCanvas: PageRasterizer = { createSurface: () => null };
  const out = await extractTextFromBytes(mixedPdf(["text", "blank", "text"]), "pdf", loaders(noCanvas));
  assert.deepEqual(out.pages!.map((p) => p.kind), ["text", "unreadable", "text"]);
});

test("limits: more than 40 scanned pages stops before anything is rendered, with a save-without-AI outcome", async () => {
  const raster = nodeRasterizer();
  await assert.rejects(
    extractTextFromBytes(scannedPdf(MAX_IMAGE_PAGES + 1), "pdf", loaders(raster)),
    (err: unknown) =>
      err instanceof AiPageLimitError &&
      isNoReadableTextError(err) &&
      err.pageCount === MAX_IMAGE_PAGES + 1 &&
      /41 scanned pages/.test(err.message) &&
      /up to 40 scanned pages/.test(err.message),
  );
  assert.equal(raster.stats.surfaces, 0);
});

test("limits: page images over the total size limit stop with an honest message", async () => {
  // Every page encodes to 1.5 MB: 9 pages = 13.5 MB > 12 MB.
  const real = nodeRasterizer();
  const heavy: PageRasterizer = {
    createSurface(w, h) {
      const surface = real.createSurface(w, h)!;
      return { ...surface, encodeJpeg: async () => new Uint8Array(1.5 * 1024 * 1024) };
    },
  };
  await assert.rejects(
    extractTextFromBytes(scannedPdf(9), "pdf", loaders(heavy)),
    (err: unknown) => err instanceof AiPageLimitError && /too large/.test(err.message),
  );
});

test("limits: an oversized page image is re-encoded at lower quality before giving up", async () => {
  const qualities: number[] = [];
  const real = nodeRasterizer();
  const dense: PageRasterizer = {
    createSurface(w, h) {
      const surface = real.createSurface(w, h)!;
      return {
        ...surface,
        encodeJpeg: async (q) => {
          qualities.push(q);
          return q > 0.6 ? new Uint8Array(MAX_PAGE_IMAGE_BYTES + 1) : surface.encodeJpeg(q);
        },
      };
    },
  };
  const out = await extractTextFromBytes(scannedPdf(1), "pdf", loaders(dense));
  assert.equal(out.imagePageCount, 1);
  assert.deepEqual(qualities, [0.75, 0.5]);
});

test("limits: the browser's limits are exactly extract-pcsp's server limits", () => {
  assert.equal(MAX_IMAGE_PAGES, serverPages.MAX_IMAGE_PAGES);
  assert.equal(MAX_PAGE_IMAGE_BYTES, serverPages.MAX_PAGE_IMAGE_BYTES);
  assert.equal(MAX_TOTAL_IMAGE_BYTES, serverPages.MAX_TOTAL_IMAGE_BYTES);
  assert.equal(MAX_EXTRACT_CHARS, serverPages.MAX_DOC_CHARS);
});

test("pageImageScale bounds the long edge; isBlankImage tells paper from ink", () => {
  assert.equal(pageImageScale({ width: 612, height: 792 }), PAGE_IMAGE_MAX_EDGE_PX / 792);
  assert.equal(pageImageScale({ width: 792, height: 612 }), PAGE_IMAGE_MAX_EDGE_PX / 792);
  const w = 200;
  const h = 200;
  const white = new Uint8ClampedArray(w * h * 4).fill(255);
  assert.equal(isBlankImage({ data: white, width: w, height: h }), true);
  // Off-white scanner paper with faint noise is still blank.
  const offWhite = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < offWhite.length; i += 4) {
    const v = 232 + ((i / 4) % 7);
    offWhite[i] = offWhite[i + 1] = offWhite[i + 2] = v;
    offWhite[i + 3] = 255;
  }
  assert.equal(isBlankImage({ data: offWhite, width: w, height: h }), true);
  // A line of dark "text" across the page is not blank.
  const inked = new Uint8ClampedArray(white);
  for (let y = 100; y < 104; y++) {
    for (let x = 20; x < 180; x++) {
      const i = (y * w + x) * 4;
      inked[i] = inked[i + 1] = inked[i + 2] = 20;
    }
  }
  assert.equal(isBlankImage({ data: inked, width: w, height: h }), false);
});

test("wire: pages map to extract-pcsp's document_pages in order", () => {
  const payload = toDocumentPagesPayload([
    { page: 1, kind: "text", text: "Typed page" },
    { page: 2, kind: "image", mimeType: "image/jpeg", dataBase64: "/9j/AA==", byteLength: 4, width: 10, height: 12 },
    { page: 3, kind: "blank" },
    { page: 4, kind: "unreadable" },
  ]);
  assert.deepEqual(payload, [
    { page: 1, kind: "text", text: "Typed page" },
    { page: 2, kind: "image", mime_type: "image/jpeg", data: "/9j/AA==" },
    { page: 3, kind: "blank" },
    { page: 4, kind: "unreadable" },
  ]);
  // …and the server accepts exactly that shape.
  const parsed = serverPages.parseDocumentPages(payload);
  assert.equal(parsed.ok, true);
});

test("pipeline: a mixed PDF uploads the original file and hands the pages to extraction in order", async () => {
  const bytes = mixedPdf(["text", "scan", "text", "scan"]);
  const uploads: UploadDocumentInput[] = [];
  const docs = {
    async uploadDocument(input: UploadDocumentInput) {
      uploads.push(input);
      return { uploadId: "upload-1" };
    },
    async getExtraction() {
      return { status: "ready_for_review" } as never;
    },
  } as unknown as DocumentsLibraryApi;
  const file = new File([bytes.slice()], "mixed-pcsp.pdf", { type: "application/pdf" });
  const result = await runAiDocumentUpload(
    docs,
    { individualId: "person-1", documentType: "pcsp", file },
    () => {},
    { intervalMs: 1, timeoutMs: 1000, loaders: loaders(nodeRasterizer()) },
  );
  assert.equal(result.uploadId, "upload-1");
  assert.equal(uploads.length, 1);
  const sent = uploads[0];
  assert.deepEqual(sent.pages!.map((p) => [p.page, p.kind]), [[1, "text"], [2, "image"], [3, "text"], [4, "image"]]);
  // The original file is stored whole, byte for byte.
  assert.equal(Buffer.from(sent.fileBytesBase64, "base64").length, bytes.length);
});
