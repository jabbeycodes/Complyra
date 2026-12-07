import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENCY_TIME_ZONE,
  agencyClockHHMM,
  agencyDateKey,
  agencyDayRange,
  agencyDaysRange,
  agencyInputToIso,
  agencyToday,
  formatAgencyDate,
  formatAgencyDateTime,
  formatAgencyTime,
  isoToAgencyInput,
  resolveAgencyTimeZone,
} from "./agencyTime";
import { dailyTotals, dateKeyOf, scheduledVsActual as hrScheduledVsActual, validateClockIn, type HrPunch, type HrShift } from "./hr";
import { summarizePayPeriod } from "./payPeriod";
import { openPunchWindow, punchDayRange } from "./hrStore";
import { scheduledVsActual } from "../features/employeeHub/punchInsights";
import { formatSignatureDate } from "../features/signatures/signatureUtils";
import { formatDate, formatDateLong } from "../components";
import { formatSignatureTimestamp } from "../pdf/delegationPdf";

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

test("T1 helper: an evening instant is today's agency day, not tomorrow's UTC day", () => {
  assert.equal(AGENCY_TIME_ZONE, "America/Chicago");
  assert.equal(agencyToday(EVENING_NOW), "2026-12-06");
  assert.equal(agencyDateKey(EVENING_IN), "2026-12-06");
  assert.equal(agencyDateKey("2026-12-07T01:00:00+00:00"), "2026-12-06");
  assert.equal(agencyClockHHMM(EVENING_IN), "19:00");
});

test("T1 helper: plain dates and zone-less wall-clock text are read as written", () => {
  assert.equal(agencyDateKey("2026-12-06"), "2026-12-06");
  assert.equal(agencyDateKey("2026-12-06T23:30:00"), "2026-12-06");
  assert.equal(agencyClockHHMM("2026-12-06T23:30:00"), "23:30");
  assert.equal(formatAgencyTime("2026-12-06T19:05:00"), "7:05 PM");
});

test("T1 helper: timezone-parameterized — the same instant buckets per zone", () => {
  assert.equal(agencyDateKey(EVENING_IN, "America/New_York"), "2026-12-06");
  assert.equal(agencyDateKey(EVENING_IN, "America/Los_Angeles"), "2026-12-06");
  assert.equal(agencyDateKey(EVENING_IN, "UTC"), "2026-12-07");
  assert.equal(agencyClockHHMM(EVENING_IN, "America/New_York"), "20:00");
  assert.equal(formatAgencyTime(EVENING_IN, "America/Los_Angeles"), "5:00 PM");
  assert.equal(resolveAgencyTimeZone("America/Denver"), "America/Denver");
  assert.equal(resolveAgencyTimeZone("Not/AZone"), AGENCY_TIME_ZONE);
  assert.equal(resolveAgencyTimeZone(null), AGENCY_TIME_ZONE);
});

test("T1 helper: day ranges are real UTC instants covering the whole agency day", () => {
  assert.deepEqual(agencyDayRange("2026-12-06"), {
    from: "2026-12-06T06:00:00.000Z",
    to: "2026-12-07T05:59:59.999Z",
  });
  // Daylight time: the offset follows the date.
  assert.deepEqual(agencyDayRange("2026-07-14"), {
    from: "2026-07-14T05:00:00.000Z",
    to: "2026-07-15T04:59:59.999Z",
  });
  // Spanning a DST change (Nov 1, 2026 ends daylight time).
  assert.deepEqual(agencyDaysRange("2026-10-31", "2026-11-01"), {
    from: "2026-10-31T05:00:00.000Z",
    to: "2026-11-02T05:59:59.999Z",
  });
});

test("T1 helper: datetime-local inputs are agency wall-clock both ways", () => {
  assert.equal(agencyInputToIso("2026-12-06T19:00"), EVENING_IN);
  assert.equal(isoToAgencyInput(EVENING_IN), "2026-12-06T19:00");
  assert.equal(agencyInputToIso("garbage"), null);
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
  // Same wording private.agency_time_text writes into the detail text
  // ("Dec 6, 2026, 7:00 PM CST"), so column and detail read one clock.
  assert.equal(formatAgencyDateTime(EVENING_IN), "Dec 6, 7:00 PM CST");
  assert.equal(formatAgencyDateTime("2026-07-15T00:30:00.000Z"), "Jul 14, 7:30 PM CDT");
});

/* ------------------- surface 5: signature dates agree ---------------------- */

test("T1 surface 5: the signature dialog and the packet view show the same date", () => {
  const signedAt = "2026-12-07T01:50:00.000Z"; // Dec 6, 7:50 PM CST
  assert.equal(formatSignatureDate(signedAt), "Dec 6, 2026");
  assert.equal(formatDateLong(signedAt), "Dec 6, 2026");
  assert.equal(formatDate(signedAt), "Dec 6");
  assert.equal(formatAgencyDate(signedAt), formatSignatureDate(signedAt));
  // The delegation PDF — a third renderer of the same signature — agrees too.
  assert.equal(formatSignatureTimestamp(signedAt), "12/6/26 7:50 PM");
  // Plain dates are untouched.
  assert.equal(formatDateLong("2026-12-06"), "Dec 6, 2026");
});
