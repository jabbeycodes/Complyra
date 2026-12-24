/**
 * Dates as people read them, for every printed page. Records keep ISO
 * timestamps; paper says "Dec 22, 2026, 5:26 PM Central" (T701).
 */
const CENTRAL = "America/Chicago";
const DAY = { month: "short", day: "numeric", year: "numeric" } as const;

const TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/g;
/** What comes before is matched too: a lookbehind is a syntax error on iOS 15, which the app supports. */
const CALENDAR_DAY = /(^|[^\w-])(\d{4}-\d{2}-\d{2})(?![\w-])/g;

/** An instant in Central time. Anything that is not an instant is returned as it is. */
export function printedStamp(iso: string): string {
  const at = new Date(iso);
  if (!iso.includes("T") || Number.isNaN(at.getTime())) return iso;
  const text = at.toLocaleString("en-US", { timeZone: CENTRAL, ...DAY, hour: "numeric", minute: "2-digit" });
  return `${text.replace(/\u202f/g, " ")} Central`;
}

/** A calendar day has no clock, so it is never shifted by a time zone. */
function printedDay(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return day;
  return at.toLocaleDateString("en-US", { timeZone: "UTC", ...DAY });
}

/** Rewrites every ISO date and timestamp inside a line of text. */
export function plainDates(value: string): string {
  return value.replace(TIMESTAMP, printedStamp).replace(CALENDAR_DAY, (_, before: string, day: string) => before + printedDay(day));
}
