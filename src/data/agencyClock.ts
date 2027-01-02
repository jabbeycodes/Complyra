/**
 * A stored instant on the agency's own clock (agencies.timezone), for due
 * times and the notices about them. None set, or one that is not a time zone,
 * reads Central. Only the wording: deadlines are instants and are compared as
 * instants.
 */
import { zoneSuffix } from "./appointmentSafeguards";
import { DEFAULT_APPOINTMENT_TIMEZONE } from "./appointments";

function onAgencyClock(iso: string, agencyTimezone: string | null | undefined, options: Intl.DateTimeFormatOptions) {
  const at = (timeZone: string) => new Date(iso).toLocaleString("en-US", { ...options, timeZone });
  const zone = agencyTimezone || DEFAULT_APPOINTMENT_TIMEZONE;
  try {
    return { text: at(zone), zone };
  } catch {
    return { text: at(DEFAULT_APPOINTMENT_TIMEZONE), zone: DEFAULT_APPOINTMENT_TIMEZONE };
  }
}

/** "Dec 26, 7:05 AM Mountain time"; Central goes unsaid. Same words as private.agency_clock_time. */
export function agencyClockTime(iso: string, agencyTimezone: string | null | undefined): string {
  const { text, zone } = onAgencyClock(iso, agencyTimezone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return text + zoneSuffix(zone);
}

/** "Dec 26": the agency's calendar day. With no time shown, no zone is named. Same words as private.agency_clock_day. */
export function agencyClockDay(iso: string, agencyTimezone: string | null | undefined): string {
  return onAgencyClock(iso, agencyTimezone, { month: "short", day: "numeric" }).text;
}
