import { test } from "node:test";
import assert from "node:assert/strict";
import { chicagoShiftInstants } from "./coverageWeek";
import {
  checkAssignment,
  overrideNote,
  shiftNotesForDisplay,
  planBulkRows,
  weekHoursFor,
  weekHoursSummary,
  workWeekStart,
  type CheckShift,
} from "./scheduleChecks";
import { DEFAULT_OVERTIME_LINES, type OvertimeLines } from "../../data/rules";

const LINES: OvertimeLines = DEFAULT_OVERTIME_LINES; // 40 h, +1 tolerance, 36 approaching, Sunday

let seq = 0;
function shift(staffId: string | null, date: string, start: string, end: string, siteName?: string): CheckShift {
  const times = chicagoShiftInstants(date, start, end);
  seq += 1;
  return { id: `s${seq}`, staffId, ...times, siteName };
}

/** Five 8-hour day shifts Sun–Thu of the week of Sun 2026-11-22 = 40 h. */
function fortyHours(staffId: string): CheckShift[] {
  return ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"].map((date) =>
    shift(staffId, date, "06:00", "14:00"),
  );
}

function check(overrides: Partial<Parameters<typeof checkAssignment>[0]> & { startsAt: string; endsAt: string }) {
  return checkAssignment({
    shiftId: null,
    staffId: "alex",
    staffName: "Alex Morgan",
    agencyShifts: [],
    approvedLeave: [],
    uncleared: false,
    lines: LINES,
    ...overrides,
  });
}

test("the work week follows the agency setting", () => {
  assert.equal(workWeekStart("2026-11-25", "sunday"), "2026-11-22");
  assert.equal(workWeekStart("2026-11-25", "monday"), "2026-11-23");
  assert.equal(workWeekStart("2026-11-22", "monday"), "2026-11-16", "a Sunday ends the Monday week");
});

test("an overnight counts its full hours toward the week it starts in", () => {
  const overnight = shift("alex", "2026-11-28", "22:00", "06:00"); // Sat night into Sun
  assert.equal(weekHoursFor([overnight], "alex", "2026-11-22"), 8);
  assert.equal(weekHoursFor([overnight], "alex", "2026-11-29"), 0);
});

test("double-booking is blocked, at this house or another", () => {
  const elsewhere = shift("alex", "2026-11-24", "07:00", "15:00", "Willow House");
  const result = check({ ...chicagoShiftInstants("2026-11-24", "14:00", "22:00"), agencyShifts: [elsewhere] });
  assert.equal(result.blockers.length, 1);
  assert.match(result.blockers[0], /already on 7:00 AM to 3:00 PM at Willow House/);
  // Back-to-back is fine.
  const next = check({ ...chicagoShiftInstants("2026-11-24", "15:00", "23:00"), agencyShifts: [elsewhere] });
  assert.equal(next.blockers.length, 0);
});

test("changing a shift does not clash with itself", () => {
  const own = shift("alex", "2026-11-24", "07:00", "15:00");
  const result = check({ shiftId: own.id, ...chicagoShiftInstants("2026-11-24", "08:00", "16:00"), agencyShifts: [own] });
  assert.deepEqual(result.blockers, []);
  assert.equal(result.weekHours, 8);
});

test("past the overtime line needs a reason; up to it only warns", () => {
  const base = fortyHours("alex");
  // 40 + 1 = 41: inside the tolerance, a warning only.
  const oneMore = check({ ...chicagoShiftInstants("2026-11-27", "06:00", "07:00"), agencyShifts: base });
  assert.equal(oneMore.needsReason.length, 0);
  assert.equal(oneMore.warnings.length, 1);
  assert.equal(oneMore.weekHours, 41);
  // 40 + 8 = 48: overtime, needs approval.
  const full = check({ ...chicagoShiftInstants("2026-11-27", "06:00", "14:00"), agencyShifts: base });
  assert.deepEqual(full.needsReason.map((row) => row.kind), ["overtime"]);
  assert.match(full.needsReason[0].text, /48 h this week, past the 41 h overtime line/);
});

test("the agency's own lines are used, not fixed numbers", () => {
  const strict: OvertimeLines = { weeklyLimitHours: 32, toleranceHours: 0, approachingHours: 30, weekStartsOn: "sunday" };
  const base = fortyHours("alex").slice(0, 4); // 32 h
  const result = check({ ...chicagoShiftInstants("2026-11-27", "06:00", "08:00"), agencyShifts: base, lines: strict });
  assert.deepEqual(result.needsReason.map((row) => row.kind), ["overtime"]);
});

test("approved time off and a not-cleared DSP each need a reason", () => {
  const result = check({
    ...chicagoShiftInstants("2026-11-24", "06:00", "14:00"),
    approvedLeave: [{ staffId: "alex", dates: ["2026-11-24"] }],
    uncleared: true,
  });
  assert.deepEqual(result.needsReason.map((row) => row.kind).sort(), ["time_off", "uncleared"]);
  assert.equal(
    overrideNote(["uncleared", "time_off"], "  Shadowing Jordan all shift "),
    "Not-cleared override · Working approved time off: Shadowing Jordan all shift",
  );
});

