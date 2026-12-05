import type { AgencyIdentity } from "../data/agencyIdentity";
/**
 * physicianOrderPdf.ts — the annual physician order letter (Intake Phase 3).
 *
 * Layout follows the paper letters agencies already send: agency letterhead,
 * date, physician address block, a Re: line naming the Individual, a short
 * request paragraph, the orders grouped by kind (supplies, equipment, diet,
 * clinical, other) with optional Approved / Not approved boxes for the
 * physician, a closing line, the physician's signature / date / printed name
 * / NPI lines, then the sender's signature block.
 *
 * Everything printed comes from the editable letter (PhysicianOrderRequest);
 * nothing here reads the database.
 */
import type { jsPDF } from "jspdf";
import { stampRecordMark, startBrandedDoc } from "./brandHeader";
import {
  contentWidth,
  drawCheckbox,
  drawSectionHeader,
  drawSignatureRow,
  EVERGREEN,
  INK,
  MUTED,
  reserve,
} from "./layout";
import { PHYSICIAN_ORDER_CATEGORY_LABELS } from "../data/documents";
import {
  fillLetterText,
  groupLetterItems,
  letterItemLine,
  physicianSalutation,
  type LetterItem,
  type LetterPhysician,
  type LetterText,
} from "../data/physicianOrderLetter";

export interface PhysicianOrderPdfInput {
  agencyName: string;
  logoDataUrl?: string | null;
  agencyIdentity?: AgencyIdentity;
  individualName: string;
  dateOfBirth?: string | null;
  dmhId?: string | null;
  /** Letter date, ISO YYYY-MM-DD. */
  letterDate: string;
  physician: LetterPhysician;
  letter: LetterText;
  items: LetterItem[];
  /** Stamped in the footer so a returned copy can be matched to its letter. */
  requestId?: string | null;
  generatedAt?: string | null;
}

const BODY_SIZE = 11;
const LINE = 14;

function formatLetterDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function paragraph(doc: jsPDF, text: string, x: number, y: number, width: number, opts: { bold?: boolean } = {}) {
  doc.setFont("helvetica", opts.bold ? "bold" : "normal");
  doc.setFontSize(BODY_SIZE);
  doc.setTextColor(...INK);
  const lines = doc.splitTextToSize(text, width) as string[];
  for (const line of lines) {
    y = reserve(doc, y, LINE);
    doc.text(line, x, y);
    y += LINE;
  }
  return y;
}

export function physicianOrderFileName(individualName: string, letterDate: string): string {
  const safe = individualName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "individual";
  return `physician-orders-${safe}-${letterDate}.pdf`;
}

export function buildPhysicianOrderPdf(input: PhysicianOrderPdfInput) {
  const { doc, margin, y: startY } = startBrandedDoc("Annual Physician Orders", {
    agencyName: input.agencyName,
    agencyIdentity: input.agencyIdentity, logoDataUrl: input.logoDataUrl,
  });
  const width = contentWidth(margin);
  const names = {
    individual: input.individualName,
    physician: physicianSalutation(input.physician.name),
  };
  let y = startY + 4;

  // Date
  y = paragraph(doc, formatLetterDate(input.letterDate), margin, y, width);
  y += 6;

  // Physician address block
  const addressLines = [
    input.physician.name.trim() ? physicianSalutation(input.physician.name) : "",
    input.physician.practice,
    ...input.physician.address.split(/\r?\n/),
    [input.physician.phone && `Phone: ${input.physician.phone}`, input.physician.fax && `Fax: ${input.physician.fax}`]
      .filter(Boolean)
      .join("   "),
  ]
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of addressLines) y = paragraph(doc, line, margin, y, width);
  if (addressLines.length) y += 6;

  // Re: line
  const re = [
    `Re: ${input.individualName}`,
    input.dateOfBirth ? `DOB ${input.dateOfBirth}` : "",
    input.dmhId ? `DMH ID ${input.dmhId}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  y = paragraph(doc, re, margin, y, width, { bold: true });
  y += 6;

  y = paragraph(doc, `Dear ${names.physician},`, margin, y, width);
  y += 4;
  y = paragraph(doc, fillLetterText(input.letter.intro, names), margin, y, width);
  y += 6;

  // Orders, grouped
  const boxes = input.letter.approvalBoxes;
  const boxColumn = boxes ? 118 : 0;
  const textX = margin + 14;
  const textWidth = width - 14 - boxColumn;
  const groups = groupLetterItems(input.items);
  if (boxes && groups.length) {
    y = reserve(doc, y, 14 + 18);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    const right = margin + width;
    doc.text("Approved", right - 112, y);
    doc.text("Not approved", right - 58, y);
    y += 8;
  }
  for (const group of groups) {
    // Keep the category header with its first order.
    y = drawSectionHeader(doc, y, PHYSICIAN_ORDER_CATEGORY_LABELS[group.category], {
      margin,
      fontSize: 11,
      gapAfter: 4,
      keepWith: 2 * LINE,
    });
    for (const item of group.items) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(BODY_SIZE);
      const lines = doc.splitTextToSize(letterItemLine(item), textWidth) as string[];
      y = reserve(doc, y, lines.length * LINE + 1);
      doc.setTextColor(...EVERGREEN);
      doc.text("•", margin + 2, y);
      doc.setTextColor(...INK);
      doc.text(lines, textX, y);
      if (boxes) {
        const right = margin + width;
        drawCheckbox(doc, right - 104, y + 1, { size: 10 });
        drawCheckbox(doc, right - 44, y + 1, { size: 10 });
      }
      y += lines.length * LINE + 1;
    }
    y += 4;
  }

  y += 6;
  y = paragraph(doc, fillLetterText(input.letter.closing, names), margin, y, width);

  // Physician completes these.
  y = reserve(doc, y, 2 * 40);
  const sigWidth = Math.round(width * 0.62);
  y = drawSignatureRow(doc, y, [
    { label: "Physician signature", width: sigWidth },
    { label: "Date", width: width - sigWidth - 16 },
  ], { margin });
  y = drawSignatureRow(doc, y, [
    { label: "Printed name", width: sigWidth },
    { label: "NPI", width: width - sigWidth - 16 },
  ], { margin });
  y += 22;

  // Sender block
  const senderLines = [
    input.letter.senderName,
    input.letter.senderTitle,
    ...input.letter.senderContact.split(/\r?\n/),
  ]
    .map((line) => line.trim())
    .filter(Boolean);
  y = reserve(doc, y, LINE * (senderLines.length + 1));
  y = paragraph(doc, "Regards,", margin, y, width);
  senderLines.forEach((line, index) => {
    y = paragraph(doc, line, margin, y, width, { bold: index < 2 });
  });

  stampRecordMark(doc, {
    margin,
    documentId: input.requestId ? `Letter ${input.requestId.slice(0, 8)}` : undefined,
    generatedAt: input.generatedAt ?? null,
  });
  return doc;
}
