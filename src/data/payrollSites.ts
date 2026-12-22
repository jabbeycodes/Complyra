/**
 * D53 (Joshua, 2026-12-11): the payroll export carries a PER-SITE pay rate.
 *
 * A DSP who works two homes at two rates in one week (T198: 30 h at home A
 * + 15 h at home B, crossing 40 h) must reach Paycor / ADP / Gusto as one
 * row per site, each with that site's rate and its share of the regular /
 * overtime split, so the processor blends the week from correct inputs.
 *
 * Complyrer does NOT process payroll. Nothing here multiplies hours by a
 * rate: no gross, no premium, no weighted regular rate. Rates are carried
 * through as exact decimal strings for the processor to use.
 *
 * Overtime attribution is CHRONOLOGICAL: the hours past the threshold
 * belong to the shifts worked after the threshold was crossed. It is
 * computed by adding the period's work segments one at a time in clock-in
 * order and giving each segment the change it makes to summarizePayPeriod
 * — the same engine every timecard and the export already use, so daily,
 * seventh-day and weekly overtime, unpaid breaks, work-week boundaries and
 * a period opening mid-week all behave exactly as on the timecard, and the
 * per-site rows always add up to the period's totals (the deltas telescope).
 */
import {
  pairPunchRecords,
  payRateFor,
  type HrPunch,
  type HrStaffSitePayRate,
  type HrTimecardApproval,
  type PayrollRow,
  type TimecardSummary,
} from "./hr";
import {
  summarizePayPeriod,
  type PaidLeaveHours,
  type PayPeriodOptions,
  type PayPeriodRange,
} from "./payPeriod";
import { approvedTimecardSummary } from "./timecardApproval";

export interface SiteHours extends TimecardSummary {
  /** Null when the punches carry no site. */
  siteId: string | null;
}

const ZERO: TimecardSummary = { regularMinutes: 0, overtimeMinutes: 0, totalMinutes: 0 };

/**
 * One person's period hours split by the site each work segment was
 * punched at (the clock-in's site, else the clock-out's). Sites appear in
 * the order they were first worked. Segments that add nothing to the
 * period (outside it, or still open) are skipped.
 */
export function splitPayPeriodBySite(
  punches: HrPunch[],
  period: PayPeriodRange,
  options: PayPeriodOptions = {},
): SiteHours[] {
  const bySite = new Map<string, SiteHours>();
  const used: HrPunch[] = [];
  let before = ZERO;
  for (const pair of pairPunchRecords(punches)) {
    used.push(pair.in);
    if (pair.out) used.push(pair.out);
    const after = summarizePayPeriod(used, period, options);
    const delta = {
      regularMinutes: after.regularMinutes - before.regularMinutes,
      overtimeMinutes: after.overtimeMinutes - before.overtimeMinutes,
      totalMinutes: after.totalMinutes - before.totalMinutes,
    };
    before = after;
    if (delta.regularMinutes === 0 && delta.overtimeMinutes === 0 && delta.totalMinutes === 0) {
      continue;
    }
    const siteId = pair.in.siteId ?? pair.out?.siteId ?? null;
    const key = siteId ?? "";
    const row = bySite.get(key) ?? { siteId, ...ZERO };
    row.regularMinutes += delta.regularMinutes;
    row.overtimeMinutes += delta.overtimeMinutes;
    row.totalMinutes += delta.totalMinutes;
    bySite.set(key, row);
  }
  return [...bySite.values()];
}

/**
 * The per-site split of an APPROVED timecard (T136: the export pays the
 * frozen approval, never the live punches). The split runs over the
 * approval's frozen punch snapshot; the snapshot stores no site, so each
 * covered punch's site is read from the live punch with the same id.
 *
 * Returns null — and the caller exports the approved hours on ONE row with
 * no site — when the timecard is not approved, has no frozen snapshot, or
 * the snapshot's split does not add up to the approved hours exactly (for
 * example the overtime rules changed after approval). Approved hours are
 * never re-shaped to fit a site split.
 */
