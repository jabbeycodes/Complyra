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

/**
 * The section the reader is in: the last one whose top has scrolled to
 * (or past) the reading line just under the sticky bar. Before the first
 * section, the first one.
 */
export function activeSectionKey(
  tops: { key: string; top: number }[],
  readingLine: number,
): string | null {
  if (tops.length === 0) return null;
  const ordered = [...tops].sort((a, b) => a.top - b.top);
  let active = ordered[0].key;
  for (const row of ordered) {
    if (row.top <= readingLine) active = row.key;
    else break;
  }
  return active;
}

/** How many shift notes the chart shows before "Show all". */
export const SHIFT_NOTES_PREVIEW = 5;

/** The notes to draw: the newest few, or all once the reader asks. */
export function visibleShiftNotes<T>(notes: T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || notes.length <= SHIFT_NOTES_PREVIEW) return { shown: notes, hidden: 0 };
  return { shown: notes.slice(0, SHIFT_NOTES_PREVIEW), hidden: notes.length - SHIFT_NOTES_PREVIEW };
}
