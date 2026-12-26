import { agencyTimezoneLabel, type AgencyIdentity } from "../data/agencyIdentity";
import { jsPDF } from "jspdf";
import { imageFormatFromDataUrl } from "../data/branding";
import { COMPLYRER_LOCKUP_PNG_DATA_URL } from "../brand/complyrerLockup";
import { printedStamp } from "./printText";

/**
 * jsPDF decodes a PNG to raw pixels and, by default, writes them to the
 * file uncompressed: the 1643x512 lockup alone made every branded PDF
 * ~3.4 MB, too big to fax or email. Flate-compressing just the image
 * stream ("FAST") brings a one-page document to ~60 KB while text streams
 * stay uncompressed (tests read them). The alias embeds the image once no
 * matter how many pages draw it.
 */
export const PDF_IMAGE_COMPRESSION = "FAST" as const;
const LOCKUP_ALIAS = "complyrer-lockup";

export type ReportBrand = {
  agencyName: string;
  agencyIdentity?: Partial<AgencyIdentity>;
  logoDataUrl?: string | null;
};

/**
 * Draw the ComplyRer logo lockup at the right of the header, aspect
 * preserved. Founder direction (2026-11-02): the platform brand on
 * generated forms is the real logo graphic, not typed text. Returns false
 * when the image cannot be embedded — callers fall back to the text brand,
 * so branding never breaks document generation.
 */
function drawComplyrerLockup(
  doc: jsPDF,
  margin: number,
  top: number,
  height: number,
): boolean {
  try {
    const props = doc.getImageProperties(COMPLYRER_LOCKUP_PNG_DATA_URL);
    if (props.width <= 0 || props.height <= 0) return false;
    const width = (height * props.width) / props.height;
    const right = doc.internal.pageSize.getWidth() - margin;
    doc.addImage(
      COMPLYRER_LOCKUP_PNG_DATA_URL,
      "PNG",
      right - width,
      top,
      width,
      height,
      LOCKUP_ALIAS,
      PDF_IMAGE_COMPRESSION,
    );
    return true;
  } catch {
    return false;
  }
}

function drawTextBrand(doc: jsPDF, brand: ReportBrand, margin: number, y: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(47, 70, 48);
  doc.text("COMPLYRER", margin, y);
  doc.setTextColor(36, 30, 24);
  doc.setFontSize(10);
  doc.text(brand.agencyName, margin, y + 14);
  return y + 28;
}

/**
 * Draw the brand header onto an existing document at the given baseline y:
 * the agency side at the left (agency logo when set + agency name +
 * "Prepared with Complyrer" caption) and the ComplyRer logo lockup at the
 * right. When the agency has no logo, the header is the agency name at the
 * left with the lockup at the right. For builders that manage their own
 * page geometry (e.g. the landscape mileage sheets) instead of going
 * through startBrandedDoc. A logo that fails to embed falls back to the
 * text brand — branding must never break document generation. Returns the
 * y just below the header block.
 */
function drawBrandMarks(
  doc: jsPDF,
  brand: ReportBrand,
  margin: number,
  y: number,
) {
  const logo = brand.logoDataUrl;
  if (logo) {
    try {
      // Fit the logo inside 120 x 40 without changing its shape.
      const props = doc.getImageProperties(logo);
      const scale = Math.min(120 / props.width, 40 / props.height);
      const width = props.width * scale;
      const height = props.height * scale;
      const textX = margin + width + 12;
      doc.addImage(
        logo,
        imageFormatFromDataUrl(logo),
        margin,
        y - 8 + (40 - height) / 2,
        width,
        height,
        undefined,
        PDF_IMAGE_COMPRESSION,
      );
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.setTextColor(36, 30, 24);
      doc.text(brand.agencyName, textX, y + 8, { maxWidth: doc.internal.pageSize.getWidth() - margin - 96 - textX });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(95, 81, 69);
      doc.text("Prepared with Complyrer", textX, y + 24);
      doc.setTextColor(36, 30, 24);
      drawComplyrerLockup(doc, margin, y - 8, 26);
      return y + 48;
    } catch {
      // T701: an unreadable logo is left out. The agency name and the real
      // ComplyRer mark below still print.
    }
  }
  if (drawComplyrerLockup(doc, margin, y - 8, 30)) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(36, 30, 24);
    doc.text(brand.agencyName, margin, y + 8, { maxWidth: 400 });
    doc.setTextColor(36, 30, 24);
    return y + 28;
  }
  return drawTextBrand(doc, brand, margin, y);
}

