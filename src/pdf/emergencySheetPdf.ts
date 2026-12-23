/**
 * T689 — the emergency sheet on paper: one page for most people, two at the
 * most, pure white, with the photo in color.
 *
 * It is drawn at full size first, then slightly smaller, then with medicines one
 * per line, when that saves a page (T706: no near-blank second page).
 * Only when a chart still runs past two pages are long notes shortened, and a
 * shortened note says so. Allergies, contacts and medicines are never shortened.
 */
import { jsPDF } from "jspdf";
import { imageFormatFromDataUrl } from "../data/branding";
import { NOT_RECORDED, type EmergencySheet } from "../data/emergencySheet";
import { PDF_IMAGE_COMPRESSION, drawBrandHeader, stampRecordMark, type ReportBrand } from "./brandHeader";
import { DEFAULT_MARGIN, INK, MUTED, contentWidth, drawSectionHeader, renderTable, reserve, wrapText, type TableColumn, type TableOptions } from "./layout";

const MAX_PAGES = 2;
const PHOTO = 104;

interface Density {
  font: number;
  line: number;
  gap: number;
  /** Lines a safety note may take; the crisis steps get CRISIS_EXTRA more. */
  noteLines: number;
  /** Medicines one per line instead of a table. */
  medicineLines?: boolean;
}
const FULL_SIZE: Density = { font: 10.5, line: 13, gap: 12, noteLines: Infinity };
const SMALLER: Density = { font: 9.5, line: 11.5, gap: 8, noteLines: Infinity };
/** Tried in order for a one-page sheet. Nothing is shortened to get there. */
const TIGHTER: Density[] = [
  SMALLER,
  { ...SMALLER, medicineLines: true },
  { font: 9, line: 10.5, gap: 6, noteLines: Infinity, medicineLines: true },
];
const SHORTENED: Density[] = [Infinity, 6, 4, 3, 2].map((noteLines) => ({ font: 9, line: 10.5, gap: 6, noteLines, medicineLines: true }));

const CRISIS_EXTRA = 4;

const central = (iso: string, withTime: boolean) => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleString("en-US", {
    timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).replace(/\u202f/g, " ");
};

/** A calendar date with no clock: never shifted by a time zone. */
const dayLabel = (day: string) => (/^\d{4}-\d{2}-\d{2}/.test(day) ? central(`${day.slice(0, 10)}T18:00:00Z`, false) : day);

const REPLACEMENTS: Record<string, string> = { "≥": ">=", "≤": "<=", "→": "->", "←": "<-", "≈": "~", "−": "-", "\u00a0": " ", "\u202f": " " };
const PDF_FONT_CHARS = /[\n\x20-\x7e\u00a1-\u00ff–—‘’“”•…€™]/;

/** The PDF's built-in font covers Western letters only; anything else becomes its nearest readable form. */
export function printable(value: string): string {
  return [...value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").normalize("NFC")].map((char) => {
    if (REPLACEMENTS[char]) return REPLACEMENTS[char];
    if (PDF_FONT_CHARS.test(char)) return char;
    const plain = char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    return [...plain].every((c) => PDF_FONT_CHARS.test(c)) ? plain : "?";
  }).join("");
}

export function emergencySheetFileName(name: string, generatedAt: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "individual";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(generatedAt));
  return `emergency-sheet-${slug}-${day}.pdf`;
}

export interface EmergencySheetPdfInput {
  sheet: EmergencySheet;
  brand: ReportBrand;
  photoDataUrl?: string | null;
  preparedBy: string;
  generatedAt: string;
}

export function buildEmergencySheetPdf(input: EmergencySheetPdfInput): jsPDF {
  // Images do not change the length, so the trial runs leave them out: they are most of the work.
  const pages = (density: Density) => draw(input, density, true).getNumberOfPages();
  const full = pages(FULL_SIZE);
  const density = full === 1 ? FULL_SIZE
    : TIGHTER.find((size) => pages(size) === 1)
      ?? (full <= MAX_PAGES ? FULL_SIZE : undefined)
      ?? [SMALLER, ...SHORTENED].find((size) => pages(size) <= MAX_PAGES)
      ?? SHORTENED[SHORTENED.length - 1];
  return draw(input, density);
}

/** A table with any column nobody filled in left out, its width shared by the last column. */
function filledTable(columns: TableColumn[], rows: string[][]): { columns: TableColumn[]; rows: string[][] } {
  const keep = columns.map((_, i) => rows.some((row) => row[i].trim()));
  const kept = columns.filter((_, i) => keep[i]);
  const spare = columns.reduce((sum, col, i) => sum + (keep[i] ? 0 : col.width), 0);
  const last = kept.length - 1;
  return {
    columns: kept.map((col, i) => (i === last ? { ...col, width: col.width + spare } : col)),
    rows: rows.map((row) => row.filter((_, i) => keep[i]).map(printable)),
  };
}

