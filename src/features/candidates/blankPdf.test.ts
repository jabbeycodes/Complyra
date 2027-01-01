import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { jsPDF } from "jspdf";
import type { PdfJsModule } from "../documents/extractText";
import { isBlankPdf } from "./blankPdf";

const load = async () => {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModule;
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ).href;
  return pdfjs;
};
const bytes = (doc: jsPDF) => new Uint8Array(doc.output("arraybuffer"));

test("T700: a PDF whose pages are all empty is blank, and its bytes are left alone", async () => {
  const doc = new jsPDF();
  doc.addPage();
  const file = bytes(doc);
  const size = file.length;
  assert.equal(await isBlankPdf(file, load), true);
  assert.equal(file.length, size);
});

test("T700: text, a line or a picture on any page is not blank", async () => {
  const text = new jsPDF();
  text.addPage();
  text.text("Plan", 20, 20);
  assert.equal(await isBlankPdf(bytes(text), load), false);
  const line = new jsPDF();
  line.line(10, 10, 50, 50);
  assert.equal(await isBlankPdf(bytes(line), load), false);
  const scan = new jsPDF();
  scan.addImage("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "PNG", 0, 0, 100, 100);
  assert.equal(await isBlankPdf(bytes(scan), load), false);
});

test("T700: a file that cannot be read is not called blank", async () => {
  assert.equal(await isBlankPdf(new TextEncoder().encode("not a pdf"), load), false);
});
