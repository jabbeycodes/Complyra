/**
 * Publishing a week (X7 a). A shift is either a draft ("scheduled", which
 * staff do not see yet) or published. The Scheduling board writes its own
 * rows as published; drafts come from the Employee Hub's Team Schedule.
 * "Publish week" flips every draft on the shown week to published.
 *
 * The control is always offered while a week is shown, empty or not, and
 * stays after saves: an empty or already-published week answers with a
 * notice instead of being disabled or hidden.
 */
import type { HrShift } from "../../data/hr";
import { shiftTouchesDate } from "./coverageWeek";

/** The draft shifts on the given week's dates, in start order. */
export function draftShiftsToPublish(
  shifts: readonly Pick<HrShift, "id" | "status" | "startsAt" | "endsAt">[],
  dates: readonly string[],
): Array<Pick<HrShift, "id" | "status" | "startsAt" | "endsAt">> {
  return shifts
    .filter(
      (row) =>
        row.status === "scheduled" &&
        dates.some((date) => shiftTouchesDate(row.startsAt, row.endsAt, date)),
    )
    .sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0));
}

/** What the board says after Publish week. */
export function publishWeekNotice(input: { published: number; weekHasShifts: boolean }): string {
  if (input.published > 0) {
    const noun = input.published === 1 ? "shift" : "shifts";
    return `Published ${input.published} ${noun} for this week. Staff see them on their schedule now.`;
  }
  return input.weekHasShifts
    ? "Nothing to publish: every shift on this week is already published."
    : "Nothing to publish yet: this week has no shifts. Add someone, fill the open hours, or use last week first.";
}
