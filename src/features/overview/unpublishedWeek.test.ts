import { test } from "node:test";
import assert from "node:assert/strict";
import type { HrShift } from "../../data/hr";
import { unpublishedWeekHouses, unpublishedWeekLine } from "./unpublishedWeek";

const sites = [
  { id: "cedar", name: "Cedar House" },
  { id: "willow", name: "Willow House" },
  { id: "juniper", name: "Juniper House" },
];
const WEEK = "2026-12-20"; // Sunday

function shift(siteId: string, status: HrShift["status"], day = "2026-12-22") {
  return { siteId, status, startsAt: `${day}T14:00:00.000Z`, endsAt: `${day}T22:00:00.000Z` };
}

test("T561: a home with no published shift this week is listed, with its saved drafts counted", () => {
  const houses = unpublishedWeekHouses({
    sites,
    weekStart: WEEK,
    shifts: [
      shift("cedar", "published"),
      shift("willow", "scheduled"),
      shift("willow", "scheduled", "2026-12-23"),
      shift("juniper", "cancelled"),
      shift("juniper", "published", "2026-12-29"), // next week does not count
    ],
  });
  assert.deepEqual(
    houses.map((house) => [house.siteName, house.draftCount]),
    [
      ["Juniper House", 0],
      ["Willow House", 2],
    ],
  );
  assert.equal(
    unpublishedWeekLine(houses[1]),
    "Willow House: 2 shifts are saved but not published. Staff cannot see them yet.",
  );
  assert.equal(
    unpublishedWeekLine(houses[0]),
    "Juniper House: no shifts are published. Staff cannot see when they work.",
  );
});

test("T561: every home published means no alert", () => {
  const houses = unpublishedWeekHouses({
    sites: sites.slice(0, 1),
    weekStart: WEEK,
    shifts: [shift("cedar", "published")],
  });
  assert.deepEqual(houses, []);
});

test("T590: the warning is graded — one published shift does not clear a week of drafts", () => {
  const houses = unpublishedWeekHouses({
    sites: sites.slice(0, 1),
    weekStart: WEEK,
    shifts: [
      shift("cedar", "published"),
      shift("cedar", "scheduled", "2026-12-23"),
      shift("cedar", "scheduled", "2026-12-24"),
      shift("cedar", "scheduled", "2026-12-25"),
    ],
  });
  assert.equal(houses.length, 1);
  assert.equal(houses[0].publishedCount, 1);
  assert.equal(houses[0].draftCount, 3);
  assert.equal(
    unpublishedWeekLine(houses[0]),
    "Cedar House: 1 of 4 shifts published. 3 drafts staff cannot see yet.",
  );
});
