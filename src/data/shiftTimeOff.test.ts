/**
 * Approved time off at the data layer: the local store refuses what the
 * hosted trigger refuses (20261225220000_shift_time_off_guard.sql), and both
 * stores hand over the written reason the screens collect.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addIsoDays, chicagoShiftInstants } from "../features/coverage/coverageWeek";
import { checkAssignment, planBulkRows } from "../features/coverage/scheduleChecks";
import { buildRequestDays, type HrTimeOffRequest } from "./hr";
import { createHrStore, SupabaseHrStore } from "./hrStore";
import { DEFAULT_OVERTIME_LINES } from "./rules";
import {
  TimeOffConflictError,
  approvedTimeOffDuring,
  centralToday,
  notesWithPublishOverride,
  publishGate,
} from "./shiftSafeguards";

// The two people's stores share one browser's storage, as in the demo.
const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    setItem: (key: string, value: string) => saved.set(key, value),
    getItem: (key: string) => saved.get(key) ?? null,
    removeItem: (key: string) => saved.delete(key),
  },
});

const day = (n: number) => addIsoDays(centralToday(), n);
const span = (n: number, start: string, end: string) => chicagoShiftInstants(day(n), start, end);
const off = (startsOn: string, endsOn = startsOn, status: HrTimeOffRequest["status"] = "approved") =>
  ({ staffId: "dsp-1", status, startsOn, endsOn });

let seq = 0;
/** A manager's store, and a way to approve time off for the DSP through the real request flow. */
async function agency(leaves: [string, string][] = [[day(10), day(11)]]) {
  seq += 1;
  const agencyId = `agency-toff-${seq}`;
  const store = createHrStore({ agencyId, userId: "hm-1", roleKey: "house_manager" });
  const approve = async (startsOn: string, endsOn: string) => {
    // A fresh handle, as a page load would be: a held one keeps its own copy of the requests.
    const dsp = createHrStore({ agencyId, userId: "dsp-1", roleKey: "dsp" });
    const asked = await dsp.createTimeOffRequest({ kind: "unpaid", startsOn, endsOn, reason: "", days: buildRequestDays(startsOn, endsOn) });
    await store.decideTimeOffRequest(asked.id, true);
  };
  for (const [from, to] of leaves) await approve(from, to);
  return { store, approve };
}
const base = { siteId: "maple", staffId: "dsp-1", title: "Day", status: "published" as const, notes: null };

test("time off is counted on the agency clock: every day the shift touches, not the one it ends at midnight on", () => {
  const rows = [off("2027-01-12", "2027-01-13")];
  const during = (date: string, start: string, end: string, staffId = "dsp-1") =>
    approvedTimeOffDuring(rows, staffId, chicagoShiftInstants(date, start, end));
  assert.equal(during("2027-01-12", "07:00", "15:00"), true);
  assert.equal(during("2027-01-11", "23:00", "07:00"), true);
  assert.equal(during("2027-01-11", "16:00", "00:00"), false);
  assert.equal(during("2027-01-14", "07:00", "15:00"), false);
  assert.equal(during("2027-01-12", "07:00", "15:00", "dsp-2"), false);
  assert.equal(approvedTimeOffDuring([off("2027-01-12", "2027-01-12", "pending")], "dsp-1", chicagoShiftInstants("2027-01-12", "07:00", "15:00")), false);
});

test("the store refuses a shift on approved time off without a reason, and keeps the reason with one", async () => {
  const { store } = await agency();
  await assert.rejects(store.createShift({ ...base, ...span(10, "08:00", "16:00") }), TimeOffConflictError);
  await assert.rejects(store.createShift({ ...base, ...span(10, "08:00", "16:00"), timeOffReason: "  " }), TimeOffConflictError);
  await assert.rejects(store.createShift({ ...base, ...span(10, "08:00", "16:00"), status: "scheduled" }), TimeOffConflictError);
  const saved = await store.createShift({ ...base, ...span(10, "08:00", "16:00"), timeOffReason: " Offered to come in " });
  assert.equal(saved.timeOffReason, "Offered to come in");
  await store.createShift({ ...base, ...span(12, "08:00", "16:00") });
});

test("a recorded reason covers that person and time only", async () => {
  const { store } = await agency();
  const shift = await store.createShift({ ...base, ...span(10, "08:00", "16:00"), status: "scheduled", timeOffReason: "Offered" });
  assert.equal((await store.updateShift(shift.id, { status: "published" })).timeOffReason, "Offered");
  await assert.rejects(store.updateShift(shift.id, span(10, "09:00", "17:00")), TimeOffConflictError);
  const handed = await store.updateShift(shift.id, { staffId: "dsp-2" });
  assert.equal(handed.timeOffReason, null);
  await assert.rejects(store.updateShift(shift.id, { staffId: "dsp-1" }), TimeOffConflictError);
});

