/**
 * T585 / T604 at the data layer (local store; the hosted store runs the
 * same check before the hr_shifts_guard trigger refuses the write).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHrStore, SupabaseHrStore } from "./hrStore";
import { PastShiftError, ShiftOverlapError, publishGate, publishReadiness } from "./shiftSafeguards";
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

test("the store refuses an overlapping shift for the same person, and no reason changes that", async () => {
  const store = freshStore();
  const first = await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) });
  const clash = { ...base, siteId: "oak", staffId: "dsp-1", startsAt: futureAt(3, 12), endsAt: futureAt(3, 20) };
  await assert.rejects(
    store.createShift(clash),
    (err: unknown) => err instanceof ShiftOverlapError && err.conflicts[0]?.id === first.id,
  );
  // An older client still sending a reason is refused the same way.
  const withReason = { ...clash, overlapReason: "Covering a sick call until relief arrives" };
  await assert.rejects(store.createShift(withReason), ShiftOverlapError);
  await assert.rejects(store.createShift({ ...withReason, status: "scheduled" }), ShiftOverlapError);
  // Back to back is fine; another person is fine.
  await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(3, 16), endsAt: futureAt(3, 22) });
  await store.createShift({ ...base, staffId: "dsp-2", startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) });
});

test("reassigning or publishing onto a double booking is refused even with a reason", async () => {
  const store = freshStore();
  await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) });
  const other = await store.createShift({ ...base, staffId: "dsp-2", startsAt: futureAt(3, 12), endsAt: futureAt(3, 20) });
  const patch = { staffId: "dsp-1", overlapReason: "Short staffed", notes: "Published while NOT READY: Short staffed" };
  await assert.rejects(store.updateShift(other.id, patch), ShiftOverlapError);
  const cancelled = await store.updateShift(other.id, { status: "cancelled", staffId: "dsp-1" });
  await assert.rejects(store.updateShift(cancelled.id, { status: "published", ...patch }), ShiftOverlapError);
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
    readinessOf: (id) => (id === "dsp-new" ? ["CPR certificate missing"] : []),
  });
  assert.equal(plan.keep.length, 0);
  assert.equal(plan.skipped[0].why, "Sam is NOT READY");
});

/* ---------------- Review round 3 (2026-12-21) ---------------- */

test("T586 fails closed: a person whose readiness is not read yet is held back, never published as READY", () => {
  const draft = { id: "s1", staffId: "dsp-1", siteId: "maple", status: "scheduled" as const, startsAt: futureAt(3, 8), endsAt: futureAt(3, 16) };
  // Readiness still loading (or failed): nothing in the verdict map.
  const loading = publishGate({ drafts: [draft], allShifts: [], notReady: new Map(), nameOf: () => "Sam" });
  assert.equal(loading.clear.length, 0);
  assert.deepEqual(loading.held[0].holds.map((hold) => hold.kind), ["unchecked"]);
  assert.equal(loading.held[0].holds[0].overridable, true);
  assert.match(loading.held[0].holds[0].text, /Sam's readiness has not been checked yet/);
  // Explicit null is the same; an empty list is READY.
  assert.equal(publishGate({ drafts: [draft], allShifts: [], notReady: new Map([["dsp-1", null]]), nameOf: () => "Sam" }).clear.length, 0);
  assert.equal(publishGate({ drafts: [draft], allShifts: [], notReady: new Map([["dsp-1", []]]), nameOf: () => "Sam" }).clear.length, 1);
  // The verdict-map reader: missing = null, ready = [], not ready = reasons.
  const byStaff = new Map([
    ["ok", { verdict: "ready", reasons: [] as string[] }],
    ["no", { verdict: "not_ready", reasons: ["CPR"] }],
  ]);
  assert.equal(publishReadiness(byStaff, "absent", String), null);
  assert.deepEqual(publishReadiness(byStaff, "ok", String), []);
  assert.deepEqual(publishReadiness(byStaff, "no", String), ["CPR"]);
});

test("T586 fails closed on the coverage board: unchecked needs a reason and bulk fills skip the person", () => {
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
    notReady: null,
  });
  assert.deepEqual(check.needsReason.map((row) => row.kind), ["unchecked"]);
  const plan = planBulkRows({
    rows: [{ staffId: "dsp-new", startsAt: futureAt(2, 8), endsAt: futureAt(2, 16) }],
    agencyShifts: [],
    approvedLeave: [],
    unclearedIds: new Set(),
    lines: LINES,
    nameOf: () => "Sam",
    readinessOf: () => null,
  });
  assert.equal(plan.keep.length, 0);
  assert.equal(plan.skipped[0].why, "Sam's readiness is not checked yet");
});

