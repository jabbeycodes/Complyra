/**
 * Branded in-home training checklist PDF.
 *
 * Keeps the paper form's structure: header facts, the hour rule and
 * instructions, the five site sections as item / initials rows, then the
 * Individualized Trainings section on its OWN page as a grid with one column
 * per Individual. More Individuals than fit across a page continue on the next
 * page (the item column repeats), so columns never get squeezed unreadable.
 *
 * Built from a TrainingSheetSnapshot: the frozen copy for an approved sheet,
 * or a live snapshot for a sheet still in progress (marked as a draft).
 */
import { centralTodayIso } from "../data/menuRecords";
import type { jsPDF } from "jspdf";
import type { TrainingSheetSnapshot, TrainingSheetRecordLine } from "../data/types";
import { IN_HOME_SECTIONS, INSTRUCTION_TEXT, formatHours } from "../features/training/inHomeTemplate";
import { stampRecordMark, startBrandedDoc, type ReportBrand } from "./brandHeader";

const PAGE_BOTTOM = 730;
const TOP = 64;
const RIGHT = 564;
/** Individual columns per page on the individualized grid. */
export const INDIVIDUALS_PER_PAGE = 4;

function stamp(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" })} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

/** Agency (Central) calendar day of an ISO timestamp. */
function centralDay(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso.slice(0, 10) : centralTodayIso(parsed);
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${Number(m)}/${Number(d)}/${y}` : iso;
}

/** What goes in a line's initials cell. Never blank: pending lines say so. */
export function lineCellText(line: TrainingSheetRecordLine | undefined): string {
  if (!line) return "—";
  if (line.na) return "N/A";
  if (!line.initials) return "Pending";
  const when = line.acknowledgedAt ? stamp(line.acknowledgedAt) : shortDate(line.signedOn);
  return `${line.initials} ${when}`.trim();
}

/** Split Individuals into page-sized column groups. */
export function individualColumnPages<T>(items: readonly T[], perPage = INDIVIDUALS_PER_PAGE): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage));
  return pages;
}

export function buildInHomeTrainingPdf(input: {
  snapshot: TrainingSheetSnapshot;
  brand: ReportBrand;
  /** "Approved record v2", "Draft — not yet approved", … */
  statusLine: string;
  documentId: string;
}) {
  const s = input.snapshot;
  const { doc, margin, y: startY } = startBrandedDoc("Staff In-Home Training Checklist", input.brand, 48);
  let y = startY;

  const fact = (label: string, value: string, x: number, yy: number) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(`${label}:`, x, yy);
    doc.setFont("helvetica", "normal");
    doc.text(value || "—", x + 92, yy, { maxWidth: 160 });
  };
  fact("Employee", s.staffName, margin, y);
  fact("Program site", s.siteName, 312, y);
  y += 15;
  fact("First trained", shortDate(s.firstTrainingDate), margin, y);
  fact("Last trained", shortDate(s.lastTrainingDate), 312, y);
  y += 15;
  fact("Hours", `${formatHours(s.hoursTotal)} total · ${formatHours(s.hoursWithHm)} with HM`, margin, y);
  fact("Template", `Version ${s.templateVersion}`, 312, y);
  y += 15;
  {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("Individuals:", margin, y);
    doc.setFont("helvetica", "normal");
    const names = doc.splitTextToSize(s.individuals.map((row) => row.fullName).join(", ") || "None", RIGHT - margin - 92) as string[];
    doc.text(names, margin + 92, y);
    y += 12 * names.length + 3;
  }
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.setTextColor(95, 81, 69);
  doc.text(input.statusLine, margin, y);
  y += 16;
  doc.setTextColor(36, 30, 24);
  doc.setFont("helvetica", "normal");
  // D55: new records carry no hours rule (""); frozen older records print theirs.
  for (const text of [s.hourRuleText, INSTRUCTION_TEXT].filter(Boolean)) {
    const wrapped = doc.splitTextToSize(text, RIGHT - margin);
    doc.text(wrapped, margin, y);
    y += wrapped.length * 12;
  }
  y += 6;

  const ensure = (needed: number): void => {
    if (y + needed > PAGE_BOTTOM) {
      doc.addPage();
      y = TOP;
    }
  };

  // Site sections 1–5: item | initials, date & time.
  const itemWidth = 340;
  const cellX = margin + itemWidth + 12;
  for (const { section, label } of IN_HOME_SECTIONS.filter((row) => row.section !== 6)) {
    const lines = s.lines.filter((line) => line.section === section);
    if (lines.length === 0) continue;
    ensure(48);
    drawSectionBar(doc, `${section}. ${label}`, margin, y);
    y += 22;
    doc.setFontSize(9);
    for (const line of lines) {
      const title = doc.splitTextToSize(line.title, itemWidth) as string[];
      const reason = line.na && line.naReason ? (doc.splitTextToSize(`N/A: ${line.naReason}`, RIGHT - cellX) as string[]) : [];
      const height = Math.max(title.length, 1 + reason.length) * 11 + 6;
      ensure(height);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(36, 30, 24);
      doc.text(title, margin, y);
      doc.setFont("helvetica", "bold");
      doc.text(lineCellText(line), cellX, y);
      if (reason.length) {
        doc.setFont("helvetica", "italic");
        doc.setTextColor(95, 81, 69);
        doc.text(reason, cellX, y + 11);
      }
      doc.setDrawColor(206, 196, 182);
      doc.line(margin, y + height - 8, RIGHT, y + height - 8);
      y += height;
    }
    y += 6;
  }

  // Chart checklists (training_checklists) at this site, as the chart
  // shows them: each item's check-off date, then both signatures.
  for (const chart of s.chartChecklists ?? []) {
    ensure(48);
    drawSectionBar(doc, `Chart checklist — ${chart.individualName}`, margin, y);
    y += 22;
    doc.setFontSize(9);
    for (const line of chart.lines) {
      const title = doc.splitTextToSize(line.title, itemWidth) as string[];
      const height = title.length * 11 + 6;
      ensure(height);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(36, 30, 24);
      doc.text(title, margin, y);
      doc.setFont("helvetica", "bold");
      doc.text(line.initialedAt ? `Checked ${shortDate(centralDay(line.initialedAt))}` : "Not checked", cellX, y);
      doc.setDrawColor(206, 196, 182);
      doc.line(margin, y + height - 8, RIGHT, y + height - 8);
      y += height;
    }
    ensure(16);
    doc.setFont("helvetica", "italic");
    doc.setTextColor(95, 81, 69);
    doc.text(
      `Staff: ${chart.staffSignedAt ? `${chart.staffSignatureName ?? "Signed"} · ${shortDate(centralDay(chart.staffSignedAt))}` : "not signed"}` +
        ` · House Manager: ${chart.hmSignedAt ? `${chart.hmSignatureName ?? "Signed"} · ${shortDate(centralDay(chart.hmSignedAt))}` : "not countersigned"}`,
      margin,
      y,
      { maxWidth: RIGHT - margin },
    );
    doc.setTextColor(36, 30, 24);
    y += 18;
  }

  // Section 6 on its own page(s): one column per Individual.
  const individualLines = s.lines.filter((line) => line.section === 6);
  if (individualLines.length > 0) {
    const topics: { topicId: string; title: string }[] = [];
    for (const line of individualLines) {
      if (!topics.some((row) => row.topicId === line.topicId)) {
        topics.push({ topicId: line.topicId, title: genericTitle(line) });
      }
    }
    const people = s.individuals.length
      ? s.individuals
      : [...new Map(individualLines.map((l) => [l.individualId ?? "", { id: l.individualId ?? "", fullName: l.individualName ?? "Individual" }])).values()];
    const groups = individualColumnPages(people);
    groups.forEach((group, pageIndex) => {
      doc.addPage();
      y = TOP;
      const label = IN_HOME_SECTIONS.find((row) => row.section === 6)?.label ?? "Individualized Trainings";
      drawSectionBar(
        doc,
        groups.length > 1 ? `6. ${label} (${pageIndex + 1} of ${groups.length})` : `6. ${label}`,
        margin,
        y,
      );
      y += 22;
      const itemCol = 200;
      const colWidth = (RIGHT - margin - itemCol) / group.length;
      const drawHead = () => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(36, 30, 24);
        doc.text("Training item", margin, y);
        group.forEach((person, i) => {
          doc.text(doc.splitTextToSize(person.fullName, colWidth - 6), margin + itemCol + i * colWidth, y);
        });
        y += 16;
        doc.setDrawColor(47, 70, 48);
        doc.line(margin, y - 8, RIGHT, y - 8);
      };
      drawHead();
      for (const topic of topics) {
        doc.setFontSize(8.5);
        const title = doc.splitTextToSize(topic.title, itemCol - 8) as string[];
        const cells = group.map((person) =>
          individualLines.find((line) => line.topicId === topic.topicId && line.individualId === person.id),
        );
        const cellLines = cells.map((line) => doc.splitTextToSize(lineCellText(line), colWidth - 6) as string[]);
        const height = Math.max(title.length, ...cellLines.map((c) => c.length)) * 10 + 8;
        if (y + height > PAGE_BOTTOM) {
          doc.addPage();
          y = TOP;
          drawHead();
        }
        doc.setFont("helvetica", "normal");
        doc.text(title, margin, y);
        doc.setFont("helvetica", "bold");
        cellLines.forEach((text, i) => doc.text(text, margin + itemCol + i * colWidth, y));
        doc.setDrawColor(206, 196, 182);
        doc.line(margin, y + height - 9, RIGHT, y + height - 9);
        y += height;
      }
      const naNotes = individualLines.filter((line) => line.na && group.some((p) => p.id === line.individualId));
      if (naNotes.length) {
        y += 4;
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(95, 81, 69);
        for (const line of naNotes) {
          const text = doc.splitTextToSize(`N/A — ${line.individualName}: ${genericTitle(line)} — ${line.naReason ?? ""}`, RIGHT - margin);
          if (y + text.length * 10 > PAGE_BOTTOM) {
            doc.addPage();
            y = TOP;
          }
          doc.text(text, margin, y);
          y += text.length * 10;
        }
        doc.setTextColor(36, 30, 24);
      }
    });
  }

  // Sessions, acknowledgment and signatures.
  ensure(60);
  y += 10;
  drawSectionBar(doc, "Training sessions", margin, y);
  y += 22;
  doc.setFontSize(9);
  if (s.sessions.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.text("No separate training sessions logged.", margin, y);
    y += 14;
  }
  for (const row of s.sessions) {
    ensure(14);
    doc.setFont("helvetica", "normal");
    doc.text(
      `${shortDate(row.sessionDate)} · ${formatHours(row.hours)}h (${formatHours(row.hoursWithHm)}h with HM) · ${row.sessionType} · ${row.trainerName}`,
      margin,
      y,
      { maxWidth: RIGHT - margin },
    );
    y += 13;
  }
  y += 8;
  const ack = doc.splitTextToSize(s.acknowledgmentText, RIGHT - margin) as string[];
  ensure(ack.length * 12 + 70);
  doc.setFont("helvetica", "bold");
  doc.text("Acknowledgment", margin, y);
  y += 13;
  doc.setFont("helvetica", "normal");
  doc.text(ack, margin, y);
  y += ack.length * 12 + 12;
  doc.setFont("helvetica", "bold");
  doc.text(
    `Employee signature: ${s.staffSignedAt ? `${s.staffSignatureName ?? s.staffName} — ${stamp(s.staffSignedAt)}` : "Pending"}`,
    margin,
    y,
  );
  y += 16;
  doc.text(
    `House Manager signature: ${s.hmSignedAt ? `${s.hmSignatureName ?? "Signed"} — ${stamp(s.hmSignedAt)}` : "Pending"}`,
    margin,
    y,
  );
  stampRecordMark(doc, { documentId: input.documentId, generatedAt: s.hmSignedAt ?? s.staffSignedAt, margin });
  return doc;
}

function drawSectionBar(doc: jsPDF, text: string, margin: number, y: number) {
  doc.setFillColor(232, 224, 212);
  doc.rect(margin, y - 11, RIGHT - margin, 16, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(36, 30, 24);
  doc.text(text, margin + 4, y);
}

/** The item wording without the Individual's name (one row serves every column). */
function genericTitle(line: TrainingSheetRecordLine): string {
  return line.individualName ? line.title.replaceAll(line.individualName, "the Individual") : line.title;
}

export function inHomeTrainingFileName(staffName: string, siteName: string): string {
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `in-home-training-${slug(staffName)}-${slug(siteName)}.pdf`;
}
