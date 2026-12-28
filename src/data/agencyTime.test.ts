import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agencyClockHHMM,
  agencyDaysRange,
  agencyInputToIso,
  formatAgencyDate,
  formatAgencyDateTime,
  formatAgencyTime,
  isoToAgencyInput,
  printedSignatureStamp,
} from "./agencyTime";
import { agencyDay } from "./agencyDay";
import { zonedWallTimeMs } from "./dueItems";
import { shiftFormFromSpan, shiftSpanFromForm } from "./shiftForm";
import { describeOpenShiftWhen } from "./openShifts";
import { dailyTotals, dateKeyOf, scheduledVsActual as hrScheduledVsActual, validateClockIn, type HrPunch, type HrShift } from "./hr";
import { summarizePayPeriod } from "./payPeriod";
import { payPeriodCloseBlockers } from "./payrollCloseCheck";
import { describeTimeException } from "./timeExceptions";
import { openPunchWindow, punchDayRange } from "./hrStore";
import { scheduledVsActual } from "../features/employeeHub/punchInsights";
import { formatSignatureDate } from "../features/signatures/signatureUtils";
import { formatDate, formatDateLong } from "../components";
import { clockLabel } from "../features/overview/rightNow";

/**
 * T1 — the UTC-boundary family. Every fixture sits in the evening split:
 * after 6 PM Central the UTC date has already rolled to tomorrow, while the
 * agency day has not. A punch at 7 PM CT on Dec 6 must be "Dec 6" on every
 * surface: today's time clock, who's here now, Hours by day, the timecard,
 * the activity log, and both renderings of a signature date.
 */
const EVENING_IN = "2026-12-07T01:00:00.000Z"; // Sun Dec 6, 7:00 PM CST
const EVENING_OUT = "2026-12-07T04:30:00.000Z"; // Sun Dec 6, 10:30 PM CST
const EVENING_NOW = new Date("2026-12-07T02:15:00.000Z"); // Dec 6, 8:15 PM CST

function punch(kind: HrPunch["kind"], punchedAt: string, id = `${kind}-${punchedAt}`): HrPunch {
  return {
    id,
    agencyId: "agency-1",
    siteId: "site-1",
    staffId: "staff-1",
    kind,
    punchedAt,
    source: "hub",
    note: null,
    shiftId: null,
  };
}

/* ------------------------------ the shared helper ------------------------- */

test("T1 helper: an evening instant reads on the agency day and clock", () => {
  assert.equal(agencyDay(EVENING_IN), "2026-12-06");
  assert.equal(agencyClockHHMM(EVENING_IN), "19:00");
  assert.equal(agencyClockHHMM("2026-12-07T06:00:00Z"), "00:00");
  assert.equal(formatAgencyTime(EVENING_IN), "7:00 PM");
  assert.equal(formatAgencyTime("2026-12-07T01:00:00+00:00"), "7:00 PM");
});

test("T1 helper: plain dates and zone-less wall-clock text are read as written", () => {
  assert.equal(agencyClockHHMM("2026-12-06T23:30:00"), "23:30");
  assert.equal(formatAgencyTime("2026-12-06T19:05:00"), "7:05 PM");
  assert.equal(formatAgencyDate("2026-12-06"), "Dec 6, 2026");
  assert.equal(formatAgencyTime("not a time"), "not a time");
  assert.equal(formatAgencyDate("not a date"), "not a date");
});

test("T1 helper: day ranges are real UTC instants covering the whole agency day", () => {
  assert.deepEqual(agencyDaysRange("2026-12-06"), { from: "2026-12-06T06:00:00.000Z", to: "2026-12-07T05:59:59.999Z" });
  // Daylight time: the offset follows the date.
  assert.deepEqual(agencyDaysRange("2026-07-14"), { from: "2026-07-14T05:00:00.000Z", to: "2026-07-15T04:59:59.999Z" });
  // Spanning a clock change (Nov 1, 2026 ends daylight time).
  assert.deepEqual(agencyDaysRange("2026-10-31", "2026-11-01"), { from: "2026-10-31T05:00:00.000Z", to: "2026-11-02T05:59:59.999Z" });
});

