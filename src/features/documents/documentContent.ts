import type { Plan } from "../../domain";
import { planContentWarning } from "../../data/documentFiling";
import { settleWithin } from "../../data/settleWithin";
import { defaultLoaders, type PdfJsModule } from "./extractText";

const PAGES_READ = 3;
const READ_LIMIT_MS = 5_000;

async function openingText(bytes: Uint8Array, loadPdfJs: () => Promise<PdfJsModule>): Promise<string> {
  const pdfjs = await loadPdfJs();
  // A copy: pdf.js hands the bytes to its worker, which empties the original.
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  try {
    const file = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= Math.min(file.numPages, PAGES_READ); number += 1) {
      const { items } = await (await file.getPage(number)).getTextContent();
      pages.push(items.map((item) => item.str ?? "").join(" "));
    }
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}

/**
 * T785: the warning for a file that is not the plan it is filed as, read from
 * its first pages on this device. A file that cannot be read gets no warning,
 * and never holds up opening or printing it.
 */
export async function readContentWarning(
  document: Pick<Plan, "kind" | "name">,
  bytes: Uint8Array,
  loadPdfJs: () => Promise<PdfJsModule> = defaultLoaders.loadPdfJs,
): Promise<string | null> {
  try {
    return planContentWarning(document, await settleWithin(openingText(bytes, loadPdfJs), READ_LIMIT_MS, "Too slow to read."));
  } catch {
    return null;
  }
}
