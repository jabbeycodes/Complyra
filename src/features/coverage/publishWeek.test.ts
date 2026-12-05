import { test } from "node:test";
import assert from "node:assert/strict";
import { draftShiftsToPublish, publishWeekNotice } from "./publishWeek";
import { recordScheduleChange, shiftActivityDetail } from "./scheduleActivityLog";
import { weekDates } from "./coverageWeek";

const WEEK = weekDates("2026-12-06");

test("X7 (a): only the week's draft shifts are published, in start order", () => {
  const rows = [
    { id: "late", status: "scheduled" as const, startsAt: "2026-12-09T20:00:00Z", endsAt: "2026-12-10T04:00:00Z" },
    { id: "done", status: "published" as const, startsAt: "2026-12-08T12:00:00Z", endsAt: "2026-12-08T20:00:00Z" },
    { id: "early", status: "scheduled" as const, startsAt: "2026-12-07T12:00:00Z", endsAt: "2026-12-07T20:00:00Z" },
    { id: "next-week", status: "scheduled" as const, startsAt: "2026-12-15T12:00:00Z", endsAt: "2026-12-15T20:00:00Z" },
  ];
  assert.deepEqual(draftShiftsToPublish(rows, WEEK).map((row) => row.id), ["early", "late"]);
});

test("X7 (a): an empty or already-published week answers instead of failing", () => {
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: false }), /Nothing to publish yet: this week has no shifts/);
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: true }), /already published/);
  assert.equal(
    publishWeekNotice({ published: 1, weekHasShifts: true }),
    "Published 1 shift for this week. Staff see them on their schedule now.",
  );
  assert.match(publishWeekNotice({ published: 3, weekHasShifts: true }), /^Published 3 shifts/);
});

test("X7 (d): the activity detail names who, where and when in Central time", () => {
  assert.equal(
    shiftActivityDetail({
      who: "A DSP",
      siteName: "Test house",
      startsAt: "2026-12-07T12:00:00Z",
      endsAt: "2026-12-07T20:00:00Z",
    }),
    "A DSP · Test house · Mon, Dec 7 06:00–14:00",
  );
  assert.match(
    shiftActivityDetail({ who: null, siteName: null, startsAt: "2026-12-08T04:00:00Z", endsAt: "2026-12-08T12:00:00Z" }),
    /^Open shift · .* next day$/,
  );
});

test("X7 (d): a failed entry never fails the save, and a written one reloads the workspace", async () => {
  let refreshed = 0;
  const refresh = async () => {
    refreshed += 1;
  };
  await recordScheduleChange(
    { recordScheduleActivity: async () => { throw new Error("offline"); } },
    { action: "shift.created", detail: "x" },
    refresh,
  );
  assert.equal(refreshed, 0);
  await recordScheduleChange({ recordScheduleActivity: async () => {} }, { action: "shift.created", detail: "x" }, refresh);
  assert.equal(refreshed, 1);
});
