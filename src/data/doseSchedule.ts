/**
 * Where an activated order's dose schedule begins.
 *
 * T490 / D66 (Therap parity): the schedule begins on the ORDER'S START
 * DATE, not at the activation timestamp. The first scheduled dose is the
 * earliest dose time on the start date, judged on the AGENCY clock
 * (America/Chicago, the same clock as dueItemClock and the database's
 * agency-day rules):
 *
 * - Start date today: every dose time today is scheduled, so a dose due
 *   today is recordable today (a time already past reads late / overdue
 *   in the usual way, never "before the first scheduled dose").
 * - Start date in the past (back-dated, or an order discontinued and
 *   re-added with an earlier start): the doses between the start date and
 *   today surface on the MAR as owed, with the usual late / overdue
 *   treatment; none is silently skipped.
 * - Start date in the future: nothing is markable early; the first dose
 *   is the earliest dose time on the start date.
 * - No start date (local rows that predate the field): the activation day
 *   on the agency clock stands in for it.
 * - PRN, or no fixed dose times: nothing is scheduled, so there is no first
 *   dose (null).
 *
 * This replaces the T119 rule ("start at the next due dose after
 * activation"), which keyed the first dose to the activation moment and
 * made a script whose first dose is today unrecordable until tomorrow.
 *
 * The first dose is stamped on the medication's inventory row
 * (med_inventory.first_dose_date / first_dose_time). On hosted, a database
 * trigger stamps it on the order's draft -> active flip, so every client
 * gets the same schedule. Rows without a stamp (meds activated before
 * T119, and meds set up off-order) schedule every slot.
 *
 * The SQL twin is private.med_first_due_dose() in
 * supabase/migrations/20261218030000_t490_first_dose_from_start_date.sql.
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

/**
 * The first scheduled dose of an order: the earliest dose time on its start
 * date (agency clock). `now` only stands in for a missing start date.
 * Null when there is nothing to schedule (PRN / no dose times).
 */
export function firstDueDose(input: {
  doseTimes: readonly string[];
  /** The activation moment; its agency day is used only when there is no start date. */
  now: Date;
  /** The order's start date (YYYY-MM-DD); the schedule begins on it. */
  startDate?: string | null;
  timeZone?: string;
}): FirstDueDose | null {
  const times = [...new Set(input.doseTimes.map((t) => t.trim()).filter(Boolean))].sort(
    (a, b) => minutesOf(a) - minutesOf(b),
  );
  if (times.length === 0) return null;
  const startDate = input.startDate
    ? input.startDate.slice(0, 10)
    : agencyDayMinutes(input.now, input.timeZone).date;
  return { date: startDate, time: times[0] };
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
