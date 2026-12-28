/**
 * unpublishedWeek.ts — T561: which homes in the Overview's scope have no
 * published schedule for the current week.
 *
 * T590 (sim 2026-12-21): the alert is GRADED, not binary. A home is
 * listed while it has no published shift OR still holds drafts — so
 * publishing one shift of seven no longer clears the warning. Each line
 * says how many are published and how many drafts staff cannot see.
 * Draft shifts ("scheduled") are invisible to staff; cancelled shifts
 * never count.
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
  /** Published shifts this week at the home (T590). */
  publishedCount: number;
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
    const publishedCount = mine.filter((shift) => shift.status === "published").length;
    const draftCount = mine.filter((shift) => shift.status === "scheduled").length;
    if (publishedCount > 0 && draftCount === 0) continue;
    out.push({ siteId: site.id, siteName: site.name, draftCount, publishedCount });
  }
  return out.sort((a, b) => a.siteName.localeCompare(b.siteName));
}

/** One plain sentence per home, read aloud-friendly. */
export function unpublishedWeekLine(house: UnpublishedWeekHouse): string {
  if (house.publishedCount > 0 && house.draftCount > 0) {
    const total = house.publishedCount + house.draftCount;
    const drafts = house.draftCount === 1 ? "1 draft" : `${house.draftCount} drafts`;
    return `${house.siteName}: ${house.publishedCount} of ${total} shifts published. ${drafts} staff cannot see yet.`;
  }
  if (house.draftCount > 0) {
    const shifts = house.draftCount === 1 ? "1 shift is" : `${house.draftCount} shifts are`;
    return `${house.siteName}: ${shifts} saved but not published. Staff cannot see them yet.`;
  }
  return `${house.siteName}: no shifts are published. Staff cannot see when they work.`;
}