function draw({ sheet, brand, photoDataUrl, preparedBy, generatedAt }: EmergencySheetPdfInput, density: Density, measureOnly = false): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const margin = DEFAULT_MARGIN;
  const width = contentWidth(margin);
  const table: TableOptions = {
    fontSize: density.font, headerFontSize: 9, lineHeight: density.line, borderColor: [120, 110, 98], grid: true,
    headerFill: null, headerTextColor: INK, minRowHeight: density.line + 6,
  };
  if (measureOnly) doc.addImage = () => doc;
  // Name, address and phone only: the agency's DMH or license number is no use to a responder, and reads like the person's.
  const agency = brand.agencyIdentity && { ...brand.agencyIdentity, providerType: "", licenseNumber: "", timezone: "" };
  let y = drawBrandHeader(doc, { ...brand, agencyIdentity: agency }, margin, 44) + 12;

  const text = (value: string, opts: { bold?: boolean; size?: number; muted?: boolean; width?: number; x?: number } = {}) => {
    const size = opts.size ?? density.font;
    const line = Math.max(density.line, size + 3);
    doc.setFont("helvetica", opts.bold ? "bold" : "normal");
    doc.setFontSize(size);
    const lines = wrapText(doc, printable(value), opts.width ?? width);
    y = reserve(doc, y, lines.length * line);
    doc.setTextColor(...(opts.muted ? MUTED : INK));
    doc.text(lines, opts.x ?? margin, y, { lineHeightFactor: line / size });
    doc.setTextColor(...INK);
    y += lines.length * line;
  };
  const section = (title: string) => {
    y = drawSectionHeader(doc, y + density.gap, title, { margin, gapAfter: 0, keepWith: 48, color: INK }) - 5;
  };
  const rows = (columns: TableColumn[], values: string[][], opts: TableOptions = {}) => {
    const filled = filledTable(columns, values);
    y = renderTable(doc, y, filled.columns, filled.rows, { ...table, ...opts }) + density.line;
  };

  text("Emergency information sheet", { bold: true, size: 14 });
  y += 2;

  // Who this is. The photo sits at the right, in full color.
  let photoBottom = y;
  let besidePhoto = width;
  if (photoDataUrl) {
    try {
      const props = doc.getImageProperties(photoDataUrl);
      const scale = Math.min(PHOTO / props.width, PHOTO / props.height);
      const [w, h] = [props.width * scale, props.height * scale];
      doc.addImage(photoDataUrl, imageFormatFromDataUrl(photoDataUrl), margin + width - w, y - 10, w, h, undefined, PDF_IMAGE_COMPRESSION);
      photoBottom = y - 10 + h + 12;
      besidePhoto = width - PHOTO - 16;
    } catch {
      // An unreadable photo is left out; the sheet still prints.
    }
  }
  y += 8;
  text(sheet.preferredName, { bold: true, size: 20, width: besidePhoto });
  if (sheet.legalName !== sheet.preferredName) text(`Legal name: ${sheet.legalName}`, { width: besidePhoto });
  text([
    sheet.dateOfBirth ? `Born ${dayLabel(sheet.dateOfBirth)}` : `Date of birth: ${NOT_RECORDED.toLowerCase()}`,
    sheet.age === null ? "" : `Age ${sheet.age}`, sheet.sex, sheet.language && `Speaks ${sheet.language}`,
  ].filter(Boolean).join(" · "), { bold: true, width: besidePhoto });
  text([[`Lives at ${sheet.siteName}`, sheet.siteAddress].filter(Boolean).join(", "), sheet.phone].filter(Boolean).join(" · "), { width: besidePhoto });

  const signedOrder = sheet.codeStatus.note
    ? `Signed order: ${sheet.codeStatus.note}`
    : sheet.codeStatus.recorded && !sheet.codeStatus.label.startsWith("Full")
      ? "Where the signed order is kept: not recorded"
      : "";
  y += density.gap;
  text(`Code status: ${sheet.codeStatus.recorded ? sheet.codeStatus.label : "Not recorded. Check for a signed order."}`, { bold: true, size: 12, width: besidePhoto });
  if (signedOrder) text(signedOrder, { width: besidePhoto });
  y = Math.max(y, photoBottom);

  if (sheet.allergies.state === "listed") {
    section("Allergies");
    rows([{ label: "Allergy", width: 176 }, { label: "Severity", width: 90 }, { label: "Reaction", width: 250 }],
      sheet.allergies.rows.map((row) => [row.allergen, row.severity, row.reaction]));
  } else {
    y += density.gap;
    text(sheet.allergies.state === "none_known"
      ? `Allergies: the chart records "${sheet.allergies.statement}"`
      : "Allergies: Not recorded. This does not mean there are none.", { bold: true, size: 12 });
  }
  if (sheet.allergies.updated) {
    text(`Allergies last updated ${central(sheet.allergies.updated.at, false)} by ${sheet.allergies.updated.by}.`, { muted: true, size: 9 });
  }

  if (sheet.diagnoses.length) {
    y += density.gap;
    text(`Diagnoses: ${sheet.diagnoses.join("; ")}`, { bold: true });
  }

  if (sheet.contacts.length) {
    section("Emergency contacts, call in this order");
    rows([{ label: "Name", width: 190 }, { label: "Relationship", width: 190 }, { label: "Phone", width: 136 }],
      sheet.contacts.map((row, i) => [`${i + 1}. ${row.name}`, row.relationship, row.phone]));
    if (sheet.moreContacts) text(`${sheet.moreContacts} more in the chart.`, { muted: true, size: 9 });
  } else {
    y += density.gap;
    text("Emergency contacts: Not recorded. Call the house team or the agency.", { bold: true, size: 12 });
  }
  const agencyPhone = brand.agencyIdentity?.phone?.trim();
  const team = [
    sheet.houseTeam.length && `House team: ${sheet.houseTeam.map((row) => `${row.name} (${row.role})`).join(", ")}.`,
    agencyPhone && `${brand.agencyName}: ${agencyPhone}.`,
  ].filter(Boolean).join(" ");
  if (team) text(team);

  if (sheet.support.length) {
    section("Safety and daily support");
    let shortened = false;
    const noteWidth = 386;
    const notes = sheet.support.map(({ label, text: note }) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(density.font);
      const lines = wrapText(doc, printable(note), noteWidth - 8);
      const limit = density.noteLines + (label === "Crisis steps" ? CRISIS_EXTRA : 0);
      if (lines.length <= limit) return [label, note];
      shortened = true;
      return [label, `${lines.slice(0, limit).join("\n").slice(0, -4).trimEnd()} ...`];
    });
    rows([{ label: "", width: width - noteWidth }, { label: "", width: noteWidth }], notes, { headerHeight: 0 });
    if (shortened) text("Notes ending in ... are shortened to fit. Read the full text in the chart.", { bold: true, size: 9 });
  }

  section("Current medicines");
  if (sheet.medications.length && density.medicineLines) {
    y += 12;
    for (const row of sheet.medications) {
      text(`${[row.name, row.strength].filter(Boolean).join(" ")}${row.kind === "prn" ? " (as needed)" : ""}: ${row.directions || "Check the MAR"}`);
    }
  } else if (sheet.medications.length) {
    const anyDirections = sheet.medications.some((row) => row.directions);
    rows([{ label: "Medicine", width: 134 }, { label: "Strength", width: 66 }, { label: "Type", width: 66 }, { label: "Directions", width: 250 }],
      sheet.medications.map((row) => [row.name, row.strength, row.kind === "prn" ? "As needed" : "Scheduled", row.directions || (anyDirections ? "Check the MAR" : "")]));
    if (!anyDirections) {
      text("Check the medication record (MAR) for dose and times.", { muted: true, size: 9 });
    }
  } else {
    y += 12;
    text("No medicines are recorded. This does not mean there are none.", { bold: true });
  }

  if (sheet.providers.length) {
    section("Doctor, pharmacy and hospital");
    rows([{ label: "Type", width: 82 }, { label: "Name", width: 160 }, { label: "Phone", width: 100 }, { label: "Address", width: 174 }],
      sheet.providers.map((row) => [row.kind, row.name, row.phone, row.address]));
  }

  if (sheet.gaps.length) {
    y += density.gap;
    text(`Not recorded in the chart: ${sheet.gaps.join("; ")}.`);
  }

  const pages = doc.getNumberOfPages();
  const who = [sheet.preferredName, sheet.legalName !== sheet.preferredName && sheet.legalName, sheet.dateOfBirth && `born ${dayLabel(sheet.dateOfBirth)}`]
    .filter(Boolean).join(" · ");
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    if (page > 1) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text((doc.splitTextToSize(printable(who), width) as string[])[0], margin, 40);
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    const pageLabel = `Page ${page} of ${pages}`;
    const made = printable(`Confidential health information · Prepared by ${preparedBy} · ${central(generatedAt, true)} Central`);
    doc.text((doc.splitTextToSize(made, width - 70) as string[])[0], margin, 756);
    doc.text(pageLabel, margin + width, 756, { align: "right" });
    doc.setTextColor(...INK);
  }
  stampRecordMark(doc);
  return doc;
}
