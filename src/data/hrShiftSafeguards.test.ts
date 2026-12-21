/**
 * T585 / T604 at the data layer (local store; the hosted store runs the
 * same check before the hr_shifts_guard trigger refuses the write).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHrStore } from "./hrStore";
import { ShiftOverlapError } from "./shiftSafeguards";
import { checkAssignment, planBulkRows } from "../features/coverage/scheduleChecks";
import { DEFAULT_OVERTIME_LINES } from "./rules";

function futureAt(daysAhead: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

let agencySeq = 0;
function freshStore(userId = "hm-1") {
  agencySeq += 1;
  return createHrStore({ agencyId: `agency-d72-${agencySeq}-${Date.now()}`, userId, roleKey: "house_manager" });
}

const base = {
  siteId: "maple",
  title: "Day",
  status: "published" as const,
  notes: null,
};

test("T585: the store refuses an overlapping shift for the same person unless a reason is recorded", async () => {
  const store = freshStore();
  const first = await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) });
  await assert.rejects(
    store.createShift({ ...base, siteId: "oak", staffId: "dsp-1", startsAt: futureAt(3, 12), endsAt: futureAt(3, 20) }),
    (err: unknown) => err instanceof ShiftOverlapError && err.conflicts[0]?.id === first.id,
  );
  // Back to back is fine; another person is fine; a draft overlap counts too.
  await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(3, 16), endsAt: futureAt(3, 22) });
  await store.createShift({ ...base, staffId: "dsp-2", startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) });
  const kept = await store.createShift({
    ...base,
    siteId: "oak",
    staffId: "dsp-1",
    startsAt: futureAt(3, 12),
    endsAt: futureAt(3, 20),
    overlapReason: "Covering a sick call until relief arrives",
  });
  assert.equal(kept.overlapReason, "Covering a sick call until relief arrives");
  assert.match(kept.notes ?? "", /Overlap reason: Covering a sick call/);
});

test("T585: moving a shift onto the person's other shift is refused; cancelling never is", async () => {
  const store = freshStore();
  await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(4, 8), endsAt: futureAt(4, 16) });
  const evening = await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(4, 16), endsAt: futureAt(4, 23) });
  await assert.rejects(store.updateShift(evening.id, { startsAt: futureAt(4, 14) }), ShiftOverlapError);
  const cancelled = await store.updateShift(evening.id, { status: "cancelled" });
  assert.equal(cancelled.status, "cancelled");
});

test("T604: only the person on a published shift can tap Got it; a change clears it", async () => {
  const manager = freshStore("hm-1");
  const shift = await manager.createShift({ ...base, staffId: "hm-1", startsAt: futureAt(5, 8), endsAt: futureAt(5, 16) });
  const seen = await manager.acknowledgeShift!(shift.id);
  assert.ok(seen.acknowledgedAt);
  const moved = await manager.updateShift(shift.id, { startsAt: futureAt(5, 9), endsAt: futureAt(5, 17) });
  assert.equal(moved.acknowledgedAt, null);
  const other = await manager.createShift({ ...base, staffId: "dsp-9", startsAt: futureAt(6, 8), endsAt: futureAt(6, 16) });
  await assert.rejects(manager.acknowledgeShift!(other.id), /Only the person on this shift/);
});

const LINES = DEFAULT_OVERTIME_LINES;

test("T586: the coverage board asks for a reason before publishing a NOT READY person, and bulk fills skip them", () => {
  const check = checkAssignment({
    shiftId: null,
    staffId: "dsp-new",
    staffName: "Sam",
    startsAt: futureAt(2, 8),
    endsAt: futureAt(2, 16),
    agencyShifts: [],
    approvedLeave: [],
    uncleared: false,
    lines: LINES,
    notReady: ["CPR certificate missing"],
  });
  assert.deepEqual(check.needsReason.map((row) => row.kind), ["not_ready"]);
  assert.match(check.needsReason[0].text, /Sam is NOT READY: CPR certificate missing/);
  const plan = planBulkRows({
    rows: [{ staffId: "dsp-new", startsAt: futureAt(2, 8), endsAt: futureAt(2, 16) }],
    agencyShifts: [],
    approvedLeave: [],
    unclearedIds: new Set(),
    lines: LINES,
    nameOf: () => "Sam",
    notReadyIds: new Set(["dsp-new"]),
  });
  assert.equal(plan.keep.length, 0);
  assert.equal(plan.skipped[0].why, "Sam is NOT READY");
});
