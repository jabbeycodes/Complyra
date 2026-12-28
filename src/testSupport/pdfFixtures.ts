/**
 * Real, minimal PDF files for tests — built byte-for-byte (catalog, page
 * tree, content streams, a correct xref table) so the actual pdf.js parser
 * reads them. No binary fixtures to drift: every page is declared here.
 *
 * - textPdf(pages): each page carries real text (a typed document).
 * - scannedPdf(pages): each page is only an image, like a scanner's output —
 *   no text layer at all, or (with `stamp`) only a "Page n of N" stamp, the
 *   kind of thin text layer some scanners and fax servers add.
 *
 * All content is ASCII (images use ASCIIHexDecode), so string length equals
 * byte length and the xref offsets are exact.
 */

function escapePdfText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function textStream(lines: string[], x = 72, top = 720): string {
  const body = lines
    .map((line, i) => `BT /F1 11 Tf ${x} ${top - i * 16} Td (${escapePdfText(line)}) Tj ET`)
    .join("\n");
  return body;
}

/** An 8x8 grey "photo of paper" — enough to make a page an image. */
function scanImageObject(): string {
  const hex = Array.from({ length: 64 }, (_, i) => ((i * 37) % 200 + 40).toString(16).padStart(2, "0")).join("");
  const data = `${hex}>`;
  return `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${data.length} >>\nstream\n${data}\nendstream`;
}

function stream(content: string): string {
  return `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
}

/** Assemble numbered objects (1-based; object 1 = catalog) into PDF bytes. */
function assemble(objects: string[]): Uint8Array {
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

interface PageSpec {
  content: string;
  usesFont: boolean;
  usesImage: boolean;
}

function buildPdf(pages: PageSpec[]): Uint8Array {
  // 1 catalog, 2 pages, 3 font, 4 image, then (page, content) pairs.
  const objects: string[] = [];
  const firstPage = 5;
  const kids = pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.push(scanImageObject());
  pages.forEach((page, i) => {
    const contentRef = firstPage + i * 2 + 1;
    const resources = [
      page.usesFont ? "/Font << /F1 3 0 R >>" : "",
      page.usesImage ? "/XObject << /Im1 4 0 R >>" : "",
    ].join(" ");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentRef} 0 R /Resources << ${resources} >> >>`,
    );
    objects.push(stream(page.content));
  });
  return assemble(objects);
}

/** Lines of a typed plan page (generic people, no real names). */
export function textPageLines(pageNumber: number): string[] {
  return [
    `Person-Centered Support Plan - page ${pageNumber}`,
    "Individual: Test Person A. Plan effective 2026-01-15, annual review due 2027-01-15.",
    "Outcome: build independent living skills with daily verbal prompts from staff.",
    "Protocol: seizure response protocol requires RN delegation before staff assist.",
    "Diet: mechanical soft texture, thin liquids, no added salt at meals.",
    "Staff training: CPR and first aid, medication administration, by 2026-02-01.",
  ];
}

/** A typed PDF: every page carries several lines of real text. */
export function textPdf(pageCount: number): Uint8Array {
  return buildPdf(
    Array.from({ length: pageCount }, (_, i) => ({
      content: textStream(textPageLines(i + 1)),
      usesFont: true,
      usesImage: false,
    })),
  );
}

/** A one-page PDF carrying exactly these lines. */
export function linesPdf(lines: string[]): Uint8Array {
  return buildPdf([{ content: textStream(lines), usesFont: true, usesImage: false }]);
}

/**
 * A scanned PDF: every page is a full-page image. With `stamp`, each page
 * also carries a scanner's "Page n of N" text stamp — still a scan.
 */
export function scannedPdf(pageCount: number, opts: { stamp?: boolean } = {}): Uint8Array {
  return buildPdf(
    Array.from({ length: pageCount }, (_, i) => {
      const image = "q 612 0 0 792 0 0 cm /Im1 Do Q";
      const stamp = opts.stamp ? `\n${textStream([`Page ${i + 1} of ${pageCount}`], 500, 30)}` : "";
      return { content: image + stamp, usesFont: !!opts.stamp, usesImage: true };
    }),
  );
}

/**
 * A PDF whose pages are chosen one by one: "text" (a typed page), "scan"
 * (a full-page image, no text layer) or "blank" (nothing on it at all).
 * For the per-page routing tests: typed pages send text, scans send page
 * images, blank pages send neither.
 */
export function mixedPdf(kinds: Array<"text" | "scan" | "blank">): Uint8Array {
  return buildPdf(
    kinds.map((kind, i) => {
      if (kind === "text") {
        return { content: textStream(textPageLines(i + 1)), usesFont: true, usesImage: false };
      }
      if (kind === "scan") {
        return { content: "q 612 0 0 792 0 0 cm /Im1 Do Q", usesFont: false, usesImage: true };
      }
      return { content: "", usesFont: false, usesImage: false };
    }),
  );
}