test("notes, cancelling and past-shift corrections are not asked about time off", async () => {
  const { store, approve } = await agency([]);
  const shift = await store.createShift({ ...base, ...span(10, "08:00", "16:00") });
  await approve(day(10), day(10));
  await approve(day(-5), day(-5));
  assert.equal((await store.updateShift(shift.id, { notes: "Bring keys" })).notes, "Bring keys");
  assert.equal((await store.updateShift(shift.id, { status: "cancelled" })).status, "cancelled");
  await assert.rejects(store.updateShift(shift.id, { status: "published" }), TimeOffConflictError);
  const past = await store.createShift({ ...base, ...span(-5, "08:00", "16:00"), correctionReason: "Came in after all" });
  assert.equal(past.staffId, "dsp-1");
});

test("a swap cannot put someone on their approved time off", async () => {
  const { store } = await agency();
  const offered = await store.createShift({ ...base, staffId: "hm-1", ...span(10, "08:00", "16:00") });
  const swap = await store.createShiftSwap({ offeredShiftId: offered.id, targetStaffId: "dsp-1" });
  await assert.rejects(store.decideShiftSwap(swap.id, true, "hm-1"), /approved time off.*Deny it/);
  assert.equal((await store.listShifts(offered.startsAt, offered.endsAt)).find((row) => row.id === offered.id)?.staffId, "hm-1");
});

test("hosted: the reason goes to its own column with a fresh stamp, and the database's refusal comes back as a time-off one", async () => {
  const now = span(10, "08:00", "16:00");
  const row = { id: "s-1", agency_id: "ag-1", site_id: "maple", staff_id: "dsp-1", title: "Day", starts_at: now.startsAt, ends_at: now.endsAt, status: "published", notes: null, created_by: "hm-1" };
  const sent: Record<string, unknown>[] = [];
  const client = (error: { message: string } | null) => ({
    from: () => {
      const query: Record<string, unknown> = {};
      for (const name of ["select", "eq", "neq", "lt", "gt"]) query[name] = () => query;
      for (const name of ["insert", "update"]) query[name] = (values: Record<string, unknown>) => (sent.push(values), query);
      query.maybeSingle = async () => ({ data: row, error: null });
      query.single = async () => ({ data: error ? null : { ...row, ...sent.at(-1) }, error });
      query.then = (done: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(done);
      return query;
    },
  }) as unknown as SupabaseClient;
  const ok = new SupabaseHrStore(client(null), "ag-1", "hm-1");
  const saved = await ok.createShift({ ...base, ...now, timeOffReason: " Offered " });
  assert.equal(sent[0].time_off_reason, "Offered");
  assert.equal(typeof sent[0].time_off_reason_at, "string");
  assert.equal(saved.timeOffReason, "Offered");
  await ok.updateShift("s-1", { ...span(10, "09:00", "17:00"), timeOffReason: "Offered" });
  assert.equal(typeof sent[1].time_off_reason_at, "string");
  // Nothing is sent when nothing was written, so an app ahead of the migration still saves.
  await ok.createShift({ ...base, ...now });
  assert.ok(!("time_off_reason" in sent[2]));
  const refused = new SupabaseHrStore(client({ message: "This person has approved time off then. Write the reason they are working it, or choose someone else." }), "ag-1", "hm-1");
  await assert.rejects(refused.createShift({ ...base, ...now }), TimeOffConflictError);
  await assert.rejects(refused.updateShift("s-1", { status: "scheduled" }), TimeOffConflictError);
});

test("the publish review holds a draft on approved time off until a reason is written", () => {
  const draft = { id: "s1", staffId: "dsp-1", siteId: "maple", status: "scheduled" as const, ...span(10, "08:00", "16:00"), timeOffReason: null as string | null };
  const gate = (shift: typeof draft) =>
    publishGate({ drafts: [shift], allShifts: [], notReady: new Map([["dsp-1", []]]), nameOf: () => "Sam", timeOff: [off(day(10))] });
  const [row] = gate(draft).held;
  assert.deepEqual(row.holds.map((hold) => [hold.kind, hold.overridable]), [["time_off", true]]);
  assert.match(row.holds[0].text, /Sam has approved time off then/);
  assert.equal(gate({ ...draft, timeOffReason: "Offered" }).clear.length, 1);
  assert.equal(notesWithPublishOverride(null, ["time_off"], "Offered"), "Working approved time off: Offered");
});

test("the coverage board asks for the reason, and a bulk fill skips, on every day the database counts", () => {
  const overnight = span(9, "23:00", "07:00");
  const approvedLeave = [{ staffId: "dsp-1", dates: [day(10)] }];
  const check = checkAssignment({
    shiftId: null, staffId: "dsp-1", staffName: "Sam", ...overnight, agencyShifts: [], approvedLeave, uncleared: false, lines: DEFAULT_OVERTIME_LINES,
  });
  assert.deepEqual(check.needsReason.map((row) => row.kind), ["time_off"]);
  const plan = planBulkRows({
    rows: [{ staffId: "dsp-1", ...overnight }], agencyShifts: [], approvedLeave, unclearedIds: new Set(), lines: DEFAULT_OVERTIME_LINES, nameOf: () => "Sam",
  });
  assert.equal(plan.skipped[0]?.why, "Sam has approved time off");
});
