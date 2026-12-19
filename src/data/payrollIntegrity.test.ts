/**
 * T457 / T459 (Abbey Cluster D): payroll integrity.
 *
 * T457  the same time is approved in one pay period only; pay periods never
 *       overlap; existing double approvals are reported, never rewritten.
 * T459  no decision before submission; nothing in a period that has not
 *       started; no submission or approval of a timecard with no hours.
 * T531  the Payroll intro promises only what the viewer can do.
 *
 * Pure rules + the local store's mirror run here. The data layer is
 * exercised for real by supabase/tests/t457_t459_payroll_integrity.sql and
 * pinned against the migration text below.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { HrPayPeriod, HrTimecardApproval, HrTimeOffRequest } from "./hr";
import {
  describePayPeriod,
  doubleApprovalMessage,
  findDoubleApproval,
  hasPaidLeaveInPeriod,
  listDoubleApprovals,
  overlappingPayPeriod,
  payPeriodOverlapMessage,
  periodNotStartedMessage,
  timecardGate,
  TIMECARD_NOT_SUBMITTED,
  TIMECARD_NOTHING_TO_APPROVE,
  TIMECARD_NOTHING_TO_SUBMIT,
  payrollIntro,
} from "./payrollIntegrity";
import { installSharedHrBucket, workedAndSubmitted } from "../testSupport/sharedHrBucket";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261219235000_t457_t459_payroll_integrity.sql", import.meta.url),
  "utf8",
);

const period = (id: string, startsOn: string, endsOn: string, status: HrPayPeriod["status"] = "open"): HrPayPeriod => ({
  id,
  agencyId: "agency",
  startsOn,
  endsOn,
  status,
  lockedBy: null,
  lockedAt: null,
});

const approved = (
  id: string,
  payPeriodId: string,
  staffId: string,
  punches: { id: string; punchedAt: string }[],
): HrTimecardApproval => ({
  id,
  payPeriodId,
  staffId,
  status: "approved",
  submittedAt: null,
  decidedBy: "reviewer",
  decidedAt: "2026-11-15T12:00:00Z",
  note: null,
  approvedMinutes: 480,
  approvedPunchIds: punches.map((p) => p.id),
  approvedPunches: punches.map((p) => ({ ...p, kind: "in" as const })),
});

describe("T457 — wording", () => {
  test("a period reads the way the database writes it", () => {
    assert.equal(describePayPeriod(period("p", "2026-11-01", "2026-11-14")), "Nov 1 – Nov 14, 2026 (open)");
    assert.equal(
      describePayPeriod(period("p", "2026-12-27", "2027-01-09", "locked")),
      "Dec 27, 2026 – Jan 9, 2027 (locked)",
    );
    assert.equal(
      payPeriodOverlapMessage(period("p", "2026-11-01", "2026-11-14")),
      "These dates overlap the pay period Nov 1 – Nov 14, 2026 (open). Pay periods can't overlap, so the same time is never approved or paid twice.",
    );
    assert.equal(
      doubleApprovalMessage(period("p", "2026-11-01", "2026-11-14", "exported")),
      "Some of these hours are already approved in the pay period Nov 1 – Nov 14, 2026 (exported). The same time can be approved in only one pay period.",
    );
    assert.equal(
      periodNotStartedMessage("2027-01-03"),
      "This pay period hasn't started yet. It starts Jan 3, 2027. Timecards can be submitted and decided once it starts.",
    );
  });

  test("the database uses the same words", () => {
    for (const phrase of [
      "Pay periods can''t overlap, so the same time is never approved or paid twice.",
      "The same time can be approved in only one pay period.",
      "This pay period hasn''t started yet. It starts %. Timecards can be submitted and decided once it starts.",
      "This timecard hasn''t been submitted yet. It can be approved or returned once it is submitted.",
      "There are no hours on this timecard to submit.",
      "This timecard has 0.00 hours, so there is nothing to approve.",
    ]) {
      assert.ok(migration.includes(phrase), phrase);
    }
    assert.ok(TIMECARD_NOT_SUBMITTED.includes("hasn't been submitted yet"));
  });
});

describe("T457 — pay periods do not overlap", () => {
  const periods = [period("a", "2026-11-01", "2026-11-14"), period("b", "2026-11-15", "2026-11-28")];
  test("inclusive overlap is found, the earliest first", () => {
    assert.equal(overlappingPayPeriod(periods, "2026-11-14", "2026-11-20")?.id, "a");
    assert.equal(overlappingPayPeriod(periods, "2026-10-01", "2026-12-31")?.id, "a");
    assert.equal(overlappingPayPeriod(periods, "2026-11-28", "2026-11-28")?.id, "b");
  });
  test("adjacent ranges and the period itself do not conflict", () => {
    assert.equal(overlappingPayPeriod(periods, "2026-11-29", "2026-12-12"), null);
    assert.equal(overlappingPayPeriod(periods, "2026-10-18", "2026-10-31"), null);
    assert.equal(overlappingPayPeriod(periods, "2026-11-01", "2026-11-14", "a"), null);
  });
});

describe("T457 — the same time is approved once", () => {
  const p1 = period("p1", "2026-11-01", "2026-11-14");
  const p2 = period("p2", "2026-11-08", "2026-11-21");
  const shared = [
    { id: "in-10", punchedAt: "2026-11-10T14:00:00Z" },
    { id: "out-10", punchedAt: "2026-11-10T22:00:00Z" },
  ];
  const first = approved("a1", "p1", "staff", [{ id: "in-03", punchedAt: "2026-11-03T14:00:00Z" }, ...shared]);

  test("punches already approved in an overlapping period, on a shared day, conflict", () => {
    const hit = findDoubleApproval({
      periods: [p1, p2],
      approvals: [first],
      periodId: "p2",
      staffId: "staff",
      punchIds: ["in-10", "out-10"],
    });
    assert.equal(hit?.period.id, "p1");
    assert.equal(hit?.sharedPunches, 2);
  });

  test("another person, or the same approval, never conflicts", () => {
    assert.equal(
      findDoubleApproval({ periods: [p1, p2], approvals: [first], periodId: "p2", staffId: "other", punchIds: ["in-10"] }),
      null,
    );
    assert.equal(
      findDoubleApproval({
        periods: [p1, p2],
        approvals: [first],
        approvalId: "a1",
        periodId: "p2",
        staffId: "staff",
        punchIds: ["in-10"],
      }),
      null,
    );
  });

  test("adjacent periods never conflict, even when an overnight clock-out sits on both cards", () => {
    const a = period("a", "2026-11-01", "2026-11-14");
    const b = period("b", "2026-11-15", "2026-11-28");
    // A shift from Nov 14 22:00 to Nov 15 06:00 Central: its clock-out is
    // reviewed on both cards (whole shift on A; day in period on B).
    const overnight = approved("x", "a", "staff", [
      { id: "in-14", punchedAt: "2026-11-15T04:00:00Z" },
      { id: "out-15", punchedAt: "2026-11-15T12:00:00Z" },
    ]);
    assert.equal(
      findDoubleApproval({ periods: [a, b], approvals: [overnight], periodId: "b", staffId: "staff", punchIds: ["out-15"] }),
      null,
    );
  });

  test("existing double approvals are listed once, earlier period first", () => {
    const second = approved("a2", "p2", "staff", shared);
    const rows = listDoubleApprovals([p1, p2], [second, first]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].payPeriodId, "p1");
    assert.equal(rows[0].otherPayPeriodId, "p2");
    assert.equal(rows[0].sharedPunches, 2);
  });
});

describe("T459 — what a timecard offers", () => {
  const open = period("p", "2026-12-06", "2026-12-19");
  const base = { period: open, today: "2026-12-19", punchCount: 2, workedMinutes: 480, hasPaidLeave: false };

  test("a not-submitted card offers no decision; Submit when there are hours", () => {
    for (const approval of [null, { status: "pending" as const }]) {
      const gate = timecardGate({ ...base, approval });
      assert.equal(gate.canApprove, false);
      assert.equal(gate.canRequestChanges, false);
      assert.equal(gate.decisionBlockedReason, TIMECARD_NOT_SUBMITTED);
      assert.equal(gate.canSubmit, true);
    }
  });

  test("a future 0.00 h not-submitted card offers nothing at all (Abbey's case)", () => {
    const gate = timecardGate({
      approval: null,
      period: period("f", "2027-01-03", "2027-01-16"),
      today: "2026-12-19",
      punchCount: 0,
      workedMinutes: 0,
      hasPaidLeave: false,
    });
    assert.deepEqual(
      [gate.canSubmit, gate.canApprove, gate.canRequestChanges],
      [false, false, false],
    );
    assert.equal(gate.submitBlockedReason, periodNotStartedMessage("2027-01-03"));
    assert.equal(gate.decisionBlockedReason, periodNotStartedMessage("2027-01-03"));
  });

  test("Submit is not offered at 0.00 h", () => {
    const none = timecardGate({ ...base, approval: null, punchCount: 0, workedMinutes: 0 });
    assert.equal(none.canSubmit, false);
    assert.equal(none.submitBlockedReason, TIMECARD_NOTHING_TO_SUBMIT);
    const openShift = timecardGate({ ...base, approval: null, punchCount: 1, workedMinutes: 0 });
    assert.equal(openShift.canSubmit, false, "a lone clock-in is 0.00 h");
  });

  test("approved paid leave counts as hours", () => {
    const leave = timecardGate({ ...base, approval: { status: "submitted" }, punchCount: 0, workedMinutes: 0, hasPaidLeave: true });
    assert.equal(leave.canApprove, true);
    const submit = timecardGate({ ...base, approval: null, punchCount: 0, workedMinutes: 0, hasPaidLeave: true });
    assert.equal(submit.canSubmit, true);
  });

  test("a submitted card is decided; at 0.00 h it can only be returned", () => {
    const ok = timecardGate({ ...base, approval: { status: "submitted" } });
    assert.deepEqual([ok.canApprove, ok.canRequestChanges, ok.canSubmit], [true, true, false]);
    const zero = timecardGate({ ...base, approval: { status: "submitted" }, workedMinutes: 0 });
    assert.deepEqual([zero.canApprove, zero.canRequestChanges], [false, true]);
    assert.equal(zero.decisionBlockedReason, TIMECARD_NOTHING_TO_APPROVE);
  });

  test("a returned card waits for re-submission; an approved one is settled unless re-submitted", () => {
    const returned = timecardGate({ ...base, approval: { status: "changes_requested" } });
    assert.deepEqual([returned.canApprove, returned.canRequestChanges, returned.canSubmit], [false, false, true]);
    const settled = timecardGate({ ...base, approval: { status: "approved", amendmentStatus: null } });
    assert.deepEqual([settled.canApprove, settled.canRequestChanges, settled.canSubmit], [false, false, false]);
    const resubmitted = timecardGate({ ...base, approval: { status: "approved", amendmentStatus: "submitted" } });
    assert.deepEqual([resubmitted.canApprove, resubmitted.canRequestChanges], [true, true]);
    const changed = timecardGate({ ...base, approval: { status: "approved", amendmentStatus: "open" } });
    assert.equal(changed.canSubmit, true, "the owner re-submits changes since approval");
  });

  test("a locked period takes no submission", () => {
    const gate = timecardGate({ ...base, period: { ...open, status: "locked" }, approval: null });
    assert.equal(gate.canSubmit, false);
  });

  test("unpaid leave is not hours", () => {
    const req = (kind: HrTimeOffRequest["kind"], status: HrTimeOffRequest["status"] = "approved") =>
      ({ staffId: "s", kind, status, startsOn: "2026-12-10", endsOn: "2026-12-10" }) as HrTimeOffRequest;
    assert.equal(hasPaidLeaveInPeriod([req("pto")], "s", open), true);
    assert.equal(hasPaidLeaveInPeriod([req("unpaid")], "s", open), false);
    assert.equal(hasPaidLeaveInPeriod([req("pto", "pending")], "s", open), false);
    assert.equal(hasPaidLeaveInPeriod([req("sick")], "other", open), false);
  });
});

describe("T531 — the Payroll intro matches the viewer's powers", () => {
  test("a Program Manager (D64 default) is not promised lock or export", () => {
    const text = payrollIntro({ canCreatePeriod: false, canLockPeriod: false, canExportPayroll: false });
    assert.ok(!/lock a period|export approved/i.test(text), text);
    assert.match(text, /HR or an administrator sets up, locks and exports pay periods\./);
  });
  test("HR / administrator keep the export-first description", () => {
    const text = payrollIntro({ canCreatePeriod: true, canLockPeriod: true, canExportPayroll: true });
    assert.match(text, /^Export-first payroll: lock a period, then export approved timecards/);
  });
  test("partial grants describe only what was granted", () => {
    assert.match(payrollIntro({ canCreatePeriod: false, canLockPeriod: true, canExportPayroll: false }), /^Lock a period/);
    assert.match(payrollIntro({ canCreatePeriod: false, canLockPeriod: false, canExportPayroll: true }), /^Export approved timecards/);
    assert.match(
      payrollIntro({ canCreatePeriod: true, canLockPeriod: false, canExportPayroll: false }),
      /HR or an administrator locks and exports pay periods/,
    );
  });
});

describe("T457 / T459 — the local store mirrors the data layer", () => {
  const AGENCY = "agency-t457-local";
  const REVIEWER = "user-t457-reviewer";
  const STAFF = "user-t457-staff";
  let sharedBucket: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    sharedBucket = installSharedHrBucket(AGENCY, [REVIEWER, STAFF]);
  });
  after(() => sharedBucket.uninstall());
  beforeEach(() => sharedBucket.storage.clear());
  const as = (u: string) => sharedBucket.as(u);

  test("an overlapping period is refused, naming the period", async () => {
    await as(REVIEWER).createPayPeriod("2026-11-01", "2026-11-14");
    await assert.rejects(
      () => as(REVIEWER).createPayPeriod("2026-11-08", "2026-11-21"),
      (err: Error) => err.message === payPeriodOverlapMessage(period("x", "2026-11-01", "2026-11-14")),
    );
    await as(REVIEWER).createPayPeriod("2026-11-15", "2026-11-28");
    assert.equal((await as(REVIEWER).listPayPeriods()).length, 2);
  });

  test("time approved in one period is refused in an overlapping legacy period, and the pair is reported", async () => {
    const p1 = await as(REVIEWER).createPayPeriod("2026-11-01", "2026-11-14");
    // A legacy overlap, written straight into the bucket as old data would be.
    const root = JSON.parse(sharedBucket.storage.getItem()!) as Record<string, Record<string, { periods: HrPayPeriod[] }>>;
    const bucket = root[AGENCY][REVIEWER];
    bucket.periods.push({ ...period("legacy-p2", "2026-11-08", "2026-11-21"), agencyId: AGENCY });
    sharedBucket.storage.clear();
    sharedBucket.storage.setItem("complyrer.hr.v1", JSON.stringify({ [AGENCY]: { [REVIEWER]: bucket } }));

    await workedAndSubmitted(as, { reviewerId: REVIEWER, staffId: STAFF, periodId: p1.id, day: "2026-11-10" });
    await as(STAFF).submitTimecard("legacy-p2");
    await as(REVIEWER).decideTimecard(p1.id, STAFF, "approved");
    await assert.rejects(
      () => as(REVIEWER).decideTimecard("legacy-p2", STAFF, "approved"),
      (err: Error) => err.message === doubleApprovalMessage(period("p1", "2026-11-01", "2026-11-14")),
    );
    assert.equal((await as(REVIEWER).getTimecardApproval("legacy-p2", STAFF))?.status, "submitted");
    assert.deepEqual(await as(REVIEWER).listTimecardDoubleApprovals!(), [], "nothing double-approved");
  });

  test("not submitted, future and empty timecards are refused", async () => {
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const futureEnd = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const later = await as(REVIEWER).createPayPeriod(future, futureEnd);
    await assert.rejects(() => as(STAFF).submitTimecard(later.id), /hasn't started yet/);
    await assert.rejects(() => as(REVIEWER).decideTimecard(later.id, STAFF, "approved"), /hasn't started yet/);

    const past = await as(REVIEWER).createPayPeriod("2026-11-01", "2026-11-14");
    await assert.rejects(() => as(STAFF).submitTimecard(past.id), (e: Error) => e.message === TIMECARD_NOTHING_TO_SUBMIT);
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(past.id, STAFF, "changes_requested", "x"),
      (e: Error) => e.message === TIMECARD_NOT_SUBMITTED,
    );
    // A lone clock-in: submitted (a punch exists) but 0.00 h is never approved.
    await as(REVIEWER).addPunchForStaff({ staffId: STAFF, kind: "in", punchedAt: "2026-11-05T14:00:00.000Z", reason: "Entry" });
    await as(STAFF).submitTimecard(past.id);
    // (The lone clock-in is also a missed clock-out; the override note clears
    // the exception gate, which runs first, so the hours rule is what refuses.)
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(past.id, STAFF, "approved", undefined, undefined, { exceptionOverrideNote: "Checked" }),
      (e: Error) => e.message === TIMECARD_NOTHING_TO_APPROVE,
    );
  });
});

describe("T457 / T459 — migration contract", () => {
  test("overlap guard, state gate and the report are installed", () => {
    assert.match(migration, /create trigger hr_pay_periods_no_overlap\s+before insert or update of starts_on, ends_on, agency_id on public\.hr_pay_periods/);
    assert.match(migration, /create trigger hr_timecard_approvals_state_gate\s+before insert or update on public\.hr_timecard_approvals/);
    assert.match(migration, /hashtextextended\('hr_pay_period_roll:' \|\| new\.agency_id::text, 0\)/, "same lock as the roll-forward");
    assert.match(migration, /hashtextextended\('hr_timecard_approve:' \|\| new\.staff_id::text, 0\)/, "approvals serialize per person");
    assert.match(migration, /create or replace function public\.list_timecard_double_approvals\(\)/);
    assert.ok(!/update public\.hr_timecard_approvals/.test(migration), "existing approvals are never rewritten");
    assert.ok(!/delete from public\.hr_pay_periods/.test(migration), "existing periods are kept");
  });
});
