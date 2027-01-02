/**
 * When agencies joined, for the operator's Platform page. It is worked out
 * from the agency list the page already has. Days are Central, like the
 * "Signed up" dates on the Agencies page, so a bar and the list it opens agree.
 */
import { agencyDay } from "./agencyDay";
import { addDaysIso } from "./menuRecords";
import type { OperatorAgency } from "./types";

/** Inclusive Central days, "2026-12-01". */
export interface DayRange { from: string; to: string }

export const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;
const utcMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const rangeDays = ({ from, to }: DayRange) => (utcMs(to) - utcMs(from)) / DAY_MS + 1;

/** The problem with these dates, or "". The database applies the same rule. */
export function rangeProblem(range: DayRange): string {
  const days = rangeDays(range);
  if (Number.isNaN(days)) return "Choose both dates.";
  if (days < 1) return "The first date must not be after the last one.";
  if (days > MAX_RANGE_DAYS) return `Choose up to ${MAX_RANGE_DAYS} days.`;
  return "";
}

/** The ready-made periods, ending today. A year is twelve whole calendar months. */
export function presetRanges(today: string): { label: string; range: DayRange }[] {
  const [year, month] = today.split("-").map(Number);
  const yearStart = new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10);
  return [
    { label: "30 days", range: { from: addDaysIso(today, -29), to: today } },
    { label: "90 days", range: { from: addDaysIso(today, -89), to: today } },
    { label: "12 months", range: { from: yearStart, to: today } },
  ];
}

/** Added on a day in the range. An agency with no recorded date never is. */
export function addedWithin(agency: Pick<OperatorAgency, "createdAt">, range: DayRange): boolean {
  if (!agency.createdAt) return false;
  const day = agencyDay(agency.createdAt);
  return day >= range.from && day <= range.to;
}

export interface TrendStep extends DayRange {
  label: string;
  added: number;
  /** Every agency that had joined by the end of this step. */
  total: number;
}

const dayLabel = (day: string) =>
  new Date(utcMs(day)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthLabel = (day: string) =>
  new Date(utcMs(day)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** Day by day up to 31 days, then by calendar month. */
export function agencyTrend(agencies: Pick<OperatorAgency, "createdAt">[], range: DayRange) {
  const steps: TrendStep[] = [];
  if (!rangeProblem(range)) {
    const daily = rangeDays(range) <= 31;
    for (let from = range.from; from <= range.to; from = addDaysIso(steps[steps.length - 1].to, 1)) {
      const [year, month] = from.split("-").map(Number);
      const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
      const to = daily ? from : monthEnd < range.to ? monthEnd : range.to;
      steps.push({
        from,
        to,
        label: daily ? dayLabel(from) : monthLabel(from),
        added: agencies.filter((a) => addedWithin(a, { from, to })).length,
        total: agencies.filter((a) => addedWithin(a, { from: "", to })).length,
      });
    }
  }
  return {
    steps,
    added: steps.reduce((sum, step) => sum + step.added, 0),
    total: steps.at(-1)?.total ?? 0,
    undated: agencies.filter((a) => !a.createdAt).length,
  };
}
