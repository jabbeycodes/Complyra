/**
 * Shared time is paid once, even when two pay periods overlap.
 *
 * New overlaps are refused by the database (hr_pay_periods_no_overlap,
 * 20261219235000). Periods made before that can still share days, and each
 * export used to pay those days in full: worked hours approved on both
 * timecards, and every approved leave day (leave is not part of an approval,
 * so the double-approval guard never saw it).
 *
 * The rule: a shared day's time is paid in the period whose timecard was
 * approved FIRST, and left out of the other file. The first approval never
 * changes (approved timecards are settled, and a re-approval keeps its
 * place), so the answer is the same whichever period is exported first and
 * however often either is exported again. Worked time is left out only when
 * the other timecard's approval really covers that punch. The stored
 * approvals are never rewritten.
 */
import {
  pairPunchRecords,
  type HrPayPeriod,
  type HrPunch,
  type HrTimecardApproval,
  type HrTimecardEvent,
  type HrTimeOffRequest,
  type TimecardSummary,
} from "./hr";
import { paidLeaveHours, summarizePayPeriod, type PaidLeaveHours, type PayPeriodOptions } from "./payPeriod";
import { approvedSnapshotPunches, withRestOfWeeks, type SiteHours, type WeightedRateWeek } from "./payrollSites";

export interface ApprovedCard {
  period: HrPayPeriod;
  approval: HrTimecardApproval;
  /** When this timecard was first approved (firstApprovedAt). */
  approvedAt: string;
}

export interface PaidElsewhere {
  workedMinutes: number;
  leaveHours: number;
  /** The periods that pay it, by start date. */
  periods: HrPayPeriod[];
  /** Overtime left out, by day (YYYY-MM-DD). */
  overtimeByDay: Map<string, number>;
}

/** When a timecard was first approved: its history, else the stored decision. */
export function firstApprovedAt(approval: HrTimecardApproval, events: readonly HrTimecardEvent[]): string {
  const first = events
    .filter((e) => e.event === "approved")
    .map((e) => e.createdAt)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  return first ?? approval.decidedAt ?? "";
}

export function periodsOverlap(
  a: Pick<HrPayPeriod, "startsOn" | "endsOn">,
  b: Pick<HrPayPeriod, "startsOn" | "endsOn">,
): boolean {
  return a.startsOn <= b.endsOn && a.endsOn >= b.startsOn;
}

/** Whether `a`'s timecard was approved before `b`'s (then the earlier period, then id). */
function paysBefore(a: ApprovedCard, b: ApprovedCard): boolean {
  const at = (Date.parse(a.approvedAt) || 0) - (Date.parse(b.approvedAt) || 0);
  if (at !== 0) return at < 0;
  if (a.period.startsOn !== b.period.startsOn) return a.period.startsOn < b.period.startsOn;
  return a.period.id < b.period.id;
}

