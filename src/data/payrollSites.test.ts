/**
 * D53: the payroll export carries a per-site pay rate on each row.
 *
 * T198 shape: a DSP works 30 h at Maple House at one rate and 15 h at Oak
 * House at another in ONE work week (45 h, crossing 40). The export must
 * reach the payroll processor as one row per site, each with that site's
 * rate and the right regular / overtime split — and Complyrer computes no
 * pay (no gross, no premium) anywhere.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPayrollCsvExport,
  formatPayRate,
  normalizePayRate,
  payRateFor,
  type HrOvertimeRules,
  type HrPunch,
  type HrStaffSitePayRate,
  type HrTimecardApproval,
  type PayrollRow,
} from "./hr";
import { summarizePayPeriod, type PaidLeaveHours } from "./payPeriod";
import { approvedSiteSplit, payrollRowsForStaff, splitPayPeriodBySite } from "./payrollSites";
import { approvedTimecardSummary } from "./timecardApproval";

const STAFF = "user-dana";
const MAPLE = "site-maple";
const OAK = "site-oak";
const SITE_NAMES: Record<string, string> = { [MAPLE]: "Maple House", [OAK]: "Oak House" };
// 2026-09-13 is a Sunday; the agency week starts Sunday (default).
const PERIOD = { startsOn: "2026-09-13", endsOn: "2026-09-26" };
const NO_LEAVE: PaidLeaveHours = { pto: 0, sick: 0, vacation: 0, bereavement: 0 };

let seq = 0;
function punch(kind: "in" | "out", punchedAt: string, siteId: string | null): HrPunch {
  seq += 1;
  return {
    id: `p${seq}`,
    agencyId: "agency-1",
    siteId,
    staffId: STAFF,
    kind,
    punchedAt,
    source: "hub",
    note: null,
    shiftId: null,
  };
}
/** One shift on a date, start/end hours in Central daylight time (UTC-5). */
function shiftAt(siteId: string | null, date: string, startHour: number, hours: number): HrPunch[] {
  const start = new Date(`${date}T00:00:00Z`);
  start.setUTCHours(startHour + 5);
  const end = new Date(start.getTime() + hours * 3_600_000);
  return [punch("in", start.toISOString(), siteId), punch("out", end.toISOString(), siteId)];
}

/** T198: Mon-Wed 10 h at Maple (30 h), then Thu 8 h + Fri 7 h at Oak (15 h). */
function t198Week(): HrPunch[] {
  return [
    ...shiftAt(MAPLE, "2026-09-14", 8, 10),
    ...shiftAt(MAPLE, "2026-09-15", 8, 10),
    ...shiftAt(MAPLE, "2026-09-16", 8, 10),
    ...shiftAt(OAK, "2026-09-17", 8, 8),
    ...shiftAt(OAK, "2026-09-18", 8, 7),
  ];
}

function rate(staffId: string, siteId: string, hourlyRate: string): HrStaffSitePayRate {
  return {
    id: `rate-${staffId}-${siteId}`,
    agencyId: "agency-1",
    staffId,
    siteId,
    hourlyRate,
    updatedBy: "user-hr",
    updatedAt: "2026-09-01T00:00:00Z",
  };
}
const RATES = [rate(STAFF, MAPLE, "17.50"), rate(STAFF, OAK, "19.25")];

/** An approval frozen the way the server freezes it (T136). */
function approvalFor(punches: HrPunch[], minutes: number, overtimeMinutes: number): HrTimecardApproval {
  return {
    id: "approval-1",
    agencyId: "agency-1",
    payPeriodId: "period-1",
    staffId: STAFF,
    status: "approved",
    submittedAt: "2026-09-27T12:00:00Z",
    decidedBy: "user-hr",
    decidedAt: "2026-09-27T13:00:00Z",
    note: null,
    approvedMinutes: minutes,
    approvedOvertimeMinutes: overtimeMinutes,
    approvedPunchIds: punches.map((p) => p.id),
    approvedPunches: punches.map((p) => ({ id: p.id, kind: p.kind, punchedAt: p.punchedAt })),
  } as HrTimecardApproval;
}

