import { AcroFormRadioButton, AcroFormTextField, type jsPDF } from "jspdf";
import type { AgencyIdentity } from "../data/agencyIdentity";
import {
  formatGeneratedBy,
  formatHealthDateTime,
  medicaidStatusLabel,
  type Appointment,
} from "../data/appointments";
import type { Medication } from "../data/chart";
import type { ConsultationForm, ConsultationFormFields } from "../data/consultationForms";
import { formatAllergiesLabel, type IndividualProfile } from "../data/planStack";
import { stampRecordMark, startBrandedDoc } from "./brandHeader";
import { plainDates } from "./printText";
import { RULE } from "./layout";

const NOT_ON_FILE = "Not on file";

// Content must never fall into the footer band. `stampRecordMark` writes the
// record stamp at y=768 (see brandHeader). PAGE_BOTTOM is the last y a content
// block may occupy; keep-with-next helpers guarantee blocks land above it.
export const CONSULTATION_PAGE_BOTTOM = 740;
export const CONSULTATION_FOOTER_Y = 768;
const PAGE_BOTTOM = CONSULTATION_PAGE_BOTTOM;
const PAGE_TOP = 54;
const CONTENT_WIDTH = 504;
const COLUMN_GUTTER = 16;

function present(value: string | null | undefined) {
  const trimmed = (value ?? "").trim();
  return plainDates(trimmed) || NOT_ON_FILE;
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/(^-|-$)/g, "");
}

export function consultationPacketFileName(individualName: string, startsOn: string) {
  return `complyrer-consultation-${slug(individualName) || "individual"}-${startsOn}.pdf`;
}

export function filledConsultationFileName(individualName: string, startsOn: string) {
  return `complyrer-consultation-filled-${slug(individualName) || "individual"}-${startsOn}.pdf`;
}

/**
 * True when a block of `blockHeight` fits above the footer band starting at `y`.
 * Exposed for tests so the keep-with-next contract stays honest.
 */
export function consultationBlockFits(y: number, blockHeight: number) {
  return y + blockHeight <= CONSULTATION_PAGE_BOTTOM;
}

/**
 * Keep-with-next primitive: return the y to draw a block of `blockHeight`. When
 * it will not fit above the footer band, report a page break so the caller can
 * add a page and start at the top margin — never splitting a header from its
 * body and never bleeding into the footer stamp.
 */
export function consultationPlaceBlock(
  y: number,
  blockHeight: number,
): { y: number; addedPage: boolean } {
  if (consultationBlockFits(y, blockHeight)) return { y, addedPage: false };
  return { y: PAGE_TOP, addedPage: true };
}

