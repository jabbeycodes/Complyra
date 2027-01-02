/**
 * The agency's calendar day (America/Chicago) for a stored value, YYYY-MM-DD.
 *
 * Timestamps are stored as UTC instants, so their first ten characters are
 * the UTC date: already tomorrow from 6 PM CST / 7 PM CDT. Cutting the date
 * out of the string dated evening signatures a day late and put a 10 PM
 * overnight shift on the wrong day. Use this instead of `slice(0, 10)` on
 * anything that carries a time.
 *
 * A date-only value, or a time written without a zone, is already the
 * agency's own day and comes back unchanged.
 */
export const AGENCY_TIME_ZONE = "America/Chicago";
const HAS_ZONE = /T.*(?:Z|[+-]\d{2}(?::?\d{2})?)$|\d{2}:\d{2}.*(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: AGENCY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** True for a real instant: a time that carries Z or an offset. */
export function isZonedInstant(value: string): boolean {
  return HAS_ZONE.test(value);
}

export function agencyDay(value: string): string {
  if (!isZonedInstant(value)) return value.slice(0, 10);
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? value.slice(0, 10) : dayFormat.format(at);
}