test("bulk fills never create overtime, double-booking, leave or not-cleared shifts", () => {
  const rows = [
    "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28",
  ].map((date) => ({ staffId: "alex", ...chicagoShiftInstants(date, "06:00", "14:00") }));
  const taylorRow = { staffId: "taylor", ...chicagoShiftInstants("2026-11-22", "14:00", "22:00") };
  const caseyRow = { staffId: "casey", ...chicagoShiftInstants("2026-11-23", "14:00", "22:00") };
  const jordanRow = { staffId: "jordan", ...chicagoShiftInstants("2026-11-24", "14:00", "22:00") };
  const busy = shift("jordan", "2026-11-24", "12:00", "20:00", "Willow House");
  const { keep, skipped } = planBulkRows({
    now: new Date("2026-11-21T18:00:00.000Z"),
    rows: [...rows, taylorRow, caseyRow, jordanRow],
    agencyShifts: [busy],
    approvedLeave: [{ staffId: "casey", dates: ["2026-11-23"] }],
    unclearedIds: new Set(["taylor"]),
    lines: LINES,
    nameOf: (id) => id,
  });
  // Alex: five 8-hour days reach 40; days six and seven stay open.
  assert.equal(keep.filter((row) => row.staffId === "alex").length, 5);
  assert.deepEqual(
    skipped.map((row) => row.why),
    [
      "alex would reach 48 h this week",
      "alex would reach 48 h this week",
      "taylor is not cleared to work alone",
      "casey has approved time off",
      "jordan is already working then",
    ],
  );
});

test("the week summary lists only people with hours, busiest first", () => {
  const shifts = [...fortyHours("alex"), shift("taylor", "2026-11-25", "14:00", "22:00"), shift("alex", "2026-11-27", "06:00", "14:00")];
  const rows = weekHoursSummary({
    staff: [{ id: "alex", name: "Alex Morgan" }, { id: "taylor", name: "Taylor Reed" }, { id: "casey", name: "Casey Adams" }],
    agencyShifts: shifts,
    weekStart: "2026-11-22",
    lines: LINES,
  });
  assert.deepEqual(rows.map((row) => [row.name, row.hours, row.status]), [
    ["Alex Morgan", 48, "overtime"],
    ["Taylor Reed", 8, "ok"],
  ]);
});

test("an edit replaces the saved shift exactly once as its duration changes", () => {
  const overnight = shift("staff", "2026-11-27", "22:00", "06:00");
  for (const base of [[shift("staff", "2026-11-22", "06:00", "14:00")], fortyHours("staff")]) {
    const existingHours = base.length * 8;
    for (const [end, duration] of [["06:00", 8], ["05:00", 7]] as const) {
      const result = check({
        ...chicagoShiftInstants("2026-11-27", "22:00", end),
        staffId: "staff",
        staffName: "Test staff member",
        shiftId: overnight.id,
        agencyShifts: [...base, overnight],
      });
      assert.equal(result.weekHours, existingHours + duration);
      assert.deepEqual(result.blockers, []);
    }
  }
});

test("a Sunday start belongs to the new Sunday-based work week", () => {
  const saturday = shift("staff", "2026-11-28", "22:00", "06:00");
  const sunday = shift("staff", "2026-11-29", "06:00", "14:00");
  assert.equal(weekHoursFor([saturday, sunday], "staff", "2026-11-29"), 8);
});

test("overtime reasons carry no approval claim, including legacy generated notes", () => {
  const reason = "Covering the overnight shift";
  assert.equal(overrideNote(["overtime"], reason), `Overtime reason: ${reason}`);
  assert.equal(
    shiftNotesForDisplay(`Overtime approved · Working approved time off: ${reason}`),
    `Overtime reason · Working approved time off: ${reason}`,
  );
});

test("covering from outside the house needs a reason", () => {
  const result = check({
    ...chicagoShiftInstants("2026-11-24", "07:00", "15:00"),
    outsideNote: "Works at Oak House, not assigned here. Needs a written reason.",
  });
  assert.deepEqual(result.needsReason, [
    { kind: "outside", text: "Alex Morgan: Works at Oak House, not assigned here. Needs a written reason." },
  ]);
  assert.equal(overrideNote(["outside"], "Relief"), "Covering from outside this house: Relief");
});

test("correcting a past shift asks for one reason, about the correction; a double booking still blocks", () => {
  const times = chicagoShiftInstants("2026-11-24", "07:00", "15:00");
  const result = check({
    ...times,
    correction: true,
    uncleared: true,
    notReady: ["CPR"],
    outsideNote: "Not direct care staff. Needs a written reason.",
    agencyShifts: [shift("alex", "2026-11-24", "14:00", "22:00")],
  });
  assert.deepEqual(result.needsReason.map((row) => row.kind), ["correction"]);
  assert.equal(result.blockers.length, 1);
});

test("a bulk fill leaves out past shifts and people from outside the house", () => {
  const row = (staffId: string, date: string) => ({ staffId, ...chicagoShiftInstants(date, "07:00", "15:00") });
  const plan = planBulkRows({
    rows: [row("alex", "2026-11-23"), row("alex", "2026-11-25"), row("casey", "2026-11-26")],
    agencyShifts: [],
    approvedLeave: [],
    unclearedIds: new Set(),
    lines: LINES,
    nameOf: (id) => id,
    outsideNoteOf: (id) => (id === "casey" ? "Not assigned here." : null),
    now: new Date("2026-11-24T18:00:00.000Z"),
  });
  assert.deepEqual(plan.keep, [row("alex", "2026-11-25")]);
  assert.deepEqual(plan.skipped.map((item) => item.why), ["the shift has already ended", "casey is not assigned to this house"]);
});
