import { useEntryState } from "../../navigation/entryState";
import { addIsoDays, currentWeekStart } from "./coverageWeek";

const WEEK_MS = 7 * 86_400_000;
const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** Weeks from this one to the week starting on `date`; 0 when it is unreadable. */
export function weeksFromNow(date: unknown, thisWeek = currentWeekStart()): number {
  const weeks = typeof date === "string" ? Math.round((noon(date) - noon(thisWeek)) / WEEK_MS) : 0;
  return Number.isFinite(weeks) ? weeks : 0;
}

/**
 * The week a schedule shows, as weeks from this one, kept through a reload and
 * Back. What is kept is the week's date, so a picked week stays that week when
 * the calendar turns; "this week" is kept as nothing, so it moves on.
 */
export function useWeekOffset(screen: string) {
  const [kept, setKept] = useEntryState<string | null>(`${screen}.week`, null);
  const setWeekOffset = (next: number | ((offset: number) => number)) =>
    setKept((before) => {
      const offset = typeof next === "function" ? next(weeksFromNow(before)) : next;
      return offset === 0 ? null : addIsoDays(currentWeekStart(), offset * 7);
    });
  return [weeksFromNow(kept), setWeekOffset] as const;
}