export function buildConsultationPacketPdf(input: {
  agencyName: string;
  individualName: string;
  dateOfBirth: string;
  siteName: string;
  programName: string;
  profile: IndividualProfile;
  appointment: Appointment;
  medications: Pick<Medication, "name" | "strength">[];
  generatedByName: string;
  generatedAt: string;
  logoDataUrl?: string | null;
  agencyIdentity?: AgencyIdentity;
  /**
   * A form filled in the app. When present the write-in sections print the
   * recorded answers and the provider's signature instead of blank lines.
   */
  visit?: (ConsultationFormFields &
    Partial<Pick<ConsultationForm, "status" | "signedByName" | "signedAt" | "filledByName">>) | null;
}) {
  const { doc, margin, y: startY } = startBrandedDoc("Consultation", {
    agencyName: input.agencyName,
    agencyIdentity: input.agencyIdentity, logoDataUrl: input.logoDataUrl,
  }, 54);
  let y = startY;

  // Reserve `blockHeight` for a block that must stay together; add a page when
  // it would collide with the footer band. Returns the y to start drawing at.
  const keepTogether = (blockHeight: number) => {
    const placed = consultationPlaceBlock(y, blockHeight);
    if (placed.addedPage) doc.addPage();
    y = placed.y;
    return y;
  };

  const drawField = (x: number, top: number, label: string, lines: string[]) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(95, 81, 69);
    doc.text(label, x, top);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(36, 30, 24);
    doc.text(lines, x, top + 12);
  };

  // One or two short fields laid out in columns. Long values keep the full
  // width by omitting the right field. 16px within a field group.
  const writeRow = (
    left: { label: string; value: string },
    right?: { label: string; value: string },
  ) => {
    const columnWidth = right ? (CONTENT_WIDTH - COLUMN_GUTTER) / 2 : CONTENT_WIDTH;
    const leftLines = doc.splitTextToSize(left.value, columnWidth);
    const rightLines = right ? doc.splitTextToSize(right.value, columnWidth) : [];
    const rowCount = Math.max(leftLines.length, rightLines.length);
    const height = 12 + rowCount * 14 + 8;
    y = keepTogether(height);
    drawField(margin, y, left.label, leftLines);
    if (right) {
      drawField(margin + columnWidth + COLUMN_GUTTER, y, right.label, rightLines);
    }
    y += height;
  };

  const medicalDetail = [input.profile.specializedMedical, input.profile.diagnosis]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" · ");
  const consultantValue = input.appointment.specialty.trim()
    ? `${input.appointment.consultant} · ${input.appointment.specialty.trim()}`
    : present(input.appointment.consultant);
  const programSite =
    [input.programName, input.siteName].filter((part) => part.trim()).join(" · ") ||
    NOT_ON_FILE;

  // Identity meta first (order follows #81: legal name -> DOB -> DMH ->
  // Medicaid# -> Medicare#; consultation packets never carry a full SSN).
  // Short fields sit side-by-side; long free text keeps the full width.
  writeRow({ label: "Agency", value: input.agencyName });
  writeRow({ label: "Individual", value: input.individualName });
  writeRow(
    { label: "Birth date", value: present(input.dateOfBirth) },
    {
      label: "DMH ID",
      value: input.profile.dmhId.trim() ? input.profile.dmhId.trim() : NOT_ON_FILE,
    },
  );
  writeRow(
    {
      label: "Medicaid status",
      value: medicaidStatusLabel(input.profile.medicaidStatus) || NOT_ON_FILE,
    },
    { label: "Medicaid member number", value: NOT_ON_FILE },
  );
  writeRow(
    { label: "Medicare member number", value: NOT_ON_FILE },
    { label: "Program / site", value: programSite },
  );
  writeRow(
    {
      label: "Appointment date",
      value: formatPacketDate(input.appointment.startsOn),
    },
    {
      label: "Appointment time",
      value: `${formatPacketTime(input.appointment.startTime)}–${formatPacketTime(input.appointment.endTime)} · ${present(input.appointment.timezone)}`,
    },
  );
  writeRow({ label: "Consultant", value: consultantValue });
  writeRow({ label: "Reason for appointment", value: present(input.appointment.reason) });
  writeRow({
    label: "Address of visit",
    value: present(input.appointment.visitAddress || input.profile.address),
  });
  writeRow({ label: "Other medical information", value: present(medicalDetail) });
  writeRow({ label: "Dietary guidelines", value: present(input.profile.specializedDiet) });
  writeRow({
    label: "Allergies",
    value: present(formatAllergiesLabel(input.profile.allergies)),
  });

  y += 8;
  y = ensureSpace(doc, y, 36);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(47, 70, 48);
  doc.text("Current medications", margin, y);
  y += 16;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8);
  doc.setTextColor(95, 81, 69);
  const note = doc.splitTextToSize(
    "Name and strength come from this chart. Indication, instructions, give amount, frequency, dates, and prescriber are not stored yet — those cells are left blank on purpose.",
    CONTENT_WIDTH,
  );
  doc.text(note, margin, y);
  y += note.length * 11 + 10;

  const columns = [
    { label: "Name", width: 118 },
    { label: "Strength", width: 72 },
    { label: "Indication", width: 78 },
    { label: "Instructions", width: 86 },
    { label: "Amount", width: 70 },
    { label: "Frequency", width: 80 },
  ];

  y = drawMedHeader(doc, margin, y, columns);
  if (input.medications.length === 0) {
    y = ensureSpace(doc, y, 22);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(10);
    doc.setTextColor(95, 81, 69);
    doc.text("No medications on this chart.", margin + 4, y + 12);
    y += 22;
  } else {
    for (const med of input.medications) {
      y = drawMedRow(doc, margin, y, columns, [
        present(med.name),
        present(med.strength),
        NOT_ON_FILE,
        NOT_ON_FILE,
        NOT_ON_FILE,
        NOT_ON_FILE,
      ]);
    }
  }

  // Writable clinical sections — the consultant completes these on paper or on
  // screen after the visit. 24px between major sections. A form filled in
  // the app prints its answers in the same sections.
  y += 24;
  const visit = input.visit ?? null;
  if (visit) {
    y = drawFilledVisit(doc, margin, y, visit);
  } else {
    y = drawWriteInSection(doc, margin, keepTogether, "Findings / Recommendations", 5, "findings");

    y += 20;
    y = drawWriteInSection(doc, margin, keepTogether, "Comments / Notes", 4, "comments");

    y += 20;
    y = drawFollowUpSection(doc, margin, keepTogether);

    y += 20;
    y = drawSignatureSection(doc, margin, keepTogether);
    declareFormFont(doc);
  }

  y += 16;
  y = ensureSpace(doc, y, 28);
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.setTextColor(95, 81, 69);
  doc.text(formatGeneratedBy(input.generatedByName, input.generatedAt), margin, y);

  stampRecordMark(doc, { margin, footerY: CONSULTATION_FOOTER_Y });
  return doc;
}

