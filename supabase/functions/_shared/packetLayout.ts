/**
 * Shared print layout for the guardian packets (Individual Rights packet and
 * the consent choices packet).
 *
 * Both packets print on white paper in black ink: a branded header (agency
 * logo + name at the left, the ComplyRer logo at the right, a rule under
 * it), a two-column fact block, headed sections with wrapped body copy at a
 * comfortable measure, drawn checkbox squares for unanswered choices, a
 * bordered "Signatures" box with ruled lines and real signing height, and a
 * footer on every page carrying the Complyrer record mark, the copy version,
 * and "Page X of Y".
 *
 * This module is implementation-agnostic: it drives any object satisfying
 * {@link PacketPdfDocument}. The browser builders pass jsPDF; the public
 * consent-signing edge function passes its server-side jsPDF. Every method
 * used here exists in both renderers, so the client print path and the edge
 * evidence path draw the SAME document.
 *
 * Geometry: US Letter portrait, millimetres, origin top-left. Create the
 * document with {@link PACKET_PAGE}.
 */

import { COMPLYRER_LOCKUP_PNG_DATA_URL } from './complyrerLockup.ts';

export interface PacketPdfDocument {
  setFontSize(size: number): unknown;
  setFont(name: string, style: string): unknown;
  setTextColor(r: number, g: number, b: number): unknown;
  setDrawColor(r: number, g: number, b: number): unknown;
  setLineWidth(width: number): unknown;
  text(
    text: string,
    x: number,
    y: number,
    options?: { align?: string },
  ): unknown;
  splitTextToSize(text: string, width: number): string[];
  getTextWidth(text: string): number;
  line(x1: number, y1: number, x2: number, y2: number): unknown;
  rect(x: number, y: number, w: number, h: number): unknown;
  addImage(
    data: string,
    format: string,
    x: number,
    y: number,
    w: number,
    h: number,
    alias?: string,
    compression?: 'NONE' | 'FAST' | 'MEDIUM' | 'SLOW',
  ): unknown;
  getImageProperties(data: string): { width: number; height: number };
  addPage(): unknown;
  getNumberOfPages(): number;
  setPage(page: number): unknown;
}

export interface PacketBrand {
  /** Agency display name — always printed in the header. */
  agencyName: string;
  /**
   * The agency's logo as a PNG/JPEG data URL, when one is configured.
   * A missing or unreadable logo never fails generation: the header falls
   * back to the agency name alone, silently.
   */
  logoDataUrl?: string | null;
  /**
   * The ComplyRer logo as a PNG/JPEG data URL. When omitted, the bundled
   * brand lockup is drawn; pass null to force the typed wordmark instead.
   * An unreadable image falls back to the typed wordmark, silently.
   */
  complyrerLogoDataUrl?: string | null;
  /** Packet copy version, carried into the footer. */
  copyVersion: string;
}

export interface PacketSignatureValues {
  printedName?: string;
  signature?: string;
  authority?: string;
  authorityOther?: string;
  witness?: string;
  /** The date that belongs on the signature block's Date line, if recorded. */
  signedOn?: string;
}

export interface PacketReceiptValues {
  outcome: string;
  printedName?: string;
  signature?: string;
  reviewedBy?: string;
  reason?: string;
  witness?: string;
  signedOn?: string;
}

/** Page setup every packet document must be created with. */
export const PACKET_PAGE = { unit: 'mm', format: 'letter' } as const;

const PAGE_WIDTH = 215.9;
const MARGIN = 16;
const CONTENT_RIGHT = PAGE_WIDTH - MARGIN;
const CONTENT_WIDTH = CONTENT_RIGHT - MARGIN;
/** Last baseline content may use before the footer band. */
const CONTENT_BOTTOM = 258;
/** Where content starts under a continuation header with a running line. */
const CONTINUATION_TOP = 31;
const FOOTER_RULE_Y = 265;
const FOOTER_Y = 270.5;

const INK: [number, number, number] = [0, 0, 0];
const SOFT_RULE: [number, number, number] = [170, 170, 170];
const LABEL_INK: [number, number, number] = [70, 70, 70];

