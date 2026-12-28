/**
 * The record open on a phone screen is kept on that screen's history entry,
 * next to the screen's own name (MobileShell), so Back from the person's
 * chart, or a reload, shows the record again and not only the list it was
 * picked from.
 */
type OpenRecord = "openEventReport" | "openShiftNote";

export function openRecordOn(kind: OpenRecord, view: "eventreports" | "isp" | "quicklog"): string | null {
  const state = window.history.state as ({ mobileView?: string } & Partial<Record<OpenRecord, string | null>>) | null;
  // While another screen is opening, the entry is still the last one's.
  return state?.mobileView === view ? (state[kind] ?? null) : null;
}

export function keepOpenRecord(kind: OpenRecord, id: string | null): void {
  window.history.replaceState({ ...window.history.state, [kind]: id }, "");
}