export function approvedSiteSplit(
  approval: HrTimecardApproval | null,
  livePunches: readonly HrPunch[],
  period: PayPeriodRange,
  options: PayPeriodOptions = {},
): SiteHours[] | null {
  const frozen = approvedTimecardSummary(approval, period, options);
  const snapshot = approvedSnapshotPunches(approval, livePunches);
  if (!frozen || !snapshot) return null;
  const split = splitPayPeriodBySite(snapshot, period, options);
  const sum = split.reduce(
    (acc, s) => ({
      totalMinutes: acc.totalMinutes + s.totalMinutes,
      overtimeMinutes: acc.overtimeMinutes + s.overtimeMinutes,
    }),
    { totalMinutes: 0, overtimeMinutes: 0 },
  );
  if (sum.totalMinutes !== frozen.totalMinutes || sum.overtimeMinutes !== frozen.overtimeMinutes) {
    return null;
  }
  return split;
}

/**
 * An approval's frozen punch snapshot as punches, each carrying the site of
 * the live punch with the same id (the snapshot stores no site). Null when
 * the timecard is not approved or has no snapshot.
 */
export function approvedSnapshotPunches(
  approval: HrTimecardApproval | null,
  livePunches: readonly HrPunch[],
): HrPunch[] | null {
  if (approval?.status !== "approved" || !approval.approvedPunches) return null;
  const siteOf = new Map(livePunches.map((p) => [p.id, p.siteId]));
  return approval.approvedPunches.map((p) => ({
    id: p.id,
    agencyId: "",
    siteId: siteOf.get(p.id) ?? null,
    staffId: approval.staffId,
    kind: p.kind,
    punchedAt: p.punchedAt,
    source: "approved",
    note: null,
    shiftId: null,
  }));
}

/** T640: one work week where someone worked at two or more pay rates and earned overtime. */
export interface WeightedRateWeek {
  /** First and last day of the work week inside the period (YYYY-MM-DD). */
  startsOn: string;
  endsOn: string;
  /** The distinct rates worked that week, as stored ("16.00"). */
  rates: string[];
  /** Straight-time pay for the week ÷ hours worked (29 CFR 778.115). */
  regularRate: number;
  overtimeMinutes: number;
  /** 1.5 × the weighted regular rate. */
  overtimeRate: number;
}

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * T640: a PREVIEW of the weighted-average regular rate for each work week
 * in which a person worked at two or more different rates and earned
 * overtime. FLSA: overtime is due per work week (29 CFR 778.104), and with
 * several straight-time rates the regular rate is the week's straight-time
 * pay divided by its hours (29 CFR 778.115). Complyrer does not run payroll:
 * this is shown so the person exporting can sanity-check what the payroll
 * processor will calculate. Weeks with a missing rate are skipped (no
 * honest estimate exists). Hours in the same week before the period starts
 * count toward overtime but are not part of this period's average.
 */
export function weightedRatePreview(input: {
  punches: readonly HrPunch[];
  staffId: string;
  period: PayPeriodRange;
  options?: PayPeriodOptions;
  rates: readonly Pick<HrStaffSitePayRate, "staffId" | "siteId" | "hourlyRate">[];
}): WeightedRateWeek[] {
  const options = input.options ?? {};
  const weekday = new Date(`${input.period.startsOn}T00:00:00Z`).getUTCDay();
  let weekStart = addDaysIso(
    input.period.startsOn,
    -(options.weekStartsOn === "monday" ? (weekday + 6) % 7 : weekday),
  );
  const out: WeightedRateWeek[] = [];
  while (weekStart <= input.period.endsOn) {
    const weekEnd = addDaysIso(weekStart, 6);
    const range = {
      startsOn: weekStart < input.period.startsOn ? input.period.startsOn : weekStart,
      endsOn: weekEnd > input.period.endsOn ? input.period.endsOn : weekEnd,
    };
    const split = splitPayPeriodBySite([...input.punches], range, options).filter((s) => s.totalMinutes > 0);
    const priced = split.map((s) => ({ s, rate: payRateFor(input.rates, input.staffId, s.siteId) }));
    const overtime = split.reduce((a, s) => a + s.overtimeMinutes, 0);
    const distinct = [...new Set(priced.map((p) => p.rate).filter((r): r is string => r !== null))];
    if (overtime > 0 && distinct.length >= 2 && priced.every((p) => p.rate !== null)) {
      const minutes = priced.reduce((a, p) => a + p.s.totalMinutes, 0);
      const straight = priced.reduce((a, p) => a + Number(p.rate) * (p.s.totalMinutes / 60), 0);
      const regularRate = straight / (minutes / 60);
      out.push({
        startsOn: range.startsOn,
        endsOn: range.endsOn,
        rates: distinct,
        regularRate,
        overtimeMinutes: overtime,
        overtimeRate: regularRate * 1.5,
      });
    }
    weekStart = addDaysIso(weekStart, 7);
  }
  return out;
}