function imageFormatFor(dataUrl: string): string {
  return /data:image\/jpe?g/i.test(dataUrl) ? 'JPEG' : 'PNG';
}

export class PacketLayout {
  private readonly doc: PacketPdfDocument;
  private readonly brand: PacketBrand;
  /** Baseline y for the next block, in millimetres from the page top. */
  y = 0;
  /**
   * When set, every later page names the Individual and packet dates (left)
   * and the section (right) under its header, so a loose page can always be
   * traced back to its packet.
   */
  running: { left: string; right: string } | null = null;

  constructor(doc: PacketPdfDocument, brand: PacketBrand) {
    this.doc = doc;
    this.brand = brand;
  }

  /* ------------------------------------------------------------------ */
  /* Header / footer                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * The ComplyRer brand at the right of a header: the real logo lockup,
   * aspect-preserved at `height` mm with its top at `top`. Falls back to
   * the typed wordmark at `textBaseline` when the logo is disabled (null)
   * or cannot be embedded — silently, so generation never fails over
   * branding.
   */
  private drawComplyrerBrand(top: number, height: number, textBaseline: number): void {
    const doc = this.doc;
    const data =
      this.brand.complyrerLogoDataUrl === undefined
        ? COMPLYRER_LOCKUP_PNG_DATA_URL
        : this.brand.complyrerLogoDataUrl;
    if (data && data.startsWith('data:image/')) {
      try {
        const props = doc.getImageProperties(data);
        if (props.width > 0 && props.height > 0) {
          const w = height * (props.width / props.height);
          // Image-only flate compression + one shared embed: without it
          // jsPDF writes the lockup's raw pixels (~3.4 MB per packet).
          doc.addImage(
            data,
            imageFormatFor(data),
            CONTENT_RIGHT - w,
            top,
            w,
            height,
            'complyrer-lockup',
            'FAST',
          );
          return;
        }
      } catch {
        // Unreadable logo: typed wordmark below, by design.
      }
    }
    doc.setFont('helvetica', 'bold');
    doc.text('ComplyRer', CONTENT_RIGHT, textBaseline, { align: 'right' });
  }

  /**
   * The agency logo at the left margin, shape preserved, centred in
   * `maxH` mm from `top`. Returns where the agency name starts; a missing
   * or unreadable logo leaves it at the margin.
   */
  private drawAgencyLogo(top: number, maxW: number, maxH: number, gap: number): number {
    const doc = this.doc;
    const logo = this.brand.logoDataUrl;
    if (!logo || !logo.startsWith('data:image/')) return MARGIN;
    try {
      const props = doc.getImageProperties(logo);
      if (!(props.width > 0 && props.height > 0)) return MARGIN;
      const scale = Math.min(maxW / props.width, maxH / props.height);
      const w = props.width * scale;
      const h = props.height * scale;
      doc.addImage(logo, imageFormatFor(logo), MARGIN, top + (maxH - h) / 2, w, h, 'agency-logo', 'FAST');
      return MARGIN + w + gap;
    } catch {
      return MARGIN;
    }
  }

  /**
   * Page-one header: agency logo (when configured and readable) with the
   * agency name beside it, the ComplyRer logo at the right, and a thin
   * rule underneath. A logo that cannot be embedded falls back to the
   * name-only header — silently, so generation never fails over branding.
   */
  firstPageHeader(): void {
    const doc = this.doc;
    doc.setTextColor(...INK);
    const nameX = this.drawAgencyLogo(11, 38, 15, 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(nameX === MARGIN ? 15 : 13);
    doc.text(this.brand.agencyName, nameX, 21);
    doc.setFontSize(13);
    this.drawComplyrerBrand(10.5, 13, 21);
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, 29, CONTENT_RIGHT, 29);
    this.y = 38;
  }