/* ---------------- Past shifts (sim 2026-12-23) ---------------- */

test("a shift that has ended changes only as a correction, with the reason kept", async () => {
  const store = freshStore();
  const worked = await store.createShift({
    ...base, notes: "Bring keys", staffId: "dsp-1", startsAt: futureAt(-3, 8), endsAt: futureAt(-3, 16), correctionReason: "Entered late",
  });
  for (const patch of [
    { staffId: "dsp-2" },
    { startsAt: futureAt(-3, 9) },
    { siteId: "oak" },
    { status: "cancelled" as const },
    { staffId: "dsp-2", correctionReason: "   " },
  ]) {
    await assert.rejects(store.updateShift(worked.id, patch), PastShiftError, JSON.stringify(patch));
  }
  await assert.rejects(store.deleteShift(worked.id), PastShiftError);
  // Notes are not who, when or where: time-off coverage annotates past shifts.
  await store.updateShift(worked.id, { notes: "Bring keys" });
  const fixed = await store.updateShift(worked.id, { staffId: "dsp-2", correctionReason: " Riley covered this one " });
  assert.equal(fixed.staffId, "dsp-2");
  assert.equal(fixed.correctionReason, "Riley covered this one");
  assert.equal(fixed.notes, "Bring keys · Past shift corrected: Riley covered this one");
  // The reason covers one correction, not the next.
  await assert.rejects(store.updateShift(worked.id, { staffId: "dsp-3" }), PastShiftError);
});

test("nobody is written onto a past shift, and a correction cannot double-book", async () => {
  const store = freshStore();
  const past = { ...base, staffId: "dsp-1", startsAt: futureAt(-2, 8), endsAt: futureAt(-2, 16) };
  await assert.rejects(store.createShift(past), PastShiftError);
  await store.createShift({ ...past, correctionReason: "Left off the schedule" });
  await assert.rejects(store.createShift({ ...past, siteId: "oak", correctionReason: "Also here" }), ShiftOverlapError);
  // A coming shift cannot be slid into the past either.
  const next = await store.createShift({ ...base, staffId: "dsp-2", startsAt: futureAt(2, 8), endsAt: futureAt(2, 16) });
  await assert.rejects(store.updateShift(next.id, { startsAt: futureAt(-2, 8), endsAt: futureAt(-2, 16) }), PastShiftError);
});

test("a shift under way can still be handed over without a correction", async () => {
  const store = freshStore();
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const live = await store.createShift({ ...base, staffId: "dsp-1", startsAt: at(-2), endsAt: at(4) });
  assert.equal((await store.updateShift(live.id, { staffId: "dsp-2" })).staffId, "dsp-2");
});

/** A hosted client that records writes to hr_shifts / hr_shift_swaps and RPC calls. */
function recordingClient(rows: { shift?: Record<string, unknown>; swap?: Record<string, unknown>; listed?: Array<Record<string, unknown>> }) {
  const writes: Array<{ table: string; values: Record<string, unknown> }> = [];
  const rpcs: Array<{ name: string; args: Record<string, unknown> }> = [];
  const from = (table: string) => {
    let wrote: Record<string, unknown> | null = null;
    const row = () => (table === "hr_shift_swaps" ? rows.swap : rows.shift) ?? null;
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "neq", "lt", "gt", "order"]) chain[name] = () => chain;
    chain.update = (values: Record<string, unknown>) => {
      wrote = values;
      writes.push({ table, values });
      return chain;
    };
    chain.single = async () => ({ data: wrote ? { ...row(), ...wrote } : row(), error: null });
    chain.maybeSingle = async () => ({ data: row(), error: null });
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows.listed ?? [], error: null }).then(ok);
    return chain;
  };
  const client = {
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return { data: [{ ...rows.swap, status: "approved" }], error: null };
    },
  } as unknown as SupabaseClient;
  return { client, writes, rpcs };
}

const HOSTED_SHIFT = {
  id: "s-1",
  agency_id: "ag-1",
  site_id: "maple",
  staff_id: "dsp-1",
  title: "Day",
  starts_at: futureAt(3, 8),
  ends_at: futureAt(3, 16),
  status: "published",
  notes: null,
  created_by: "hm-1",
  overlap_reason: "Old reason",
};