function rowsFor(
  punches: HrPunch[],
  options: { rates?: HrStaffSitePayRate[]; leave?: PaidLeaveHours; approval?: HrTimecardApproval | null } = {},
): PayrollRow[] {
  const approval = options.approval ?? null;
  const approved = approvedTimecardSummary(approval, PERIOD);
  return payrollRowsForStaff({
    employeeId: STAFF,
    employeeNumber: 104,
    employeeEmail: "dana@example.com",
    employeeName: "Dana Split",
    period: PERIOD,
    summary: approved ?? summarizePayPeriod(punches, PERIOD),
    siteHours: approved
      ? approvedSiteSplit(approval, punches, PERIOD)
      : splitPayPeriodBySite(punches, PERIOD),
    leave: options.leave ?? NO_LEAVE,
    rates: options.rates ?? RATES,
    siteName: (id) => SITE_NAMES[id] ?? "",
  });
}

const PREFIX = "104,dana@example.com,Dana Split,2026-09-13,2026-09-26";

// ---------------------------------------------------------------------------
// T198 multi-site week
// ---------------------------------------------------------------------------

test("D53/T198: a 30 h + 15 h two-site week exports one row per site with its rate and reg/OT split", () => {
  const punches = t198Week();
  const approval = approvalFor(punches, 45 * 60, 5 * 60);
  const csv = buildPayrollCsvExport(rowsFor(punches, { approval }));
  assert.deepEqual(csv.split("\n").slice(1), [
    // Maple: the first 30 h of the week, all regular, at Maple's rate.
    `${PREFIX},30,0,0,0,0,0,30,${MAPLE},Maple House,17.50`,
    // Oak: hours 31-45 — 10 h regular, then the 5 h past 40 are overtime.
    `${PREFIX},10,5,0,0,0,0,15,${OAK},Oak House,19.25`,
  ]);
});

test("D53/T198: the per-site rows add up exactly to the approved timecard", () => {
  const punches = t198Week();
  const rows = rowsFor(punches, { approval: approvalFor(punches, 2700, 300) });
  const sum = (key: "regularHours" | "overtimeHours" | "totalHours") =>
    rows.reduce((acc, r) => acc + r[key], 0);
  assert.equal(sum("regularHours"), 40);
  assert.equal(sum("overtimeHours"), 5);
  assert.equal(sum("totalHours"), 45);
});

test("D53: overtime follows the clock — work Oak first and Maple carries the hours past 40", () => {
  const punches = [
    ...shiftAt(OAK, "2026-09-14", 8, 8),
    ...shiftAt(OAK, "2026-09-15", 8, 7),
    ...shiftAt(MAPLE, "2026-09-16", 8, 10),
    ...shiftAt(MAPLE, "2026-09-17", 8, 10),
    ...shiftAt(MAPLE, "2026-09-18", 8, 10),
  ];
  const split = splitPayPeriodBySite(punches, PERIOD);
  assert.deepEqual(split, [
    { siteId: OAK, regularMinutes: 900, overtimeMinutes: 0, totalMinutes: 900 },
    { siteId: MAPLE, regularMinutes: 1500, overtimeMinutes: 300, totalMinutes: 1800 },
  ]);
});

test("D53: the rows carry rates only — no gross, premium or pay amount anywhere in the file", () => {
  const punches = t198Week();
  const csv = buildPayrollCsvExport(rowsFor(punches, { approval: approvalFor(punches, 2700, 300) }));
  const header = csv.split("\n")[0];
  assert.ok(!/gross|premium|amount|wage|pay_total|earnings/i.test(header), header);
  // 30 h x 17.50 = 525 and 10 h x 19.25 + 5 h x 19.25 x 1.5 would be pay math: never present.
  for (const figure of ["525", "192.5", "144.375", "336.875"]) {
    assert.ok(!csv.includes(figure), `no computed pay figure ${figure} in the export`);
  }
});

// ---------------------------------------------------------------------------
// Missing-data convention: a missing rate is an EMPTY cell, never 0
// ---------------------------------------------------------------------------

