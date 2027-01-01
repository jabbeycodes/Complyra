import { test } from "node:test";
import assert from "node:assert/strict";
import { draftShiftsToPublish, publishGatedDrafts, publishWeekNotice } from "./publishWeek";
import type { HrShift } from "../../data/hr";
import { refreshScheduleActivity } from "./scheduleActivityLog";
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
});

test("T808: a week with nothing to publish still names the shifts nobody covers", () => {
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: false, uncovered: 13 }), /^Nothing to publish yet.* Not covered: 13 shifts\.$/);
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: true, uncovered: 1 }), /already published\. Not covered: 1 shift\.$/);
  assert.doesNotMatch(publishWeekNotice({ published: 0, weekHasShifts: true, uncovered: 0 }), /Not covered/);
});

test("X7 review: Publish week says staff can see the shifts, never that anyone was notified", () => {
  assert.equal(
    publishWeekNotice({ published: 1, weekHasShifts: true }),
    "Published 1 shift for this week. Staff can see it on their schedule now.",
  );
  assert.equal(
    publishWeekNotice({ published: 3, weekHasShifts: true, held: 1 }),
    "Published 3 shifts for this week. Staff can see them on their schedule now. 1 stays a draft.",
  );
  for (const notice of [
    publishWeekNotice({ published: 1, weekHasShifts: true }),
    publishWeekNotice({ published: 5, weekHasShifts: true, held: 2 }),
  ]) {
    assert.doesNotMatch(notice, /notif|told/i);
  }
});

test("X7 (d): after a save the screen only reloads the workspace; a failed reload is not an error", async () => {
  let refreshed = 0;
  await refreshScheduleActivity(async () => {
    refreshed += 1;
  });
  assert.equal(refreshed, 1);
  await refreshScheduleActivity(async () => {
    throw new Error("offline");
  });
  await refreshScheduleActivity(null);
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

  // No reason: a ticked hold stays a draft.
  const none = await publishGatedDrafts({ gate, overrideIds: ["not-ready"], reason: "  ", update: async () => {} });
  assert.equal(none.published, 1);
  assert.match(publishWeekNotice({ published: 0, weekHasShifts: true, held: 3 }), /Nothing was published\. 3 stay a draft/);
});

test("X7 review: a refused publish is never called an already-published week", () => {
  assert.equal(
    publishWeekNotice({ published: 0, weekHasShifts: true, failed: 2 }),
    "Nothing was published. 2 shifts could not be published and stay drafts; the reason is shown above.",
  );
  assert.equal(
    publishWeekNotice({ published: 0, weekHasShifts: true, held: 1, failed: 1 }),
    "Nothing was published. 1 stays a draft. 1 shift could not be published and stays a draft; the reason is shown above.",
  );
  assert.equal(
    publishWeekNotice({ published: 2, weekHasShifts: true, failed: 1 }),
    "Published 2 shifts for this week. Staff can see them on their schedule now. 1 shift could not be published and stays a draft; the reason is shown above.",
  );
  for (const failed of [1, 3]) {
    assert.doesNotMatch(publishWeekNotice({ published: 0, weekHasShifts: true, failed }), /already published|nothing to publish/i);
  }
});