  /** Slim header repeated on later pages. */
  private continuationHeader(): void {
    const doc = this.doc;
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const nameX = this.drawAgencyLogo(7, 24, 7.5, 3);
    doc.text(this.brand.agencyName, nameX, 13.5);
    doc.setFontSize(8.5);
    this.drawComplyrerBrand(7.3, 7, 13.5);
    doc.setDrawColor(...SOFT_RULE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, 16.5, CONTENT_RIGHT, 16.5);
    this.y = 25;
    if (this.running) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      const [left] = doc.splitTextToSize(this.running.left, CONTENT_WIDTH - doc.getTextWidth(this.running.right) - 6);
      doc.text(left, MARGIN, 21.5);
      doc.setFont('helvetica', 'normal');
      doc.text(this.running.right, CONTENT_RIGHT, 21.5, { align: 'right' });
      this.y = CONTINUATION_TOP;
    }
  }

  addPage(): void {
    this.doc.addPage();
    this.continuationHeader();
  }

  /**
   * Start a fresh page (with the slim header) unless `needed` mm remain. A
   * block too tall for any page flows on from here instead.
   */
  ensureSpace(needed: number): void {
    if (needed > CONTENT_BOTTOM - CONTINUATION_TOP) return;
    if (this.y + needed > CONTENT_BOTTOM) this.addPage();
  }

  /** Footer pass: record mark + copy version at the left, page count right. */
  stampFooters(): void {
    const doc = this.doc;
    const total = doc.getNumberOfPages();
    for (let page = 1; page <= total; page += 1) {
      doc.setPage(page);
      doc.setDrawColor(...SOFT_RULE);
      doc.setLineWidth(0.3);
      doc.line(MARGIN, FOOTER_RULE_Y, CONTENT_RIGHT, FOOTER_RULE_Y);
      doc.setTextColor(...INK);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text(
        `Digital record generated by Complyrer · ${this.brand.copyVersion}`,
        MARGIN,
        FOOTER_Y,
      );
      doc.text(`Page ${page} of ${total}`, CONTENT_RIGHT, FOOTER_Y, {
        align: 'right',
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Blocks                                                              */
  /* ------------------------------------------------------------------ */

  title(text: string): void {
    const doc = this.doc;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(...INK);
    doc.text(text, MARGIN, this.y + 3);
    this.y += 11;
  }

  /**
   * Two-column fact block: bold labels in an aligned column (sized to the
   * widest label), values beside them, wrapping if a value runs long.
   */
  facts(rows: Array<[string, string]>): void {
    const doc = this.doc;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const labelWidth = Math.max(
      ...rows.map(([label]) => doc.getTextWidth(label)),
    );
    const valueX = Math.min(MARGIN + labelWidth + 7, 104);
    const valueWidth = CONTENT_RIGHT - valueX;
    doc.setFontSize(10.5);
    for (const [label, value] of rows) {
      doc.setFont('helvetica', 'normal');
      const lines = doc.splitTextToSize(value, valueWidth);
      this.ensureSpace(Math.max(6.4, lines.length * 5.4));
      doc.setFont('helvetica', 'bold');
      doc.text(label, MARGIN, this.y);
      doc.setFont('helvetica', 'normal');
      doc.text(lines[0], valueX, this.y);
      for (let i = 1; i < lines.length; i += 1) {
        this.y += 5.4;
        doc.text(lines[i], valueX, this.y);
      }
      this.y += 6.4;
    }
    this.y += 2.5;
  }

  /** Numbered/bold section heading with a light rule beneath it. */
  sectionHeading(text: string, size = 13): void {
    const doc = this.doc;
    this.ensureSpace(13);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    doc.setTextColor(...INK);
    doc.text(text, MARGIN, this.y + 2);
    doc.setDrawColor(...SOFT_RULE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, this.y + 4.5, CONTENT_RIGHT, this.y + 4.5);
    this.y += 10;
  }

  /** Bold item label with its answer at the right of the same line. */
  itemHeadingWithAnswer(text: string, options: string[], recorded?: string): void {
    const doc = this.doc;
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(text, MARGIN, this.y + 1.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    if (recorded) {
      doc.text(recorded, CONTENT_RIGHT, this.y + 1.5, { align: 'right' });
    } else {
      const width = options.reduce((sum, option) => sum + 5.8 + doc.getTextWidth(option), 0) + (options.length - 1) * 8;
      this.drawChoices(options, CONTENT_RIGHT - width, this.y + 1.5, 8);
    }
    this.y += 7.5;
  }

  /** Bold item label inside a section (no rule). */
  itemHeading(text: string): void {
    const doc = this.doc;
    this.ensureSpace(8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(...INK);
    doc.text(text, MARGIN, this.y + 1.5);
    this.y += 7.5;
  }

  /** Height, in mm, that {@link body} will use for this text. */
  bodyHeight(text: string, size = 10.5): number {
    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(size);
    return this.doc.splitTextToSize(text, CONTENT_WIDTH).length * 5.2 + 3;
  }

  /** Cover-sheet checklist: a box, the section, and who signs it. */
  checklist(rows: Array<{ title: string; detail: string; done: boolean }>): void {
    const doc = this.doc;
    for (const row of rows) {
      const detail = doc.splitTextToSize(row.detail, CONTENT_WIDTH - 8);
      this.ensureSpace(6 + detail.length * 4.6);
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.35);
      doc.rect(MARGIN, this.y - 3, 3.8, 3.8);
      if (row.done) {
        doc.line(MARGIN + 0.8, this.y - 1.1, MARGIN + 1.6, this.y - 0.1);
        doc.line(MARGIN + 1.6, this.y - 0.1, MARGIN + 3.2, this.y - 2.3);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(...INK);
      doc.text(row.title, MARGIN + 7, this.y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      for (const line of detail) {
        this.y += 4.6;
        doc.text(line, MARGIN + 7, this.y);
      }
      this.y += 6.6;
    }
  }

  /** Wrapped body copy at a comfortable measure, page-break safe per line. */
  body(text: string, size = 10.5, after = 3): void {
    const doc = this.doc;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...INK);
    const lines = doc.splitTextToSize(text, CONTENT_WIDTH);
    for (const line of lines) {
      this.ensureSpace(5.2);
      doc.text(line, MARGIN, this.y);
      this.y += 5.2;
    }
    this.y += after;
  }

  /**
   * Drawn checkbox squares with labels, laid out left to right — the paper
   * answer row for a choice that has not been recorded yet.
   */
  choiceBoxes(options: string[]): void {
    const doc = this.doc;
    this.ensureSpace(9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(...INK);
    this.drawChoices(options, MARGIN, this.y + 1, 10);
    this.y += 9;
  }

  private drawChoices(options: string[], left: number, baseline: number, gap: number): void {
    const doc = this.doc;
    const box = 3.8;
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.35);
    let x = left;
    for (const option of options) {
      doc.rect(x, baseline - box + 0.8, box, box);
      doc.text(option, x + box + 2, baseline);
      x += box + 2 + doc.getTextWidth(option) + gap;
    }
  }

  /**
   * One labelled ruled line. A recorded value shrinks to fit; one that still
   * does not fit is returned so the caller prints it in full under the box.
   */
  private field(label: string, value: string | undefined, x: number, lineY: number, width: number, italic = false): string[] {
    const doc = this.doc;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...LABEL_INK);
    doc.text(label, x, lineY - 6.2);
    doc.setTextColor(...INK);
    const overflow: string[] = [];
    if (value) {
      doc.setFont('helvetica', italic ? 'italic' : 'normal');
      let size = 11;
      doc.setFontSize(size);
      while (size > 8 && doc.getTextWidth(value) > width) {
        size -= 0.5;
        doc.setFontSize(size);
      }
      if (doc.getTextWidth(value) > width) {
        doc.text('See below', x, lineY - 1.2);
        overflow.push(`${label}: ${value}`);
      } else {
        doc.text(value, x, lineY - 1.2);
      }
    }
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.35);
    doc.line(x, lineY, x + width, lineY);
    return overflow;
  }

  /* ------------------------------------------------------------------ */
  /* Signature block                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * The delineated signature area: a bordered box headed "Signatures" with
   * ruled lines and generous signing height. Recorded values print on the
   * lines when the signer is known; when `signer` is null every line renders
   * empty, so a blank packet is still a complete signable form.
   */
  signatureBlock(signer: PacketSignatureValues | null): void {
    const doc = this.doc;
    const boxHeight = 74;
    this.ensureSpace(boxHeight + 4);
    const top = this.y;
    const innerX = MARGIN + 5;
    const innerRight = CONTENT_RIGHT - 5;
    const innerWidth = innerRight - innerX;

    doc.setDrawColor(...INK);
    doc.setLineWidth(0.45);
    doc.rect(MARGIN, top, CONTENT_WIDTH, boxHeight);

    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text('Signatures', innerX, top + 8);
    doc.setDrawColor(...SOFT_RULE);
    doc.setLineWidth(0.3);
    doc.line(innerX, top + 10.5, innerRight, top + 10.5);

    const overflow: string[] = [];
    const field = (...args: Parameters<PacketLayout['field']>) => overflow.push(...this.field(...args));

    // Signer printed name, then a tall row for the signature and its date.
    const signWidth = 118;
    const dateX = innerX + signWidth + 8;
    field('Printed name', signer?.printedName, innerX, top + 22, innerWidth);
    field('Signature', signer?.signature, innerX, top + 37, signWidth, true);
    field('Date', signer?.signedOn, dateX, top + 37, innerRight - dateX);

    // Legal authority: recorded value, or the circle-one option row.
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...LABEL_INK);
    doc.text('Legal authority', innerX, top + 44);
    doc.setTextColor(...INK);
    doc.setFontSize(10.5);
    if (signer?.authority) {
      const other =
        signer.authority === 'Other' && signer.authorityOther
          ? `: ${signer.authorityOther}`
          : '';
      doc.text(`Authority: ${signer.authority}${other}`, innerX, top + 50);
    } else {
      const lead =
        'Authority — circle one:  Self  ·  Parent  ·  Guardian  ·  Medical Power of Attorney  ·  Other:';
      doc.text(lead, innerX, top + 50);
      const otherX = innerX + doc.getTextWidth(lead) + 2.5;
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.35);
      doc.line(otherX, top + 50, Math.min(otherX + 30, innerRight), top + 50);
    }

    // Witness printed name and signature side by side.
    const half = (innerWidth - 8) / 2;
    field('Witness printed name', signer?.witness, innerX, top + 68, half);
    field('Witness signature', undefined, innerX + half + 8, top + 68, half);

    this.y = top + boxHeight + 6;
    for (const line of overflow) this.body(line);
  }

  /** The Individual's own receipt: signed by them, or unable to sign with a reason and witness. */
  receiptBlock(values: PacketReceiptValues | null, note?: string): void {
    const doc = this.doc;
    const boxHeight = 92;
    this.ensureSpace(boxHeight + 4);
    const top = this.y;
    const x = MARGIN + 5;
    const right = CONTENT_RIGHT - 5;
    const half = 102;
    const side = x + half + 8;
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.45);
    doc.rect(MARGIN, top, CONTENT_WIDTH, boxHeight);
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text("Individual's receipt", x, top + 8);
    doc.setDrawColor(...SOFT_RULE);
    doc.setLineWidth(0.3);
    doc.line(x, top + 10.5, right, top + 10.5);
    const overflow: string[] = [];
    const field = (...args: Parameters<PacketLayout['field']>) => overflow.push(...this.field(...args));
    const unable = values?.outcome === 'unable';
    field('Individual printed name', values?.printedName, x, top + 21, right - x);
    field('Individual signature', unable ? undefined : values?.signature, x, top + 36, half, true);
    field('Date', values?.signedOn, side, top + 36, right - side);
    field('My rights were reviewed with me by (printed name)', values?.reviewedBy, x, top + 49, right - x);
    const boxY = top + 54;
    doc.rect(x, boxY, 3.8, 3.8);
    if (unable) {
      doc.line(x + 0.8, boxY + 1.9, x + 1.6, boxY + 2.9);
      doc.line(x + 1.6, boxY + 2.9, x + 3.2, boxY + 0.7);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text('The Individual is unable to sign (complete the two lines below)', x + 6, boxY + 3.2);
    field('Reason', values?.reason, x, top + 71, right - x);
    field('Witness printed name', values?.witness, x, top + 85, half - 20);
    field('Witness signature', undefined, x + half - 12, top + 85, right - (x + half - 12));
    this.y = top + boxHeight + 6;
    for (const line of overflow) this.body(line);
    if (note) this.body(note);
  }
}
