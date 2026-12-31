/**
 * Two pay periods made before overlaps were refused can still share days.
 * Whatever the two export files hold together must equal what was worked and
 * taken: never the shared days twice, and never missing.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { HrOvertimeRules, HrPunch, HrTimecardApproval, HrTimecardEvent, HrTimeOffRequest } from "./hr";
import { paidLeaveHours, summarizePayPeriod, type PayPeriodRange } from "./payPeriod";
import { firstApprovedAt, payOnceAcrossPeriods, weeksPaidHere, type ApprovedCard, type PaidElsewhere } from "./payrollOverlap";
import { approvedSiteSplit, type WeightedRateWeek } from "./payrollSites";

const STAFF = "staff-1";
const RULES = { weeklyThresholdHours: 40, dailyThresholdHours: null, seventhConsecutiveDay: false } as HrOvertimeRules;
const OPTIONS = { overtimeRules: RULES, weekStartsOn: "sunday" as const };

/** A Central-standard-time shift (UTC-6). */
function shift(id: string, date: string, startHour: number, hours: number, siteId = "site-a"): HrPunch[] {
  const start = Date.parse(`${date}T00:00:00Z`) + (startHour + 6) * 3_600_000;
  return (["in", "out"] as const).map((kind) => ({
    id: `${id}-${kind}`, agencyId: "ag", siteId, staffId: STAFF, kind,
    punchedAt: new Date(start + (kind === "out" ? hours * 3_600_000 : 0)).toISOString(),
    source: "web", note: null, shiftId: null,
  }));
}

function card(id: string, range: PayPeriodRange, punches: HrPunch[], approvedAt: string, omit: string[] = []): ApprovedCard {
  const day = (p: HrPunch) => new Date(Date.parse(p.punchedAt) - 6 * 3_600_000).toISOString().slice(0, 10);
  const covered = punches.filter((p) => day(p) >= range.startsOn && day(p) <= range.endsOn && !omit.includes(p.id));
  const totals = summarizePayPeriod(punches.filter((p) => !omit.includes(p.id)), range, OPTIONS);
  return {
    period: { id, agencyId: "ag", ...range, status: "locked", lockedBy: null, lockedAt: null },
    approval: {
      id: `card-${id}`, payPeriodId: id, staffId: STAFF, status: "approved", submittedAt: null, decidedBy: "hr",
      decidedAt: approvedAt, note: null, approvedMinutes: totals.totalMinutes, approvedOvertimeMinutes: totals.overtimeMinutes,
      approvedPunchIds: covered.map((p) => p.id),
      approvedPunches: covered.map((p) => ({ id: p.id, kind: p.kind, punchedAt: p.punchedAt })),
    } as HrTimecardApproval,
    approvedAt,
  };
}

function pay(mine: ApprovedCard, others: ApprovedCard[], punches: HrPunch[], requests: HrTimeOffRequest[] = []) {
  const { approvedMinutes, approvedOvertimeMinutes } = mine.approval;
  const total = approvedMinutes!;
  const overtime = approvedOvertimeMinutes!;
  return payOnceAcrossPeriods({
    mine,
    others,
    punches,
    requests,
    options: OPTIONS,
    summary: { totalMinutes: total, overtimeMinutes: overtime, regularMinutes: total - overtime },
    siteHours: approvedSiteSplit(mine.approval, punches, mine.period, OPTIONS),
    leave: paidLeaveHours(requests, STAFF, mine.period),
  });
}

const A = { startsOn: "2026-11-01", endsOn: "2026-11-14" };
const B = { startsOn: "2026-11-11", endsOn: "2026-11-24" };
const leaveOn = (date: string, kind = "pto") =>
  ({ id: `l-${date}`, staffId: STAFF, status: "approved", kind, startsOn: date, endsOn: date, days: [{ date, hours: 8 }] }) as unknown as HrTimeOffRequest;

test("overtime in a week the periods split is paid once, with the same regular / overtime split", () => {
  // Sun Nov 8 – Sat Nov 14: 60 h. A covers the whole week, B only Wed – Sat.
  const punches = ["08", "09", "10", "11", "12", "13"].flatMap((d, i) => shift(`d${d}`, `2026-11-${d}`, 8, 10, i % 2 ? "site-b" : "site-a"));
  punches.push(...shift("later", "2026-11-18", 8, 8));
  const whole = summarizePayPeriod(punches, { startsOn: A.startsOn, endsOn: B.endsOn }, OPTIONS);
  assert.deepEqual(whole, { regularMinutes: 48 * 60, overtimeMinutes: 20 * 60, totalMinutes: 68 * 60 });
  for (const [aAt, bAt] of [["2026-11-25", "2026-11-26"], ["2026-11-26", "2026-11-25"]]) {
    const a = card("a", A, punches, aAt);
    const b = card("b", B, punches, bAt);
    const files = [pay(a, [b], punches), pay(b, [a], punches)];
    for (const key of ["regularMinutes", "overtimeMinutes", "totalMinutes"] as const) {
      assert.equal(files.reduce((sum, f) => sum + f.summary[key], 0), whole[key], `${key}, a approved ${aAt}`);
      for (const f of files) {
        assert.equal(f.siteHours!.reduce((sum, s) => sum + s[key], 0), f.summary[key], "the house rows add up to the file's total");
      }
    }
  }
});