type KeepTogether = (blockHeight: number) => number;

const WRITE_IN_LINE_GAP = 22;

function sectionHeader(doc: import("jspdf").jsPDF, margin: number, y: number, label: string) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(47, 70, 48);
  doc.text(label, margin, y);
  return y + 18;
}

function drawRuledLines(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  lineCount: number,
  { indent = 0, width = CONTENT_WIDTH }: { indent?: number; width?: number } = {},
) {
  doc.setDrawColor(206, 196, 182);
  doc.setLineWidth(0.5);
  let lineY = y;
  for (let i = 0; i < lineCount; i++) {
    lineY += WRITE_IN_LINE_GAP;
    doc.line(margin + indent, lineY, margin + indent + width, lineY);
  }
  return lineY + 6;
}

/**
 * Bold section header over ruled write-in lines. The whole block is kept
 * together so a header never orphans from its first line across a page break.
 */
function drawWriteInSection(
  doc: import("jspdf").jsPDF,
  margin: number,
  keepTogether: KeepTogether,
  label: string,
  lineCount: number,
  field: string,
) {
  const blockHeight = 18 + lineCount * WRITE_IN_LINE_GAP + 6;
  let y = keepTogether(blockHeight);
  y = sectionHeader(doc, margin, y, label);
  addTextField(doc, field, label, [margin, y + 2, CONTENT_WIDTH, lineCount * WRITE_IN_LINE_GAP - 2], true);
  y = drawRuledLines(doc, margin, y, lineCount);
  return y;
}

/**
 * "Follow-Up Required?" with Yes / No checkboxes and, indented beneath, the
 * conditional Follow-Up Date / Appointment Details lines. Kept together so the
 * conditional never orphans onto a near-empty page.
 */
function drawFollowUpSection(
  doc: import("jspdf").jsPDF,
  margin: number,
  keepTogether: KeepTogether,
) {
  const indent = 18;
  const blockHeight =
    18 /* header */ +
    22 /* yes/no row */ +
    16 /* conditional caption */ +
    12 /* date field label */ +
    WRITE_IN_LINE_GAP /* date line */ +
    12 /* details label */ +
    WRITE_IN_LINE_GAP * 2 /* details lines */ +
    12;
  let y = keepTogether(blockHeight);
  y = sectionHeader(doc, margin, y, "Follow-Up Required?");

  drawCheckbox(doc, margin, y);
  labelText(doc, margin + 18, y, "Yes");
  drawCheckbox(doc, margin + 92, y);
  labelText(doc, margin + 110, y, "No");
  addYesNoField(doc, "follow_up_required", "Follow-Up Required?", { yes: margin, no: margin + 92 }, y);
  y += 22;

  // Conditional block, visually indented under Follow-Up.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(95, 81, 69);
  doc.text("If yes, complete the follow-up details below:", margin + indent, y);
  y += 14;

  y = drawInlineLabeledLine(doc, margin, y, "Follow-Up Date", "follow_up_date", { indent });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(95, 81, 69);
  doc.text("Appointment Details", margin + indent, y);
  addTextField(
    doc,
    "follow_up_details",
    "Appointment Details",
    [margin + indent, y + 4, CONTENT_WIDTH - indent, 2 * WRITE_IN_LINE_GAP - 4],
    true,
  );
  y = drawRuledLines(doc, margin, y, 2, {
    indent,
    width: CONTENT_WIDTH - indent,
  });
  return y;
}

