/**
 * hr.test.ts — unit tests for the Employee Hub domain logic (src/data/hr.ts).
 *
 * Style follows src/data/mileage.test.ts: node:test + assert/strict, fake
 * names only, no network, no clock reads (every "now" is passed in).
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/hr.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DUE_SOON_DAYS,
  LATE_GRACE_MINUTES,
  MISSED_PUNCH_GRACE_MINUTES,
  OVERTIME_WEEKLY_HOURS,
  DEFAULT_OVERTIME_RULES,
  accruedHoursForPeriod,
  accrualRateForTenure,
  applyCarryover,
  buildPayrollCsvExport,
  currentLeaveBalance,
  buildLedgerReversal,
  ledgerDuplicateError,
  ledgerHistory,
  validateLedgerReversal,
  LEDGER_ALREADY_REVERSED_ERROR,
  LEDGER_DUPLICATE_ERROR,
  LEDGER_ENTRY_NOT_FOUND_ERROR,
  LEDGER_REVERSAL_OF_REVERSAL_ERROR,
  LEDGER_REVERSAL_REASON_ERROR,
  dailyTotals,
  detectExceptions,
  pairPunches,
  rollupCompliance,
  summarizeTimecard,
  timeOffRequestHours,
  validateAccrualPolicy,
  validateClockIn,
  validateClockOut,
  validateShiftSwap,
  validateTimeOffBalance,
  weeklyTotals,
  yearsOfService,
} from "./hr";
import type {
  AccrualPolicyInput,
  ComplianceEvidence,
  HrAccrualLedgerEntry,
  HrOvertimeRules,
  HrPayPeriod,
  HrPunch,
  HrReadinessRequirement,
  HrShift,
  HrTimecardApproval,
  LeaveType,
  PayrollRow,
  ValidateShiftSwapInput,
} from "./hr";
import {
  PERMISSION_KEYS,
  PERMISSION_LABELS,
  defaultPermissions,
  hasPermission,
} from "./permissions";

// ---------------------------------------------------------------------------
// Builders (fake data only)
// ---------------------------------------------------------------------------

let punchSeq = 0;

function punch(overrides: Partial<HrPunch> = {}): HrPunch {
  punchSeq += 1;
  return {
    id: `punch-test-${punchSeq}`,
    agencyId: "agency-test",
    siteId: "site-test",
    staffId: "staff-test-1",
    kind: "in",
    punchedAt: "2026-09-14T08:00:00",
    source: "kiosk",
    note: null,
    shiftId: null,
    ...overrides,
  };
}

let shiftSeq = 0;

function shift(overrides: Partial<HrShift> = {}): HrShift {
  shiftSeq += 1;
  return {
    id: `shift-test-${shiftSeq}`,
    agencyId: "agency-test",
    siteId: "site-test",
    staffId: "staff-test-1",
    title: "Day shift",
    startsAt: "2026-09-14T08:00:00",
    endsAt: "2026-09-14T16:00:00",
    status: "published",
    notes: null,
    createdBy: "manager-test-1",
    ...overrides,
  };
}

function requirement(
  overrides: Partial<HrReadinessRequirement> = {},
): HrReadinessRequirement {
  return {
    id: "req-test-1",
    agencyId: "agency-test",
    key: "cpr",
    label: "CPR certification",
    kind: "certificate",
    dueEveryDays: null,
    requiredRoleKeys: [],
    active: true,
    ...overrides,
  };
}

const EMPTY_EVIDENCE: ComplianceEvidence = {
  certs: [],
  trainings: [],
  delegations: [],
  docAcks: [],
};

const NOW = "2026-09-16T12:00:00.000Z";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

test("policy constants carry the documented values", () => {
  assert.equal(OVERTIME_WEEKLY_HOURS, 40);
  assert.equal(DUE_SOON_DAYS, 30);
  assert.equal(LATE_GRACE_MINUTES, 5);
  assert.equal(MISSED_PUNCH_GRACE_MINUTES, 15);
});

// ---------------------------------------------------------------------------
// pairPunches
// ---------------------------------------------------------------------------

test("pairPunches pairs each in with the next out, in minutes", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].staffId, "staff-test-1");
  assert.equal(segments[0].clockIn, "2026-09-14T08:00:00");
  assert.equal(segments[0].clockOut, "2026-09-14T16:00:00");
  assert.equal(segments[0].minutes, 480);
});

test("pairPunches handles an overnight shift as one 8-hour segment", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-15T22:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-16T06:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].minutes, 480);
});

test("pairPunches sorts by time even when input is shuffled", () => {
  const segments = pairPunches([
    punch({ kind: "out", punchedAt: "2026-09-14T12:00:00" }),
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].minutes, 240);
});

test("pairPunches leaves an open in with clockOut null and 0 minutes", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].clockOut, null);
  assert.equal(segments[0].minutes, 0);
});

test("pairPunches ignores an orphan out and never pairs across staff", () => {
  const segments = pairPunches([
    punch({ kind: "out", punchedAt: "2026-09-14T12:00:00", staffId: "staff-test-1" }),
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00", staffId: "staff-test-2" }),
  ]);
  // The out has no open in for staff-test-1; the in for staff-test-2 stays open.
  assert.equal(segments.length, 1);
  assert.equal(segments[0].staffId, "staff-test-2");
  assert.equal(segments[0].clockOut, null);
});

test("pairPunches pairs a split shift into two segments", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T12:00:00" }),
    punch({ kind: "in", punchedAt: "2026-09-14T13:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T17:00:00" }),
  ]);
  assert.equal(segments.length, 2);
  assert.deepEqual(
    segments.map((s) => s.minutes),
    [240, 240],
  );
});

// ---------------------------------------------------------------------------
// dailyTotals / weeklyTotals
// ---------------------------------------------------------------------------

test("dailyTotals attributes a night shift to the clock-in date", () => {
  const totals = dailyTotals([
    punch({ kind: "in", punchedAt: "2026-09-15T22:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-16T06:00:00" }),
  ]);
  assert.deepEqual(totals, { "2026-09-15": 480 });
});

test("dailyTotals sums multiple days independently", () => {
  const totals = dailyTotals([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    punch({ kind: "in", punchedAt: "2026-09-15T08:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-15T12:00:00" }),
  ]);
  assert.deepEqual(totals, { "2026-09-14": 480, "2026-09-15": 240 });
});

test("dailyTotals with a timeZone converts UTC instants to the agency zone", () => {
  // 01:30 UTC is 20:30 the previous day in America/Chicago (CDT, UTC-5).
  const totals = dailyTotals(
    [
      punch({ kind: "in", punchedAt: "2026-09-16T01:30:00Z" }),
      punch({ kind: "out", punchedAt: "2026-09-16T09:30:00Z" }),
    ],
    "America/Chicago",
  );
  assert.deepEqual(totals, { "2026-09-15": 480 });
});

test("dailyTotals without a timeZone buckets zoned instants on the agency day (T1)", () => {
  // 01:30Z on Sep 16 is 8:30 PM CDT on Sep 15 — the old default sliced the
  // UTC date and put this evening shift on the 16th (T1: Hours by day
  // disagreed with the timecard).
  const totals = dailyTotals([
    punch({ kind: "in", punchedAt: "2026-09-16T01:30:00Z" }),
    punch({ kind: "out", punchedAt: "2026-09-16T09:30:00Z" }),
  ]);
  assert.deepEqual(totals, { "2026-09-15": 480 });
});

test("dailyTotals without a timeZone reads zone-less wall-clock text as written", () => {
  const totals = dailyTotals([
    punch({ kind: "in", punchedAt: "2026-09-16T01:30:00" }),
    punch({ kind: "out", punchedAt: "2026-09-16T09:30:00" }),
  ]);
  assert.deepEqual(totals, { "2026-09-16": 480 });
});

test("weeklyTotals counts only the 7-day window starting on weekStart", () => {
  const punches: HrPunch[] = [];
  for (const day of ["14", "15", "16", "17", "18"]) {
    punches.push(punch({ kind: "in", punchedAt: `2026-09-${day}T08:00:00` }));
    punches.push(punch({ kind: "out", punchedAt: `2026-09-${day}T16:00:00` }));
  }
  // Next Monday's shift belongs to the following week.
  punches.push(punch({ kind: "in", punchedAt: "2026-09-21T08:00:00" }));
  punches.push(punch({ kind: "out", punchedAt: "2026-09-21T16:00:00" }));
  assert.equal(weeklyTotals(punches, "2026-09-14"), 2400);
  assert.equal(weeklyTotals(punches, "2026-09-21"), 480);
});

// ---------------------------------------------------------------------------
// summarizeTimecard
// ---------------------------------------------------------------------------

function fiveNineHourDays(): HrPunch[] {
  const punches: HrPunch[] = [];
  for (const day of ["14", "15", "16", "17", "18"]) {
    punches.push(punch({ kind: "in", punchedAt: `2026-09-${day}T08:00:00` }));
    punches.push(punch({ kind: "out", punchedAt: `2026-09-${day}T17:00:00` }));
  }
  return punches;
}

test("summarizeTimecard splits a 45-hour week into 40 regular + 5 overtime", () => {
  const summary = summarizeTimecard(fiveNineHourDays(), {
    unpaidBreakMinutesPerDay: 0,
  });
  assert.equal(summary.totalMinutes, 2700);
  assert.equal(summary.regularMinutes, 2400);
  assert.equal(summary.overtimeMinutes, 300);
});

test("summarizeTimecard deducts unpaid breaks per day worked", () => {
  const summary = summarizeTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    { unpaidBreakMinutesPerDay: 30 },
  );
  assert.equal(summary.totalMinutes, 450);
  assert.equal(summary.regularMinutes, 450);
  assert.equal(summary.overtimeMinutes, 0);
});

test("summarizeTimecard never deducts a break below zero for a short day", () => {
  const summary = summarizeTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T08:20:00" }),
    ],
    { unpaidBreakMinutesPerDay: 30 },
  );
  assert.equal(summary.totalMinutes, 0);
});

test("summarizeTimecard reports zero overtime for exactly 40 hours", () => {
  const punches: HrPunch[] = [];
  for (const day of ["14", "15", "16", "17", "18"]) {
    punches.push(punch({ kind: "in", punchedAt: `2026-09-${day}T08:00:00` }));
    punches.push(punch({ kind: "out", punchedAt: `2026-09-${day}T16:00:00` }));
  }
  const summary = summarizeTimecard(punches, { unpaidBreakMinutesPerDay: 0 });
  assert.equal(summary.totalMinutes, 2400);
  assert.equal(summary.overtimeMinutes, 0);
  assert.equal(summary.regularMinutes, 2400);
});

// ---------------------------------------------------------------------------
// Punch guards
// ---------------------------------------------------------------------------

test("validateClockIn throws on a double clock-in, passes after clock-out", () => {
  const open = [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })];
  assert.throws(
    () => validateClockIn(open, "2026-09-14T09:00:00"),
    /Already clocked in — clock out first\./,
  );
  const closed = [
    ...open,
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ];
  assert.doesNotThrow(() => validateClockIn(closed, "2026-09-14T17:00:00"));
  assert.doesNotThrow(() => validateClockIn([], "2026-09-14T08:00:00"));
});

test("validateClockIn ignores a future-dated in that is not an open session", () => {
  const future = [punch({ kind: "in", punchedAt: "2026-09-14T18:00:00" })];
  assert.doesNotThrow(() => validateClockIn(future, "2026-09-14T09:00:00"));
});

test("validateClockOut throws with no open in, passes with one", () => {
  assert.throws(() => validateClockOut([]), /No open clock-in to close\./);
  assert.throws(
    () =>
      validateClockOut([
        punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
        punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
      ]),
    /No open clock-in to close\./,
  );
  assert.doesNotThrow(() =>
    validateClockOut([punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })]),
  );
});

// ---------------------------------------------------------------------------
// detectExceptions
// ---------------------------------------------------------------------------

function emptyInput(overrides: Partial<Parameters<typeof detectExceptions>[0]> = {}) {
  return {
    punches: [],
    shifts: [],
    timecardApprovals: [],
    payPeriods: [],
    nowIso: "2026-09-14T18:00:00",
    ...overrides,
  };
}

test("detectExceptions flags a missed punch once the 15-minute grace passes", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })],
      nowIso: "2026-09-14T18:00:00", // shift ended 16:00, grace passed
    }),
  );
  assert.equal(exceptions.length, 1);
  assert.equal(exceptions[0].kind, "missed_punch");
  assert.equal(exceptions[0].staffId, "staff-test-1");
  assert.equal(exceptions[0].at, "2026-09-14T16:00:00");
});

test("detectExceptions does not flag a missed punch inside the grace window", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })],
      nowIso: "2026-09-14T16:10:00", // 10 min after shift end: still grace
    }),
  );
  assert.deepEqual(exceptions, []);
});

test("detectExceptions flags a late clock-in past the 5-minute grace", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [
        punch({ kind: "in", punchedAt: "2026-09-14T08:07:00" }),
        punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
      ],
    }),
  );
  assert.equal(exceptions.length, 1);
  assert.equal(exceptions[0].kind, "late_clock_in");
  assert.equal(exceptions[0].at, "2026-09-14T08:07:00");
});

test("detectExceptions stays quiet for an on-time shift", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [
        punch({ kind: "in", punchedAt: "2026-09-14T08:03:00" }), // within grace
        punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
      ],
    }),
  );
  assert.deepEqual(exceptions, []);
});

test("detectExceptions flags an early clock-out before the grace window", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [
        punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
        punch({ kind: "out", punchedAt: "2026-09-14T15:50:00" }), // before 15:55
      ],
    }),
  );
  assert.equal(exceptions.length, 1);
  assert.equal(exceptions[0].kind, "early_clock_out");
  assert.equal(exceptions[0].at, "2026-09-14T15:50:00");
});

test("detectExceptions flags an overlapping second clock-in", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift({ startsAt: "2026-09-14T08:00:00", endsAt: "2026-09-14T20:00:00" })],
      punches: [
        punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
        punch({ kind: "in", punchedAt: "2026-09-14T13:00:00" }),
        punch({ kind: "out", punchedAt: "2026-09-14T17:00:00" }),
      ],
      nowIso: "2026-09-14T18:00:00",
    }),
  );
  const kinds = exceptions.map((e) => e.kind);
  assert.ok(kinds.includes("overlapping_punch"), `kinds: ${kinds}`);
  const overlap = exceptions.find((e) => e.kind === "overlapping_punch")!;
  assert.equal(overlap.at, "2026-09-14T13:00:00");
});

test("detectExceptions raises late AND missed for one bad open punch", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift()],
      punches: [punch({ kind: "in", punchedAt: "2026-09-14T08:10:00" })],
      nowIso: "2026-09-14T18:00:00",
    }),
  );
  assert.deepEqual(
    exceptions.map((e) => e.kind),
    ["late_clock_in", "missed_punch"],
  );
});

test("detectExceptions ignores draft and cancelled shifts", () => {
  for (const status of ["scheduled", "cancelled"] as const) {
    const exceptions = detectExceptions(
      emptyInput({
        shifts: [shift({ status })],
        punches: [
          punch({ kind: "in", punchedAt: "2026-09-14T09:00:00" }),
          punch({ kind: "out", punchedAt: "2026-09-14T15:00:00" }),
        ],
      }),
    );
    assert.deepEqual(exceptions, [], `status ${status} should not anchor exceptions`);
  }
});

test("detectExceptions matches an unassigned shift by site", () => {
  const exceptions = detectExceptions(
    emptyInput({
      shifts: [shift({ staffId: null })], // open shift at the same site
      punches: [
        punch({ kind: "in", punchedAt: "2026-09-14T08:07:00" }),
        punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
      ],
    }),
  );
  assert.equal(exceptions.length, 1);
  assert.equal(exceptions[0].kind, "late_clock_in");
});

function payPeriod(overrides: Partial<HrPayPeriod> = {}): HrPayPeriod {
  return {
    id: "period-test-1",
    agencyId: "agency-test",
    startsOn: "2026-09-01",
    endsOn: "2026-09-15",
    status: "locked",
    lockedBy: "manager-test-1",
    lockedAt: "2026-09-16T08:00:00",
    ...overrides,
  };
}

function approval(overrides: Partial<HrTimecardApproval> = {}): HrTimecardApproval {
  return {
    id: "approval-test-1",
    payPeriodId: "period-test-1",
    staffId: "staff-test-1",
    status: "submitted",
    submittedAt: "2026-09-15T18:00:00",
    decidedBy: null,
    decidedAt: null,
    note: null,
    ...overrides,
  };
}

test("detectExceptions flags unapproved timecards on locked/exported periods", () => {
  const locked = detectExceptions(
    emptyInput({ payPeriods: [payPeriod()], timecardApprovals: [approval()] }),
  );
  assert.equal(locked.length, 1);
  assert.equal(locked[0].kind, "timecard_unapproved_at_lock");
  assert.equal(locked[0].staffId, "staff-test-1");
  assert.equal(locked[0].at, "2026-09-16T08:00:00");

  const exported = detectExceptions(
    emptyInput({
      payPeriods: [payPeriod({ status: "exported" })],
      timecardApprovals: [approval({ status: "changes_requested" })],
    }),
  );
  assert.equal(exported.length, 1);
  assert.equal(exported[0].kind, "timecard_unapproved_at_lock");
});

test("detectExceptions stays quiet for open periods and approved timecards", () => {
  const openPeriod = detectExceptions(
    emptyInput({
      payPeriods: [payPeriod({ status: "open" })],
      timecardApprovals: [approval({ status: "pending" })],
    }),
  );
  assert.deepEqual(openPeriod, []);

  const approved = detectExceptions(
    emptyInput({
      payPeriods: [payPeriod()],
      timecardApprovals: [approval({ status: "approved" })],
    }),
  );
  assert.deepEqual(approved, []);
});

// ---------------------------------------------------------------------------
// rollupCompliance
// ---------------------------------------------------------------------------

test("rollupCompliance marks a far-future cert complete", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], {
    ...EMPTY_EVIDENCE,
    certs: [{ key: "cpr", name: "CPR Certification", expiresOn: "2026-11-15" }],
  }, NOW);
  assert.equal(results.length, 1);
  assert.equal(results[0].status, "complete");
  assert.ok(results[0].evidenceNote?.includes("CPR Certification"));
  assert.equal(results[0].dueOn, "2026-11-15");
});

test("rollupCompliance matches keys case-insensitively with contains-match", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [requirement({ key: "bls" })],
    {
      ...EMPTY_EVIDENCE,
      certs: [{ key: "bls-card", name: "BLS Provider Card", expiresOn: "2027-01-01" }],
    },
    NOW,
  );
  assert.equal(results[0].status, "complete");
});

test("rollupCompliance marks a soon-due training due_soon", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [requirement({ key: "hipaa", label: "HIPAA training", kind: "training" })],
    {
      ...EMPTY_EVIDENCE,
      trainings: [
        {
          key: "hipaa",
          label: "HIPAA training",
          completedOn: "2025-09-26",
          nextDueOn: "2026-09-26", // 10 days out
        },
      ],
    },
    NOW,
  );
  assert.equal(results[0].status, "due_soon");
  assert.equal(results[0].dueOn, "2026-09-26");
});

test("rollupCompliance marks missing evidence missing_or_expired", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], EMPTY_EVIDENCE, NOW);
  assert.equal(results[0].status, "missing_or_expired");
  assert.equal(results[0].evidenceNote, "No evidence on file");
  assert.equal(results[0].dueOn, null);
});

test("rollupCompliance marks an expired cert missing_or_expired, never due_soon", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], {
    ...EMPTY_EVIDENCE,
    certs: [{ key: "cpr", name: "CPR Certification", expiresOn: "2026-09-10" }],
  }, NOW);
  assert.equal(results[0].status, "missing_or_expired");
  assert.ok(results[0].evidenceNote?.includes("expired"));
});

test("rollupCompliance treats a due date exactly at now as expired", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], {
    ...EMPTY_EVIDENCE,
    certs: [{ key: "cpr", name: "CPR Certification", expiresOn: NOW }],
  }, NOW);
  assert.equal(results[0].status, "missing_or_expired");
});

test("rollupCompliance treats a due date exactly 30 days out as due_soon", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], {
    ...EMPTY_EVIDENCE,
    certs: [
      { key: "cpr", name: "CPR Certification", expiresOn: "2026-10-16T12:00:00.000Z" },
    ],
  }, NOW);
  assert.equal(results[0].status, "due_soon");
});

test("rollupCompliance filters out requirements scoped to other roles", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [
      requirement({ id: "req-nurse", key: "rn-license", requiredRoleKeys: ["nurse"] }),
      requirement({ id: "req-dsp", key: "cpr", requiredRoleKeys: ["dsp"] }),
      requirement({ id: "req-all", key: "handbook", kind: "document" }),
    ],
    EMPTY_EVIDENCE,
    NOW,
  );
  assert.deepEqual(
    results.map((r) => r.requirement.id),
    ["req-dsp", "req-all"],
  );
});

test("rollupCompliance derives next due from dueEveryDays when no nextDueOn", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [
      requirement({
        key: "annual-safety",
        label: "Annual safety training",
        kind: "training",
        dueEveryDays: 365,
      }),
    ],
    {
      ...EMPTY_EVIDENCE,
      trainings: [
        {
          key: "annual-safety",
          label: "Annual safety training",
          completedOn: "2025-10-10",
          nextDueOn: null,
        },
      ],
    },
    NOW,
  );
  assert.equal(results[0].status, "due_soon"); // 2026-10-10 is 24 days out
  assert.ok(results[0].dueOn?.startsWith("2026-10-10"));
});

test("rollupCompliance lets delegation training satisfy a training requirement", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [requirement({ key: "g-tube", label: "G-tube training", kind: "training" })],
    {
      ...EMPTY_EVIDENCE,
      delegations: [
        {
          key: "g-tube",
          label: "G-tube training",
          completedOn: "2026-01-10",
          nextDueOn: "2027-01-10",
        },
      ],
    },
    NOW,
  );
  assert.equal(results[0].status, "complete");
});

test("rollupCompliance marks an acknowledged document complete with no due date", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [requirement({ key: "handbook", label: "Handbook", kind: "document" })],
    { ...EMPTY_EVIDENCE, docAcks: [{ docKey: "handbook", ackedAt: "2026-08-01T10:00:00" }] },
    NOW,
  );
  assert.equal(results[0].status, "complete");
  assert.equal(results[0].dueOn, null);
});

test("rollupCompliance picks the latest evidence when several rows match", () => {
  const results = rollupCompliance("staff-test-1", "dsp", [requirement()], {
    ...EMPTY_EVIDENCE,
    certs: [
      { key: "cpr", name: "CPR Certification", expiresOn: "2026-09-10" }, // expired
      { key: "cpr", name: "CPR Certification", expiresOn: "2027-06-01" }, // current
    ],
  }, NOW);
  assert.equal(results[0].status, "complete");
  assert.equal(results[0].dueOn, "2027-06-01");
});

// ---------------------------------------------------------------------------
// buildPayrollCsvExport
// ---------------------------------------------------------------------------

function payrollRow(overrides: Partial<PayrollRow> = {}): PayrollRow {
  return {
    employeeId: "emp-test-1",
    employeeNumber: 101,
    employeeEmail: "test.staff@example.com",
    employeeName: "Test Staff",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-15",
    regularHours: 40,
    overtimeHours: 5,
    ptoHours: 8,
    sickHours: 0,
    vacationHours: 6,
    bereavementHours: 2,
    totalHours: 61,
    ...overrides,
  };
}

test("buildPayrollCsvExport writes the exact header row", () => {
  const csv = buildPayrollCsvExport([]);
  assert.equal(
    csv,
    // D53: site_id / site_name / pay_rate are APPENDED after the original
    // twelve columns, so positional import templates keep working.
    "employee_id,employee_email,employee_name,period_start,period_end,regular_hours,overtime_hours,pto_hours,sick_hours,vacation_hours,bereavement_hours,total_hours,site_id,site_name,pay_rate",
  );
});

test("buildPayrollCsvExport serializes hour buckets with totals math intact", () => {
  const csv = buildPayrollCsvExport([payrollRow()]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.equal(
    lines[1],
    "101,test.staff@example.com,Test Staff,2026-09-01,2026-09-15,40,5,8,0,6,2,61,,,",
  );
});

test("buildPayrollCsvExport escapes commas and quotes in text fields", () => {
  const csv = buildPayrollCsvExport([
    payrollRow({ employeeName: 'Doe, "Test" Staff' }),
  ]);
  const line = csv.split("\n")[1];
  assert.ok(line.includes('"Doe, ""Test"" Staff"'), line);
});

test("buildPayrollCsvExport trims hour decimals instead of forcing .00", () => {
  const csv = buildPayrollCsvExport([
    payrollRow({ regularHours: 37.5, overtimeHours: 0, ptoHours: 0, vacationHours: 0, bereavementHours: 0, totalHours: 37.5 }),
  ]);
  const line = csv.split("\n")[1];
  assert.ok(line.includes(",37.5,0,0,0,0,0,37.5"), line);
});

test("buildPayrollCsvExport carries summarizeTimecard hours end to end", () => {
  const summary = summarizeTimecard(fiveNineHourDays(), { unpaidBreakMinutesPerDay: 0 });
  const regularHours = summary.regularMinutes / 60;
  const overtimeHours = summary.overtimeMinutes / 60;
  const csv = buildPayrollCsvExport([
    payrollRow({
      regularHours,
      overtimeHours,
      ptoHours: 0,
      sickHours: 0,
      vacationHours: 0,
      bereavementHours: 0,
      totalHours: regularHours + overtimeHours,
    }),
  ]);
  const line = csv.split("\n")[1];
  assert.ok(line.endsWith(",40,5,0,0,0,0,45,,,"), line);
});

// ---------------------------------------------------------------------------
// hub.* permission defaults (repo convention: feature test asserts grants)
// ---------------------------------------------------------------------------

const HUB_KEYS = [
  "hub.access",
  "hub.manage_schedule",
  "hub.review_timecards",
  "hub.approve_time_off",
  "hub.view_team",
  "hub.approve_payroll",
  "hub.manage_documents",
] as const;

test("HR-HUB: all hub keys are declared with labels", () => {
  for (const key of HUB_KEYS) {
    assert.ok((PERMISSION_KEYS as readonly string[]).includes(key), key);
    assert.ok(PERMISSION_LABELS[key].length > 0, key);
  }
  assert.equal(PERMISSION_LABELS["hub.access"], "Open Employee Hub");
  assert.equal(
    PERMISSION_LABELS["hub.manage_schedule"],
    "Create and publish staff schedules",
  );
  assert.equal(
    PERMISSION_LABELS["hub.review_timecards"],
    "Review and correct staff timecards",
  );
  assert.equal(
    PERMISSION_LABELS["hub.approve_time_off"],
    "Approve or deny time-off requests",
  );
  assert.equal(PERMISSION_LABELS["hub.view_team"], "View team schedules and attendance");
  assert.equal(
    PERMISSION_LABELS["hub.approve_payroll"],
    // D64: locking / exporting moved to the payroll.* keys.
    "Open the Payroll tab (pay periods and who approved each timecard)",
  );
  assert.equal(PERMISSION_LABELS["hub.manage_documents"], "Manage HR documents");
});

test("HR-HUB: hub.access defaults on for all 8 roles", () => {
  for (const role of [
    "administrator",
    "house_manager",
    "program_manager",
    "dsp",
    "nurse",
    "hr",
    "auditor",
  ]) {
    assert.equal(defaultPermissions(role)["hub.access"], true, role);
  }
});

test("HR-HUB: scheduling, time-off, timecard and team-view grants for managers and HR", () => {
  // Founder decision 2026-12-02: HR schedules and decides time off too.
  for (const key of ["hub.manage_schedule", "hub.approve_time_off"] as const) {
    for (const role of ["administrator", "program_manager", "house_manager", "hr"]) {
      assert.equal(defaultPermissions(role)[key], true, `${role}.${key}`);
    }
    for (const role of ["dsp", "nurse", "auditor"]) {
      assert.equal(defaultPermissions(role)[key], false, `${role}.${key}`);
    }
  }
  // HR HUB OWNERSHIP (founder decision, Joshua 2026-10-31; sim wave 6
  // item 9): HR owns Timecards and Attendance, so hub.review_timecards
  // and hub.view_team are HR's too — the Paycor model.
  for (const key of ["hub.review_timecards", "hub.view_team"] as const) {
    for (const role of ["administrator", "program_manager", "house_manager", "hr"]) {
      assert.equal(defaultPermissions(role)[key], true, `${role}.${key}`);
    }
    for (const role of ["dsp", "nurse", "auditor"]) {
      assert.equal(defaultPermissions(role)[key], false, `${role}.${key}`);
    }
  }
});

test("HR-HUB: payroll for administrator/PM/HR; HR documents for administrator/PM/HR", () => {
  // HR owns Payroll (founder decision 2026-10-31) — hub.approve_payroll
  // is HR's as well as administrator/PM.
  assert.equal(defaultPermissions("administrator")["hub.approve_payroll"], true);
  assert.equal(defaultPermissions("program_manager")["hub.approve_payroll"], true);
  assert.equal(defaultPermissions("hr")["hub.approve_payroll"], true);
  for (const role of ["house_manager", "dsp", "nurse", "auditor"]) {
    assert.equal(defaultPermissions(role)["hub.approve_payroll"], false, `${role}.hub.approve_payroll`);
  }
  // HR keeps the HR documents (founder decision 2026-12-02).
  assert.equal(defaultPermissions("administrator")["hub.manage_documents"], true);
  assert.equal(defaultPermissions("program_manager")["hub.manage_documents"], true);
  assert.equal(defaultPermissions("hr")["hub.manage_documents"], true);
  for (const role of [
    "house_manager",
    "dsp",
    "nurse",
    "auditor",
  ]) {
    assert.equal(defaultPermissions(role)["hub.manage_documents"], false, `${role}.hub.manage_documents`);
  }
});

test("HR-HUB: hasPermission honors hub keys from role templates", () => {
  assert.equal(hasPermission({ role: "dsp" }, "hub.access"), true);
  assert.equal(hasPermission({ role: "dsp" }, "hub.manage_schedule"), false);
  assert.equal(hasPermission({ role: "house_manager" }, "hub.manage_schedule"), true);
  assert.equal(
    hasPermission({ permissions: { "hub.approve_payroll": true } }, "hub.approve_payroll"),
    true,
  );
});

/* ------------------------------------------------------------------ */
/* HR-STAFFING: recurring staffing patterns                            */
/* ------------------------------------------------------------------ */