test("only time the other timecard covers is left out", () => {
  const punches = [...shift("both", "2026-11-12", 8, 8), ...shift("late", "2026-11-13", 8, 5)];
  // The Nov 13 shift was recorded after A was approved, so only B covers it.
  const a = card("a", A, punches, "2026-11-20", ["late-in", "late-out"]);
  const b = card("b", B, punches, "2026-11-25");
  const file = pay(b, [a], punches);
  assert.equal(file.summary.totalMinutes, 5 * 60);
  assert.equal(file.paidElsewhere?.workedMinutes, 8 * 60);
  assert.deepEqual(file.paidElsewhere?.periods.map((p) => p.id), ["a"]);
});

test("an overnight shift out of the shared days keeps the hours that are only in one period", () => {
  // Sat Nov 14 10 PM – Sun Nov 15 6 AM crosses the work week and the end of A.
  const punches = shift("night", "2026-11-14", 22, 8);
  const a = card("a", A, punches, "2026-11-20");
  const b = card("b", B, punches, "2026-11-25");
  assert.deepEqual([pay(a, [b], punches), pay(b, [a], punches)].map((f) => f.summary.totalMinutes), [120, 360]);
});

test("a shared leave day is paid once, whatever its kind; other leave days stay", () => {
  const requests = [leaveOn("2026-11-12", "sick"), leaveOn("2026-11-17")];
  const a = card("a", A, shift("one", "2026-11-03", 8, 8), "2026-11-20");
  const b = card("b", B, shift("two", "2026-11-18", 8, 8), "2026-11-25");
  assert.deepEqual(pay(a, [b], [], requests).leave, { pto: 0, sick: 8, vacation: 0, bereavement: 0 });
  const later = pay(b, [a], [], requests);
  assert.deepEqual(later.leave, { pto: 8, sick: 0, vacation: 0, bereavement: 0 });
  assert.equal(later.paidElsewhere?.leaveHours, 8);
});

test("three periods sharing one day pay it once", () => {
  const punches = shift("x", "2026-11-12", 8, 8);
  const requests = [leaveOn("2026-11-13")];
  const cards = [card("a", A, punches, "2026-11-20"), card("b", B, punches, "2026-11-21"),
    card("c", { startsOn: "2026-11-12", endsOn: "2026-11-13" }, punches, "2026-11-22")];
  const files = cards.map((c) => pay(c, cards.filter((o) => o !== c), punches, requests));
  assert.deepEqual(files.map((f) => [f.summary.totalMinutes, f.leave.pto]), [[480, 8], [0, 0], [0, 0]]);
});

test("nothing is left out for back-to-back periods or an unapproved timecard", () => {
  const punches = shift("x", "2026-11-12", 8, 8);
  const requests = [leaveOn("2026-11-13")];
  const mine = card("a", A, punches, "2026-11-25");
  const next = card("n", { startsOn: "2026-11-15", endsOn: "2026-11-28" }, punches, "2026-11-20");
  const waiting = card("b", B, punches, "2026-11-20");
  waiting.approval.status = "submitted";
  const file = pay(mine, [next, waiting], punches, requests);
  assert.equal(file.paidElsewhere, null);
  assert.equal(file.summary.totalMinutes, 480);
  assert.equal(file.leave.pto, 8);
});

test("the first approval decides the order, so re-approving a timecard never moves its hours", () => {
  const approval = { decidedAt: "2026-11-30T00:00:00Z" } as HrTimecardApproval;
  const events = [
    { event: "submitted", createdAt: "2026-11-15T00:00:00Z" },
    { event: "approved", createdAt: "2026-11-16T00:00:00Z" },
    { event: "reapproved", createdAt: "2026-11-30T00:00:00Z" },
  ] as HrTimecardEvent[];
  assert.equal(firstApprovedAt(approval, events), "2026-11-16T00:00:00Z");
  assert.equal(firstApprovedAt(approval, []), "2026-11-30T00:00:00Z", "no history: the decision on the timecard");
  // Approved in the same instant: the earlier period pays, from either side.
  const punches = shift("x", "2026-11-12", 8, 8);
  const [a, b] = [card("z", A, punches, "2026-11-20"), card("b", B, punches, "2026-11-20")];
  assert.deepEqual([pay(a, [b], punches), pay(b, [a], punches)].map((f) => f.summary.totalMinutes), [480, 0]);
});

test("the weighted-rate preview counts only overtime this file pays", () => {
  const week = (startsOn: string, endsOn: string, overtimeMinutes: number) => ({ startsOn, endsOn, overtimeMinutes }) as WeightedRateWeek;
  const weeks = [week("2026-11-08", "2026-11-14", 300), week("2026-11-15", "2026-11-21", 120)];
  const out = { overtimeByDay: new Map([["2026-11-13", 180], ["2026-11-18", 120]]) } as unknown as PaidElsewhere;
  assert.deepEqual(weeksPaidHere(weeks, out).map((w) => [w.startsOn, w.overtimeMinutes]), [["2026-11-08", 120]]);
  assert.deepEqual(weeksPaidHere(weeks, null), weeks);
});
