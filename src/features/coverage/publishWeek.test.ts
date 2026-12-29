import { test } from "node:test";
import assert from "node:assert/strict";
import { draftShiftsToPublish, publishGatedDrafts, publishWeekNotice } from "./publishWeek";
import type { HrShift } from "../../data/hr";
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
    "A DSP · Test house · Mon, Dec 7, 6:00 AM to 2:00 PM",
  );
  assert.equal(
    shiftActivityDetail({ who: null, siteName: null, startsAt: "2026-12-08T04:00:00Z", endsAt: "2026-12-08T12:00:00Z" }),
    "Open shift · Mon, Dec 7, 10:00 PM to 6:00 AM",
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

test("X7 (a): Publish week runs the publish gate's answer and never bypasses a hold", async () => {
  const shift = (id: string, staffId: string | null) =>
    ({ id, staffId, siteId: "s", title: "Coverage", startsAt: "2030-01-07T12:00:00Z", endsAt: "2030-01-07T20:00:00Z", status: "scheduled", notes: null }) as unknown as HrShift;
  const gate = {
    clear: [shift("clear", "u1")],
    held: [
      { shift: shift("not-ready", "u2"), holds: [{ kind: "not_ready" as const, text: "NOT READY", overridable: true }] },
      { shift: shift("double", "u3"), holds: [{ kind: "overlap" as const, text: "Double booked", overridable: false }] },
      { shift: shift("unchosen", "u4"), holds: [{ kind: "unchecked" as const, text: "Unchecked", overridable: true }] },
    ],
  };
  const writes: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const result = await publishGatedDrafts({
    gate,
    // A double booking cannot be forced through, even when ticked.
    overrideIds: ["not-ready", "double"],
    reason: "Shadowing a cleared staff member",
    update: async (id, patch) => {
      writes.push({ id, patch });
    },
  });
  assert.deepEqual(writes.map((row) => row.id), ["clear", "not-ready"]);
  assert.match(String(writes[1].patch.notes), /Shadowing a cleared staff member/);
  assert.equal(result.published, 2);
  assert.equal(result.held, 2);
  assert.deepEqual([...result.notified].sort(), ["u1", "u2"]);

  // No reason: a ticked hold stays a draft.
  const none = await publishGatedDrafts({ gate, overrideIds: ["not-ready"], reason: "  ", update: async () => {} });
  assert.equal(none.published, 1);
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: true, held: 3 }), /Nothing was published\. 3 stay a draft/);
});