/**
 * Consultant signature + date completion area with labeled lines.
 */
function drawSignatureSection(
  doc: import("jspdf").jsPDF,
  margin: number,
  keepTogether: KeepTogether,
) {
  const blockHeight = 18 + WRITE_IN_LINE_GAP + 14;
  let y = keepTogether(blockHeight);
  y = sectionHeader(doc, margin, y, "Consultant signature");
  const signatureWidth = 300;
  const dateX = margin + signatureWidth + COLUMN_GUTTER;
  const dateWidth = CONTENT_WIDTH - signatureWidth - COLUMN_GUTTER;
  const lineY = y + WRITE_IN_LINE_GAP;
  doc.setDrawColor(206, 196, 182);
  doc.setLineWidth(0.5);
  doc.line(margin, lineY, margin + signatureWidth, lineY);
  doc.line(dateX, lineY, dateX + dateWidth, lineY);
  addTextField(doc, "consultant_signature", "Consultant signature", [margin, y + 4, signatureWidth, WRITE_IN_LINE_GAP - 4]);
  addTextField(doc, "signature_date", "Signature date", [dateX, y + 4, dateWidth, WRITE_IN_LINE_GAP - 4]);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(95, 81, 69);
  doc.text("Signature", margin, lineY + 12);
  doc.text("Date", dateX, lineY + 12);
  doc.setTextColor(36, 30, 24);
  return lineY + 14;
}

function drawInlineLabeledLine(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  label: string,
  field: string,
  { indent = 0 }: { indent?: number } = {},
) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(95, 81, 69);
  doc.text(label, margin + indent, y);
  const labelWidth = doc.getTextWidth(label);
  const lineStart = margin + indent + labelWidth + 8;
  const lineY = y + 2;
  doc.setDrawColor(206, 196, 182);
  doc.setLineWidth(0.5);
  doc.line(lineStart, lineY, margin + CONTENT_WIDTH, lineY);
  addTextField(doc, field, label, [lineStart, lineY - 16, margin + CONTENT_WIDTH - lineStart, 16]);
  return y + WRITE_IN_LINE_GAP;
}

function drawCheckbox(doc: import("jspdf").jsPDF, x: number, y: number, size = CHECKBOX_SIZE) {
  doc.setDrawColor(95, 81, 69);
  doc.setLineWidth(0.9);
  doc.rect(x, y - size + 2, size, size);
}

const CHECKBOX_SIZE = 12;

type FieldBox = [x: number, y: number, width: number, height: number];

/** jsPDF has no setting for a field's spoken name (TU), but writes any fixed property it finds. */
function nameField(field: object, label: string) {
  Object.defineProperty(field, "TU", { value: `(${label})`, configurable: false });
}

/**
 * A field typed into in any PDF viewer, over the ruled lines that are there
 * for a pen. Its font is the form's (declareFormFont).
 */
function addTextField(doc: jsPDF, name: string, label: string, [x, y, width, height]: FieldBox, multiline = false) {
  const field = new AcroFormTextField();
  Object.assign(field, { fieldName: `consultation.${name}`, x, y, width, height, multiline });
  nameField(field, label);
  doc.addField(field);
}

/**
 * Yes and No as one choice, so both can never be picked. Only the picked mark
 * belongs to the field: the boxes are drawn on the page (drawCheckbox), or a
 * packet printed blank would have none to tick.
 */