test("D53: a staff member with no rate at a site exports that row's rate cell empty (not 0)", () => {
  const punches = t198Week();
  const csv = buildPayrollCsvExport(
    rowsFor(punches, { approval: approvalFor(punches, 2700, 300), rates: [rate(STAFF, MAPLE, "17.50")] }),
  );
  const [, maple, oak] = csv.split("\n");
  assert.ok(maple.endsWith(`,${MAPLE},Maple House,17.50`), maple);
  assert.ok(oak.endsWith(`,10,5,0,0,0,0,15,${OAK},Oak House,`), oak);
  assert.ok(!oak.endsWith(",0") && !oak.endsWith(",0.00"), "never a $0 rate");
});

test("D53: hours punched without a site export with empty site and rate cells", () => {
  const punches = [...shiftAt(null, "2026-09-14", 8, 8)];
  const csv = buildPayrollCsvExport(rowsFor(punches));
  assert.equal(csv.split("\n")[1], `${PREFIX},8,0,0,0,0,0,8,,,`);
});

// ---------------------------------------------------------------------------
// Approved hours are never reshaped
// ---------------------------------------------------------------------------

test("D53: when the frozen approval does not match its snapshot split, the approved hours export on one row with no site", () => {
  const punches = t198Week();
  // Approved as 45 h with NO overtime (e.g. rules differed at approval).
  const approval = approvalFor(punches, 2700, 0);
  assert.equal(approvedSiteSplit(approval, punches, PERIOD), null);
  const csv = buildPayrollCsvExport(rowsFor(punches, { approval }));
  assert.deepEqual(csv.split("\n").slice(1), [`${PREFIX},45,0,0,0,0,0,45,,,`]);
});

test("D53: a punch added after approval (an open amendment) never reaches the export rows", () => {
  const approvedPunches = t198Week();
  const approval = approvalFor(approvedPunches, 2700, 300);
  const live = [...approvedPunches, ...shiftAt(OAK, "2026-09-19", 8, 6)];
  const split = approvedSiteSplit(approval, live, PERIOD);
  assert.ok(split);
  assert.equal(split.reduce((a, s) => a + s.totalMinutes, 0), 2700);
});

test("D53: the snapshot's sites come from the live punches with the same ids", () => {
  const punches = t198Week();
  const approval = approvalFor(punches, 2700, 300);
  const split = approvedSiteSplit(approval, punches, PERIOD);
  assert.deepEqual(split?.map((s) => s.siteId), [MAPLE, OAK]);
});

// ---------------------------------------------------------------------------
// Same engine as the timecard
// ---------------------------------------------------------------------------

test("D53: with daily overtime on, each site keeps the overtime of its own long days and rows still sum to the timecard", () => {
  const rules = {
    weeklyThresholdHours: 40,
    dailyThresholdHours: 8,
    seventhConsecutiveDay: false,
    seventhDayThresholdHours: 8,
  } as unknown as HrOvertimeRules;
  const punches = t198Week();
  const options = { overtimeRules: rules };
  const split = splitPayPeriodBySite(punches, PERIOD, options);
  const total = summarizePayPeriod(punches, PERIOD, options);
  // Maple: three 10 h days -> 2 h daily OT each. Oak: 8 h + 7 h -> none daily,
  // and the weekly layer only counts what daily OT has not already taken.
  assert.deepEqual(split, [
    { siteId: MAPLE, regularMinutes: 1440, overtimeMinutes: 360, totalMinutes: 1800 },
    { siteId: OAK, regularMinutes: 900, overtimeMinutes: 0, totalMinutes: 900 },
  ]);
  assert.equal(split.reduce((a, s) => a + s.overtimeMinutes, 0), total.overtimeMinutes);
  assert.equal(split.reduce((a, s) => a + s.regularMinutes, 0), total.regularMinutes);
});

