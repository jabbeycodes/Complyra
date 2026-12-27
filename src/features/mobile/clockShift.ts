/** T659: the shift, home and time zone the phone's time clock names. */
import type { HrShift } from "../../data/hr";
import { centralTodayIso } from "./mar";
import { shiftTimeLabel } from "./scheduling";

/** The person's published shift running now, else their next one today. */
export function shiftForClock(
  shifts: readonly HrShift[],
  staffId: string,
  now: Date = new Date(),
): HrShift | null {
  const today = centralTodayIso(now);
  const mine = shifts
    .filter(
      (row) =>
        row.staffId === staffId &&
        row.status === "published" &&
        Date.parse(row.endsAt) > now.getTime() &&
        // A shift already running may have begun yesterday.
        (Date.parse(row.startsAt) <= now.getTime() || centralTodayIso(new Date(row.startsAt)) === today),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return mine[0] ?? null;
}

export function clockShiftText(input: {
  shift: HrShift | null;
  homeName: string | null;
  failed: boolean;
}): string {
  const { shift, homeName, failed } = input;
  if (failed) return "Your schedule could not be checked.";
  if (!shift) return "No shift on your schedule today.";
  return `Your shift: ${shiftTimeLabel(shift.startsAt, shift.endsAt)} Central${homeName ? ` at ${homeName}` : ""}.`;
}