function addYesNoField(doc: jsPDF, name: string, label: string, at: { yes: number; no: number }, y: number) {
  const group = new AcroFormRadioButton();
  group.fieldName = `consultation.${name}`;
  doc.addField(group);
  for (const [value, x] of Object.entries(at)) {
    const option = group.createOption(value);
    Object.assign(option, { x, y: y - CHECKBOX_SIZE + 2, width: CHECKBOX_SIZE, height: CHECKBOX_SIZE });
    nameField(option, `${label} ${value === "yes" ? "Yes" : "No"}`);
  }
  // After the options exist: jsPDF names each mark as it is made, and before
  // this both are saved as "undefined", so Yes and No could not be told apart.
  const marks = doc.AcroForm.Appearance as unknown as { RadioButton: { Cross: string } };
  group.setAppearance(marks.RadioButton.Cross);
}

function labelText(doc: import("jspdf").jsPDF, x: number, y: number, text: string) {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(36, 30, 24);
  doc.text(text, x, y);
}

function formatPacketDate(isoDate: string) {
  const parsed = Date.parse(`${isoDate}T12:00:00`);
  if (!Number.isFinite(parsed)) return present(isoDate);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

function formatPacketTime(value: string) {
  const [hoursRaw, minutes] = value.split(":");
  const hours = Number(hoursRaw);
  if (!Number.isFinite(hours) || !minutes) return present(value);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${minutes} ${suffix}`;
}

function ensureSpace(doc: import("jspdf").jsPDF, y: number, needed: number) {
  if (y + needed <= PAGE_BOTTOM) return y;
  doc.addPage();
  return PAGE_TOP;
}

function drawMedHeader(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  columns: { label: string; width: number }[],
) {
  y = ensureSpace(doc, y, 22);
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.5);
  doc.rect(margin, y, 504, 18);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(47, 70, 48);
  let x = margin + 4;
  for (const column of columns) {
    doc.text(column.label, x, y + 12);
    x += column.width;
  }
  return y + 18;
}

function drawMedRow(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  columns: { label: string; width: number }[],
  values: string[],
) {
  const wrapped = values.map((value, index) =>
    doc.splitTextToSize(value, columns[index].width - 8),
  );
  const rowHeight = Math.max(18, ...wrapped.map((lines) => lines.length * 11 + 8));
  y = ensureSpace(doc, y, rowHeight);
  doc.setDrawColor(232, 224, 212);
  doc.rect(margin, y, 504, rowHeight);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(36, 30, 24);
  let x = margin + 4;
  wrapped.forEach((lines, index) => {
    doc.text(lines, x, y + 12);
    x += columns[index].width;
  });
  return y + rowHeight;
}

/** One filled section: header, then the recorded text (wrapped, paginated). */
function drawFilledSection(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  label: string,
  value: string,
) {
  const lines = doc.splitTextToSize(value.trim() || "None recorded", CONTENT_WIDTH) as string[];
  // Keep the header with at least its first two lines.
  y = ensureSpace(doc, y, 18 + Math.min(lines.length, 2) * 14 + 6);
  y = sectionHeader(doc, margin, y, label);
  doc.setFont("helvetica", value.trim() ? "normal" : "italic");
  doc.setFontSize(10.5);
  doc.setTextColor(36, 30, 24);
  for (const line of lines) {
    y = ensureSpace(doc, y, 14);
    doc.text(line, margin, y);
    y += 14;
  }
  return y + 6;
}

/** The visit as recorded in the app: answers, follow-up, and the sign-off. */
function drawFilledVisit(
  doc: import("jspdf").jsPDF,
  margin: number,
  y: number,
  visit: ConsultationFormFields &
    Partial<Pick<ConsultationForm, "status" | "signedByName" | "signedAt" | "filledByName">>,
) {
  if (visit.status !== "signed") {
    y = ensureSpace(doc, y, 20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(139, 48, 43);
    doc.text("DRAFT — not yet signed by the provider", margin, y);
    y += 20;
  }
  y = drawFilledSection(doc, margin, y, "Reason for visit", visit.reasonForVisit);
  y = drawFilledSection(doc, margin, y + 8, "Findings / Recommendations", visit.findings);
  y = drawFilledSection(doc, margin, y + 8, "Orders and changes", visit.ordersAndChanges);
  y = drawFilledSection(doc, margin, y + 8, "Medication changes", visit.medicationChanges);
  y = drawFilledSection(doc, margin, y + 8, "Comments / Notes", visit.comments);

  // Follow-up: the same Yes / No boxes as the blank packet, ticked.
  y = ensureSpace(doc, y + 8, 18 + 22 + 36);
  y = sectionHeader(doc, margin, y, "Follow-Up Required?");
  drawCheckbox(doc, margin, y);
  labelText(doc, margin + 18, y, "Yes");
  drawCheckbox(doc, margin + 92, y);
  labelText(doc, margin + 110, y, "No");
  if (visit.followUpRequired !== null) {
    const boxX = visit.followUpRequired ? margin : margin + 92;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("X", boxX + 3, y);
  }
  y += 22;
  if (visit.followUpRequired) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    doc.text(
      `Follow-up date: ${visit.followUpDate ? formatPacketDate(visit.followUpDate) : "Not set"}`,
      margin + 18,
      y,
    );
    y += 16;
    if (visit.followUpDetails.trim()) {
      const lines = doc.splitTextToSize(visit.followUpDetails.trim(), CONTENT_WIDTH - 18) as string[];
      for (const line of lines) {
        y = ensureSpace(doc, y, 14);
        doc.text(line, margin + 18, y);
        y += 14;
      }
    }
  }

  // Sign-off: drawn signature image (when captured), printed name, date.
  y = ensureSpace(doc, y + 12, 18 + 54 + 30);
  y = sectionHeader(doc, margin, y, "Consultant signature");
  const signatureWidth = 300;
  const dateX = margin + signatureWidth + COLUMN_GUTTER;
  const lineY = y + 46;
  if (visit.providerSignature) {
    try {
      doc.addImage(visit.providerSignature, "PNG", margin, y, 180, 42);
    } catch {
      // An unreadable image still leaves the printed name below.
    }
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(36, 30, 24);
  if (visit.signedOn) doc.text(formatPacketDate(visit.signedOn), dateX, lineY - 6);
  doc.setDrawColor(206, 196, 182);
  doc.setLineWidth(0.5);
  doc.line(margin, lineY, margin + signatureWidth, lineY);
  doc.line(dateX, lineY, margin + CONTENT_WIDTH, lineY);
  doc.setFontSize(8);
  doc.setTextColor(95, 81, 69);
  doc.text(
    `Signature${visit.providerName.trim() ? ` · ${visit.providerName.trim()}` : ""}`,
    margin,
    lineY + 12,
  );
  doc.text("Date", dateX, lineY + 12);
  y = lineY + 26;
  if (visit.status === "signed" && visit.signedByName) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.text(
      `Sign-off recorded in Complyrer by ${visit.signedByName}${
        visit.signedAt ? ` · ${formatHealthDateTime(visit.signedAt)}` : ""
      }`,
      margin,
      y,
    );
    y += 14;
  }
  doc.setTextColor(36, 30, 24);
  return y;
}

/**
 * The font typed answers use. jsPDF leaves it out, so a viewer saves them in a
 * font the file does not have and the next viewer shows an empty field. Size 0
 * means "fit": the viewer shrinks a long answer to its box. Viewers differ in
 * how far they go, so a very long one can still run past it.
 */
function declareFormFont(doc: jsPDF) {
  const { acroformPlugin, getFont } = doc.internal as unknown as {
    acroformPlugin: { acroFormDictionaryRoot: { DA: string } };
    getFont(name: string, style: string): { id: string };
  };
  const form = acroformPlugin.acroFormDictionaryRoot;
  form.DA = `/${getFont("helvetica", "normal").id} 0 Tf 0 g`;
  // "2 0 R" is where jsPDF always writes the document's fonts; its own field marks point there too.
  Object.defineProperty(form, "DR", { value: "2 0 R", configurable: false });
}
