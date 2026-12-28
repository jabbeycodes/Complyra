import { defaultLoaders, type PdfJsModule } from "../documents/extractText";

interface PageOps {
  getOperatorList(): Promise<{ fnArray: number[] }>;
  getAnnotations(): Promise<unknown[]>;
}

/** pdf.js operators that put something on the page: text, pictures, lines and fills. */
const DRAWS = /^(show|nextLine\w*Show|paint|fill|eoFill|stroke|closeStroke|closeFill|closeEOFill|shadingFill|rawFillPath|constructPath)/;

/**
 * T700: true only when every page was read and none draws anything. A file
 * that cannot be read is not called blank; the browser's viewer decides.
 * Reading stops at the first page with something on it.
 */
export async function isBlankPdf(
  bytes: Uint8Array,
  loadPdfJs: () => Promise<PdfJsModule> = defaultLoaders.loadPdfJs,
): Promise<boolean> {
  try {
    const pdfjs = await loadPdfJs();
    const names = new Map(
      Object.entries((pdfjs as unknown as { OPS: Record<string, number> }).OPS).map(([name, code]) => [code, name]),
    );
    // A copy: pdf.js hands the bytes to its worker, which empties the original.
    const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
    try {
      const file = await task.promise;
      for (let number = 1; number <= file.numPages; number += 1) {
        const page = (await file.getPage(number)) as unknown as PageOps;
        const [{ fnArray }, notes] = await Promise.all([page.getOperatorList(), page.getAnnotations()]);
        if (notes.length > 0 || fnArray.some((code) => DRAWS.test(names.get(code) ?? ""))) return false;
      }
      return file.numPages > 0;
    } finally {
      await task.destroy();
    }
  } catch {
    return false;
  }
}
