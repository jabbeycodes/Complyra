/**
 * T677: the New Hire Binder and the Binder Board on paper.
 *
 * Both print the DerivedBinder the screen shows, so paper and screen always
 * agree. Same header and record mark as the cover sheet and every other
 * printable. Pure white: no fills, and status is always written out.
 */
import type { jsPDF } from "jspdf";
import {
  BINDER_STATUS_LABELS, binderGaps, mostUrgentBinderGap, type DerivedBinder, type DerivedBinderItem,
} from "../data/newHireBinder";
import { stampRecordMark, startBrandedDoc, type ReportBrand } from "./brandHeader";
import { INK, MUTED, contentWidth, drawSectionHeader, renderTable, reserve, type TableColumn, type TableOptions } from "./layout";

const TABLE: TableOptions = {
  fontSize: 9, headerFontSize: 9, lineHeight: 12, borderColor: [120, 110, 98], grid: true, headerFill: null,
};

function paragraph(doc: jsPDF, margin: number, y: number, text: string, muted = false): number {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const lines = doc.splitTextToSize(text, contentWidth(margin)) as string[];
  y = reserve(doc, y, lines.length * 14);
  doc.setTextColor(...(muted ? MUTED : INK));
  doc.text(lines, margin, y);
  doc.setTextColor(...INK);
  return y + lines.length * 14;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function slug(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "staff";
}

export function binderPdfName(staffName: string, day: string): string {
  return `new-hire-binder-${slug(staffName)}-${day}.pdf`;
}

export function binderBoardPdfName(day: string): string {
  return `binder-board-${day}.pdf`;
}

function itemDetails({ note, document }: DerivedBinderItem): string {
  return [note, document && `File: ${document.fileName}`].filter(Boolean).join("\n");
}

export function buildBinderPdf(input: {
  brand: ReportBrand;
  staffName: string;
  roleLabel: string;
  derived: DerivedBinder;
  /** When it was printed, as people read it. */
  printedOn: string;
}): jsPDF {
  const { derived } = input;
  const start = startBrandedDoc("New Hire Binder", input.brand);
  const { doc, margin } = start;
  let y = paragraph(doc, margin, start.y, `${input.staffName} · ${input.roleLabel}`);
  y = paragraph(doc, margin, y,
    `${derived.percentComplete}% complete: ${derived.satisfiedItems} of ${derived.totalItems} required items.`
    + (derived.awaitingVerification ? ` ${count(derived.awaitingVerification, "document")} waiting for HR to verify.` : ""));
  y = paragraph(doc, margin, y, `Printed ${input.printedOn}`, true) + 12;

  const columns: TableColumn[] = [
    { label: "Item", width: 188 }, { label: "Status", width: 80 }, { label: "Details", width: 246 },
  ];
  for (const section of derived.sections) {
    if (!section.items.length) continue;
    const tally = section.total > 0 ? ` (${section.satisfied} of ${section.total} complete)` : "";
    y = drawSectionHeader(doc, y, `${section.section.title}${tally}`, { margin, gapAfter: 0, keepWith: 60 });
    y = renderTable(doc, y, columns, section.items.map((row) => [
      `${row.item.label}${!row.required && row.item.kind !== "records" ? " (optional)" : ""}`,
      BINDER_STATUS_LABELS[row.status],
      itemDetails(row),
    ]), TABLE) + 24;
  }
  stampRecordMark(doc, { generatedAt: input.printedOn });
  return doc;
}

export interface BinderBoardPdfRow {
  staffName: string;
  roleLabel: string;
  homeLabel: string;
  derived: DerivedBinder;
}

export function buildBinderBoardPdf(input: {
  brand: ReportBrand;
  /** The board's own headline lines (agency totals), word for word. */
  summary: string[];
  /** Which staff the list below covers: the filter on screen. */
  showing: string;
  rows: BinderBoardPdfRow[];
  /** Auditors read the board without the chase list, on paper too. */
  includeChaseList: boolean;
  printedOn: string;
}): jsPDF {
  const start = startBrandedDoc("Binder Board", input.brand);
  const { doc, margin } = start;
  let y = start.y;
  for (const text of input.summary) y = paragraph(doc, margin, y, text);
  y = paragraph(doc, margin, y, `Printed ${input.printedOn}`, true) + 12;

  y = drawSectionHeader(doc, y, `Staff: ${input.showing} (${input.rows.length})`, { margin, gapAfter: 0, keepWith: 60 });
  if (!input.rows.length) {
    y = paragraph(doc, margin, y + 8, "No staff in this list.");
  } else {
    y = renderTable(doc, y, [
      { label: "Staff member", width: 112 }, { label: "Role and home", width: 128 }, { label: "Complete", width: 78 },
      { label: "Missing", width: 48 }, { label: "To verify", width: 50 }, { label: "Most urgent", width: 98 },
    ], input.rows.map(({ staffName, roleLabel, homeLabel, derived }) => [
      staffName,
      `${roleLabel}\n${homeLabel}`,
      `${derived.percentComplete}%\n${derived.satisfiedItems} of ${derived.totalItems}`,
      String(binderGaps(derived).length),
      String(derived.awaitingVerification),
      mostUrgentBinderGap(derived)?.item.label ?? "Nothing outstanding",
    ]), TABLE) + 24;
  }

  const chase = input.includeChaseList
    ? input.rows.map((row) => ({ row, gaps: binderGaps(row.derived) })).filter(({ gaps }) => gaps.length > 0)
    : [];
  for (const { row, gaps } of chase) {
    y = drawSectionHeader(doc, y, `${row.staffName}: ${count(gaps.length, "item")} to chase`, { margin, gapAfter: 0, keepWith: 60 });
    y = renderTable(doc, y, [
      { label: "Item", width: 188 }, { label: "Status", width: 80 }, { label: "Details", width: 246 },
    ], gaps.map((gap) => [gap.item.label, BINDER_STATUS_LABELS[gap.status], gap.note]), TABLE) + 24;
  }
  stampRecordMark(doc, { generatedAt: input.printedOn });
  return doc;
}