test("D53: a period opening mid-week counts earlier hours toward 40 but exports only the period's hours", () => {
  // Maple Mon-Wed (30 h) falls before the period; Oak Thu-Fri (15 h) inside it.
  const period = { startsOn: "2026-09-17", endsOn: "2026-09-30" };
  const split = splitPayPeriodBySite(t198Week(), period);
  assert.deepEqual(split, [{ siteId: OAK, regularMinutes: 600, overtimeMinutes: 300, totalMinutes: 900 }]);
});

// ---------------------------------------------------------------------------
// Leave and empty timecards keep their existing shape
// ---------------------------------------------------------------------------

test("D53: paid leave rides a row with no site and no rate", () => {
  const punches = t198Week();
  const rows = rowsFor(punches, {
    approval: approvalFor(punches, 2700, 300),
    leave: { pto: 8, sick: 0, vacation: 0, bereavement: 0 },
  });
  const csv = buildPayrollCsvExport(rows).split("\n").slice(1);
  assert.equal(csv.length, 3);
  assert.equal(csv[2], `${PREFIX},0,0,8,0,0,0,8,,,`);
});

test("paid leave is not hours worked: 40 worked and 16 of leave export no overtime", () => {
  const punches = ["14", "15", "16", "17"].flatMap((d) => shiftAt(MAPLE, `2026-09-${d}`, 8, 10));
  const summary = summarizePayPeriod(punches, PERIOD);
  assert.equal(summary.overtimeMinutes, 0);
  const rows = rowsFor(punches, {
    approval: approvalFor(punches, summary.totalMinutes, summary.overtimeMinutes),
    leave: { pto: 8, sick: 8, vacation: 0, bereavement: 0 },
  });
  const sum = (key: "regularHours" | "overtimeHours" | "totalHours") => rows.reduce((n, r) => n + r[key], 0);
  assert.deepEqual([sum("regularHours"), sum("overtimeHours"), sum("totalHours")], [40, 0, 56]);
});

test("D53: an approved timecard with no hours and no leave still exports one all-zero row", () => {
  const csv = buildPayrollCsvExport(rowsFor([], { approval: approvalFor([], 0, 0) }));
  assert.deepEqual(csv.split("\n").slice(1), [`${PREFIX},0,0,0,0,0,0,0,,,`]);
});

// ---------------------------------------------------------------------------
// Money: exact strings, never truncated
// ---------------------------------------------------------------------------

test("D53: normalizePayRate keeps every digit and canonicalizes without a float", () => {
  assert.equal(normalizePayRate("17.5"), "17.50");
  assert.equal(normalizePayRate("$ 17.50"), "17.50");
  assert.equal(normalizePayRate("15.3750"), "15.375");
  assert.equal(normalizePayRate("15.3755"), "15.3755");
  assert.equal(normalizePayRate("018"), "18.00");
  assert.equal(normalizePayRate("1,250.00"), "1250.00");
  assert.equal(normalizePayRate("0.01"), "0.01");
  for (const bad of ["", "abc", "-5", "17.12345", "0", "0.00", "10000", ".5"]) {
    assert.throws(() => normalizePayRate(bad), Error, bad);
  }
});

test("D53: formatPayRate shows at least cents and never truncates", () => {
  assert.equal(formatPayRate("17.5000"), "17.50");
  assert.equal(formatPayRate("19.3755"), "19.3755");
  assert.equal(formatPayRate("15.3750"), "15.375");
  assert.equal(formatPayRate("18"), "18.00");
});

test("D53: a four-decimal rate reaches the CSV exactly", () => {
  const punches = shiftAt(MAPLE, "2026-09-14", 8, 8);
  const csv = buildPayrollCsvExport(rowsFor(punches, { rates: [rate(STAFF, MAPLE, "19.3755")] }));
  assert.ok(csv.split("\n")[1].endsWith(`,${MAPLE},Maple House,19.3755`));
});

test("D53: payRateFor looks up the person + site pair only", () => {
  assert.equal(payRateFor(RATES, STAFF, MAPLE), "17.50");
  assert.equal(payRateFor(RATES, STAFF, OAK), "19.25");
  assert.equal(payRateFor(RATES, "someone-else", MAPLE), null);
  assert.equal(payRateFor(RATES, STAFF, null), null);
});