export interface StaffPayrollInput {
  /** Internal staff id (profile UUID): used to look up the site rates. */
  employeeId: string;
  /** T261: the payroll employee number written in the CSV's employee_id column. */
  employeeNumber: number;
  employeeEmail: string;
  employeeName: string;
  period: PayPeriodRange;
  /** The period's totals (approved, or live for a never-frozen timecard). */
  summary: TimecardSummary;
  /** The same hours by site, or null when they could not be attributed. */
  siteHours: SiteHours[] | null;
  leave: PaidLeaveHours;
  rates: readonly Pick<HrStaffSitePayRate, "staffId" | "siteId" | "hourlyRate">[];
  siteName: (siteId: string) => string;
}

/**
 * The export rows for one employee: one per site worked, each carrying the
 * site, the employee's rate at that site (empty when none is on file) and
 * that site's regular / overtime hours. Paid leave is not worked at a site,
 * so it rides the row with no site and no rate (joined with any hours
 * punched without a site). An approved timecard with no hours and no leave
 * still exports one all-zero row, as before.
 */
export function payrollRowsForStaff(input: StaffPayrollInput): PayrollRow[] {
  const work: SiteHours[] = input.siteHours ?? [{ siteId: null, ...input.summary }];
  const leaveTotal =
    input.leave.pto + input.leave.sick + input.leave.vacation + input.leave.bereavement;
  const base = {
    employeeId: input.employeeId,
    employeeNumber: input.employeeNumber,
    employeeEmail: input.employeeEmail,
    employeeName: input.employeeName,
    periodStart: input.period.startsOn,
    periodEnd: input.period.endsOn,
  };
  const noLeave = { ptoHours: 0, sickHours: 0, vacationHours: 0, bereavementHours: 0 };
  const rows: PayrollRow[] = [];
  let unsited: PayrollRow | null = null;
  for (const site of work) {
    if (site.totalMinutes === 0 && site.overtimeMinutes === 0) continue;
    const row: PayrollRow = {
      ...base,
      regularHours: site.regularMinutes / 60,
      overtimeHours: site.overtimeMinutes / 60,
      ...noLeave,
      totalHours: site.totalMinutes / 60,
      siteId: site.siteId,
      siteName: site.siteId ? input.siteName(site.siteId) : null,
      payRate: payRateFor(input.rates, input.employeeId, site.siteId),
    };
    if (site.siteId === null) unsited = row;
    rows.push(row);
  }
  if (leaveTotal > 0 || rows.length === 0) {
    if (!unsited) {
      unsited = {
        ...base,
        regularHours: 0,
        overtimeHours: 0,
        ...noLeave,
        totalHours: 0,
        siteId: null,
        siteName: null,
        payRate: null,
      };
      rows.push(unsited);
    }
    unsited.ptoHours = input.leave.pto;
    unsited.sickHours = input.leave.sick;
    unsited.vacationHours = input.leave.vacation;
    unsited.bereavementHours = input.leave.bereavement;
    unsited.totalHours += leaveTotal;
  }
  return rows;
}
