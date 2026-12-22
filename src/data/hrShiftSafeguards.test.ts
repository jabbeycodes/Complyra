/**
 * T585 / T604 at the data layer (local store; the hosted store runs the
 * same check before the hr_shifts_guard trigger refuses the write).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHrStore, SupabaseHrStore } from "./hrStore";
import { ShiftOverlapError, publishGate, publishReadiness } from "./shiftSafeguards";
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

test("T585: a stale overlap reason does not authorize a later move (time or house); a fresh one does", async () => {
  const store = freshStore();
  await store.createShift({ ...base, staffId: "dsp-1", startsAt: futureAt(7, 8), endsAt: futureAt(7, 16) });
  const handOff = await store.createShift({
    ...base,
    siteId: "oak",
    staffId: "dsp-1",
    startsAt: futureAt(7, 15),
    endsAt: futureAt(7, 17),
    overlapReason: "Short hand-off",
  });
  // Moved into a full double-booking: the old reason no longer covers it.
  await assert.rejects(store.updateShift(handOff.id, { startsAt: futureAt(7, 9) }), ShiftOverlapError);
  // Moved to another house: same.
  await assert.rejects(store.updateShift(handOff.id, { siteId: "maple" }), ShiftOverlapError);
  // A notes-only edit keeps the reason and is never re-judged.
  const noted = await store.updateShift(handOff.id, { notes: "Bring keys" });
  assert.equal(noted.overlapReason, "Short hand-off");
  // A fresh reason with the move saves.
  const moved = await store.updateShift(handOff.id, { startsAt: futureAt(7, 9), overlapReason: "Covering training" });
  assert.equal(moved.overlapReason, "Covering training");
});

/** A hosted client that records writes to hr_shifts / hr_shift_swaps and RPC calls. */
function recordingClient(rows: { shift?: Record<string, unknown>; swap?: Record<string, unknown> }) {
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
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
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

test("T585 hosted: a patch carrying only a fresh overlap reason is sent, stamped as new", async () => {
  const { client, writes } = recordingClient({ shift: HOSTED_SHIFT });
  const store = new SupabaseHrStore(client, "ag-1", "hm-1");
  await store.updateShift("s-1", { overlapReason: "Covering a sick call" });
  const sent = writes.find((w) => w.table === "hr_shifts")?.values ?? {};
  assert.equal(sent.overlap_reason, "Covering a sick call");
  assert.ok(typeof sent.overlap_reason_at === "string", "the fresh reason carries a new stamp");
  assert.match(String(sent.notes), /Overlap reason: Covering a sick call/);
});

test("T585 hosted: moving a shift drops the carried-over reason so the trigger re-checks it", async () => {
  const { client, writes } = recordingClient({ shift: HOSTED_SHIFT });
  const store = new SupabaseHrStore(client, "ag-1", "hm-1");
  await store.updateShift("s-1", { startsAt: futureAt(3, 9), endsAt: futureAt(3, 17) });
  const sent = writes.find((w) => w.table === "hr_shifts")?.values ?? {};
  assert.ok("overlap_reason" in sent, "the write names the reason");
  assert.equal(sent.overlap_reason, null);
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
