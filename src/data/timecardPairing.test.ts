/**
 * T278 — timecard pairing follows the clock session, not sequence position.
 *
 * hr_punches has no column linking an "out" to the "in" it closed, so the
 * recorded linkage is the punch state machine the kiosk reads from the
 * server (kioskStateFromPunches): an "in" opens a session, an "out" closes
 * whatever session is open. The timecard, the pay-period summary, the payroll
 * export's segment records and the clock-in/out guards must all agree with it.
 *
 * Generic fixtures (fake ids). The repeat-clock-in shape mirrors a real
 * pre-A2 day: three clock-ins minutes apart before the first clock-out.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/timecardPairing.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectExceptions,
  pairPunchRecords,
  pairPunches,
  summarizeTimecard,
  timecardLines,
  validateClockIn,
  validateClockOut,
  type HrPunch,
  type HrShift,
} from "./hr";
import { summarizePayPeriod } from "./payPeriod";
import { kioskStateFromPunches } from "./hrStore";

const STAFF = "staff-t278";
let seq = 0;
function p(kind: HrPunch["kind"], punchedAt: string, staffId = STAFF): HrPunch {
  seq += 1;
  return {
    id: `p${seq}-${kind}-${punchedAt.slice(11, 16)}`,
    agencyId: "agency-t278",
    siteId: "site-1",
    staffId,
    kind,
    punchedAt,
    source: "kiosk",
    note: null,
    shiftId: null,
  };
}
/** A Central wall-clock time on 2026-12-13. */
const at = (hhmm: string) => `2026-12-13T${hhmm}:00-06:00`;
const PERIOD = { startsOn: "2026-12-07", endsOn: "2026-12-20" };
const OPTS = { timeZone: "America/Chicago" } as const;

/**
 * Three clock-ins (3:54, 3:56, 4:03 PM) before a 4:20 PM clock-out, then a
 * 5:00–7:35 PM shift. The kiosk calls all of it closed.
 */
function repeatInDay(): HrPunch[] {
  return [
    p("in", at("15:54")),
    p("in", at("15:56")),
    p("in", at("16:03")),
    p("out", at("16:20")),
    p("in", at("17:00")),
    p("out", at("19:35")),
  ];
}

const minutesOf = (records: Array<{ in: HrPunch; out: HrPunch | null }>) =>
  records.reduce(
    (sum, r) =>
      sum + (r.out ? Math.round((Date.parse(r.out.punchedAt) - Date.parse(r.in.punchedAt)) / 60_000) : 0),
    0,
  );

test("T278: consecutive clock-ins pair by session — each out closes the shift it actually closed", () => {
  const punches = repeatInDay();
  const pairs = pairPunchRecords(punches).map((r) => [r.in.punchedAt, r.out?.punchedAt ?? null]);
  assert.deepEqual(pairs, [
    [at("15:54"), at("16:20")],
    [at("17:00"), at("19:35")],
  ]);
  // Never the old sequential cascade (2nd in with 2nd out = 3:56–7:35).
  assert.ok(!pairs.some(([i, o]) => i === at("15:56") && o === at("19:35")));
});

test("T278: a shift the server shows as closed never renders as Missing (no open segment)", () => {
  const punches = repeatInDay();
  assert.equal(kioskStateFromPunches(STAFF, punches).clockedIn, false, "the kiosk calls it closed");
  assert.ok(pairPunches(punches).every((s) => s.clockOut !== null), "no open segment");
  const lines = timecardLines(punches);
  assert.ok(
    lines.every((l) => l.type !== "shift" || l.out !== null),
    "no shift line without a clock-out",
  );
});

test("T278: repeat clock-ins are their own lines, naming the open shift, with no hours", () => {
  const lines = timecardLines(repeatInDay());
  assert.deepEqual(
    lines.map((l) => (l.type === "shift" ? `shift ${l.in.punchedAt}` : `${l.type} ${l.punch.punchedAt}`)),
    [
      `shift ${at("15:54")}`,
      `repeat_in ${at("15:56")}`,
      `repeat_in ${at("16:03")}`,
      `shift ${at("17:00")}`,
    ],
  );
  for (const l of lines) {
    if (l.type === "repeat_in") assert.equal(l.openSince.punchedAt, at("15:54"));
  }
});

test("T278: totals equal the sum of the true pairs (pay period, week summary, line hours)", () => {
  const punches = repeatInDay();
  const truePairs = 26 + 155; // 3:54–4:20 + 5:00–7:35
  assert.equal(minutesOf(pairPunchRecords(punches)), truePairs);
  assert.equal(summarizePayPeriod(punches, PERIOD, OPTS).totalMinutes, truePairs);
  assert.equal(summarizeTimecard(punches, { unpaidBreakMinutesPerDay: 0 }).totalMinutes, truePairs);
  const lineMinutes = timecardLines(punches).reduce((s, l) => s + (l.type === "shift" ? l.minutes : 0), 0);
  assert.equal(lineMinutes, truePairs);
});

test("T278: the in/in/out/in/out cascade no longer inflates hours or invents an open punch", () => {
  const punches = [
    p("in", at("15:54")),
    p("in", at("15:56")),
    p("out", at("16:00")),
    p("in", at("16:03")),
    p("out", at("19:35")),
  ];
  // Sequential pairing gave 3:54–4:00, 3:56–7:35 and an open 4:03 (Missing).
  const lines = timecardLines(punches);
  const shifts = lines.filter((l) => l.type === "shift");
  assert.deepEqual(
    shifts.map((l) => [l.in.punchedAt, l.out?.punchedAt]),
    [
      [at("15:54"), at("16:00")],
      [at("16:03"), at("19:35")],
    ],
  );
  assert.equal(summarizePayPeriod(punches, PERIOD, OPTS).totalMinutes, 6 + 212);
});

