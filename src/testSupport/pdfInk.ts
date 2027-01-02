/**
 * Reads back what jsPDF drew, with real positions and printed widths, so a
 * test can say "this overlaps that" or "this runs off the paper" instead of
 * only "the words are in the file".
 */
import type { jsPDF } from "jspdf";

export interface DrawnText { page: number; x: number; y: number; width: number; size: number; text: string }

const FONTS: Record<string, string> = { "1": "normal", "2": "bold", "3": "italic", "4": "bolditalic" };

export function pageStreams(doc: jsPDF): string[] {
  return (doc as unknown as { internal: { pages: string[][] } }).internal.pages.slice(1).map((ops) => ops.join("\n"));
}

/** Every level line of text on every page. Turned text (a watermark) is left out. */
export function drawnText(doc: jsPDF): DrawnText[] {
  return pageStreams(doc).flatMap((stream, index) => {
    doc.setPage(index + 1);
    const height = doc.internal.pageSize.getHeight();
    return [...stream.matchAll(/BT\n([\s\S]*?)\nET/g)].flatMap(([, block]) => {
      const font = block.match(/\/F(\d+) ([\d.]+) Tf/);
      const at = block.match(/([\d.-]+) ([\d.-]+) Td/);
      if (!font || !at) return [];
      const size = Number(font[2]);
      const leading = Number(block.match(/([\d.]+) TL/)?.[1] ?? size * 1.15);
      doc.setFont("helvetica", FONTS[font[1]] ?? "normal");
      doc.setFontSize(size);
      return [...block.matchAll(/\(((?:\\[\s\S]|[^\\)])*)\) Tj/g)].map((line, row) => {
        const text = line[1].replace(/\\([\s\S])/g, "$1");
        return { page: index + 1, x: Number(at[1]), y: height - Number(at[2]) + row * leading, width: doc.getTextWidth(text), size, text };
      });
    });
  });
}

/** Pairs of text printed on top of each other. */
export function overlaps(rows: DrawnText[]): string[] {
  const found: string[] = [];
  const inked = rows.filter((row) => row.text.trim());
  inked.forEach((a, i) => {
    for (const b of inked.slice(i + 1)) {
      if (a.page !== b.page) continue;
      const sideways = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      // Letters stand about 0.72 of the size above the line and 0.2 below it.
      const upright = Math.min(a.y + a.size * 0.2, b.y + b.size * 0.2) - Math.max(a.y - a.size * 0.72, b.y - b.size * 0.72);
      if (sideways > 1 && upright > 1.5) found.push(`p${a.page}: "${a.text}" / "${b.text}"`);
    }
  });
  return found;
}

/** Text that starts or ends outside the paper's safe area. */
export function offThePage(doc: jsPDF, rows: DrawnText[], safe = 24): string[] {
  return rows.filter((row) => {
    doc.setPage(row.page);
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    return row.text.trim() && (row.x < safe || row.x + row.width > width - safe || row.y > height - 20 || row.y < 20);
  }).map((row) => `p${row.page}: "${row.text}" ends ${Math.round(row.x + row.width)}, y ${Math.round(row.y)}`);
}

/** Filled boxes print as gray or tinted ink; paper stays white. */
export function filledBoxes(doc: jsPDF): number {
  return pageStreams(doc).join("\n").match(/ re\s+(?:f|B|b)\*?(?=\s|$)/g)?.length ?? 0;
}
