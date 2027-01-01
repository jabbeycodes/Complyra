import assert from "node:assert/strict";
import test from "node:test";
import type { HrOvertimeRules, HrPunch, HrTimeOffRequest } from "./hr";
import {
  paidLeaveHours,
  payPeriodPunchWindow,
  punchesInPayPeriod,
  summarizePayPeriod,
} from "./payPeriod";

let seq = 0;
function punch(kind: HrPunch["kind"], punchedAt: string): HrPunch {
  seq += 1;
  return { id: `p${seq}`, agencyId: "a", staffId: "s", kind, punchedAt, source: "web" } as unknown as HrPunch;
}
/** One shift given as UTC instants. */
const shift = (start: string, end: string) => [punch("in", start), punch("out", end)];
/** 8am-4pm Central (daylight time) on each date. */
const days8h = (dates: string[]) => dates.flatMap((d) => shift(`${d}T13:00:00Z`, `${d}T21:00:00Z`));
// 2026-09-13 and 2026-09-20 are Sundays.
const WEEK1 = ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"];
const WEEK2 = ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25"];
const PERIOD = { startsOn: "2026-09-13", endsOn: "2026-09-26" };
const rules = { weeklyThresholdHours: 40, dailyThresholdHours: null, seventhConsecutiveDay: false, seventhDayThresholdHours: 8 } as unknown as HrOvertimeRules;

test("two 40-hour weeks in one pay period are not overtime", () => {
  const s = summarizePayPeriod(days8h([...WEEK1, ...WEEK2]), PERIOD);
  assert.deepEqual(s, { regularMinutes: 4800, overtimeMinutes: 0, totalMinutes: 4800 });
});

test("weeks are never averaged: 48 hours then 32 hours is 8 hours of overtime", () => {
  const s = summarizePayPeriod(days8h([...WEEK1, "2026-09-19", ...WEEK2.slice(0, 4)]), PERIOD);
  assert.equal(s.totalMinutes, 4800);
  assert.equal(s.overtimeMinutes, 480);
});

test("a shift across the week boundary gives each week the hours worked in it", () => {
  // 40h Mon-Fri, then Sat Sep 19 10pm to Sun Sep 20 6am Central: 2h are week-1 overtime.
  const s = summarizePayPeriod([...days8h(WEEK1), ...shift("2026-09-20T03:00:00Z", "2026-09-20T11:00:00Z")], PERIOD);
  assert.equal(s.totalMinutes, 2880);
  assert.equal(s.overtimeMinutes, 120);
});

test("an overnight shift on the last day is split between the two pay periods, losing nothing", () => {
  const overnight = shift("2026-09-27T03:00:00Z", "2026-09-27T11:00:00Z"); // Sat 10pm-Sun 6am
  const first = summarizePayPeriod(overnight, PERIOD);
  const next = summarizePayPeriod(overnight, { startsOn: "2026-09-27", endsOn: "2026-10-10" });
  assert.equal(first.totalMinutes, 120);
  assert.equal(next.totalMinutes, 360);
});

test("days come from the agency's clock, not UTC", () => {
  // 9pm-11pm Central on Sat Sep 12, before the period, though UTC already says Sep 13.
  assert.equal(summarizePayPeriod(shift("2026-09-13T02:00:00Z", "2026-09-13T04:00:00Z"), PERIOD).totalMinutes, 0);
});

test("a period starting mid-week counts earlier hours toward the week's 40 without paying them again", () => {
  // Mon-Fri 8h plus Sat 8h; period opens Thursday.
  const s = summarizePayPeriod(days8h([...WEEK1, "2026-09-19"]), { startsOn: "2026-09-17", endsOn: "2026-09-30" });
  assert.equal(s.totalMinutes, 1440);
  assert.equal(s.overtimeMinutes, 480);
});

test("a Monday work week and agency thresholds are honoured", () => {
  const sunday = ["2026-09-20"];
  const punches = days8h([...WEEK1, ...sunday]);
  assert.equal(summarizePayPeriod(punches, PERIOD).overtimeMinutes, 0);
  assert.equal(summarizePayPeriod(punches, PERIOD, { weekStartsOn: "monday" }).overtimeMinutes, 480);
  assert.equal(
    summarizePayPeriod(days8h(WEEK1), PERIOD, { overtimeRules: { ...rules, weeklyThresholdHours: 36 } }).overtimeMinutes,
    240,
  );
});

