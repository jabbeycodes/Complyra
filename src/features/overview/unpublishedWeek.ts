/**
 * unpublishedWeek.ts — T561: which homes in the Overview's scope have no
 * published schedule for the current week.
 *
 * A week is "published" for a home when at least one of its shifts that
 * touches the week carries status "published". Draft shifts ("scheduled")
 * are invisible to staff, so a week made only of drafts is still
 * unpublished — the alert counts them so the manager knows the work is
 * saved and only needs publishing. Cancelled shifts never count.
 *
 * Pure: the component fetches the shifts; this decides.
 */
import type { HrShift } from "../../data/hr";
import { shiftTouchesDate, weekDates } from "../coverage/coverageWeek";

export interface UnpublishedWeekHouse {
  siteId: string;
  siteName: string;
  /** Saved-but-unpublished shifts this week at the home. */
  draftCount: number;
}

export function unpublishedWeekHouses(input: {
  sites: Array<{ id: string; name: string }>;
  shifts: Array<Pick<HrShift, "siteId" | "status" | "startsAt" | "endsAt">>;
  weekStart: string;
}): UnpublishedWeekHouse[] {
  const dates = weekDates(input.weekStart);
  const inWeek = input.shifts.filter(
    (shift) =>
      shift.status !== "cancelled" &&
      dates.some((date) => shiftTouchesDate(shift.startsAt, shift.endsAt, date)),
  );
  const out: UnpublishedWeekHouse[] = [];
  for (const site of input.sites) {
    const mine = inWeek.filter((shift) => shift.siteId === site.id);
    if (mine.some((shift) => shift.status === "published")) continue;
    out.push({
      siteId: site.id,
      siteName: site.name,
      draftCount: mine.filter((shift) => shift.status === "scheduled").length,
    });
  }
  return out.sort((a, b) => a.siteName.localeCompare(b.siteName));
}

/** One plain sentence per home, read aloud-friendly. */
export function unpublishedWeekLine(house: UnpublishedWeekHouse): string {
  if (house.draftCount > 0) {
    const shifts = house.draftCount === 1 ? "1 shift is" : `${house.draftCount} shifts are`;
    return `${house.siteName}: ${shifts} saved but not published. Staff cannot see them yet.`;
  }
  return `${house.siteName}: no shifts are published. Staff cannot see when they work.`;
}