test("T278: a genuinely open clock-in still renders as an open shift (Missing)", () => {
  const punches = [p("in", at("08:00")), p("out", at("12:00")), p("in", at("13:00"))];
  const lines = timecardLines(punches);
  const last = lines[lines.length - 1];
  assert.equal(last.type, "shift");
  assert.ok(last.type === "shift" && last.out === null && last.in.punchedAt === at("13:00"));
  assert.equal(kioskStateFromPunches(STAFF, punches).clockedIn, true);
  assert.doesNotThrow(() => validateClockOut(punches));
  assert.throws(() => validateClockIn(punches, at("14:00")), /Already clocked in/);
  assert.equal(summarizePayPeriod(punches, PERIOD, OPTS).totalMinutes, 240);
});

test("T278: an open shift with a repeat clock-in is ONE open shift from its first clock-in", () => {
  const punches = [p("in", at("15:54")), p("in", at("15:56"))];
  const lines = timecardLines(punches);
  assert.equal(lines.filter((l) => l.type === "shift" && l.out === null).length, 1);
  assert.equal(lines.filter((l) => l.type === "repeat_in").length, 1);
  assert.equal(kioskStateFromPunches(STAFF, punches).sinceIso, at("15:54"));
});

test("T278: a clock-out with no open clock-in is its own line with no hours", () => {
  const punches = [p("in", at("08:00")), p("out", at("12:00")), p("out", at("12:05"))];
  const lines = timecardLines(punches);
  assert.deepEqual(
    lines.map((l) => l.type),
    ["shift", "stray_out"],
  );
  assert.equal(summarizePayPeriod(punches, PERIOD, OPTS).totalMinutes, 240);
});

test("T278: clock-in/out guards agree with the kiosk after a repeat clock-in", () => {
  // Old LIFO guard left the 3:54 in open here; the kiosk says closed.
  const punches = [p("in", at("15:54")), p("in", at("15:56")), p("out", at("16:20"))];
  assert.doesNotThrow(() => validateClockIn(punches, at("17:00")));
  assert.throws(() => validateClockOut(punches), /No open clock-in/);
});

test("T278: open/closed matches the kiosk's server-derived state across shapes", () => {
  const shapes: HrPunch[][] = [
    repeatInDay(),
    [p("in", at("08:00"))],
    [p("in", at("08:00")), p("in", at("09:00"))],
    [p("in", at("08:00")), p("out", at("09:00")), p("out", at("10:00"))],
    [p("out", at("07:00")), p("in", at("08:00"))],
    [p("in", at("08:00")), p("break_in", at("10:00")), p("break_out", at("10:30")), p("out", at("16:00"))],
    [],
  ];
  for (const shape of shapes) {
    const kioskOpen = kioskStateFromPunches(STAFF, shape).clockedIn;
    const timecardOpen = timecardLines(shape).some((l) => l.type === "shift" && l.out === null);
    assert.equal(timecardOpen, kioskOpen, JSON.stringify(shape.map((x) => `${x.kind}@${x.punchedAt}`)));
  }
});

test("T278: normal in/out histories are unchanged (days, overnight, breaks, two staff)", () => {
  const other = "staff-other";
  const punches = [
    p("in", "2026-12-08T08:00:00-06:00"),
    p("break_in", "2026-12-08T12:00:00-06:00"),
    p("break_out", "2026-12-08T12:30:00-06:00"),
    p("out", "2026-12-08T16:00:00-06:00"),
    p("in", "2026-12-09T22:00:00-06:00"),
    p("out", "2026-12-10T06:00:00-06:00"),
    p("in", "2026-12-08T09:00:00-06:00", other),
    p("out", "2026-12-08T17:00:00-06:00", other),
  ];
  assert.deepEqual(
    pairPunches(punches).map((s) => [s.staffId, s.clockIn, s.clockOut, s.minutes]),
    [
      [STAFF, "2026-12-08T08:00:00-06:00", "2026-12-08T16:00:00-06:00", 480],
      [other, "2026-12-08T09:00:00-06:00", "2026-12-08T17:00:00-06:00", 480],
      [STAFF, "2026-12-09T22:00:00-06:00", "2026-12-10T06:00:00-06:00", 480],
    ],
  );
  assert.ok(timecardLines(punches).every((l) => l.type === "shift"));
});

test("T278: a repeat clock-in still raises overlapping_punch but never missed_punch", () => {
  const shift: HrShift = {
    id: "shift-1",
    agencyId: "agency-t278",
    siteId: "site-1",
    staffId: STAFF,
    title: "Evening",
    startsAt: at("15:45"),
    endsAt: at("16:15"),
    status: "published",
    notes: null,
    createdBy: "mgr",
  };
  const exceptions = detectExceptions({
    punches: [p("in", at("15:54")), p("in", at("15:56")), p("out", at("16:20"))],
    shifts: [shift],
    timecardApprovals: [],
    payPeriods: [],
    nowIso: at("23:00"),
  });
  const kinds = exceptions.map((e) => e.kind);
  assert.ok(kinds.includes("overlapping_punch"), `kinds: ${kinds}`);
  assert.ok(!kinds.includes("missed_punch"), `kinds: ${kinds}`);
});
