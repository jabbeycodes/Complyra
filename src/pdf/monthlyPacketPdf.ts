/**
 * T690 — the clinician monthly packet on paper: portrait pages to read, a
 * review block to write on and sign, then the month's MAR grid in landscape
 * (31 days do not fit readably across a portrait page).
 */
import type { jsPDF } from "jspdf";
import { imageFormatFromDataUrl } from "../data/branding";
import { formatClock } from "../data/appointments";
import { MAR_CELL_CODE, MAR_CELL_LABEL, MAR_LEGEND, monthLabel, type MarMonth } from "../data/marMonth";
import type { MonthlyPacket, PacketPart } from "../data/monthlyPacket";
import { PDF_IMAGE_COMPRESSION, stampRecordMark, startBrandedDoc, type ReportBrand } from "./brandHeader";
import { printable } from "./emergencySheetPdf";
import {
  DEFAULT_MARGIN, INK, MUTED, contentWidth, drawCheckboxRow, drawRuledLines, drawSectionHeader, drawSignatureRow, renderTable, reserve,
  type TableOptions,
} from "./layout";
import { plainDates, printedStamp } from "./printText";

const TITLE = "Clinician monthly packet";
const PHOTO = 92;
const WIDTH = contentWidth(DEFAULT_MARGIN);
const TABLE: TableOptions = {
  fontSize: 9.5, headerFontSize: 9, lineHeight: 11.5, borderColor: [120, 110, 98], grid: true, headerFill: null, headerTextColor: INK, minRowHeight: 19,
};
const paper = (value: string) => printable(plainDates(value));

export function monthlyPacketFileName(name: string, month: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "individual";
  return `clinician-packet-${slug}-${month}.pdf`;
}

export interface MonthlyPacketPdfInput {
  packet: MonthlyPacket;
  /** The agency name comes from the packet, already cleaned. */
  brand: Omit<ReportBrand, "agencyName">;
  photoDataUrl?: string | null;
  generatedAt: string;
}

export function buildMonthlyPacketPdf({ packet, brand, photoDataUrl, generatedAt }: MonthlyPacketPdfInput): jsPDF {
  const start = startBrandedDoc(TITLE, { ...brand, agencyName: packet.agencyName });
  const { doc, margin } = start;
  let y = start.y;

  const text = (value: string, opts: { bold?: boolean; size?: number; muted?: boolean; width?: number } = {}) => {
    const size = opts.size ?? 10.5;
    doc.setFont("helvetica", opts.bold ? "bold" : "normal");
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(paper(value), opts.width ?? WIDTH) as string[];
    y = reserve(doc, y, lines.length * (size + 3));
    doc.setTextColor(...(opts.muted ? MUTED : INK));
    doc.text(lines, margin, y, { lineHeightFactor: (size + 3) / size });
    doc.setTextColor(...INK);
    y += lines.length * (size + 3);
  };
  /** A line under a table: its letters stand above the baseline, so it needs its own drop. */
  const under = (value: string) => {
    y += 8;
    text(value, { size: 9.5 });
  };
  const heading = (title: string) => {
    y = drawSectionHeader(doc, y + 14, title, { margin, gapAfter: 0, keepWith: 56, color: INK }) - 5;
  };
  const list = (part: PacketPart, columns: [string, number][]) => {
    heading(part.title);
    if (part.state !== "listed") {
      y += 13;
      text(part.empty, { bold: part.state === "unavailable" });
      return;
    }
    y = renderTable(doc, y, columns.map(([label, width]) => ({ label, width })), part.rows.map((row) => row.map(paper)), TABLE) + 6;
  };

  // Who and which month. The photo is the one thing printed in color.
  const top = y;
  let beside = WIDTH;
  let photoBottom = y;
  if (photoDataUrl) {
    try {
      const props = doc.getImageProperties(photoDataUrl);
      const scale = Math.min(PHOTO / props.width, PHOTO / props.height);
      const [w, h] = [props.width * scale, props.height * scale];
      doc.addImage(photoDataUrl, imageFormatFromDataUrl(photoDataUrl), margin + WIDTH - w, top - 12, w, h, undefined, PDF_IMAGE_COMPRESSION);
      beside = WIDTH - PHOTO - 16;
      photoBottom = top - 12 + h + 12;
    } catch {
      // An unreadable photo is left out; the packet still prints.
    }
  }
  y += 4;
  text(`${packet.name} · ${monthLabel(packet.month)}`, { bold: true, size: 16, width: beside });
  if (packet.legalName !== packet.name) text(`Legal name: ${packet.legalName}`, { width: beside });
  text([packet.dateOfBirth ? `Born ${packet.dateOfBirth}` : "Date of birth: not recorded", packet.age === null ? "" : `Age ${packet.age}`, `Lives at ${packet.siteName}`].filter(Boolean).join(" · "), { width: beside });
  text(`Prepared by ${packet.preparedBy}, ${printedStamp(generatedAt)}. Confidential health information.`, { muted: true, size: 9, width: beside });
  if (packet.coverage) text(packet.coverage, { bold: true, width: beside });
  y = Math.max(y, photoBottom) + 6;
  text(`Allergies: ${packet.allergies}`, { bold: true });
  text(`Diagnoses: ${packet.diagnoses.length ? packet.diagnoses.join("; ") : "Not recorded"}`);

  heading("The month at a glance");
  y = renderTable(doc, y, [{ label: "", width: 200 }, { label: "", width: WIDTH - 200 }], packet.glance.map((row) => [row.label, paper(row.value)]), { ...TABLE, headerHeight: 0, fontSize: 10.5 }) + 6;

  list(packet.medicines, [["Medicine", 246], ["Time", 90], ["Given", 90], ["Note", 90]]);
  list(packet.missedDoses, [["Date", 110], ["Medicine", 186], ["What the MAR says", 220]]);
  list(packet.prn, [["Date", 70], ["Medicine", 110], ["Why it was given", 140], ["What happened after", 116], ["Given by", 80]]);
  list(packet.orderChanges, [["Date", 74], ["Change", 56], ["Medicine", 276], ["Prescriber", 110]]);
  list(packet.health, [["Date", 74], ["Record", 100], ["What was written", 170], ["Look at / note", 172]]);
  if (packet.healthCounts) under(`${packet.healthCounts}. These are counted here; the entries are in the chart.`);
  list(packet.appointments, [["Date", 74], ["With", 136], ["Reason", 120], ["Outcome", 186]]);
  list(packet.upcoming, [["Date", 74], ["With", 236], ["Reason", 206]]);
  list(packet.events, [["Date", 74], ["Type", 170], ["Severity", 90], ["Follow-up", 182]]);
  if (packet.events.state === "listed") under("The full reports are in the chart. They may name other people, so they are not copied here.");
  list(packet.goals, [["Goal", 246], ["Times scored", 84], ["Results", 186]]);
  list(packet.notes, [["Date", 74], ["Shift", 60], ["Staff", 90], ["Note", 292]]);

  // Kept whole, so a signature is never on a different page from what it signs.
  y = reserve(doc, y + 14, 268);
  y = drawSectionHeader(doc, y, "Clinician review", { margin, gapAfter: 14, color: INK, rule: true });
  y = drawCheckboxRow(doc, margin, y, ["Continue medicines as ordered", "Change medicines (write below)"], { labelFontSize: 10.5, optionGap: 36 });
  y = drawCheckboxRow(doc, margin, y + 2, ["No follow-up needed", "Follow up by: ______________________"], { labelFontSize: 10.5, optionGap: 36 });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("Notes and orders", margin, y + 8);
  y = drawRuledLines(doc, margin, y + 8, 4, { width: WIDTH, color: [120, 110, 98] });
  y = drawSignatureRow(doc, y + 14, [
    { label: "Clinician name and credentials", width: 200 }, { label: "Signature", width: 192 }, { label: "Date", width: 92 },
  ], { margin, lineOffset: 30, lineColor: [120, 110, 98] });

  if (packet.mar?.rows.length) drawMarGrid(doc, packet.mar);
  stampRecordMark(doc, {
    documentId: `packet-${packet.month}`, generatedAt, margin,
    running: printable(`${TITLE} · ${packet.legalName} · ${monthLabel(packet.month)} · ${packet.agencyName}`),
  });
  return doc;
}

