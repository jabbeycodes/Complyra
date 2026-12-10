/**
 * T119: where an activated order's dose schedule begins.
 *
 * Activating a medication order starts its MAR schedule at the NEXT DUE
 * DOSE. A dose time that already passed on the activation day is never
 * scheduled, so it is never "due", "overdue", "unmarked" or "no record".
 * The first dose is worked out on the AGENCY clock (America/Chicago, the
 * same clock as dueItemClock and the database's agency-day rules), never
 * on UTC or the viewer's device clock:
 *
 * - The order starts in the future (its start date is after the agency's
 *   today): the first dose is the earliest dose time on the start date.
 * - Otherwise, a dose time still ahead of now (or at the current minute)
 *   today is the first dose. An order activated before today's first time
 *   keeps all of today's doses.
 * - Every dose time today has passed: the first dose is the earliest dose
 *   time tomorrow.
 * - PRN, or no fixed dose times: nothing is scheduled, so there is no first
 *   dose (null). A PRN medication can be given and logged from activation;
 *   it never has scheduled slots to back-fill.
 *
 * The first dose is stamped on the medication's inventory row
 * (med_inventory.first_dose_date / first_dose_time). On hosted, a database
 * trigger stamps it on the order's draft -> active flip using the database
 * clock, so every client gets the same schedule. Rows without a stamp
 * (every medication activated before T119, and meds set up off-order)
 * schedule every slot as before.
 *
 * The SQL twin is private.med_first_due_dose() in
 * supabase/migrations/20261210120000_med_activation_next_due_dose.sql.
 */

export const DOSE_SCHEDULE_TIME_ZONE = "America/Chicago";

/** The first scheduled dose of an activated order (null fields = no cutoff). */
export interface DoseScheduleStart {
  firstDoseDate?: string | null;
  firstDoseTime?: string | null;
}

export interface FirstDueDose {
  date: string;
  time: string;
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** The agency-clock calendar day and minute of `now`. */
export function agencyDayMinutes(
  now: Date,
  timeZone = DOSE_SCHEDULE_TIME_ZONE,
): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    minutes: (Number(read("hour")) % 24) * 60 + Number(read("minute")),
  };
}

function nextIsoDay(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  return next.toISOString().slice(0, 10);
}

/**
 * The next due dose for a schedule activated at `now` (agency clock).
 * Null when there is nothing to schedule (PRN / no dose times).
 */
export function firstDueDose(input: {
  doseTimes: readonly string[];
  now: Date;
  /** The order's start date; a future start date moves the first dose there. */
  startDate?: string | null;
  timeZone?: string;
}): FirstDueDose | null {
  const times = [...new Set(input.doseTimes.map((t) => t.trim()).filter(Boolean))].sort(
    (a, b) => minutesOf(a) - minutesOf(b),
  );
  if (times.length === 0) return null;
  const clock = agencyDayMinutes(input.now, input.timeZone);
  const startDate = input.startDate ? input.startDate.slice(0, 10) : null;
  if (startDate && startDate > clock.date) return { date: startDate, time: times[0] };
  const later = times.find((t) => minutesOf(t) >= clock.minutes);
  if (later) return { date: clock.date, time: later };
  return { date: nextIsoDay(clock.date), time: times[0] };
}

/** True when the dose slot (agency day + HH:MM) is on the schedule. */
export function doseSlotScheduled(
  start: DoseScheduleStart | null | undefined,
  doseDate: string,
  doseTime: string,
): boolean {
  const firstDate = start?.firstDoseDate ? start.firstDoseDate.slice(0, 10) : null;
  if (!firstDate) return true;
  const day = doseDate.slice(0, 10);
  if (day > firstDate) return true;
  if (day < firstDate) return false;
  if (!start?.firstDoseTime) return true;
  return minutesOf(doseTime) >= minutesOf(start.firstDoseTime);
}

/** The dose times scheduled on one agency day (all of them unless it's the first day). */
export function scheduledDoseTimesOn(
  doseTimes: readonly string[],
  start: DoseScheduleStart | null | undefined,
  doseDate: string,
): string[] {
  return doseTimes.filter((time) => doseSlotScheduled(start, doseDate, time));
}
