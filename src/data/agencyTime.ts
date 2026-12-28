/**
 * Clock times and day ranges on the AGENCY clock (Central), for every
 * agency-scoped surface. Never the UTC date of the stored instant, and never
 * the viewer's device zone: two people looking at the same punch from
 * different states must see the same day and the same time (T1).
 *
 * Which day an instant belongs to is `agencyDay`; "today" is
 * `centralTodayIso`; a wall-clock time becomes an instant through
 * `zonedWallTimeMs`. This module only adds what those three do not cover.
 *
 * An instant ("…Z", "…+00:00") is converted. A plain date or a time written
 * without a zone is already the agency's own and is read as written.
 */
import { AGENCY_TIME_ZONE, agencyDay, isZonedInstant } from "./agencyDay";
import { zonedWallTimeMs } from "./dueItems";

const clock24 = new Intl.DateTimeFormat("en-GB", {
  timeZone: AGENCY_TIME_ZONE,
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});
const clock12 = new Intl.DateTimeFormat("en-US", {
  timeZone: AGENCY_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

/**
 * The real instants bounding agency days [startsOn … endsOn], inclusive: what
 * to pass to listPunches / listShifts. The hosted store reads zone-less
 * `${day}T00:00:00` text as UTC, which drops everything after 6 PM Central.
 */
export function agencyDaysRange(startsOn: string, endsOn: string = startsOn): { from: string; to: string } {
  return {
    from: new Date(zonedWallTimeMs(startsOn, 0, AGENCY_TIME_ZONE)).toISOString(),
    to: new Date(zonedWallTimeMs(endsOn, 24 * 60, AGENCY_TIME_ZONE) - 1).toISOString(),
  };
}

/** "19:05", the 24-hour agency time of a stored timestamp. */
export function agencyClockHHMM(iso: string): string {
  const at = new Date(iso);
  return !isZonedInstant(iso) || Number.isNaN(at.getTime()) ? iso.slice(11, 16) : clock24.format(at);
}

/** "7:05 PM" on the agency clock. */
export function formatAgencyTime(iso: string): string {
  // Wall-clock text goes through UTC both ways, so it reads as written.
  const written = !isZonedInstant(iso);
  const at = new Date(written ? `${iso}Z` : iso);
  if (Number.isNaN(at.getTime())) return iso;
  const text = written
    ? at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })
    : clock12.format(at);
  return text.replace(/\u202f/g, " ");
}

/** "Dec 6, 2026" (or "Dec 6" with year: false) on the agency calendar. */
export function formatAgencyDate(iso: string, options: { year?: boolean } = {}): string {
  const at = new Date(`${agencyDay(iso)}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(options.year === false ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** "Dec 6, 7:05 PM Central": for logs and signatures, read from anywhere, so the zone is named. */
export function formatAgencyDateTime(iso: string, options: { year?: boolean } = {}): string {
  if (Number.isNaN(new Date(iso).getTime())) return iso;
  return `${formatAgencyDate(iso, { year: options.year ?? false })}, ${formatAgencyTime(iso)} Central`;
}

/** "12/6/26 7:50 PM": the short stamp on printed signature lines. */
export function printedSignatureStamp(iso: string): string {
  if (Number.isNaN(new Date(iso).getTime())) return iso;
  const [y, m, d] = agencyDay(iso).split("-").map(Number);
  return `${m}/${d}/${String(y).slice(-2)} ${formatAgencyTime(iso)}`;
}

/**
 * A datetime-local value ("2026-12-06T19:00") read as agency time. A manager
 * in another state typing 7:00 PM means 7:00 PM at the house.
 */
export function agencyInputToIso(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!m) return null;
  const ms = zonedWallTimeMs(m[1], Number(m[2]) * 60 + Number(m[3]), AGENCY_TIME_ZONE);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** An instant as a datetime-local value on the agency clock. */
export function isoToAgencyInput(iso: string): string {
  return Number.isNaN(new Date(iso).getTime()) ? "" : `${agencyDay(iso)}T${agencyClockHHMM(iso)}`;
}