test("T1 helper: datetime-local inputs are agency wall-clock both ways", () => {
  assert.equal(agencyInputToIso("2026-12-06T19:00"), EVENING_IN);
  assert.equal(isoToAgencyInput(EVENING_IN), "2026-12-06T19:00");
  assert.equal(agencyInputToIso("garbage"), null);
  assert.equal(isoToAgencyInput("garbage"), "");
});

test("every hour of both clock-change days saves and reads back as typed", () => {
  for (const day of ["2026-11-01", "2027-03-14"]) {
    for (let h = 0; h < 24; h += 1) {
      if (day === "2027-03-14" && h === 2) continue; // 2 AM does not exist that day
      const typed = `${day}T${String(h).padStart(2, "0")}:30`;
      assert.equal(isoToAgencyInput(agencyInputToIso(typed)!), typed);
    }
  }
  // The skipped time reads an hour later, as Postgres reads it.
  assert.equal(new Date(zonedWallTimeMs("2027-03-14", 150, "America/Chicago")).toISOString(), "2027-03-14T08:30:00.000Z");
  // A 6 AM to 2 PM shift on the November change used to save as 5 AM.
  const span = shiftSpanFromForm("2026-11-01", "06:00", "14:00")!;
  assert.deepEqual(span, { startsAt: "2026-11-01T12:00:00.000Z", endsAt: "2026-11-01T20:00:00.000Z" });
  assert.deepEqual(shiftFormFromSpan(span.startsAt, span.endsAt), { date: "2026-11-01", start: "06:00", end: "14:00" });
});

test("an open shift offer and the Right now strip read the agency clock", () => {
  assert.equal(
    describeOpenShiftWhen({ kind: "temporary", startsAt: EVENING_IN, endsAt: EVENING_OUT, days: [], windowStart: null, windowEnd: null, effectiveFrom: null }),
    "Sun, Dec 6, 7:00 p.m.–10:30 p.m.",
  );
  assert.equal(clockLabel(EVENING_IN), "7:00 PM");
  assert.equal(clockLabel("2026-12-06T19:00:00"), "7:00 PM");
});

/* ------------------- surfaces 1 & 2: time clock / who's here ---------------- */

test("T1 surface 1: today's punch range holds an open evening clock-in", () => {
  const { from, to } = punchDayRange(EVENING_NOW);
  assert.ok(EVENING_IN >= from && EVENING_IN <= to, `${EVENING_IN} outside ${from}..${to}`);
  // With it in today's list, the hub knows the person is clocked in — the
  // clock-in guard fires, which is what makes Clock Out / Break the offer.
  assert.throws(() => validateClockIn([punch("in", EVENING_IN)], EVENING_NOW.toISOString()), /clock out first/);
});

test("T1 surface 2: who's-here window keeps evening and overnight open sessions", () => {
  const evening = openPunchWindow(EVENING_NOW);
  assert.ok(Date.parse(EVENING_IN) >= Date.parse(evening.from));
  assert.ok(Date.parse(EVENING_IN) <= Date.parse(evening.to));
  // 2 AM the next morning: a 10 PM clock-in yesterday is still here.
  const overnight = openPunchWindow(new Date("2026-12-07T08:00:00.000Z"));
  assert.ok(Date.parse("2026-12-07T04:00:00.000Z") >= Date.parse(overnight.from));
});

/* -------------- surface 3: Hours by day matches the timecard --------------- */

test("T1 surface 3: Hours by day buckets the evening shift on the agency day", () => {
  const punches = [punch("in", EVENING_IN), punch("out", EVENING_OUT)];
  assert.deepEqual(dailyTotals(punches), { "2026-12-06": 210 });
  assert.equal(dateKeyOf(EVENING_IN), "2026-12-06");
  const rows = scheduledVsActual({ staffId: "staff-1", punches, shifts: [] });
  assert.deepEqual(rows.map((r) => [r.date, r.actualMinutes]), [["2026-12-06", 210]]);
});

