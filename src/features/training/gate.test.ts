import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeHoursWaiver as d41ActiveHoursWaiver,
  evaluateInRatioGate,
  evaluateInRatioGate as d41Evaluate,
  validateHoursWaiverInput as d41Validate,
  resolveRequirementStatus,
  computeNextDueOn,
  sumHours,
} from "./gate";
import type { TrainingHoursWaiver as D41Waiver } from "../../data/types";

test("gate fails when everything is missing, listing each reason", () => {
  const result = evaluateInRatioGate({
    signoffs: [],
    requiredTotal: 53,
    completeCount: 0,
    pendingCount: 53,
    overdueCount: 0,
    staffCountersigned: false,
    hmCountersigned: false,
  });
  assert.equal(result.cleared, false);
  assert.ok(result.reasons.some((r) => r.includes("20")));
  assert.ok(result.reasons.some((r) => r.includes("house manager")));
  assert.ok(result.reasons.some((r) => r.includes("53 of 53")));
  assert.ok(result.reasons.some((r) => r.includes("Staff signature")));
  assert.ok(result.reasons.some((r) => r.includes("House manager countersignature")));
});

test("gate clears at exactly 20 hours and 8 HM hours with all lines done and signed", () => {
  const signoffs = [
    { hoursTotal: 12, hoursWithHm: 8, na: false },
    { hoursTotal: 8, hoursWithHm: 0, na: false },
  ];
  const result = evaluateInRatioGate({
    signoffs,
    requiredTotal: 53,
    completeCount: 53,
    pendingCount: 0,
    overdueCount: 0,
    staffCountersigned: true,
    hmCountersigned: true,
  });
  assert.equal(result.cleared, true);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.hoursTotal, 20);
  assert.equal(result.hoursWithHm, 8);
});

test("N/A lines do not count toward training hours", () => {
  const { hoursTotal, hoursWithHm } = sumHours([
    { hoursTotal: 20, hoursWithHm: 8, na: true },
    { hoursTotal: 1, hoursWithHm: 0, na: false },
  ]);
  assert.equal(hoursTotal, 1);
  assert.equal(hoursWithHm, 0);
});

test("overdue lines block clearance even when hours are met", () => {
  const result = evaluateInRatioGate({
    signoffs: [{ hoursTotal: 30, hoursWithHm: 10, na: false }],
    requiredTotal: 10,
    completeCount: 9,
    pendingCount: 0,
    overdueCount: 1,
    staffCountersigned: true,
    hmCountersigned: true,
  });
  assert.equal(result.cleared, false);
  assert.ok(result.reasons.some((r) => r.includes("overdue")));
});

test("resolveRequirementStatus derives overdue from a past due date", () => {
  assert.equal(resolveRequirementStatus("pending", "2020-01-01", "2026-09-13"), "overdue");
  assert.equal(resolveRequirementStatus("in_progress", "2020-01-01", "2026-09-13"), "overdue");
  assert.equal(resolveRequirementStatus("pending", "2026-09-14", "2026-09-13"), "pending");
  assert.equal(resolveRequirementStatus("complete", "2020-01-01", "2026-09-13"), "complete");
  assert.equal(resolveRequirementStatus("waived_na", null, "2026-09-13"), "waived_na");
});

test("computeNextDueOn handles annual and 6-month renewal rules", () => {
  assert.equal(computeNextDueOn("annual", "2026-09-13"), "2027-09-13");
  assert.equal(computeNextDueOn("6-month", "2026-09-13"), "2027-03-13");
  assert.equal(computeNextDueOn(null, "2026-09-13"), null);
  assert.equal(computeNextDueOn("whenever", "2026-09-13"), null);
});

// ---------------------------------------------------------------------------
// D41: the training-hours waiver
// ---------------------------------------------------------------------------

function d41Waiver(overrides: Partial<D41Waiver> = {}): D41Waiver {
  return {
    id: "w1",
    agencyId: "a1",
    userId: "u1",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    reason: "Prior experience",
    hoursTotalAtWaiver: 10,
    hoursWithHmAtWaiver: 4,
    minHoursAtWaiver: 20,
    minHmHoursAtWaiver: 8,
    waivedByUserId: "hm",
    waivedByName: "Hana HM",
    waivedAt: "2026-12-01T15:00:00.000Z",
    revokedAt: null,
    revokedByUserId: null,
    revokedByName: null,
    revokeReason: null,
    ...overrides,
  };
}

