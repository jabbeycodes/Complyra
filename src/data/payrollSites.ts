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
  dateKeyOf,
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
  // A period that opens mid-week needs the week's earlier shifts to reach the
  // same overtime; they add no hours of their own to this period.
  const split = splitPayPeriodBySite(withRestOfWeeks(snapshot, livePunches, period, options), period, options);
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

/**
 * An approval's frozen punches, plus the live shifts that started outside the
 * period: the rest of a work week split across two pay periods. A shift that
 * started inside the period but is not in the approval is never added.
 *
 * An overnight shift from the evening before the period has its clock-out in
 * the approval (it falls on a period day) but not its clock-in; only the
 * missing clock-in is added, so the pair counts once.
 */
export function withRestOfWeeks(
  approved: readonly HrPunch[],
  live: readonly HrPunch[],
  period: PayPeriodRange,
  options: PayPeriodOptions,
): HrPunch[] {
  const covered = new Set(approved.map((p) => p.id));
  const punches = [...approved];
  for (const pair of pairPunchRecords([...live])) {
    if (!pair.out || covered.has(pair.in.id)) continue;
    const day = dateKeyOf(pair.in.punchedAt, options.timeZone ?? "America/Chicago");
    if (day >= period.startsOn && day <= period.endsOn) continue;
    punches.push(pair.in);
    if (!covered.has(pair.out.id)) punches.push(pair.out);
  }
  return punches;
}

/** T640: one work week where someone worked at two or more pay rates and earned overtime. */
export interface WeightedRateWeek {
  /** First and last day of the whole work week (YYYY-MM-DD). */
  startsOn: string;
  endsOn: string;
  /** Part of this week belongs to the pay period before or after. */
  splitWeek: boolean;
  /** The distinct rates worked that week, as stored ("16.00"). */
  rates: string[];
  /** The whole week's straight-time pay ÷ its hours worked (29 CFR 778.115). */
  regularRate: number;
  /** The week's overtime paid in THIS period (the week's other overtime is in the other period). */
  overtimeMinutes: number;
  /** 1.5 × the weighted regular rate. */
  overtimeRate: number;
}

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function workWeekStartOf(date: string, weekStartsOn: PayPeriodOptions["weekStartsOn"]): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDaysIso(date, -(weekStartsOn === "monday" ? (weekday + 6) % 7 : weekday));
}

/** The whole work weeks a period touches: from the first one's start to the last one's end. */
export function wholeWorkWeeks(
  period: PayPeriodRange,
  weekStartsOn: PayPeriodOptions["weekStartsOn"],
): PayPeriodRange {
  return {
    startsOn: workWeekStartOf(period.startsOn, weekStartsOn),
    endsOn: addDaysIso(workWeekStartOf(period.endsOn, weekStartsOn), 6),
  };
}

/**
 * T640: a PREVIEW of the weighted-average regular rate for each work week
 * in which a person worked at two or more different rates and earned
 * overtime paid in this period. FLSA: overtime is due per work week (29 CFR
 * 778.104), and with several straight-time rates the regular rate is the
 * WHOLE week's straight-time pay divided by its hours (29 CFR 778.115) —
 * even when the week is split across two pay periods. Complyrer does not run
 * payroll: this is shown so the person exporting can sanity-check what the
 * payroll processor will calculate. Weeks with a missing rate are skipped (no
 * honest estimate exists).
 *
 * `approved` is the approval's frozen punches: the only time counted inside
 * the period. `live` supplies the rest of a split week, from the periods
 * before and after; whole shifts that started inside this period but are not
 * in the approval are never counted.
 */
export function weightedRatePreview(input: {
  approved: readonly HrPunch[];
  live: readonly HrPunch[];
  staffId: string;
  period: PayPeriodRange;
  options?: PayPeriodOptions;
  rates: readonly Pick<HrStaffSitePayRate, "staffId" | "siteId" | "hourlyRate">[];
}): WeightedRateWeek[] {
  const { period, staffId } = input;
  const options = input.options ?? {};
  const punches = withRestOfWeeks(input.approved, input.live, period, options);

  const weeks = wholeWorkWeeks(period, options.weekStartsOn);
  const out: WeightedRateWeek[] = [];
  for (let startsOn = weeks.startsOn; startsOn <= weeks.endsOn; startsOn = addDaysIso(startsOn, 7)) {
    const endsOn = addDaysIso(startsOn, 6);
    const inPeriod = {
      startsOn: startsOn < period.startsOn ? period.startsOn : startsOn,
      endsOn: endsOn > period.endsOn ? period.endsOn : endsOn,
    };
    const { overtimeMinutes } = summarizePayPeriod(punches, inPeriod, options);
    if (overtimeMinutes <= 0) continue;
    const priced = splitPayPeriodBySite(punches, { startsOn, endsOn }, options)
      .filter((s) => s.totalMinutes > 0)
      .map((s) => ({ minutes: s.totalMinutes, rate: payRateFor(input.rates, staffId, s.siteId) }));
    if (priced.some((p) => p.rate === null)) continue;
    // By value: "16.0" and "16.00" are one rate.
    const distinct = new Map(priced.map((p) => [Number(p.rate), p.rate as string]));
    if (distinct.size < 2) continue;
    const hours = priced.reduce((a, p) => a + p.minutes, 0) / 60;
    const straight = priced.reduce((a, p) => a + Number(p.rate) * (p.minutes / 60), 0);
    const regularRate = straight / hours;
    out.push({
      startsOn,
      endsOn,
      splitWeek: startsOn < period.startsOn || endsOn > period.endsOn,
      rates: [...distinct.values()],
      regularRate,
      overtimeMinutes,
      overtimeRate: regularRate * 1.5,
    });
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
