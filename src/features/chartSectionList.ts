/**
 * The Individual chart's section bar: which sections it can jump to, and
 * which one the reader is in.
 *
 * Sections are found by the selectors their own components already carry
 * (class or id), so no reused component needs a new id. A section the
 * role cannot see is never rendered, so it never shows up in the bar.
 */
export interface ChartSectionDef {
  key: string;
  label: string;
  selector: string;
}

export const CHART_SECTIONS: ChartSectionDef[] = [
  { key: "overview", label: "Overview", selector: ".chart-widget.overview" },
  { key: "care", label: "Care plans", selector: ".care-records" },
  { key: "health", label: "Health", selector: "#chart-appointments" },
  { key: "meds", label: "Medications", selector: "#chart-meds" },
  { key: "behavior", label: "Behavior", selector: ".behavior-widget" },
  { key: "consents", label: "Consents", selector: "#chart-consents" },
  { key: "family", label: "Family access", selector: "#chart-family-access" },
  { key: "spending", label: "Spending", selector: ".personal-spending" },
  { key: "mar", label: "MAR", selector: ".mar-card" },
  { key: "staff", label: "Staff", selector: 'section[aria-labelledby="staff-heading"]' },
  { key: "notes", label: "Shift notes", selector: "#chart-shift-notes" },
  { key: "menu", label: "Menu", selector: ".menu-card" },
  // T598: Documents is the chart's own region (records + signing links);
  // the cover page / PCSP stack below it keeps its own jump.
  { key: "documents", label: "Documents", selector: "#chart-documents" },
  { key: "stack", label: "Cover page", selector: ".plan-stack" },
];

/** A card on the chart, whether or not it has a row of its own in the list. */
export interface ChartCard {
  key: string;
  label: string;
  /** In CHART_SECTIONS, so always in the bar's list. */
  listed: boolean;
}

/**
 * Cards with no row of their own still name the bar while the reader is in
 * them (T778: Alone time read as "MAR", Medication orders as "Health"). The
 * name is the card's own heading; these are the ones too long for a phone.
 */
const SHORT_NAMES: Record<string, string> = {
  "annuals-heading": "Clinical renewals",
  "med-recon-heading": "Reconciliation",
  "chart-messages-heading": "Messages",
};

/** Every card on the chart in page order, so no part of it goes unnamed. */
export function chartCards(root: ParentNode, present: ChartSectionDef[]): (ChartCard & { el: Element })[] {
  const listed = present.flatMap(({ key, label, selector }) => {
    const el = root.querySelector(selector);
    return el ? [{ key, label, listed: true, el }] : [];
  });
  const others = [...root.querySelectorAll(".chart-grid > *")].flatMap((el) => {
    if (listed.some((card) => card.el === el || card.el.contains(el) || el.contains(card.el))) return [];
    const heading = el.querySelector("h2");
    const label = (heading && SHORT_NAMES[heading.id]) || heading?.textContent?.trim();
    return heading && label ? [{ key: el.id || heading.id || label, label, listed: false, el }] : [];
  });
  return [...listed, ...others].sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

/** The list's rows: every listed section, plus the unlisted card you are in. */
export function sectionsWithCurrent<T extends ChartCard>(cards: T[], current: string | null): T[] {
  return cards.filter((card) => card.listed || card.key === current);
}

/**
 * The card the reader is in: the one lying across the reading line just
 * under the sticky bar. In a gap, the last one that passed it; before the
 * first card, the first one. Side by side (two columns on a desktop), a
 * listed section wins, then the one that starts lower.
 */
export function activeSectionKey(
  cards: { key: string; top: number; bottom: number; listed: boolean }[],
  readingLine: number,
): string | null {
  if (cards.length === 0) return null;
  const ordered = [...cards].sort((a, b) => a.top - b.top);
  const passed = ordered.filter((card) => card.top <= readingLine);
  if (passed.length === 0) return ordered[0].key;
  const across = passed.filter((card) => card.bottom > readingLine);
  return (across.filter((card) => card.listed).pop() ?? across.pop() ?? passed[passed.length - 1]).key;
}

/** How many shift notes the chart shows before "Show all". */
export const SHIFT_NOTES_PREVIEW = 5;

/** The notes to draw: the newest few, or all once the reader asks. */
export function visibleShiftNotes<T>(notes: T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || notes.length <= SHIFT_NOTES_PREVIEW) return { shown: notes, hidden: 0 };
  return { shown: notes.slice(0, SHIFT_NOTES_PREVIEW), hidden: notes.length - SHIFT_NOTES_PREVIEW };
}