test("the autumn clock change pays the repeated hour", () => {
  // Sat Oct 31 10pm CDT to Sun Nov 1 6am CST is 9 real hours; 2 before midnight, 7 after.
  const s = shift("2026-11-01T03:00:00Z", "2026-11-01T12:00:00Z");
  assert.equal(summarizePayPeriod(s, { startsOn: "2026-10-18", endsOn: "2026-10-31" }).totalMinutes, 120);
  assert.equal(summarizePayPeriod(s, { startsOn: "2026-11-01", endsOn: "2026-11-14" }).totalMinutes, 420);
});

test("the spring clock change does not pay the hour that never happened", () => {
  // Sat Mar 13 10pm (CST) to Sun Mar 14 6am (CDT) 2027 is 7 hours on the clock.
  const night = shift("2027-03-14T04:00:00Z", "2027-03-14T11:00:00Z");
  const s = summarizePayPeriod(night, { startsOn: "2027-03-07", endsOn: "2027-03-20" });
  assert.equal(s.totalMinutes, 420);
  // The 2 hours before midnight belong to the week that ended, the 5 after to the new one.
  assert.equal(summarizePayPeriod(night, { startsOn: "2027-03-07", endsOn: "2027-03-13" }).totalMinutes, 120);
  assert.equal(summarizePayPeriod(night, { startsOn: "2027-03-14", endsOn: "2027-03-20" }).totalMinutes, 300);
});

test("the fetch window covers the whole first work week and the last overnight", () => {
  const w = payPeriodPunchWindow({ startsOn: "2026-09-17", endsOn: "2026-09-30" });
  assert.equal(w.from, "2026-09-12T05:00:00.000Z"); // day before that week's Sunday
  assert.equal(w.to, "2026-10-02T05:00:00.000Z"); // a full day after the last day ends
});

test("only shifts touching the period are shown on its timecard", () => {
  const before = shift("2026-09-11T13:00:00Z", "2026-09-11T21:00:00Z");
  const spanning = shift("2026-09-27T03:00:00Z", "2026-09-27T11:00:00Z");
  const after = shift("2026-09-28T13:00:00Z", "2026-09-28T21:00:00Z");
  const open = [punch("in", "2026-09-26T13:00:00Z")];
  assert.deepEqual(
    punchesInPayPeriod([...before, ...spanning, ...after], PERIOD).map((p) => p.id),
    spanning.map((p) => p.id),
  );
  assert.equal(punchesInPayPeriod(open, PERIOD).length, 1);
});

function leave(over: Partial<HrTimeOffRequest>): HrTimeOffRequest {
  return { id: "l", staffId: "s", kind: "pto", status: "approved", startsOn: "2026-09-14", endsOn: "2026-09-15", days: [], ...over } as HrTimeOffRequest;
}

test("paid leave uses each day's stored hours and keeps every paid kind", () => {
  const hours = paidLeaveHours(
    [
      leave({ days: [{ date: "2026-09-14", hours: 4 }, { date: "2026-09-15", hours: 10 }] }),
      leave({ kind: "sick", days: [{ date: "2026-09-16", hours: 3.5 }] }),
      leave({ kind: "vacation", days: [{ date: "2026-09-17", hours: 6 }] }),
      leave({ kind: "bereavement", days: [{ date: "2026-09-18", hours: 8 }] }),
      leave({ kind: "unpaid", days: [{ date: "2026-09-19", hours: 8 }] }),
      leave({ status: "pending", days: [{ date: "2026-09-20", hours: 8 }] }),
      leave({ staffId: "other", days: [{ date: "2026-09-21", hours: 8 }] }),
    ],
    "s",
    PERIOD,
  );
  assert.deepEqual(hours, { pto: 14, sick: 3.5, vacation: 6, bereavement: 8 });
});

test("leave outside the period is left for the period it falls in", () => {
  const r = leave({ startsOn: "2026-09-26", endsOn: "2026-09-27", days: [{ date: "2026-09-26", hours: 8 }, { date: "2026-09-27", hours: 8 }] });
  assert.equal(paidLeaveHours([r], "s", PERIOD).pto, 8);
});

test("an old request saved without day rows still counts 8 hours a day", () => {
  assert.equal(paidLeaveHours([leave({})], "s", PERIOD).pto, 16);
});