const d41Base = {
  signoffs: [{ hoursTotal: 6, hoursWithHm: 2, na: false }],
  requiredTotal: 1,
  completeCount: 1,
  pendingCount: 0,
  overdueCount: 0,
  staffCountersigned: true,
  hmCountersigned: true,
  sessionHours: { hoursTotal: 4, hoursWithHm: 2 },
};

test("D41: a waiver meets the hours shortfall and shows it as waived, with the reason", () => {
  const short = d41Evaluate(d41Base);
  assert.equal(short.cleared, false);
  assert.equal(short.hoursShort, true);
  assert.equal(short.hoursWaived, false);
  const waived = d41Evaluate({ ...d41Base, hoursWaiver: d41Waiver() });
  assert.equal(waived.cleared, true);
  assert.deepEqual(waived.reasons, []);
  assert.equal(waived.hoursWaived, true);
  assert.deepEqual(waived.waivedNotes, [
    "Training hours: 10.0 of 20 required — waived by Hana HM through 2026-12-31: Prior experience",
    "Hours with the house manager: 4.0 of 8 required — waived by Hana HM through 2026-12-31: Prior experience",
  ]);
  assert.equal(waived.hoursTotal, 10, "the real hours are still reported");
});

test("D41: a waiver never clears anything but the hours", () => {
  const result = d41Evaluate({ ...d41Base, overdueCount: 1, hmCountersigned: false, hoursWaiver: d41Waiver() });
  assert.equal(result.cleared, false);
  assert.ok(result.reasons.some((r) => /overdue/.test(r)));
  assert.ok(result.reasons.includes("House manager countersignature missing"));
  assert.ok(!result.reasons.some((r) => /Training hours/.test(r)));
});

test("D41: a waiver with no shortfall to carry is not reported as waived", () => {
  const result = d41Evaluate({ ...d41Base, sessionHours: { hoursTotal: 20, hoursWithHm: 8 }, hoursWaiver: d41Waiver() });
  assert.equal(result.cleared, true);
  assert.equal(result.hoursShort, false);
  assert.equal(result.hoursWaived, false);
  assert.deepEqual(result.waivedNotes, []);
});

test("D41: activeHoursWaiver — inside the period only, revoked ones never", () => {
  const rows = [d41Waiver()];
  assert.equal(d41ActiveHoursWaiver(rows, "2026-12-01")?.id, "w1", "first day counts");
  assert.equal(d41ActiveHoursWaiver(rows, "2026-12-31")?.id, "w1", "last day counts");
  assert.equal(d41ActiveHoursWaiver(rows, "2026-11-30"), null, "before the period");
  assert.equal(d41ActiveHoursWaiver(rows, "2027-01-01"), null, "after the period");
  assert.equal(
    d41ActiveHoursWaiver([d41Waiver({ revokedAt: "2026-12-02T00:00:00Z", revokeReason: "x", revokedByUserId: "hm" })], "2026-12-15"),
    null,
    "a revoked waiver no longer applies",
  );
  assert.equal(d41ActiveHoursWaiver([], "2026-12-15"), null);
});

test("D41: waiver input validation (reason, period order, length)", () => {
  assert.throws(() => d41Validate({ periodStart: "2026-12-01", periodEnd: "2026-12-02", reason: "  " }), /reason/);
  assert.throws(() => d41Validate({ periodStart: "2026-12-02", periodEnd: "2026-12-01", reason: "x" }), /end before/);
  assert.throws(() => d41Validate({ periodStart: "2026-01-01", periodEnd: "2027-01-02", reason: "x" }), /at most 366/);
  assert.throws(() => d41Validate({ periodStart: "12/01/2026", periodEnd: "2026-12-02", reason: "x" }), /first and last day/);
  assert.deepEqual(d41Validate({ periodStart: "2026-12-01", periodEnd: "2026-12-01", reason: " ok " }), {
    periodStart: "2026-12-01",
    periodEnd: "2026-12-01",
    reason: "ok",
  });
});
