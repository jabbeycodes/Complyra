/**
 * The scheduling surfaces' side of X7 (d): after a shift write lands in
 * the HR store, write its Activity log entry through the api (the same
 * audit row every other module writes) and reload the workspace so the
 * Activity log shows it without a page reload.
 *
 * The shift is already saved when this runs, so a failed entry never
 * turns the save into an error: the caller's save stays a success.
 */
import type { ScheduleActivityInput } from "../../data/scheduleActivity";
import { chicagoWallClock, dayHeading } from "./coverageWeek";

type ActivityApi = {
  recordScheduleActivity?: (input: ScheduleActivityInput) => Promise<void>;
};

/** "Mon, Dec 7 06:00–14:00" in Central; an end past midnight says so. */
export function shiftWhenLabel(startsAt: string, endsAt: string): string {
  const start = chicagoWallClock(startsAt);
  const end = chicagoWallClock(endsAt);
  const nextDay = end.date !== start.date ? " next day" : "";
  return `${dayHeading(start.date)} ${start.hhmm}–${end.hhmm}${nextDay}`;
}

/** "A DSP · Test house · Mon, Dec 7 06:00–14:00". */
export function shiftActivityDetail(input: {
  who: string | null;
  siteName: string | null | undefined;
  startsAt: string;
  endsAt: string;
}): string {
  return [input.who ?? "Open shift", input.siteName || null, shiftWhenLabel(input.startsAt, input.endsAt)]
    .filter(Boolean)
    .join(" · ");
}

export async function recordScheduleChange(
  api: ActivityApi | null | undefined,
  input: ScheduleActivityInput,
  refresh?: (() => Promise<void>) | null,
): Promise<void> {
  if (!api?.recordScheduleActivity) return;
  try {
    await api.recordScheduleActivity(input);
  } catch {
    return;
  }
  if (refresh) await refresh().catch(() => {});
}