export function drawBrandHeader(doc: jsPDF, brand: ReportBrand, margin: number, y: number) {
  let nextY = drawBrandMarks(doc, brand, margin, y);
  const identity = brand.agencyIdentity;
  if (!identity) return nextY;
  const lines = [
    identity.address,
    [identity.phone, identity.email].filter(Boolean).join(" | "),
    [identity.providerType, identity.licenseNumber && `DMH / license: ${identity.licenseNumber}`, agencyTimezoneLabel(identity.timezone ?? "")]
      .filter(Boolean).join(" | "),
  ].filter((line): line is string => Boolean(line));
  if (!lines.length) return nextY;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(95, 81, 69);
  const width = doc.internal.pageSize.getWidth() - 2 * margin;
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(line, width);
    doc.text(wrapped, margin, nextY);
    nextY += 10 * wrapped.length;
  }
  return nextY + 8;
}

/** Clear space between the brand header and the title under it (T701: the title touched the logo). */
export const TITLE_GAP = 14;

/** What each document is, so its footer can say so on every page. */
const RUNNING_TITLES = new WeakMap<jsPDF, string>();

export function startBrandedDoc(
  title: string,
  brand: ReportBrand,
  margin = 48,
) {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  RUNNING_TITLES.set(doc, `${title} \u00b7 ${brand.agencyName}`);
  let y = drawBrandHeader(doc, brand, margin, 52) + TITLE_GAP;
  doc.setTextColor(36, 30, 24);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  const titleLines = doc.splitTextToSize(title, 514);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 18 + 8;
  return { doc, margin, y };
}

/**
 * Stamp every page. Call at the end of each PDF builder, after all content
 * is laid out.
 *
 * Every page: "Digital record generated by Complyrer", the document id, when
 * it was printed (Central) and "Page x of y". Pages after the first also say
 * at the top what they belong to, so a loose sheet can be put back (T691).
 *
 * Builders that make their own page numbers and do not go through
 * startBrandedDoc (the emergency sheet) keep the plain mark.
 */
export function stampRecordMark(
  doc: jsPDF,
  opts: {
    documentId?: string;
    /** When the document was made. Defaults to now. Not for signature times: those belong in the body. */
    generatedAt?: string | null;
    margin?: number;
    /** Vertical position of the footer line; defaults to 24pt above the page's bottom edge. */
    footerY?: number;
    /** The top line on later pages. Defaults to the title and agency given to startBrandedDoc. */
    running?: string;
  } = {},
) {
  const margin = opts.margin ?? 48;
  const running = opts.running ?? RUNNING_TITLES.get(doc);
  const mark = "Digital record generated by Complyrer";
  const printed = running
    ? `Printed ${printedStamp(opts.generatedAt || new Date().toISOString())}`
    : opts.generatedAt ? printedStamp(opts.generatedAt) : "";
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const width = doc.internal.pageSize.getWidth();
    const footerY = opts.footerY ?? doc.internal.pageSize.getHeight() - 24;
    const pageLabel = running ? `Page ${i} of ${pages}` : "";
    doc.setFontSize(8);
    doc.setTextColor(95, 81, 69);
    let room = width - margin * 2;
    if (pageLabel) {
      doc.setFont("helvetica", "normal");
      room -= doc.getTextWidth(pageLabel) + 12;
      doc.text(pageLabel, width - margin - doc.getTextWidth(pageLabel), footerY);
    }
    doc.setFont("helvetica", "italic");
    const line = (id: string) => [mark, id, printed].filter(Boolean).join(" \u00b7 ");
    let id = opts.documentId ?? "";
    while (id && doc.getTextWidth(line(id)) > room) id = id.length > 4 ? `${id.slice(0, -4)}...`.replace(/\.{4,}$/, "...") : "";
    doc.text(line(id), margin, footerY);
    if (running && i > 1) {
      doc.setFont("helvetica", "normal");
      doc.text((doc.splitTextToSize(running, width - margin * 2) as string[])[0], margin, 28);
    }
    doc.setTextColor(36, 30, 24);
  }
}
