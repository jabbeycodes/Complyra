/**
 * Issue #96 — Monthly shift notes report PDF: the one printed form of the
 * report (Print and Download both use it).
 *
 * Complyrer's own layout: agency header, who and which month, the ISP
 * plan(s) and objectives, score totals by month and week, the day grid,
 * the staff behind the initials, and the manager's summary with its
 * signature. Landscape letter so 31 days fit. White page, plain figures,
 * nothing that depends on color.
 *
 * Wording: "Individual/Individuals" only — never client/patient, never T-Log.
 */
import { jsPDF } from "jspdf";
import { otherCell, yesShare, type ObjectiveScoreSummary } from "../features/isp/monthlyReport";
import { drawBrandHeader, stampRecordMark, TITLE_GAP, type ReportBrand } from "./brandHeader";
import { printedStamp } from "./printText";

const TITLE = "Shift Notes Monthly Report";
const MARGIN = 40;
/** Where the text starts on later pages, clear of the line that says what they belong to. */
const TOP = 48;

function slug(value: string) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/(^-|-$)/g, "");
}

export function shiftNoteMonthlyReportFileName(personName: string, monthKey: string) {
  return `complyrer-shift-notes-monthly-report-${slug(personName)}-${monthKey}.pdf`;
}

export function buildShiftNoteMonthlyReportPdf(input: {
  brand: ReportBrand;
  individualName: string;
  individualIdLabel: string;
  siteName: string;
  monthLabel: string;
  monthKey: string;
  generatedBy: string;
  generatedAt: string;
  plans: { name: string; schedule: string; scales: string }[];
  objectives: { title: string; instructions: string }[];
  /** Said when some of the month's notes are on a plan the reader cannot open. */
  missing?: string;
  scoreSummary: ObjectiveScoreSummary[];
  /** objective index -> day (1-based) -> cell entries like "Y · JM". */
  grid: string[][][];
  signatures: { name: string; initials: string; title: string }[];
  summary: { narrative: string; signedByName: string; signedByTitle: string; signedAt: string } | null;
}) {
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: "landscape" });
  const usable = doc.internal.pageSize.getWidth() - MARGIN * 2;
  const bottom = doc.internal.pageSize.getHeight() - 44;
  let y = drawBrandHeader(doc, input.brand, MARGIN, 52) + TITLE_GAP;

  const ink = (style: "normal" | "bold" | "italic", size: number) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(36, 30, 24);
  };
  /** True when it started a new page. */
  const room = (height: number) => {
    if (y + height <= bottom) return false;
    doc.addPage();
    y = TOP;
    return true;
  };
  const paragraph = (text: string, size = 9, style: "normal" | "bold" | "italic" = "normal") => {
    ink(style, size);
    for (const line of doc.splitTextToSize(text, usable) as string[]) {
      if (room(size + 3)) ink(style, size);
      doc.text(line, MARGIN, y);
      y += size + 3;
    }
  };
  /** `keep`: height that must fit under the heading, so it is never left alone at the foot of a page. */
  const heading = (text: string, keep = 40) => {
    room(18 + keep);
    ink("bold", 12);
    doc.text(text, MARGIN, y);
    y += 16;
  };
  const field = (label: string, value: string) => {
    ink("normal", 9);
    const lines = doc.splitTextToSize(value || "—", usable - 118) as string[];
    room(lines.length * 12);
    ink("bold", 9);
    doc.text(`${label}:`, MARGIN, y);
    ink("normal", 9);
    doc.text(lines, MARGIN + 118, y);
    y += lines.length * 12 + 2;
  };
  /** A ruled table. Cells wrap, rows grow to fit, and the heading row repeats on each page. */
  const table = (headers: string[], widths: number[], rows: (string | string[])[][], size = 9, center = false) => {
    const pad = size < 9 ? 2 : 4;
    const step = size + 2;
    const wrap = (cell: string | string[], width: number) =>
      [cell].flat().flatMap((text) => doc.splitTextToSize(text, width - pad * 2) as string[]);
    const edges = widths.map((_, index) => MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
    const total = widths.reduce((sum, width) => sum + width, 0);
    const draw = (cells: string[][], style: "normal" | "bold", top: number) => {
      ink(style, size);
      cells.forEach((lines, index) => {
        const centered = center && index > 0;
        if (lines.length) {
          doc.text(lines, centered ? edges[index] + widths[index] / 2 : edges[index] + pad, top + step, centered ? { align: "center" } : undefined);
        }
      });
    };
    const head = () => {
      ink("bold", size);
      const cells = headers.map((header, index) => wrap(header, widths[index]));
      const height = Math.max(...cells.map((lines) => lines.length)) * step + 6;
      doc.setDrawColor(36, 30, 24);
      doc.setLineWidth(1);
      doc.line(MARGIN, y + height, MARGIN + total, y + height);
      draw(cells, "bold", y);
      y += height;
    };
    head();
    for (const row of rows) {
      ink("normal", size);
      const cells = row.map((cell, index) => wrap(cell, widths[index]));
      const height = Math.max(1, ...cells.map((lines) => lines.length)) * step + 6;
      if (room(height)) head();
      draw(cells, "normal", y);
      doc.setDrawColor(150, 142, 130);
      doc.setLineWidth(0.5);
      doc.line(MARGIN, y + height, MARGIN + total, y + height);
      if (center) for (const edge of edges.slice(1)) doc.line(edge, y, edge, y + height);
      y += height;
    }
    y += 26;
  };

  ink("bold", 16);
  doc.text(TITLE, MARGIN, y);
  y += 20;
  field("Individual", input.individualName);
  field("Individual ID", input.individualIdLabel);
  field("Site", input.siteName);
  field("Month", input.monthLabel);
  field("Prepared", `${printedStamp(input.generatedAt)} by ${input.generatedBy}`);
  y += 8;

  heading(input.plans.length > 1 ? "ISP programs" : "ISP program");
  for (const plan of input.plans) {
    field("Program", plan.name);
    field("Schedule", plan.schedule);
    field("Scoring", plan.scales);
    y += 4;
  }
  if (input.missing) paragraph(input.missing, 9, "bold");
  y += 6;

  heading("Objectives");
  input.objectives.forEach((objective, index) => {
    paragraph(`${index + 1}. ${objective.title}${objective.instructions ? ` — ${objective.instructions}` : ""}`);
    y += 3;
  });
  y += 8;

  heading("Monthly score summary", 70);
  paragraph(
    "The whole month first, then week by week. Refused and other scores are counted separately, never folded into Yes or No. Days with no score are shown, never dropped.",
    8,
    "italic",
  );
  table(
    ["Objective", "Yes", "No", "Refused", "Other", "Days scored", "Days unscored", "Yes %"],
    [230, 44, 44, 54, 158, 62, 70, 50],
    input.scoreSummary.map((row) => [
      `${row.taskNumber}. ${row.taskTitle}`,
      String(row.yes),
      String(row.no),
      String(row.refused),
      otherCell(row),
      String(row.daysScored),
      String(row.daysUnscored),
      yesShare(row),
    ]),
  );
  for (const row of input.scoreSummary) {
    room(120);
    paragraph(`${row.taskNumber}. ${row.taskTitle} — weekly breakdown`, 10, "bold");
    table(
      ["Week", "Days", "Yes", "No", "Refused", "Other"],
      [90, 90, 70, 70, 80, usable - 400],
      row.weeks
        .filter((week) => week.dayRange)
        .map((week) => [`Week ${week.week}`, week.dayRange, String(week.yes), String(week.no), String(week.refused), otherCell(week)]),
    );
  }

  const dayCount = input.grid[0]?.length ?? 0;
  if (dayCount > 0) {
    heading("Daily scores", 90);
    paragraph("Each cell shows the score and the staff initials for that day. Several notes stack in the cell.", 8, "italic");
    paragraph("STAFF PROVIDING SERVICE/ACTION MUST INITIAL THE DATE THE SERVICE/ACTION WAS PROVIDED.", 8, "bold");
    const label = 150;
    table(
      ["Objective", ...Array.from({ length: dayCount }, (_, index) => String(index + 1))],
      [label, ...Array.from({ length: dayCount }, () => (usable - label) / dayCount)],
      input.objectives.map((objective, index) => [`${index + 1}. ${objective.title}`, ...(input.grid[index] ?? [])]),
      7,
      true,
    );
  }

  heading("Staff signature log");
  if (input.signatures.length === 0) {
    paragraph("No notes recorded this month.");
    y += 10;
  } else {
    table(
      ["Print name", "Initials", "Title"],
      [300, 120, usable - 420],
      input.signatures.map((row) => [row.name, row.initials, row.title || "—"]),
    );
  }

  heading("Data collection monthly summary note", 60);
  const narrative = input.summary?.narrative.trim();
  for (const line of (narrative || "No summary written yet.").split("\n")) paragraph(line || " ", 10);
  y += 8;
  if (input.summary?.signedAt) {
    room(44);
    field("Signed by", input.summary.signedByName);
    field("Title", input.summary.signedByTitle);
    field("Signed", printedStamp(input.summary.signedAt));
  } else if (narrative) {
    paragraph("Draft. Not signed.", 10, "bold");
  }

  stampRecordMark(doc, {
    documentId: `shift-notes-monthly-${input.monthKey}`,
    generatedAt: input.generatedAt,
    margin: MARGIN,
    running: `${TITLE} · ${input.individualName} · ${input.monthLabel} · ${input.brand.agencyName}`,
  });
  return doc;
}
