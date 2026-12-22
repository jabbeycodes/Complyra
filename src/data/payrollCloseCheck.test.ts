/**
 * T638 / T639 / T640: the pay-period close check and pay-period defaults.
 *
 * The data layer is exercised for real by
 * supabase/tests/t638_payroll_close_check.sql. The fixture below is the same
 * one, so the wording here is pinned to the wording the database returns.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { HrPayPeriod, HrPunch, HrTimecardApproval } from "./hr";
import {
  PAY_DATE_BEFORE_END,
  PAY_DATE_TOO_LATE,
  PAY_PERIOD_NOT_STARTED_LOCK,
  closeRefusalMessage,
  defaultPayPeriodId,
  overlappingPeriodPairs,
  payDateProblem,
  payPeriodCloseBlockers,
  payPeriodFrequencyLabel,
  payrollHoursText,
  suggestNextPayPeriod,
  workWeekAlignmentNote,
} from "./payrollCloseCheck";
import { weightedRatePreview } from "./payrollSites";
import { installSharedHrBucket } from "../testSupport/sharedHrBucket";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261222010000_t638_t639_payroll_close_check.sql", import.meta.url),
  "utf8",
);

const period = (id: string, startsOn: string, endsOn: string, status: HrPayPeriod["status"] = "open"): HrPayPeriod => ({
  id,
  agencyId: "a",
  startsOn,
  endsOn,
  status,
  lockedBy: null,
  lockedAt: null,
});

const punch = (id: string, staffId: string, siteId: string | null, kind: "in" | "out", punchedAt: string): HrPunch => ({
  id,
  agencyId: "a",
  siteId,
  staffId,
  kind,
  punchedAt,
  source: "web",
  note: null,
  shiftId: null,
});

const approval = (
  id: string,
  staffId: string,
  status: HrTimecardApproval["status"],
  extra: Partial<HrTimecardApproval> = {},
): HrTimecardApproval => ({
  id,
  payPeriodId: "p1",
  staffId,
  status,
  submittedAt: "2026-11-15T00:00:00Z",
  decidedBy: null,
  decidedAt: null,
  note: null,
  ...extra,
});

const NAMES: Record<string, string> = {
  alpha: "Staff Alpha",
  bravo: "Staff Bravo",
  charlie: "Staff Charlie",
  delta: "Staff Delta",
  echo: "Staff Echo",
};
const labels = {
  staffName: (id: string) => NAMES[id] ?? id,
  siteName: (id: string) => (id === "homeA" ? "Home A" : "Home B"),
};

// The pgTAP fixture, in TypeScript.
const P1 = period("p1", "2026-11-01", "2026-11-14");
const punches: HrPunch[] = [
  punch("a1", "alpha", "homeA", "in", "2026-11-03T14:00:00Z"),
  punch("a2", "alpha", "homeA", "out", "2026-11-03T22:00:00Z"),
  punch("b1", "bravo", "homeA", "in", "2026-11-04T14:00:00Z"),
  punch("b2", "bravo", "homeA", "out", "2026-11-04T22:00:00Z"),
  punch("c1", "charlie", "homeA", "in", "2026-11-06T14:00:00Z"),
  punch("c2", "charlie", "homeA", "out", "2026-11-06T14:25:00Z"),
  punch("d1", "delta", "homeA", "in", "2026-11-05T14:00:00Z"),
  punch("d2", "delta", "homeA", "out", "2026-11-08T05:18:00Z"),
  punch("e1", "echo", "homeB", "in", "2026-11-07T14:00:00Z"),
  punch("e2", "echo", "homeB", "out", "2026-11-07T22:00:00Z"),
];
const approvals: HrTimecardApproval[] = [
  approval("x1", "alpha", "approved", { approvedMinutes: 480, approvedPunchIds: ["a1", "a2"] }),
  approval("x2", "bravo", "submitted"),
  approval("x3", "charlie", "approved", { approvedMinutes: 25, approvedPunchIds: ["c1", "c2"], amendmentStatus: "open" }),
  approval("x5", "echo", "approved", { approvedMinutes: 480, approvedPunchIds: ["e1", "e2"] }),
];
const rates = [
  { staffId: "alpha", siteId: "homeA" },
  { staffId: "charlie", siteId: "homeA" },
  { staffId: "echo", siteId: "homeA" },
];

describe("T638 — the close check", () => {
  const check = (over: Partial<Parameters<typeof payPeriodCloseBlockers>[0]> = {}) =>
    payPeriodCloseBlockers({
      period: P1,
      stage: "lock",
      periods: [P1],
      approvals,
      punches,
      rates,
      labels,
      today: "2026-12-21",
      ...over,
    });

  test("every unfinished item is listed, in the database's words and order", () => {
    assert.deepEqual(
      check().map((b) => [b.code, b.message]),
      [
        ["submitted", "Staff Bravo's timecard is submitted but not approved. Unapproved hours are left out of the export."],
        ["not_submitted", "Staff Delta has time in this period but hasn't submitted a timecard. Those hours are left out of the export."],
        ["changed", "Staff Charlie's timecard changed after it was approved. The export pays the 0.42 h that were approved, not the changes."],
        ["long_span", "Staff Delta was clocked in for 63.30 h straight from Nov 5, 8:00 AM. Check for a missed clock-out before paying it."],
        ["blank_rate", "Staff Echo has approved hours at Home B with no pay rate on file. Those hours export with a blank pay rate."],
      ],
    );
  });

  test("a finished period has nothing to look at", () => {
    assert.deepEqual(check({ approvals: [approvals[0]], punches: punches.slice(0, 2) }), []);
  });

  test("not ended belongs to the lock step; overlap is named", () => {
    const running = period("p4", "2026-12-18", "2026-12-31");
    const lock = check({ period: running, periods: [running], approvals: [], punches: [] });
    assert.deepEqual(lock.map((b) => b.message), [
      "This period hasn't ended yet (it ends Dec 31, 2026). Locking it now stops anyone adding time for the rest of it.",
    ]);
    assert.deepEqual(check({ period: running, periods: [running], approvals: [], punches: [], stage: "export" }), []);
    const a = period("o1", "2026-10-01", "2026-10-14");
    const b = period("o2", "2026-10-10", "2026-10-23");
    assert.equal(
      check({ period: a, periods: [a, b], approvals: [], punches: [] })[0].message,
      "This period overlaps the pay period Oct 10 – Oct 23, 2026 (open). Hours on the days they share could be paid twice.",
    );
  });

  test("hours with no house are a blank rate too; a 16-hour shift is not a long span", () => {
    const pun = [punch("n1", "alpha", null, "in", "2026-11-03T14:00:00Z"), punch("n2", "alpha", null, "out", "2026-11-04T06:00:00Z")];
    const out = check({
      approvals: [approval("y", "alpha", "approved", { approvedMinutes: 960, approvedPunchIds: ["n1", "n2"] })],
      punches: pun,
    });
    assert.deepEqual(out.map((b) => b.message), [
      "Staff Alpha has approved hours with no house recorded, so they export with a blank pay rate.",
    ]);
  });

  test("the refusal reads the same as the database's", () => {
    assert.equal(
      closeRefusalMessage("lock", check().slice(0, 1)),
      "This pay period isn't ready to lock. Say why you are going ahead anyway, or fix these first: Staff Bravo's timecard is submitted but not approved. Unapproved hours are left out of the export.",
    );
    assert.equal(payrollHoursText(25), "0.42 h");
  });
});

describe("T639 — pay-period defaults", () => {
  test("timecards open on the current period, never a future one", () => {
    const past = period("past", "2026-12-04", "2026-12-17");
    const current = period("cur", "2026-12-18", "2026-12-31");
    const future = period("fut", "2027-01-01", "2027-01-14");
    assert.equal(defaultPayPeriodId([future, current, past], "2026-12-21"), "cur");
    assert.equal(defaultPayPeriodId([future, past], "2026-12-21"), "past", "between periods: the last one that ended");
    assert.equal(defaultPayPeriodId([future], "2026-12-21"), "fut", "only a future one exists");
    assert.equal(defaultPayPeriodId([], "2026-12-21"), "");
  });

  test("the next period follows the last, same length; overlaps are listed", () => {
    assert.deepEqual(suggestNextPayPeriod([period("a", "2026-12-04", "2026-12-17")], "sunday", "2026-12-21"), {
      startsOn: "2026-12-18",
      endsOn: "2026-12-31",
    });
    assert.deepEqual(suggestNextPayPeriod([], "sunday", "2026-12-23"), { startsOn: "2026-12-20", endsOn: "2027-01-02" });
    const a = period("a", "2026-12-04", "2026-12-17");
    const b = period("b", "2026-12-10", "2026-12-23");
    assert.deepEqual(overlappingPeriodPairs([b, a]).map(([x, y]) => [x.id, y.id]), [["a", "b"]]);
  });

  test("frequency, work-week alignment and pay date read plainly", () => {
    assert.equal(payPeriodFrequencyLabel({ startsOn: "2026-12-04", endsOn: "2026-12-17" }), "Every two weeks (14 days)");
    assert.equal(payPeriodFrequencyLabel({ startsOn: "2026-12-01", endsOn: "2026-12-07" }), "Weekly (7 days)");
    assert.equal(payPeriodFrequencyLabel({ startsOn: "2026-12-01", endsOn: "2026-12-15" }), "Twice a month (15 days)");
    assert.equal(workWeekAlignmentNote("2026-12-20", "sunday"), null);
    assert.match(workWeekAlignmentNote("2026-12-04", "sunday") ?? "", /^This period starts on a Friday, but your work week starts on Sunday/);
    assert.equal(payDateProblem("2026-12-17", "2026-12-16"), PAY_DATE_BEFORE_END);
    assert.equal(payDateProblem("2026-12-17", "2027-01-18"), PAY_DATE_TOO_LATE);
    assert.equal(payDateProblem("2026-12-17", "2026-12-24"), null);
    assert.equal(payDateProblem("2026-12-17", ""), null);
  });
});

describe("T640 — weighted-rate preview", () => {
  test("two rates and overtime in one week: weighted regular rate and 1.5x", () => {
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
    const pun: HrPunch[] = [];
    // 5 days x 6 h at Home A ($16) = 30 h; 3 days x 5 h at Home B ($17) = 15 h.
    days.forEach((d, i) => {
      pun.push(punch(`a${i}i`, "s", "homeA", "in", `${d}T13:00:00Z`), punch(`a${i}o`, "s", "homeA", "out", `${d}T19:00:00Z`));
    });
    days.slice(0, 3).forEach((d, i) => {
      pun.push(punch(`b${i}i`, "s", "homeB", "in", `${d}T20:00:00Z`), punch(`b${i}o`, "s", "homeB", "out", `${d}T23:59:00Z`));
    });
    const weeks = weightedRatePreview({
      punches: pun,
      staffId: "s",
      period: { startsOn: "2026-11-01", endsOn: "2026-11-14" },
      options: { weekStartsOn: "sunday" },
      rates: [
        { staffId: "s", siteId: "homeA", hourlyRate: "16.00" },
        { staffId: "s", siteId: "homeB", hourlyRate: "17.00" },
      ],
    });
    assert.equal(weeks.length, 1, "only the week with overtime and two rates");
    const w = weeks[0];
    assert.equal(w.startsOn, "2026-11-01");
    assert.equal(w.endsOn, "2026-11-07");
    const hours = 30 + (3 * 239) / 60;
    const expected = (16 * 30 + 17 * ((3 * 239) / 60)) / hours;
    assert.ok(Math.abs(w.regularRate - expected) < 1e-9);
    assert.ok(Math.abs(w.overtimeRate - expected * 1.5) < 1e-9);
    assert.equal(w.overtimeMinutes, Math.round(hours * 60) - 40 * 60);
  });

  test("a week with a missing rate gives no estimate", () => {
    const pun = [punch("i", "s", "homeA", "in", "2026-11-02T00:00:00Z"), punch("o", "s", "homeA", "out", "2026-11-03T20:00:00Z")];
    assert.deepEqual(
      weightedRatePreview({ punches: pun, staffId: "s", period: { startsOn: "2026-11-01", endsOn: "2026-11-14" }, rates: [] }),
      [],
    );
  });
});

describe("T638 — the local store mirrors the close gate", () => {
  const AGENCY = "agency-t638-local";
  const HR = "user-t638-hr";
  const STAFF = "user-t638-staff";
  let shared: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    shared = installSharedHrBucket(AGENCY, [HR, STAFF]);
  });
  after(() => shared.uninstall());
  beforeEach(() => shared.storage.clear());
  const as = (u: string) => shared.as(u);
  const localLabels = { staffName: () => "Staff Person", siteName: () => "Home A" };

  test("a lock past a submitted timecard needs a reason, which is kept and cleared on reopen", async () => {
    const p = await as(HR).createPayPeriod("2026-11-01", "2026-11-14", "2026-11-20");
    assert.equal(p.payDate, "2026-11-20");
    await as(HR).addPunchForStaff({ staffId: STAFF, kind: "in", punchedAt: "2026-11-03T14:00:00.000Z", reason: "Entry" });
    await as(HR).addPunchForStaff({ staffId: STAFF, kind: "out", punchedAt: "2026-11-03T22:00:00.000Z", reason: "Entry" });
    await as(STAFF).submitTimecard(p.id);

    const blockers = await as(HR).checkPayPeriodClose!(p.id, "lock", localLabels);
    assert.deepEqual(blockers.map((b) => b.code), ["submitted"]);
    await assert.rejects(
      () => as(HR).lockPayPeriod(p.id, { labels: localLabels }),
      (e: Error) => e.message === closeRefusalMessage("lock", blockers),
    );
    assert.equal((await as(HR).listPayPeriods())[0].status, "open");

    const locked = await as(HR).lockPayPeriod(p.id, { overrideReason: "Payroll is due today.", labels: localLabels });
    assert.equal(locked.status, "locked");
    assert.equal(locked.lockOverrideReason, "Payroll is due today.");
    assert.deepEqual(locked.lockOverrideBlockers, [blockers[0].message]);

    await assert.rejects(() => as(HR).markPayPeriodExported(p.id, { labels: localLabels }), /isn't ready to export/);
    const exported = await as(HR).markPayPeriodExported(p.id, { overrideReason: "Approved hours only.", labels: localLabels });
    assert.equal(exported.exportOverrideReason, "Approved hours only.");

    const reopened = await as(HR).reopenPayPeriod(p.id, "Fixing a card");
    assert.equal(reopened.lockOverrideReason, null);
    assert.equal(reopened.exportOverrideReason, null);
  });

  test("a finished period locks with no reason; a future one never locks", async () => {
    const p = await as(HR).createPayPeriod("2026-11-01", "2026-11-14");
    const locked = await as(HR).lockPayPeriod(p.id);
    assert.equal(locked.status, "locked");
    assert.equal(locked.lockOverrideReason ?? null, null);

    const start = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const later = await as(HR).createPayPeriod(start, end);
    await assert.rejects(
      () => as(HR).lockPayPeriod(later.id, { overrideReason: "Early" }),
      (e: Error) => e.message === PAY_PERIOD_NOT_STARTED_LOCK,
    );
    await assert.rejects(() => as(HR).createPayPeriod("2026-12-01", "2026-12-14", "2026-12-10"), (e: Error) => e.message === PAY_DATE_BEFORE_END);
  });
});

describe("T638 / T639 — migration contract", () => {
  test("the close gate runs after the D64 guard and every refusal matches the app's words", () => {
    assert.ok("hr_pay_periods_guard" < "hr_pay_periods_guard_close_check", "fires after private.guard_hr_pay_period");
    assert.match(migration, /create trigger hr_pay_periods_guard_close_check\s+before insert or update on public\.hr_pay_periods/);
    assert.ok(migration.includes(PAY_PERIOD_NOT_STARTED_LOCK.replace(/'/g, "''")));
    assert.ok(migration.includes(PAY_DATE_BEFORE_END.replace(/'/g, "''")));
    assert.ok(migration.includes(PAY_DATE_TOO_LATE.replace(/'/g, "''")));
    assert.ok(migration.includes("Say why you are going ahead anyway, or fix these first: %"));
    assert.match(migration, /grant execute on function public\.pay_period_close_check\(uuid, text\) to authenticated/);
    assert.match(migration, /new\.close_override_note := null;/, "the typed note is never stored");
  });
});
