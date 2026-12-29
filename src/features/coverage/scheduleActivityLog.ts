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
import { shiftWhen } from "../../data/shiftSafeguards";

type ActivityApi = {
  recordScheduleActivity?: (input: ScheduleActivityInput) => Promise<void>;
};

/** The words the database trigger and the save notices use: "A DSP · Test house · Mon, Dec 7, 6:00 AM to 2:00 PM". */
export function shiftActivityDetail(input: {
  who: string | null;
  siteName: string | null | undefined;
  startsAt: string;
  endsAt: string;
}): string {
  return [input.who ?? "Open shift", input.siteName || null, shiftWhen(input.startsAt, input.endsAt)]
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