const NAME_WIDTH = 164;
/** Room for rows on one landscape page, under the heading and the row of dates. */
const GRID_HEIGHT = 440;
const GRID_LINE = 9;
/** The height renderTable gives a row: its lines, plus 8, and never less than 25. */
const gridRowHeight = (label: string) => Math.max(25, label.split("\n").length * GRID_LINE + 8);

/** A medicine and its time. A long name takes a second line; past that it ends in "..." so a cut is never silent. */
function gridLabel(doc: jsPDF, row: MarMonth["rows"][number]): string {
  const width = NAME_WIDTH - 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const [first, second, ...rest] = doc.splitTextToSize(printable([row.medicationName, row.strength].filter(Boolean).join(" ")), width) as string[];
  let last = second;
  if (rest.length) {
    while (last && doc.getTextWidth(`${last}...`) > width) last = last.slice(0, -1);
    last = `${last.trimEnd()}...`;
  }
  return [first, last, row.kind === "prn" ? "as needed" : formatClock(row.doseTime ?? "")].filter(Boolean).join("\n");
}

function drawMarGrid(doc: jsPDF, mar: MarMonth) {
  const margin = 40;
  const dayWidth = (792 - margin * 2 - NAME_WIDTH) / mar.days.length;
  const legend = MAR_LEGEND.filter((status) => MAR_CELL_CODE[status]).map((status) => `${MAR_CELL_CODE[status]} = ${MAR_CELL_LABEL[status]}`).join("     ");
  const pages: string[][][] = [];
  let room = 0;
  for (const row of mar.rows) {
    const label = gridLabel(doc, row);
    const height = gridRowHeight(label);
    if (height > room) {
      pages.push([]);
      room = GRID_HEIGHT;
    }
    room -= height;
    pages[pages.length - 1].push([label, ...row.cells.map((cell) => (cell.prnCount > 1 ? `P${cell.prnCount}` : cell.code))]);
  }
  for (const rows of pages) {
    doc.addPage("letter", "landscape");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("Daily medicine record", margin, 56);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(legend, margin, 72);
    doc.text("A blank box means no dose was due. P with a number means that many as-needed doses. Who gave each dose is on the full MAR in the chart.", margin, 85);
    renderTable(doc, 94, [{ label: "Medicine", width: NAME_WIDTH }, ...mar.days.map((day) => ({ label: String(Number(day.slice(8))), width: dayWidth }))],
      rows,
      { ...TABLE, margin, fontSize: 8.5, headerFontSize: 8.5, lineHeight: GRID_LINE, minRowHeight: 25, cellPadding: 3, pageBottom: 572 });
  }
}