test("hosted: a move never sends an overlap reason, and a clash is refused before the write", async () => {
  const { client, writes } = recordingClient({ shift: HOSTED_SHIFT });
  const store = new SupabaseHrStore(client, "ag-1", "hm-1");
  const patch = { startsAt: futureAt(3, 9), endsAt: futureAt(3, 17), overlapReason: "Covering a sick call" };
  await store.updateShift("s-1", patch);
  const sent = writes.find((w) => w.table === "hr_shifts")?.values ?? {};
  assert.ok(!("overlap_reason" in sent));
  assert.doesNotMatch(String(sent.notes ?? ""), /Covering a sick call/);

  const busy = recordingClient({ shift: HOSTED_SHIFT, listed: [{ ...HOSTED_SHIFT, id: "s-2" }] });
  await assert.rejects(new SupabaseHrStore(busy.client, "ag-1", "hm-1").updateShift("s-1", patch), ShiftOverlapError);
  assert.equal(busy.writes.length, 0);
});

test("hosted: a past shift is refused without a reason; with one, the reason is sent for the audit log", async () => {
  const past = { ...HOSTED_SHIFT, overlap_reason: null, starts_at: futureAt(-3, 8), ends_at: futureAt(-3, 16) };
  const { client, writes } = recordingClient({ shift: past });
  const store = new SupabaseHrStore(client, "ag-1", "hm-1");
  await assert.rejects(store.updateShift("s-1", { staffId: "dsp-2" }), PastShiftError);
  assert.equal(writes.length, 0);
  await store.updateShift("s-1", { staffId: "dsp-2", correctionReason: "Riley covered" });
  const sent = writes[0].values;
  assert.equal(sent.correction_reason, "Riley covered");
  assert.ok(typeof sent.correction_reason_at === "string");
  assert.match(String(sent.notes), /Past shift corrected: Riley covered/);
});

test("Swap approval is one transactional RPC: no separate shift writes the client could leave half-done", async () => {
  const swap = {
    id: "w-1",
    agency_id: "ag-1",
    requester_id: "dsp-1",
    offered_shift_id: "s-1",
    requested_shift_id: "s-2",
    target_staff_id: "dsp-2",
    status: "pending",
    created_at: futureAt(0, 8),
    updated_at: futureAt(0, 8),
  };
  const { client, writes, rpcs } = recordingClient({ swap, shift: HOSTED_SHIFT });
  const store = new SupabaseHrStore(client, "ag-1", "hm-1");
  const decided = await store.decideShiftSwap("w-1", true, "hm-1", " Family event ");
  assert.deepEqual(rpcs.map((call) => call.name), ["approve_shift_swap"]);
  assert.deepEqual(rpcs[0].args, { p_swap_id: "w-1", p_note: "Family event" });
  assert.equal(writes.filter((w) => w.table === "hr_shifts").length, 0);
  assert.equal(decided.status, "approved");
});

test("Swap approval (local) is all or nothing: a clash found part-way changes nothing", async () => {
  const store = freshStore("dsp-a");
  const offered = await store.createShift({ ...base, staffId: "dsp-a", startsAt: futureAt(8, 8), endsAt: futureAt(8, 16) });
  const requested = await store.createShift({ ...base, staffId: "dsp-b", startsAt: futureAt(9, 8), endsAt: futureAt(9, 16) });
  const swap = await store.createShiftSwap({
    offeredShiftId: offered.id,
    requestedShiftId: requested.id,
    targetStaffId: "dsp-b",
  });
  // After the request, the other person picks up a shift that clashes with
  // the one they would receive.
  await store.createShift({ ...base, siteId: "oak", staffId: "dsp-b", startsAt: futureAt(8, 10), endsAt: futureAt(8, 12) });
  await assert.rejects(store.decideShiftSwap(swap.id, true, "hm-1"), ShiftOverlapError);
  const after = await store.listShifts(futureAt(7, 0), futureAt(11, 0));
  assert.equal(after.find((s) => s.id === offered.id)?.staffId, "dsp-a", "the offered shift is never left open");
  assert.equal(after.find((s) => s.id === requested.id)?.staffId, "dsp-b");
  const [still] = await store.listShiftSwaps({ status: "pending" });
  assert.equal(still?.id, swap.id, "the swap is still pending");
});