function daysOf(range: { startsOn: string; endsOn: string }): string[] {
  const days: string[] = [];
  const d = new Date(`${range.startsOn}T00:00:00Z`);
  for (let day = range.startsOn; day <= range.endsOn; day = d.toISOString().slice(0, 10)) {
    days.push(day);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return days;
}

const less = <T extends TimecardSummary>(hours: T, out: TimecardSummary): T => {
  const totalMinutes = Math.max(0, hours.totalMinutes - out.totalMinutes);
  const overtimeMinutes = Math.min(totalMinutes, Math.max(0, hours.overtimeMinutes - out.overtimeMinutes));
  return { ...hours, totalMinutes, overtimeMinutes, regularMinutes: totalMinutes - overtimeMinutes };
};

/** What one person's approved timecard adds to this period's export file. */
export function payOnceAcrossPeriods(input: {
  mine: ApprovedCard;
  /** The same person's timecards in other periods. */
  others: readonly ApprovedCard[];
  /** The person's live punches around the period (sites, and the rest of a split week). */
  punches: readonly HrPunch[];
  requests: readonly HrTimeOffRequest[];
  options: PayPeriodOptions;
  summary: TimecardSummary;
  siteHours: SiteHours[] | null;
  leave: PaidLeaveHours;
}): {
  summary: TimecardSummary;
  siteHours: SiteHours[] | null;
  leave: PaidLeaveHours;
  paidElsewhere: PaidElsewhere | null;
} {
  const { mine, options } = input;
  const { period, approval } = mine;
  const first = input.others
    .filter(
      (o) =>
        o.approval.status === "approved" &&
        o.period.id !== period.id &&
        periodsOverlap(o.period, period) &&
        paysBefore(o, mine),
    )
    .sort((a, b) => (paysBefore(a, b) ? -1 : 1));
  const unchanged = { summary: input.summary, siteHours: input.siteHours, leave: input.leave, paidElsewhere: null };
  if (first.length === 0) return unchanged;

  const snapshot = approvedSnapshotPunches(approval, input.punches);
  const pairs = pairPunchRecords(
    snapshot ? withRestOfWeeks(snapshot, input.punches, period, options) : [...input.punches],
  );
  const covered = new Map(first.map((o) => [o, new Set(o.approval.approvedPunchIds ?? [])]));
  const payers = new Set<HrPayPeriod>();
  const overtimeByDay = new Map<string, number>();
  const bySite = new Map<string, SiteHours>();
  const out: TimecardSummary = { regularMinutes: 0, overtimeMinutes: 0, totalMinutes: 0 };
  const leave = { ...input.leave };
  let leaveHours = 0;

  for (const day of daysOf(period)) {
    const cards = first.filter((o) => o.period.startsOn <= day && o.period.endsOn >= day);
    if (cards.length === 0) continue;
    const only = { startsOn: day, endsOn: day };

    const dayLeave = paidLeaveHours(input.requests, approval.staffId, only);
    for (const kind of Object.keys(dayLeave) as (keyof PaidLeaveHours)[]) {
      leave[kind] -= dayLeave[kind];
      leaveHours += dayLeave[kind];
      if (dayLeave[kind] > 0) payers.add(cards[0].period);
    }

    // Each shift's share of the day, in clock-in order: the same chronological
    // split the house rows use (splitPayPeriodBySite), so the two always agree.
    const used: HrPunch[] = [];
    let before: TimecardSummary = { regularMinutes: 0, overtimeMinutes: 0, totalMinutes: 0 };
    for (const pair of pairs) {
      used.push(pair.in);
      if (pair.out) used.push(pair.out);
      const after = summarizePayPeriod(used, only, options);
      const share = {
        regularMinutes: after.regularMinutes - before.regularMinutes,
        overtimeMinutes: after.overtimeMinutes - before.overtimeMinutes,
        totalMinutes: after.totalMinutes - before.totalMinutes,
      };
      before = after;
      if (!share.regularMinutes && !share.overtimeMinutes && !share.totalMinutes) continue;
      const payer = cards.find((o) => covered.get(o)!.has(pair.in.id) || (pair.out && covered.get(o)!.has(pair.out.id)));
      if (!payer) continue;
      payers.add(payer.period);
      const siteId = pair.in.siteId ?? pair.out?.siteId ?? null;
      const site = bySite.get(siteId ?? "") ?? { siteId, regularMinutes: 0, overtimeMinutes: 0, totalMinutes: 0 };
      for (const key of ["regularMinutes", "overtimeMinutes", "totalMinutes"] as const) {
        site[key] += share[key];
        out[key] += share[key];
      }
      bySite.set(siteId ?? "", site);
      overtimeByDay.set(day, (overtimeByDay.get(day) ?? 0) + share.overtimeMinutes);
    }
  }
  if (out.totalMinutes === 0 && leaveHours === 0) return unchanged;

  return {
    summary: less(input.summary, out),
    siteHours:
      input.siteHours?.map((s) => {
        const site = bySite.get(s.siteId ?? "");
        return site ? less(s, site) : s;
      }) ?? null,
    leave,
    paidElsewhere: {
      workedMinutes: out.totalMinutes,
      leaveHours,
      periods: [...payers].sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1)),
      overtimeByDay,
    },
  };
}

/** The weighted-rate preview, counting only the overtime this file still pays. */
export function weeksPaidHere(weeks: readonly WeightedRateWeek[], out: PaidElsewhere | null): WeightedRateWeek[] {
  if (!out) return [...weeks];
  return weeks
    .map((w) => {
      let left = 0;
      for (const [day, minutes] of out.overtimeByDay) if (day >= w.startsOn && day <= w.endsOn) left += minutes;
      return { ...w, overtimeMinutes: w.overtimeMinutes - left };
    })
    .filter((w) => w.overtimeMinutes > 0);
}