import {
  computePatternWeeklyHours,
  expandStaffingPattern,
  formatWindowLabel,
  patternCoversDate,
  staffingWindowMinutes,
  validateStaffingPattern,
} from "./hr";

test("staffing: weekly hours from days x windows (CSS split-shift style)", () => {
  // Mon-Fri 7:30a-8:30a & 4:30p-5:30p = 2h/day x 5 = 10h
  const hours = computePatternWeeklyHours(
    [1, 2, 3, 4, 5],
    [
      { start: "07:30", end: "08:30" },
      { start: "16:30", end: "17:30" },
    ],
  );
  assert.equal(hours, 10);
});

test("staffing: overnight window spans midnight (11pm-7am = 8h)", () => {
  assert.equal(staffingWindowMinutes({ start: "23:00", end: "07:00" }), 480);
  // Sat & Sun overnight: 8h x 2 = 16h
  assert.equal(
    computePatternWeeklyHours([0, 6], [{ start: "23:00", end: "07:00" }]),
    16,
  );
});

test("staffing: overlapping windows fail validation", () => {
  const errors = validateStaffingPattern({
    staffId: "staff-1",
    days: [1, 2, 3],
    windows: [
      { start: "07:00", end: "15:00" },
      { start: "14:00", end: "22:00" },
    ],
    weeklyHours: 48,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.ok(errors.some((e) => /overlap/i.test(e)));
});

test("staffing: overnight vs evening windows that truly overlap are caught", () => {
  const errors = validateStaffingPattern({
    staffId: "staff-1",
    days: [4],
    windows: [
      { start: "22:00", end: "06:00" },
      { start: "04:00", end: "12:00" },
    ],
    weeklyHours: 16,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.ok(errors.some((e) => /overlap/i.test(e)));
});

test("staffing: adjacent windows (end == start) do not overlap", () => {
  const errors = validateStaffingPattern({
    staffId: "staff-1",
    days: [1],
    windows: [
      { start: "07:00", end: "15:00" },
      { start: "15:00", end: "23:00" },
    ],
    weeklyHours: 16,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.deepEqual(errors, []);
});

test("staffing: weekly-hours mismatch is flagged", () => {
  const errors = validateStaffingPattern({
    staffId: "staff-1",
    days: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "17:00" }],
    weeklyHours: 20, // should be 40
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.ok(errors.some((e) => /40/.test(e)));
});

test("staffing: bad time format and zero-length window rejected", () => {
  const errors = validateStaffingPattern({
    staffId: "staff-1",
    days: [1],
    windows: [{ start: "9am", end: "5pm" }],
    weeklyHours: 0,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.ok(errors.some((e) => /HH:MM/.test(e)));
  const zero = validateStaffingPattern({
    staffId: "staff-1",
    days: [1],
    windows: [{ start: "09:00", end: "09:00" }],
    weeklyHours: 0,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
  });
  assert.ok(zero.some((e) => /same time/.test(e)));
});

test("staffing: effective-date window respected", () => {
  const pattern = {
    effectiveFrom: "2026-09-01",
    effectiveTo: "2026-09-30",
    active: true,
  };
  assert.equal(patternCoversDate(pattern, "2026-09-15"), true);
  assert.equal(patternCoversDate(pattern, "2026-10-01"), false);
  assert.equal(patternCoversDate({ ...pattern, active: false }, "2026-09-15"), false);
});

test("staffing: expand pattern into occurrences for a week", () => {
  const occ = expandStaffingPattern(
    {
      days: [1, 3, 5],
      windows: [{ start: "07:30", end: "08:30" }],
      effectiveFrom: "2026-09-01",
      effectiveTo: null,
      active: true,
    },
    "2026-09-14",
    "2026-09-20",
  );
  assert.deepEqual(
    occ.map((o) => o.date),
    ["2026-09-14", "2026-09-16", "2026-09-18"],
  );
  assert.equal(occ[0].dayOfWeek, 1);
});

test("staffing: window label formats like the spreadsheet pills", () => {
  assert.equal(formatWindowLabel({ start: "07:30", end: "08:30" }), "7:30a\u20138:30a");
  assert.equal(formatWindowLabel({ start: "16:30", end: "17:30" }), "4:30p\u20135:30p");
  assert.equal(formatWindowLabel({ start: "23:00", end: "07:00" }), "11:00p\u20137:00a");
});

test("staffing: hub.manage_staffing permission gating per role", () => {
  assert.ok(PERMISSION_KEYS.includes("hub.manage_staffing"));
  assert.ok(PERMISSION_LABELS["hub.manage_staffing"].length > 0);
  for (const role of ["administrator", "program_manager", "hr", "house_manager"]) {
    assert.equal(
      hasPermission({ role }, "hub.manage_staffing"),
      true,
      `${role} can configure staffing`,
    );
  }
  for (const role of ["dsp", "nurse", "auditor"]) {
    assert.equal(
      hasPermission({ role }, "hub.manage_staffing"),
      false,
      `${role} is read-only`,
    );
    assert.equal(hasPermission({ role }, "hub.access"), true, `${role} can view`);
  }
  // Explicit session permissions win over the role default.
  assert.equal(
    hasPermission(
      { role: "dsp", permissions: { hub: true, "hub.manage_staffing": true } as never },
      "hub.manage_staffing",
    ),
    true,
  );
});

/* ------------------------------------------------------------------ */
/* HR-PHASE2 (2026-09-16): accruals, overtime rules, shift swaps       */
/* ------------------------------------------------------------------ */

function accrualPolicyInput(overrides: Partial<AccrualPolicyInput> = {}): AccrualPolicyInput {
  return {
    leaveType: "pto",
    tenureBands: [
      { minYears: 0, maxYears: 2, hoursPerPeriod: 80 },
      { minYears: 2, maxYears: 5, hoursPerPeriod: 120 },
      { minYears: 5, maxYears: null, hoursPerPeriod: 160 },
    ],
    carryoverCapHours: 80,
    carryoverBasis: "calendar_year",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    ...overrides,
  };
}

function ledgerEntry(overrides: Partial<HrAccrualLedgerEntry> = {}): HrAccrualLedgerEntry {
  return {
    id: `ledger-test-${Math.floor(Math.random() * 1e9)}`,
    agencyId: "agency-test",
    staffId: "staff-test-1",
    payPeriodId: null,
    periodStart: "2026-09-01",
    leaveType: "pto",
    accrued: 0,
    used: 0,
    adjustment: 0,
    balance: 0,
    note: null,
    createdAt: "2026-09-01T00:00:00",
    ...overrides,
  };
}

function overtimeRules(overrides: Partial<HrOvertimeRules> = {}): HrOvertimeRules {
  return {
    ...DEFAULT_OVERTIME_RULES,
    agencyId: "agency-test",
    updatedBy: null,
    updatedAt: "2026-09-16T00:00:00",
    ...overrides,
  };
}

/** One in/out pair per date, all for staff-test-1. */
function workDays(dates: string[], clockIn: string, clockOut: string): HrPunch[] {
  const punches: HrPunch[] = [];
  for (const date of dates) {
    punches.push(punch({ kind: "in", punchedAt: `${date}T${clockIn}` }));
    punches.push(punch({ kind: "out", punchedAt: `${date}T${clockOut}` }));
  }
  return punches;
}

// yearsOfService
// ---------------------------------------------------------------------------

test("PHASE2: yearsOfService floors to completed years, never negative", () => {
  assert.equal(yearsOfService("2020-03-15", "2026-09-16"), 6);
  // Day before the 6th anniversary doesn't count yet.
  assert.equal(yearsOfService("2020-03-15", "2026-03-14"), 5);
  assert.equal(yearsOfService("2026-03-15", "2026-09-16"), 0);
  // Future hire date is not negative service.
  assert.equal(yearsOfService("2027-01-01", "2026-09-16"), 0);
});

// Accrual bands
// ---------------------------------------------------------------------------

test("PHASE2: accrualRateForTenure picks the band by tenure, upper bound exclusive", () => {
  const policy = accrualPolicyInput();
  assert.equal(accrualRateForTenure(policy, 0), 80);
  assert.equal(accrualRateForTenure(policy, 1), 80);
  assert.equal(accrualRateForTenure(policy, 2), 120);
  assert.equal(accrualRateForTenure(policy, 4), 120);
  assert.equal(accrualRateForTenure(policy, 5), 160);
  assert.equal(accrualRateForTenure(policy, 50), 160);
});

test("PHASE2: accrualRateForTenure returns 0 when no band matches", () => {
  const policy = accrualPolicyInput({
    tenureBands: [{ minYears: 1, maxYears: null, hoursPerPeriod: 100 }],
  });
  assert.equal(accrualRateForTenure(policy, 0), 0);
  assert.equal(accrualRateForTenure(policy, 1), 100);
});

test("PHASE2: accruedHoursForPeriod equals the tenure rate", () => {
  const policy = accrualPolicyInput();
  assert.equal(accruedHoursForPeriod(policy, 3), 120);
});

test("PHASE2: validateAccrualPolicy accepts a clean policy", () => {
  assert.deepEqual(validateAccrualPolicy(accrualPolicyInput()), []);
});

test("PHASE2: validateAccrualPolicy rejects overlapping and unsorted bands", () => {
  const overlapping = accrualPolicyInput({
    tenureBands: [
      { minYears: 0, maxYears: 5, hoursPerPeriod: 80 },
      { minYears: 2, maxYears: null, hoursPerPeriod: 120 },
    ],
  });
  assert.ok(validateAccrualPolicy(overlapping).some((e) => /overlap/i.test(e)));
  const unsorted = accrualPolicyInput({
    tenureBands: [
      { minYears: 2, maxYears: null, hoursPerPeriod: 120 },
      { minYears: 0, maxYears: 2, hoursPerPeriod: 80 },
    ],
  });
  assert.ok(validateAccrualPolicy(unsorted).some((e) => /sorted/i.test(e)));
  // An open-ended band swallows everything after it.
  const swallowed = accrualPolicyInput({
    tenureBands: [
      { minYears: 0, maxYears: null, hoursPerPeriod: 80 },
      { minYears: 5, maxYears: null, hoursPerPeriod: 160 },
    ],
  });
  assert.ok(validateAccrualPolicy(swallowed).some((e) => /overlap/i.test(e)));
});

test("PHASE2: validateAccrualPolicy rejects negative rates and bad dates", () => {
  const negative = accrualPolicyInput({
    tenureBands: [{ minYears: -1, maxYears: 2, hoursPerPeriod: -5 }],
  });
  const errors = validateAccrualPolicy(negative);
  assert.ok(errors.some((e) => /minimum years/i.test(e)));
  assert.ok(errors.some((e) => /hours per period/i.test(e)));
  const inverted = accrualPolicyInput({
    effectiveFrom: "2026-06-01",
    effectiveTo: "2026-01-01",
  });
  assert.ok(validateAccrualPolicy(inverted).some((e) => /end date/i.test(e)));
});

// Carryover
// ---------------------------------------------------------------------------

test("PHASE2: applyCarryover caps and reports the forfeit", () => {
  assert.deepEqual(applyCarryover(200, 80), { carried: 80, forfeited: 120 });
  assert.deepEqual(applyCarryover(50, 80), { carried: 50, forfeited: 0 });
  assert.deepEqual(applyCarryover(80, 80), { carried: 80, forfeited: 0 });
  assert.deepEqual(applyCarryover(-10, 80), { carried: 0, forfeited: 0 });
});

// Ledger balance
// ---------------------------------------------------------------------------

test("H-04: currentLeaveBalance sums the full entry chain, in any order", () => {
  const entries = [
    ledgerEntry({ periodStart: "2026-09-01", accrued: 40, balance: 40, createdAt: "2026-09-02T00:00:00" }),
    // An entry booked to an EARLIER period but posted later still counts.
    ledgerEntry({ periodStart: "2026-08-01", adjustment: 2, balance: 99, createdAt: "2026-09-05T00:00:00" }),
    ledgerEntry({
      periodStart: "2026-09-01",
      used: 4,
      balance: 36,
      createdAt: "2026-09-03T00:00:00",
      note: "time-off t1",
    }),
  ];
  // 40 − 4 + 2: the stored running balance is informational only.
  assert.equal(currentLeaveBalance(entries, "pto"), 38);
  assert.equal(currentLeaveBalance(entries, "sick"), 0);
  assert.equal(currentLeaveBalance([], "pto"), 0);
  // Fractional hours do not leak binary noise.
  assert.equal(
    currentLeaveBalance(
      [ledgerEntry({ accrued: 0.1 }), ledgerEntry({ accrued: 0.2 })],
      "pto",
    ),
    0.3,
  );
});

test("H-04: post an entry, reverse it — the balance returns to the pre-entry value", () => {
  const opening = ledgerEntry({ id: "le-open", accrued: 80, createdAt: "2026-09-01T08:00:00" });
  const before = currentLeaveBalance([opening], "pto");
  const mistake = ledgerEntry({
    id: "le-mistake",
    adjustment: 1,
    note: "test adjustment",
    createdAt: "2026-09-02T08:00:00",
  });
  assert.equal(currentLeaveBalance([opening, mistake], "pto"), 81);

  assert.deepEqual(validateLedgerReversal([opening, mistake], mistake, "Posted by mistake"), []);
  const input = buildLedgerReversal(mistake, "  Posted by mistake ");
  assert.equal(input.reversesEntryId, "le-mistake");
  assert.equal(input.adjustment, -1);
  assert.equal(input.accrued, 0);
  assert.equal(input.used, 0);
  assert.equal(input.note, "Posted by mistake");
  assert.equal(input.periodStart, mistake.periodStart);
  assert.equal(input.submissionKey, "reversal:le-mistake");

  const reversal = ledgerEntry({
    id: "le-rev",
    ...input,
    createdBy: "hr-user",
    createdAt: "2026-09-03T08:00:00",
  });
  const chain = [opening, mistake, reversal];
  assert.equal(currentLeaveBalance(chain, "pto"), before);

  // A used-hours original reverses to the opposite sign too.
  const debit = ledgerEntry({ id: "le-debit", used: 8 });
  assert.equal(buildLedgerReversal(debit, "wrong request").adjustment, 8);
});

test("H-04: the original stays in history, linked both ways to its reversal", () => {
  const opening = ledgerEntry({ id: "le-open", accrued: 80, createdAt: "2026-09-01T08:00:00" });
  const mistake = ledgerEntry({ id: "le-mistake", adjustment: 1, createdAt: "2026-09-02T08:00:00" });
  const reversal = ledgerEntry({
    id: "le-rev",
    ...buildLedgerReversal(mistake, "Posted by mistake"),
    createdAt: "2026-09-03T08:00:00",
  });
  const rows = ledgerHistory([reversal, opening, mistake], "pto");
  assert.deepEqual(
    rows.map((r) => r.entry.id),
    ["le-open", "le-mistake", "le-rev"],
  );
  assert.deepEqual(
    rows.map((r) => r.runningBalance),
    [80, 81, 80],
  );
  assert.equal(rows[1].reversedBy?.id, "le-rev");
  assert.equal(rows[1].reverses, null);
  assert.equal(rows[2].reverses?.id, "le-mistake");
  assert.equal(rows[2].reversedBy, null);
  assert.equal(rows[0].reversedBy, null);
});

test("H-04: a second reversal of the same entry is rejected; so is reversing a reversal", () => {
  const mistake = ledgerEntry({ id: "le-mistake", adjustment: 1 });
  const reversal = ledgerEntry({
    id: "le-rev",
    ...buildLedgerReversal(mistake, "Posted by mistake"),
  });
  const chain = [mistake, reversal];
  assert.deepEqual(validateLedgerReversal(chain, mistake, "again"), [
    LEDGER_ALREADY_REVERSED_ERROR,
  ]);
  assert.equal(
    ledgerDuplicateError(chain, buildLedgerReversal(mistake, "again")),
    LEDGER_ALREADY_REVERSED_ERROR,
  );
  assert.deepEqual(validateLedgerReversal(chain, reversal, "undo the undo"), [
    LEDGER_REVERSAL_OF_REVERSAL_ERROR,
  ]);
  assert.deepEqual(validateLedgerReversal([mistake], mistake, "   "), [
    LEDGER_REVERSAL_REASON_ERROR,
  ]);
  assert.deepEqual(validateLedgerReversal([mistake], undefined, "why"), [
    LEDGER_ENTRY_NOT_FOUND_ERROR,
  ]);
});

test("H-04: a correction is not a duplicate; a repeated submission still is", () => {
  const first = ledgerEntry({
    id: "le-1",
    adjustment: 1,
    periodStart: "2026-09-01",
    submissionKey: "adjustment:form-1",
  });
  // The old one-entry-per-period rule is gone: a second entry in the same
  // period with its own submission is fine…
  assert.equal(
    ledgerDuplicateError([first], {
      staffId: first.staffId,
      leaveType: "pto",
      periodStart: "2026-09-01",
      adjustment: -1,
      submissionKey: "adjustment:form-2",
    }),
    null,
  );
  // …and so is the reversal of the entry, which references its original.
  assert.equal(ledgerDuplicateError([first], buildLedgerReversal(first, "fix")), null);
  // The same submission posted twice is refused.
  assert.equal(
    ledgerDuplicateError([first], {
      staffId: first.staffId,
      leaveType: "pto",
      adjustment: 1,
      submissionKey: "adjustment:form-1",
    }),
    LEDGER_DUPLICATE_ERROR,
  );
  // Entries without a key (legacy callers) are never treated as duplicates.
  assert.equal(
    ledgerDuplicateError([first], { staffId: first.staffId, leaveType: "pto", adjustment: 1 }),
    null,
  );
});

// Time-off hours + balance validation
// ---------------------------------------------------------------------------

test("PHASE2: timeOffRequestHours counts inclusive calendar days", () => {
  assert.equal(timeOffRequestHours("2026-09-14", "2026-09-16"), 24);
  assert.equal(timeOffRequestHours("2026-09-14", "2026-09-14"), 8);
  assert.equal(timeOffRequestHours("2026-09-14", "2026-09-15", 10), 20);
});

test("PHASE2: validateTimeOffBalance blocks overdrafts and warns on thin balances", () => {
  const blocked = validateTimeOffBalance(24, 20, "pto" as LeaveType);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errors.length, 1);
  const thin = validateTimeOffBalance(16, 20, "pto" as LeaveType);
  assert.equal(thin.ok, true);
  assert.equal(thin.warnings.length, 1);
  const healthy = validateTimeOffBalance(8, 40, "pto" as LeaveType);
  assert.equal(healthy.ok, true);
  assert.deepEqual(healthy.errors, []);
  assert.deepEqual(healthy.warnings, []);
  // Exactly the balance leaves 0 < 8, so it warns but passes.
  const exact = validateTimeOffBalance(20, 20, "sick" as LeaveType);
  assert.equal(exact.ok, true);
  assert.equal(exact.warnings.length, 1);
});

// summarizeTimecard with overtime rules
// ---------------------------------------------------------------------------

test("PHASE2: legacy call shape keeps weekly-40 behavior without rules", () => {
  const summary = summarizeTimecard(fiveNineHourDays(), {
    unpaidBreakMinutesPerDay: 0,
  });
  assert.equal(summary.overtimeMinutes, 300);
  assert.equal(summary.regularMinutes, 2400);
});

test("PHASE2: explicit 40h-week rules match the legacy default", () => {
  const summary = summarizeTimecard(fiveNineHourDays(), {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules(),
  });
  assert.equal(summary.totalMinutes, 2700);
  assert.equal(summary.regularMinutes, 2400);
  assert.equal(summary.overtimeMinutes, 300);
});

test("PHASE2: daily overtime stacks per day before the weekly layer", () => {
  // 5 x 10h days, daily threshold 8h: 5 x 2h daily OT = 10h; weekly 40h
  // leaves nothing, so weekly OT is 0 — no double count.
  const punches = workDays(["14", "15", "16", "17", "18"].map((d) => `2026-09-${d}`), "08:00:00", "18:00:00");
  const summary = summarizeTimecard(punches, {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules({
      weeklyThresholdHours: 40,
      dailyThresholdHours: 8,
    }),
  });
  assert.equal(summary.totalMinutes, 3000);
  assert.equal(summary.overtimeMinutes, 600);
  assert.equal(summary.regularMinutes, 2400);
});

test("PHASE2: custom weekly threshold replaces the 40h default", () => {
  const punches = workDays(["14", "15", "16", "17", "18"].map((d) => `2026-09-${d}`), "08:00:00", "17:00:00");
  const summary = summarizeTimecard(punches, {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules({ weeklyThresholdHours: 36 }),
  });
  assert.equal(summary.totalMinutes, 2700);
  assert.equal(summary.overtimeMinutes, 540); // 45h - 36h
  assert.equal(summary.regularMinutes, 2160);
});

test("PHASE2: seventh-consecutive-day rule pays the 7th day beyond its threshold", () => {
  // 7 x 10h days: 7th-day OT = 10h - 8h = 2h; weekly OT = 70h - 40h - 2h = 28h.
  const dates = ["14", "15", "16", "17", "18", "19", "20"].map((d) => `2026-09-${d}`);
  const punches = workDays(dates, "08:00:00", "18:00:00");
  const summary = summarizeTimecard(punches, {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules({
      weeklyThresholdHours: 40,
      dailyThresholdHours: null,
      seventhConsecutiveDay: true,
      seventhDayThresholdHours: 8,
    }),
  });
  assert.equal(summary.totalMinutes, 4200);
  assert.equal(summary.overtimeMinutes, 1800); // 2h seventh + 28h weekly
  assert.equal(summary.regularMinutes, 2400);
});

test("PHASE2: six consecutive days earn no seventh-day overtime", () => {
  const dates = ["14", "15", "16", "17", "18", "19"].map((d) => `2026-09-${d}`);
  const punches = workDays(dates, "08:00:00", "18:00:00");
  const summary = summarizeTimecard(punches, {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules({
      weeklyThresholdHours: 40,
      seventhConsecutiveDay: true,
      seventhDayThresholdHours: 8,
    }),
  });
  assert.equal(summary.overtimeMinutes, 1200); // 60h - 40h weekly only
  assert.equal(summary.regularMinutes, 2400);
});

test("PHASE2: overnight shifts attribute to the clock-in day under daily rules", () => {
  // 22:00 -> 06:00 next day is 10h on 2026-09-14 (night-shift rule); daily
  // threshold 8h -> 2h OT lands on the start day, weekly 40h leaves 0.
  const punches = [
    punch({ kind: "in", punchedAt: "2026-09-14T22:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-15T08:00:00" }),
  ];
  const summary = summarizeTimecard(punches, {
    unpaidBreakMinutesPerDay: 0,
    overtimeRules: overtimeRules({
      weeklyThresholdHours: 40,
      dailyThresholdHours: 8,
    }),
  });
  assert.equal(summary.totalMinutes, 600);
  assert.equal(summary.overtimeMinutes, 120);
  assert.equal(summary.regularMinutes, 480);
});

// validateShiftSwap
// ---------------------------------------------------------------------------

const SWAP_NOW = "2026-09-10T12:00:00";

function swapInput(overrides: Partial<ValidateShiftSwapInput> = {}) {
  const offered = shift({
    id: "shift-offered",
    staffId: "staff-a",
    startsAt: "2026-09-14T08:00:00",
    endsAt: "2026-09-14T16:00:00",
  });
  return {
    offeredShift: offered,
    requesterId: "staff-a",
    requesterShifts: [] as HrShift[],
    claimerId: "staff-b",
    claimerShifts: [] as HrShift[],
    claimedShift: null as HrShift | null,
    nowIso: SWAP_NOW,
    ...overrides,
  };
}

test("PHASE2: validateShiftSwap passes a clean open claim", () => {
  assert.deepEqual(validateShiftSwap(swapInput()), []);
});

test("PHASE2: validateShiftSwap rejects an already-started offered shift", () => {
  const errors = validateShiftSwap(
    swapInput({
      offeredShift: shift({
        id: "shift-offered",
        staffId: "staff-a",
        startsAt: "2026-09-09T08:00:00",
        endsAt: "2026-09-09T16:00:00",
      }),
    }),
  );
  assert.ok(errors.some((e) => /already started/i.test(e)));
});

test("PHASE2: validateShiftSwap rejects claiming your own posting", () => {
  const errors = validateShiftSwap(swapInput({ claimerId: "staff-a" }));
  assert.ok(errors.some((e) => /own/i.test(e)));
});

test("PHASE2: validateShiftSwap rejects when the offered shift overlaps the claimer's shift", () => {
  const errors = validateShiftSwap(
    swapInput({
      claimerShifts: [
        shift({
          id: "shift-claimer",
          staffId: "staff-b",
          startsAt: "2026-09-14T12:00:00",
          endsAt: "2026-09-14T20:00:00",
        }),
      ],
    }),
  );
  assert.ok(errors.some((e) => /overlap/i.test(e)));
});

test("PHASE2: validateShiftSwap rejects when the counter-offer overlaps the requester's other shift", () => {
  const errors = validateShiftSwap(
    swapInput({
      claimedShift: shift({
        id: "shift-claimed",
        staffId: "staff-b",
        startsAt: "2026-09-15T08:00:00",
        endsAt: "2026-09-15T16:00:00",
      }),
      requesterShifts: [
        shift({
          id: "shift-requester-other",
          staffId: "staff-a",
          startsAt: "2026-09-15T12:00:00",
          endsAt: "2026-09-15T20:00:00",
        }),
      ],
    }),
  );
  assert.ok(errors.some((e) => /overlap/i.test(e)));
});

test("PHASE2: validateShiftSwap ignores the offered shift itself in the requester's list", () => {
  const offered = shift({
    id: "shift-offered",
    staffId: "staff-a",
    startsAt: "2026-09-14T08:00:00",
    endsAt: "2026-09-14T16:00:00",
  });
  const errors = validateShiftSwap(
    swapInput({
      offeredShift: offered,
      requesterShifts: [offered],
      claimedShift: shift({
        id: "shift-claimed",
        staffId: "staff-b",
        startsAt: "2026-09-16T08:00:00",
        endsAt: "2026-09-16T16:00:00",
      }),
    }),
  );
  assert.deepEqual(errors, []);
});

// hub.manage_pay_settings permission
// ---------------------------------------------------------------------------

test("PHASE2 + D64: hub.manage_pay_settings defaults for admin/HR only", () => {
  for (const role of ["administrator", "hr"]) {
    assert.equal(defaultPermissions(role)["hub.manage_pay_settings"], true, role);
  }
  for (const role of [
    // D64 (2026-12-17): pay settings are HR / administrator by default; a PM
    // gets them only by a per-person grant or a role change.
    "program_manager",
    "house_manager",
    "dsp",
    "nurse",
    "auditor",
  ]) {
    assert.equal(
      defaultPermissions(role)["hub.manage_pay_settings"],
      false,
      role,
    );
  }
  assert.equal(
    PERMISSION_LABELS["hub.manage_pay_settings"],
    "Edit pay settings and pay rates (overtime rules, leave accrual, per-site pay rates, employee numbers)",
  );
});

/* ------------------------------------------------------------------ */
/* HR-KIOSK (2026-09-16): kiosk time clock                              */
/* ------------------------------------------------------------------ */

import {
  DEFAULT_PUNCH_RULES,
  applyPunchRounding,
  detectPunchExceptions,
  findAutoClockoutCandidates,
  isWithinGrace,
  scheduledVsActual,
  scoreTimecard,
  validateMissedPunchReport,
} from "./hr";
import type { HrPunchRules } from "./hr";

function punchRules(overrides: Partial<HrPunchRules> = {}): HrPunchRules {
  return {
    ...DEFAULT_PUNCH_RULES,
    agencyId: "agency-test",
    updatedBy: null,
    updatedAt: "2026-09-16T00:00:00",
    ...overrides,
  };
}

const KIOSK_NOW = "2026-09-16T12:00:00.000Z";

// applyPunchRounding
// ---------------------------------------------------------------------------

test("KIOSK: rounding 0 minutes leaves the punch untouched", () => {
  assert.equal(
    applyPunchRounding("2026-09-16T08:07:00Z", punchRules({ roundingMinutes: 0 })),
    "2026-09-16T08:07:00Z",
  );
});

test("KIOSK: 15-minute rounding snaps to the nearest bucket", () => {
  // Punch stamps are UTC ISO strings; a zone-less literal would be read in
  // the machine's local zone and only pass on a UTC host.
  const rules = punchRules({ roundingMinutes: 15 });
  assert.equal(applyPunchRounding("2026-09-16T08:07:00Z", rules), "2026-09-16T08:00:00.000Z");
  assert.equal(applyPunchRounding("2026-09-16T08:08:00Z", rules), "2026-09-16T08:15:00.000Z");
  assert.equal(applyPunchRounding("2026-09-16T08:00:00Z", rules), "2026-09-16T08:00:00.000Z");
});

test("KIOSK: rounding supports 5 and 10 minute buckets, ties round up", () => {
  assert.equal(
    applyPunchRounding("2026-09-16T08:02:30Z", punchRules({ roundingMinutes: 5 })),
    "2026-09-16T08:05:00.000Z",
  );
  assert.equal(
    applyPunchRounding("2026-09-16T08:06:00Z", punchRules({ roundingMinutes: 10 })),
    "2026-09-16T08:10:00.000Z",
  );
});

test("KIOSK: rounding passes invalid input through unchanged", () => {
  assert.equal(applyPunchRounding("not-a-time", punchRules({ roundingMinutes: 15 })), "not-a-time");
});

// isWithinGrace
// ---------------------------------------------------------------------------

test("KIOSK: isWithinGrace tolerates both directions with an inclusive boundary", () => {
  assert.equal(isWithinGrace("2026-09-16T08:05:00", "2026-09-16T08:00:00", 5), true);
  assert.equal(isWithinGrace("2026-09-16T07:55:00", "2026-09-16T08:00:00", 5), true);
  assert.equal(isWithinGrace("2026-09-16T08:06:00", "2026-09-16T08:00:00", 5), false);
  assert.equal(isWithinGrace("2026-09-16T07:54:00", "2026-09-16T08:00:00", 5), false);
  assert.equal(isWithinGrace("not-a-time", "2026-09-16T08:00:00", 5), false);
});

// detectPunchExceptions
// ---------------------------------------------------------------------------

function kioskFlags(punches: HrPunch[], shifts: HrShift[], rules?: Partial<HrPunchRules>) {
  return detectPunchExceptions(punches, shifts, [], punchRules(rules), KIOSK_NOW);
}

test("KIOSK: late and early flags respect the agency grace", () => {
  const flags = kioskFlags(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:10:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T15:50:00" }),
    ],
    [shift()],
    { graceMinutes: 5 },
  );
  const kinds = flags.flatMap((f) => f.flags);
  assert.ok(kinds.includes("late"), JSON.stringify(flags));
  assert.ok(kinds.includes("early"), JSON.stringify(flags));
});

test("KIOSK: a punch on the grace boundary raises no late/early flag", () => {
  const flags = kioskFlags(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:05:00" }), // exactly 5 min late
      punch({ kind: "out", punchedAt: "2026-09-14T15:55:00" }), // exactly 5 min early
    ],
    [shift()],
    { graceMinutes: 5 },
  );
  const kinds = flags.flatMap((f) => f.flags);
  assert.ok(!kinds.includes("late"));
  assert.ok(!kinds.includes("early"));
});

test("KIOSK: an offline punch is flagged", () => {
  const flags = kioskFlags(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00", offline: true }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    [shift()],
  );
  assert.ok(flags.some((f) => f.flags.includes("offline")), JSON.stringify(flags));
});

test("KIOSK: a kiosk_pin punch carries no photo-related flags", () => {
  const flags = kioskFlags(
    [
      punch({
        kind: "in",
        punchedAt: "2026-09-14T08:00:00",
        verificationMethod: "kiosk_pin",
      }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    [shift()],
  );
  assert.ok(
    !flags.flatMap((f) => f.flags).includes("unverified_photo" as never),
    JSON.stringify(flags),
  );
});

test("KIOSK: remote punches keep their remote marker (reviewed in the exception view)", () => {
  const p = punch({
    kind: "in",
    punchedAt: "2026-09-14T08:00:00",
    verificationMethod: "mobile",
    remote: true,
  });
  assert.equal(p.remote, true);
});

test("KIOSK: overtime_trending is a day-level flag when worked exceeds scheduled", () => {
  const flags = kioskFlags(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T17:00:00" }), // 9h vs 8h scheduled
    ],
    [shift()],
  );
  const dayRow = flags.find((f) => f.punchId === null);
  assert.ok(dayRow, JSON.stringify(flags));
  assert.ok(dayRow.flags.includes("overtime_trending"));
  assert.equal(dayRow.date, "2026-09-14");
});

test("KIOSK: no overtime_trending when the day matches the schedule exactly", () => {
  const flags = kioskFlags(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    [shift()],
  );
  assert.ok(!flags.flatMap((f) => f.flags).includes("overtime_trending"));
});

test("KIOSK: an open punch past shift end plus buffer raises auto_clockout and missed_punch", () => {
  const flags = kioskFlags(
    [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })],
    [shift()],
    { autoClockoutBufferMinutes: 30 },
  );
  const kinds = flags.flatMap((f) => f.flags);
  assert.ok(kinds.includes("missed_punch"), JSON.stringify(flags));
  assert.ok(kinds.includes("auto_clockout"), JSON.stringify(flags));
});

test("KIOSK: an open punch inside the buffer is not yet an auto-clockout", () => {
  // 2026-09-16 now; shift ends 16:00 today on 2026-09-16 (30-min buffer not passed at 16:20).
  const todayShift = shift({ startsAt: "2026-09-16T08:00:00", endsAt: "2026-09-16T16:00:00" });
  const flags = detectPunchExceptions(
    [punch({ kind: "in", punchedAt: "2026-09-16T08:00:00" })],
    [todayShift],
    [],
    punchRules({ autoClockoutBufferMinutes: 30 }),
    "2026-09-16T16:20:00",
  );
  const kinds = flags.flatMap((f) => f.flags);
  assert.ok(kinds.includes("missed_punch")); // 15-min missed grace has passed
  assert.ok(!kinds.includes("auto_clockout")); // 30-min buffer has not
});

// scoreTimecard
// ---------------------------------------------------------------------------

test("KIOSK: a clean shift scores 100", () => {
  const score = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  assert.equal(score, 100);
});

test("KIOSK: late and early each cost 5 points", () => {
  const punches = [
    punch({ kind: "in", punchedAt: "2026-09-14T08:10:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ];
  const lateOnly = scoreTimecard(punches, [shift()], punchRules(), KIOSK_NOW);
  assert.equal(lateOnly, 95);
  const both = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:10:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T15:50:00" }),
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  // Late -5, early -5, plus a 1-point variance penalty: 460 worked vs 480
  // scheduled is 20 minutes off, 15 beyond grace, floor(15/10) = 1.
  assert.equal(both, 89);
});

test("KIOSK: a missed punch costs 15 plus the auto-clockout 10", () => {
  const score = scoreTimecard(
    [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  assert.equal(score, 75);
});

test("KIOSK: score decreases as exceptions accumulate and never goes below 0", () => {
  const clean = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  const messy = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:20:00", offline: true }),
      // never clocked out -> missed_punch + auto_clockout
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  assert.ok(messy < clean);
  const worst = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T10:00:00", offline: true }),
      punch({ kind: "in", punchedAt: "2026-09-14T13:00:00", offline: true }),
      // two overlapping open punches, far past shift end
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  assert.ok(worst >= 0 && worst <= 100);
});

test("KIOSK: large schedule variance costs 1 point per 10 minutes, capped at 15 per day", () => {
  // Scheduled 8h, worked 8h+40min: 40 - 5 grace = 35 -> 3 points.
  const score = scoreTimecard(
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T16:40:00" }),
    ],
    [shift()],
    punchRules(),
    KIOSK_NOW,
  );
  // overtime_trending (-8) + variance 35min -> 3 = 89.
  assert.equal(score, 89);
});

test("KIOSK: the score default-anchors 'now' at the latest punch when omitted", () => {
  const punches = [
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ];
  assert.equal(scoreTimecard(punches, [shift()], punchRules()), 100);
});

// scheduledVsActual
// ---------------------------------------------------------------------------

test("KIOSK: scheduledVsActual reports scheduled, actual, and variance per day", () => {
  const days = scheduledVsActual(
    [
      shift({ startsAt: "2026-09-14T08:00:00", endsAt: "2026-09-14T16:00:00" }),
      shift({ startsAt: "2026-09-15T08:00:00", endsAt: "2026-09-15T16:00:00", id: "shift-test-99" }),
    ],
    [
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-14T17:00:00" }),
      punch({ kind: "in", punchedAt: "2026-09-15T08:00:00" }),
      punch({ kind: "out", punchedAt: "2026-09-15T16:00:00" }),
    ],
  );
  assert.deepEqual(days, [
    { date: "2026-09-14", scheduledMinutes: 480, actualMinutes: 540, varianceMinutes: 60 },
    { date: "2026-09-15", scheduledMinutes: 480, actualMinutes: 480, varianceMinutes: 0 },
  ]);
});

test("KIOSK: scheduledVsActual ignores draft shifts and open segments", () => {
  const days = scheduledVsActual(
    [shift({ status: "scheduled" })], // draft — not a commitment
    [punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" })], // open — 0 minutes
  );
  assert.deepEqual(days, [
    { date: "2026-09-14", scheduledMinutes: 0, actualMinutes: 0, varianceMinutes: 0 },
  ]);
});

// findAutoClockoutCandidates
// ---------------------------------------------------------------------------

test("KIOSK: open punches past shift end plus buffer are candidates", () => {
  const candidates = findAutoClockoutCandidates(
    [punch({ kind: "in", punchedAt: "2026-09-16T08:00:00" })],
    [shift({ startsAt: "2026-09-16T08:00:00", endsAt: "2026-09-16T16:00:00", id: "shift-test-50" })],
    punchRules({ autoClockoutBufferMinutes: 30 }),
    "2026-09-16T16:45:00",
  );
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].clockOutAt, "2026-09-16T16:00:00");
  assert.equal(candidates[0].shift.id, "shift-test-50");
});

test("KIOSK: open punches inside the buffer, or with no shift, are not candidates", () => {
  const early = findAutoClockoutCandidates(
    [punch({ kind: "in", punchedAt: "2026-09-16T08:00:00" })],
    [shift({ startsAt: "2026-09-16T08:00:00", endsAt: "2026-09-16T16:00:00" })],
    punchRules({ autoClockoutBufferMinutes: 30 }),
    "2026-09-16T16:20:00",
  );
  assert.deepEqual(early, []);
  const noShift = findAutoClockoutCandidates(
    [punch({ kind: "in", punchedAt: "2026-09-16T08:00:00" })],
    [],
    punchRules({ autoClockoutBufferMinutes: 30 }),
    "2026-09-16T20:00:00",
  );
  assert.deepEqual(noShift, []);
});

test("KIOSK: non-in punches in the open list are skipped", () => {
  const candidates = findAutoClockoutCandidates(
    [
      punch({ kind: "out", punchedAt: "2026-09-16T12:00:00" }),
      punch({ kind: "transfer", punchedAt: "2026-09-16T13:00:00" }),
    ],
    [shift({ startsAt: "2026-09-16T08:00:00", endsAt: "2026-09-16T16:00:00" })],
    punchRules(),
    "2026-09-16T20:00:00",
  );
  assert.deepEqual(candidates, []);
});

// validateMissedPunchReport
// ---------------------------------------------------------------------------

function reportInput(overrides: Partial<Parameters<typeof validateMissedPunchReport>[0]> = {}) {
  return {
    workDate: "2026-09-14",
    claimedInAt: "2026-09-14T08:00:00",
    claimedOutAt: "2026-09-14T16:00:00",
    reason: "Kiosk was offline when I arrived.",
    nowIso: "2026-09-16T12:00:00.000Z",
    ...overrides,
  };
}

test("KIOSK: a sane report validates clean", () => {
  assert.deepEqual(validateMissedPunchReport(reportInput()), []);
});

test("KIOSK: one claimed time is enough", () => {
  assert.deepEqual(validateMissedPunchReport(reportInput({ claimedOutAt: null })), []);
  assert.deepEqual(validateMissedPunchReport(reportInput({ claimedInAt: null })), []);
});

test("KIOSK: no claimed times, empty reason, inverted times are rejected", () => {
  assert.ok(
    validateMissedPunchReport(reportInput({ claimedInAt: null, claimedOutAt: null })).some(
      (e) => /clock-in time/i.test(e),
    ),
  );
  assert.ok(
    validateMissedPunchReport(reportInput({ reason: "   " })).some((e) => /what happened/i.test(e)),
  );
  assert.ok(
    validateMissedPunchReport(
      reportInput({ claimedInAt: "2026-09-14T16:00:00", claimedOutAt: "2026-09-14T08:00:00" }),
    ).some((e) => /after the clock-in/i.test(e)),
  );
});

test("KIOSK: future claimed times are rejected", () => {
  const errors = validateMissedPunchReport(
    reportInput({ claimedInAt: "2026-09-17T08:00:00", claimedOutAt: "2026-09-17T16:00:00" }),
  );
  assert.ok(errors.some((e) => /in the future/i.test(e)));
});

test("KIOSK: claimed times must fall on the work date (night shift may roll over)", () => {
  const wrongDay = validateMissedPunchReport(
    reportInput({ claimedInAt: "2026-09-13T08:00:00" }),
  );
  assert.ok(wrongDay.some((e) => /2026-09-14/.test(e)));
  // Night shift: out the next morning is fine.
  const night = validateMissedPunchReport(
    reportInput({
      workDate: "2026-09-14",
      claimedInAt: "2026-09-14T22:00:00",
      claimedOutAt: "2026-09-15T06:00:00",
    }),
  );
  assert.deepEqual(night, []);
});

// transfer / break pairing integrity
// ---------------------------------------------------------------------------

test("KIOSK: a transfer punch between in and out does not break pairing", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "transfer", punchedAt: "2026-09-14T12:00:00", transferGroup: "xfer-1" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].minutes, 480);
  assert.equal(segments[0].clockOut, "2026-09-14T16:00:00");
});

test("KIOSK: break_in/break_out punches are timeline events, not segment boundaries", () => {
  const segments = pairPunches([
    punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
    punch({ kind: "break_out", punchedAt: "2026-09-14T12:00:00" }),
    punch({ kind: "break_in", punchedAt: "2026-09-14T12:30:00" }),
    punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" }),
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].minutes, 480);
});

test("KIOSK: validateClockOut still sees through break/transfer punches", () => {
  // Open in, then a break pair and a transfer: the in is still open.
  assert.doesNotThrow(() =>
    validateClockOut([
      punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
      punch({ kind: "break_out", punchedAt: "2026-09-14T12:00:00" }),
      punch({ kind: "transfer", punchedAt: "2026-09-14T13:00:00" }),
    ]),
  );
  // And a double-in is still a double-in even with a transfer in between.
  assert.throws(
    () =>
      validateClockIn(
        [
          punch({ kind: "in", punchedAt: "2026-09-14T08:00:00" }),
          punch({ kind: "transfer", punchedAt: "2026-09-14T13:00:00" }),
          punch({ kind: "in", punchedAt: "2026-09-14T14:00:00" }),
        ],
        "2026-09-14T15:00:00",
      ),
    /Already clocked in/,
  );
});

test("KIOSK: DEFAULT_PUNCH_RULES carries the documented defaults", () => {
  assert.deepEqual(DEFAULT_PUNCH_RULES, {
    roundingMinutes: 0,
    roundingApplies: "payroll",
    graceMinutes: 5,
    autoClockoutBufferMinutes: 30,
    autoApprovalScoreThreshold: 90,
  });
});

test("rollupCompliance does not accept look-alike evidence and says what to review", () => {
  const results = rollupCompliance(
    "staff-test-1",
    "dsp",
    [requirement({ key: "cpr & first aid", label: "CPR & First Aid" })],
    { ...EMPTY_EVIDENCE, certs: [{ key: "cpr", name: "CPR", expiresOn: "2027-06-01" }] },
    NOW,
  );
  assert.equal(results[0].status, "missing_or_expired");
  assert.match(results[0].evidenceNote ?? "", /Review "CPR"/);
});

// ---------------------------------------------------------------------------
// Early clock-ins match the person's nearest published shift
// (the hr_punches_lateness rule: own shift, up to 4 hours before its start)
// ---------------------------------------------------------------------------

const earlyIn = (at: string, extra: Partial<HrPunch> = {}) => punch({ kind: "in", punchedAt: `2026-09-14T${at}`, ...extra });
const stillInAt = (punches: HrPunch[], shifts: HrShift[], nowIso: string) =>
  findAutoClockoutCandidates(punches, shifts, { autoClockoutBufferMinutes: 30 }, nowIso).map((c) => c.shift.id);

test("EARLY: a clock-in 2 minutes before the shift is listed as still clocked in after it", () => {
  const s = shift({ id: "day" });
  assert.deepEqual(stillInAt([earlyIn("07:58:00")], [s], "2026-09-14T18:00:00"), ["day"]);
  assert.deepEqual(stillInAt([earlyIn("07:58:00")], [s], "2026-09-14T16:20:00"), [], "inside the 30-minute limit");
});

test("EARLY: both missed-punch scans see an early clock-in that was never closed", () => {
  const punches = [earlyIn("07:58:00")];
  assert.deepEqual(
    detectExceptions(emptyInput({ shifts: [shift()], punches })).map((e) => [e.kind, e.at]),
    [["missed_punch", "2026-09-14T16:00:00"]],
  );
  assert.deepEqual(kioskFlags(punches, [shift()]).flatMap((f) => f.flags).sort(), ["auto_clockout", "missed_punch"]);
});

test("EARLY: the match reaches 4 hours before the start and no further", () => {
  assert.equal(stillInAt([earlyIn("04:00:00")], [shift()], "2026-09-14T18:00:00").length, 1);
  assert.equal(stillInAt([earlyIn("03:59:59")], [shift()], "2026-09-14T18:00:00").length, 0);
});

test("EARLY: arriving early for the second of two back-to-back shifts is not a missed punch on the first", () => {
  const first = shift({ id: "first" });
  const second = shift({ id: "second", startsAt: "2026-09-14T16:00:00", endsAt: "2026-09-14T23:00:00" });
  const punches = [earlyIn("15:58:00")];
  assert.deepEqual(stillInAt(punches, [first, second], "2026-09-14T18:00:00"), [], "working the second shift");
  assert.deepEqual(detectExceptions(emptyInput({ shifts: [first, second], punches })), [], "nor late for the first");
  assert.deepEqual(stillInAt(punches, [first, second], "2026-09-14T23:45:00"), ["second"]);
});

test("EARLY: an unassigned shift is never matched before it starts, so it cannot hide a late clock-in", () => {
  const own = shift({ id: "own" });
  const open = shift({ id: "open", staffId: null, startsAt: "2026-09-14T12:00:00", endsAt: "2026-09-14T20:00:00" });
  assert.deepEqual(stillInAt([earlyIn("11:00:00")], [open], "2026-09-14T22:00:00"), []);
  assert.deepEqual(
    detectExceptions(emptyInput({ shifts: [own, open], punches: [earlyIn("11:00:00")], nowIso: "2026-09-14T11:05:00" })).map((e) => e.kind),
    ["late_clock_in"],
  );
});

test("EARLY: time clocked and closed before the shift starts is not an early clock-out from it", () => {
  const punches = [earlyIn("06:00:00"), punch({ kind: "out", punchedAt: "2026-09-14T07:00:00" })];
  assert.deepEqual(detectExceptions(emptyInput({ shifts: [shift()], punches })), []);
  assert.ok(!kioskFlags(punches, [shift()]).flatMap((f) => f.flags).includes("early"));
});

test("EARLY: halfway between two starts, the shift already started keeps the clock-in", () => {
  const a = shift({ id: "a", startsAt: "2026-09-14T08:00:00", endsAt: "2026-09-14T09:00:00" });
  const b = shift({ id: "b", startsAt: "2026-09-14T09:00:00", endsAt: "2026-09-14T12:00:00" });
  for (const shifts of [[a, b], [b, a]]) assert.deepEqual(stillInAt([earlyIn("08:30:00")], shifts, "2026-09-14T13:00:00"), ["a"]);
});

test("EARLY: a full shift clocked 2 minutes early scores the schedule it worked", () => {
  const punches = [earlyIn("07:58:00"), punch({ kind: "out", punchedAt: "2026-09-14T16:00:00" })];
  assert.deepEqual(detectExceptions(emptyInput({ shifts: [shift()], punches })), []);
  // 482 worked against 480 scheduled: over schedule (-8), no 8-hour variance (-15).
  assert.equal(scoreTimecard(punches, [shift()], punchRules(), KIOSK_NOW), 92);
});

test("EARLY: crossing the agency work-date boundary keeps matched schedule and actual together", () => {
  // Chicago is on daylight time: 04:58Z is 23:58 the previous work day.
  const night = shift({
    startsAt: "2026-09-15T05:02:00Z",
    endsAt: "2026-09-15T13:02:00Z",
  });
  const punches = [
    punch({ kind: "in", punchedAt: "2026-09-15T04:58:00Z" }),
    punch({ kind: "out", punchedAt: "2026-09-15T12:58:00Z" }),
  ];
  assert.deepEqual(kioskFlags(punches, [night]).flatMap((f) => f.flags), []);
  assert.equal(scoreTimecard(punches, [night], punchRules(), KIOSK_NOW), 100);
});
