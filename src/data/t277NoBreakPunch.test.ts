/**
 * T277 — "There are no breaks so remove from the clock on clock out flow."
 *
 * The kiosk no longer asks the meal-break question, so a new clock-out
 * carries attestation null. These tests pin the data side of that change:
 *  - the punch write path accepts the no-answer punch as "not asked"
 *    (p_attestation null, the same value in/transfer/break punches send);
 *  - pay-period totals, the site split and the payroll CSV treat a new
 *    no-answer shift exactly like an historical answered one: no phantom
 *    deduction, no error, and the historical answer stays as recorded.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildPayrollCsvExport, pairPunches, type HrPunch } from "./hr";
import { buildSubmitKioskPunchParams } from "./hrStore";
import { summarizePayPeriod } from "./payPeriod";
import { payrollRowsForStaff, splitPayPeriodBySite } from "./payrollSites";

let seq = 0;
function punch(
  kind: HrPunch["kind"],
  punchedAt: string,
  attestation: unknown = null,
): HrPunch {
  seq += 1;
  return {
    id: `t277-${seq}`,
    agencyId: "a",
    staffId: "s",
    kind,
    punchedAt,
    source: "kiosk",
    siteId: "site-1",
    attestation,
  } as unknown as HrPunch;
}

// 2026-09-13 is a Sunday; 8am-4pm Central (daylight time) = 13:00-21:00Z.
const PERIOD = { startsOn: "2026-09-13", endsOn: "2026-09-26" };
const HISTORICAL_ANSWER = { meal_break_taken: true, asked_at: "2026-09-14T21:00:00.000Z" };
const HISTORICAL_NO = { meal_break_taken: false, asked_at: "2026-09-15T21:00:00.000Z" };

/** Two historical shifts (answered Yes / No) and two new no-answer shifts. */
function mixedPunches(): HrPunch[] {
  return [
    punch("in", "2026-09-14T13:00:00Z"),
    punch("out", "2026-09-14T21:00:00Z", HISTORICAL_ANSWER),
    punch("in", "2026-09-15T13:00:00Z"),
    punch("out", "2026-09-15T21:00:00Z", HISTORICAL_NO),
    punch("in", "2026-09-16T13:00:00Z"),
    punch("out", "2026-09-16T21:00:00Z"),
    punch("in", "2026-09-17T13:00:00Z"),
    punch("out", "2026-09-17T21:00:00Z", undefined),
  ];
}

describe("T277 kiosk clock-out without a break answer", () => {
  test("the RPC payload sends p_attestation null for a no-answer clock-out", () => {
    const params = buildSubmitKioskPunchParams("raw-token", {
      staffId: "staff-1",
      pass: "pass-1",
      kind: "out",
      punchedAt: "2026-09-16T21:00:00.000Z",
      serviceType: null,
      individualId: null,
      attestation: null,
      note: null,
      offline: false,
    });
    assert.equal(params.p_kind, "out");
    assert.equal(params.p_attestation, null);
  });

  test("a no-answer clock-out pairs into a closed shift on the timecard", () => {
    const segments = pairPunches([
      punch("in", "2026-09-16T13:00:00Z"),
      punch("out", "2026-09-16T21:00:00Z"),
    ]);
    assert.equal(segments.length, 1);
    assert.equal(segments[0].clockOut, "2026-09-16T21:00:00Z");
    assert.equal(segments[0].minutes, 480);
  });

  test("pay-period totals: no deduction on new shifts, historical shifts unchanged", () => {
    const summary = summarizePayPeriod(mixedPunches(), PERIOD);
    // Four full 8h shifts, nothing taken off any of them.
    assert.deepEqual(summary, { regularMinutes: 1920, overtimeMinutes: 0, totalMinutes: 1920 });

    const historicalOnly = summarizePayPeriod(mixedPunches().slice(0, 4), PERIOD);
    const newOnly = summarizePayPeriod(mixedPunches().slice(4), PERIOD);
    assert.deepEqual(historicalOnly, newOnly);
  });

  test("site split and payroll CSV export the no-answer shifts with no error", () => {
    const punches = mixedPunches();
    const siteHours = splitPayPeriodBySite(punches, PERIOD);
    assert.deepEqual(siteHours, [
      { siteId: "site-1", regularMinutes: 1920, overtimeMinutes: 0, totalMinutes: 1920 },
    ]);
    const rows = payrollRowsForStaff({
      employeeId: "s",
      employeeNumber: 1001,
      employeeEmail: "s@example.com",
      employeeName: "Sam Staff",
      period: PERIOD,
      summary: summarizePayPeriod(punches, PERIOD),
      siteHours,
      leave: { pto: 0, sick: 0, vacation: 0, bereavement: 0 },
      rates: [{ staffId: "s", siteId: "site-1", hourlyRate: "15.00" }],
      siteName: () => "Main House",
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].regularHours, 32);
    assert.equal(rows[0].totalHours, 32);
    const csv = buildPayrollCsvExport(rows);
    assert.match(csv.split("\n")[1], /,32(\.00)?,/);
    assert.doesNotMatch(csv, /meal|break/i);
  });

  test("historical punches keep their recorded break answer untouched", () => {
    const punches = mixedPunches();
    summarizePayPeriod(punches, PERIOD);
    splitPayPeriodBySite(punches, PERIOD);
    assert.deepEqual(punches[1].attestation, HISTORICAL_ANSWER);
    assert.deepEqual(punches[3].attestation, HISTORICAL_NO);
    assert.equal(punches[5].attestation, null);
  });
});
