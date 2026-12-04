/** A shift form's date and clock times, on the agency's clock. */
import { zonedWallTimeMs } from "./dueItems";

const AGENCY_TIME_ZONE = "America/Chicago";

function minutesOfDay(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * The saved instants for a form. An end earlier than the start is the next
 * morning. Null when a field is missing or both times are the same.
 */
export function shiftSpanFromForm(
  date: string,
  start: string,
  end: string,
): { startsAt: string; endsAt: string } | null {
  const from = minutesOfDay(start);
  const to = minutesOfDay(end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || from === null || to === null || from === to) return null;
  const at = (minutes: number) =>
    new Date(zonedWallTimeMs(date, minutes, AGENCY_TIME_ZONE)).toISOString();
  return { startsAt: at(from), endsAt: at(to > from ? to : to + 24 * 60) };
}

export function shiftFormFromSpan(
  startsAt: string,
  endsAt: string,
): { date: string; start: string; end: string } {
  const read = (iso: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: AGENCY_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(iso));
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return {
      date: `${part("year")}-${part("month")}-${part("day")}`,
      time: `${part("hour")}:${part("minute")}`,
    };
  };
  const from = read(startsAt);
  return { date: from.date, start: from.time, end: read(endsAt).time };
}