test("T1 surface 3: Hours by day and the timecard agree on the evening day", () => {
  const punches = [punch("in", EVENING_IN), punch("out", EVENING_OUT)];
  const timecardDec6 = summarizePayPeriod(punches, { startsOn: "2026-12-06", endsOn: "2026-12-06" });
  const timecardDec7 = summarizePayPeriod(punches, { startsOn: "2026-12-07", endsOn: "2026-12-07" });
  assert.equal(timecardDec6.totalMinutes, 210);
  assert.equal(timecardDec7.totalMinutes, 0);
  const hoursByDay = hrScheduledVsActual([], punches);
  assert.deepEqual(hoursByDay.map((d) => [d.date, d.actualMinutes]), [["2026-12-06", timecardDec6.totalMinutes]]);
});

test("the pay period close check puts last-evening time in the same period as Hours by day", () => {
  // Dec 6 is the period's last day; in UTC both punches are already Dec 7.
  const punches = [punch("in", EVENING_IN), punch("out", EVENING_OUT)];
  const period = (id: string, startsOn: string, endsOn: string) =>
    ({ id, agencyId: "agency-1", startsOn, endsOn, status: "open" as const, lockedBy: null, lockedAt: null });
  const ending = period("ending", "2026-11-23", "2026-12-06");
  const next = period("next", "2026-12-07", "2026-12-20");
  const unsubmitted = (p: typeof ending) =>
    payPeriodCloseBlockers({
      period: p, stage: "export", periods: [ending, next], approvals: [], punches, rates: [],
      labels: { staffName: () => "Test Staff", siteName: () => "Home A" }, today: "2026-12-07",
    }).map((b) => b.code);
  for (const p of [ending, next]) {
    const worked = Object.keys(dailyTotals(punches)).some((day) => day >= p.startsOn && day <= p.endsOn);
    assert.equal(worked, p === ending);
    assert.deepEqual(unsubmitted(p), worked ? ["not_submitted"] : []);
  }
});

test("the GPS exception line names the same time as the punch it is about", () => {
  const line = describeTimeException({
    kind: "away_from_house", punchAt: EVENING_OUT, shiftStartsAt: null, shiftEndsAt: null,
    workedMinutes: null, scheduledMinutes: null, report: null, punchKind: "out", distanceM: 640, siteName: "Home A",
  });
  assert.ok(line.startsWith(`Clocked out at ${formatAgencyTime(EVENING_OUT)}, about `), line);
});

test("T1 surface 3: an evening scheduled shift lands on the same day as its worked minutes", () => {
  const shift: HrShift = {
    id: "shift-1",
    agencyId: "agency-1",
    siteId: "site-1",
    staffId: "staff-1",
    title: "Evening",
    startsAt: EVENING_IN,
    endsAt: EVENING_OUT,
    status: "published",
    notes: null,
    createdBy: "mgr",
  };
  const rows = scheduledVsActual({
    staffId: "staff-1",
    punches: [punch("in", EVENING_IN), punch("out", EVENING_OUT)],
    shifts: [shift],
  });
  assert.deepEqual(rows, [
    { date: "2026-12-06", scheduledMinutes: 210, actualMinutes: 210, varianceMinutes: 0, shiftLabels: ["Evening"] },
  ]);
});

/* -------------------- surface 4: activity log rendering -------------------- */

test("T1 surface 4: the activity log column renders the agency clock, zone named", () => {
  assert.equal(formatAgencyDateTime(EVENING_IN), "Dec 6, 7:00 PM Central");
  assert.equal(formatAgencyDateTime("2026-07-15T00:30:00.000Z", { year: true }), "Jul 14, 2026, 7:30 PM Central");
});

/* ------------------- surface 5: signature dates agree ---------------------- */

test("T1 surface 5: the signature dialog and the packet view show the same date", () => {
  const signedAt = "2026-12-07T01:50:00.000Z"; // Dec 6, 7:50 PM CST
  assert.equal(formatSignatureDate(signedAt), "Dec 6, 2026");
  assert.equal(formatDateLong(signedAt), "Dec 6, 2026");
  assert.equal(formatDate(signedAt), "Dec 6");
  assert.equal(formatAgencyDate(signedAt), formatSignatureDate(signedAt));
  // The printed signature line agrees too.
  assert.equal(printedSignatureStamp(signedAt), "12/6/26 7:50 PM");
  // Plain dates are untouched.
  assert.equal(formatDateLong("2026-12-06"), "Dec 6, 2026");
});
