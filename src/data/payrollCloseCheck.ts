/**
 * T638 / T639 / T640: the pay-period close check, and the pay-period
 * defaults the Payroll and Timecards screens start from.
 *
 * The database decides (20261222010000_t638_t639_payroll_close_check.sql):
 * private.pay_period_close_blockers lists what is still unfinished, and a
 * lock or export past any of it is refused unless it carries a reason,
 * which is stored and logged. The local demo store mirrors those rules with
 * the functions here, using the same words, so the app always shows exactly
 * what the data layer will check.
 *
 * Why going ahead with a reason, not a hard stop: payroll has a deadline.
 * Only approved timecards are ever exported, and a changed card exports its
 * approved hours, so the file is never wrong about what it holds. The risk
 * is a person going unpaid or paid at the wrong rate, and the person running
 * payroll decides that. So every item is shown first, and going ahead is a
 * recorded decision.
 */
import {
  MAX_HR_SHIFT_MINUTES,
  dateKeyOf,
  type HrPayPeriod,
  type HrPunch,
  type HrStaffSitePayRate,
  type HrTimecardApproval,
} from "./hr";
import { AGENCY_TIME_ZONE, describePayPeriod, payrollDate } from "./payrollIntegrity";
import type { OvertimeLines } from "./rules";

export type PayrollCloseStage = "lock" | "export";

export type PayrollBlockerCode =
  | "overlap"
  | "not_ended"
  | "submitted"
  | "changes_requested"
  | "not_submitted"
  | "changed"
  | "long_span"
  | "blank_rate";

export interface PayrollBlocker {
  code: PayrollBlockerCode;
  staffId: string | null;
  message: string;
}

/** Names the local store cannot know on its own (the hosted store reads them server-side). */
export interface PayrollLabels {
  staffName: (staffId: string) => string;
  siteName: (siteId: string) => string;
}

/** What a lock or export carries past blockers. */
export interface PayPeriodCloseInput {
  /** Why the period is locked / exported anyway. Required when there are blockers. */
  overrideReason?: string;
  /**
   * The blocker messages the person was shown. When they no longer match,
   * the lock or export is refused, so a reason is never stored against
   * items nobody read.
   */
  reviewedBlockers?: string[];
  labels?: PayrollLabels;
}

/** The refusal when the list changed after it was shown (same text as the database). */
export const PAY_PERIOD_CHANGED_WHILE_LOOKING =
  "Something in this pay period changed while you were looking. Read the list again, then decide.";

/** "0.42 h" — private.payroll_hours_text. */
export function payrollHoursText(minutes: number | null | undefined): string {
  return `${((minutes ?? 0) / 60).toFixed(2)} h`;
}

export const PAY_PERIOD_NOT_STARTED_LOCK = "This period hasn't started yet, so there is nothing to lock.";
export const PAY_DATE_BEFORE_END = "The pay date can't be before the period's last day.";
export const PAY_DATE_TOO_LATE = "Pick a pay date within 31 days of the period's last day.";

/** The pay-date rule (private.guard_hr_pay_period_close). Null when fine. */
export function payDateProblem(endsOn: string, payDate: string | null | undefined): string | null {
  if (!payDate) return null;
  if (payDate < endsOn) return PAY_DATE_BEFORE_END;
  if (payDate > addDays(endsOn, 31)) return PAY_DATE_TOO_LATE;
  return null;
}

/** The refusal when a lock or export has blockers and no reason (same text as the database). */
export function closeRefusalMessage(stage: PayrollCloseStage, blockers: readonly PayrollBlocker[]): string {
  const lead =
    stage === "lock" ? "This pay period isn't ready to lock." : "This pay period isn't ready to export.";
  return `${lead} Say why you are going ahead anyway, or fix these first: ${blockers.map((b) => b.message).join(" ")}`;
}

/** "Nov 5, 8:00 AM" on the agency clock — the database's 'FMMon FMDD, FMHH12:MI AM'. */
function agencyMonthDayTime(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: AGENCY_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")} ${get("day")}, ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

const byName = <T extends { name: string; staffId: string | null }>(a: T, b: T) =>
  a.name.localeCompare(b.name) || String(a.staffId).localeCompare(String(b.staffId));

/**
 * Everything unfinished in a pay period, in the database's order: overlap,
 * not ended (lock only), not approved, no timecard, changed since approval,
 * a clock-in to clock-out over 16 hours, approved hours with no pay rate.
 */
export function payPeriodCloseBlockers(input: {
  period: HrPayPeriod;
  stage: PayrollCloseStage;
  periods: readonly HrPayPeriod[];
  approvals: readonly HrTimecardApproval[];
  /** The agency's punches (any range; only those around the period are read). */
  punches: readonly HrPunch[];
  rates: readonly Pick<HrStaffSitePayRate, "staffId" | "siteId">[];
  labels: PayrollLabels;
  today: string;
}): PayrollBlocker[] {
  const { period, stage, labels } = input;
  const out: PayrollBlocker[] = [];
  const name = labels.staffName;

  for (const o of input.periods
    .filter((p) => p.id !== period.id && p.startsOn <= period.endsOn && p.endsOn >= period.startsOn)
    .sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : a.id < b.id ? -1 : 1))) {
    out.push({
      code: "overlap",
      staffId: null,
      message: `This period overlaps the pay period ${describePayPeriod(o)}. Hours on the days they share could be paid twice.`,
    });
  }

  if (stage === "lock" && period.endsOn >= input.today) {
    out.push({
      code: "not_ended",
      staffId: null,
      message: `This period hasn't ended yet (it ends ${payrollDate(period.endsOn)}). Locking it now stops anyone adding time for the rest of it.`,
    });
  }

  const cards = input.approvals.filter((a) => a.payPeriodId === period.id);
  const named = (a: HrTimecardApproval) => ({ a, name: name(a.staffId), staffId: a.staffId });

  for (const { a, name: n } of cards
    .filter((a) => a.status === "submitted" || a.status === "changes_requested")
    .map(named)
    .sort(byName)) {
    out.push(
      a.status === "submitted"
        ? {
            code: "submitted",
            staffId: a.staffId,
            message: `${n}'s timecard is submitted but not approved. Unapproved hours are left out of the export.`,
          }
        : {
            code: "changes_requested",
            staffId: a.staffId,
            message: `${n}'s timecard was sent back for changes and isn't approved. Its hours are left out of the export.`,
          },
    );
  }

  const inPeriod = (iso: string) => {
    const day = dateKeyOf(iso, AGENCY_TIME_ZONE);
    return day >= period.startsOn && day <= period.endsOn;
  };
  const working = input.punches.filter((p) => p.kind === "in" || p.kind === "out");
  const decided = new Set(
    cards
      .filter((a) => a.status === "submitted" || a.status === "changes_requested" || a.status === "approved")
      .map((a) => a.staffId),
  );
  const withTime = [...new Set(working.filter((p) => inPeriod(p.punchedAt)).map((p) => p.staffId))];
  for (const s of withTime
    .filter((id) => !decided.has(id))
    .map((id) => ({ staffId: id, name: name(id) }))
    .sort(byName)) {
    out.push({
      code: "not_submitted",
      staffId: s.staffId,
      message: `${s.name} has time in this period but hasn't submitted a timecard. Those hours are left out of the export.`,
    });
  }

  for (const { a, name: n } of cards
    .filter((a) => a.status === "approved" && a.amendmentStatus)
    .map(named)
    .sort(byName)) {
    out.push({
      code: "changed",
      staffId: a.staffId,
      message:
        a.approvedMinutes == null
          ? `${n}'s timecard changed after it was approved. The export pays the approved hours, not the changes.`
          : `${n}'s timecard changed after it was approved. The export pays the ${payrollHoursText(a.approvedMinutes)} that were approved, not the changes.`,
    });
  }

  const spans: { staffId: string; name: string; at: string; minutes: number }[] = [];
  const byStaff = new Map<string, HrPunch[]>();
  for (const p of working) byStaff.set(p.staffId, [...(byStaff.get(p.staffId) ?? []), p]);
  for (const [staffId, list] of byStaff) {
    const sorted = [...list].sort(
      (a, b) => Date.parse(a.punchedAt) - Date.parse(b.punchedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    sorted.forEach((p, i) => {
      const next = sorted[i + 1];
      if (p.kind !== "in" || next?.kind !== "out" || !inPeriod(p.punchedAt)) return;
      // Whole minutes, as the database counts them (16 h 00 m 20 s is not over 16 h).
      const minutes = Math.round((Date.parse(next.punchedAt) - Date.parse(p.punchedAt)) / 60_000);
      if (minutes > MAX_HR_SHIFT_MINUTES) spans.push({ staffId, name: name(staffId), at: p.punchedAt, minutes });
    });
  }
  spans.sort((a, b) => a.name.localeCompare(b.name) || a.at.localeCompare(b.at));
  for (const s of spans) {
    out.push({
      code: "long_span",
      staffId: s.staffId,
      message: `${s.name} was clocked in for ${payrollHoursText(s.minutes)} straight from ${agencyMonthDayTime(s.at)}. Check for a missed clock-out before paying it.`,
    });
  }

  const punchById = new Map(input.punches.map((p) => [p.id, p]));
  const blank: { staffId: string; name: string; siteId: string | null; site: string }[] = [];
  const seen = new Set<string>();
  for (const a of cards) {
    if (a.status !== "approved" || (a.approvedMinutes ?? 1) <= 0) continue;
    for (const id of a.approvedPunchIds ?? []) {
      const p = punchById.get(id);
      if (!p || p.kind !== "in") continue;
      const key = `${a.staffId}:${p.siteId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hasRate = p.siteId != null && input.rates.some((r) => r.staffId === a.staffId && r.siteId === p.siteId);
      if (!hasRate) {
        blank.push({
          staffId: a.staffId,
          name: name(a.staffId),
          siteId: p.siteId,
          site: p.siteId ? labels.siteName(p.siteId) : "",
        });
      }
    }
  }
  blank.sort(
    (a, b) =>
      a.name.localeCompare(b.name) || (a.siteId === null ? -1 : b.siteId === null ? 1 : a.site.localeCompare(b.site)),
  );
  for (const b of blank) {
    out.push({
      code: "blank_rate",
      staffId: b.staffId,
      message:
        b.siteId === null
          ? `${b.name} has approved hours with no house recorded, so they export with a blank pay rate.`
          : `${b.name} has approved hours at ${b.site} with no pay rate on file. Those hours export with a blank pay rate.`,
    });
  }
  return out;
}

/* ----------------------------- T639: periods ------------------------------ */

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive length of a period in days. */
export function payPeriodDays(p: Pick<HrPayPeriod, "startsOn" | "endsOn">): number {
  return Math.round((Date.parse(`${p.endsOn}T00:00:00Z`) - Date.parse(`${p.startsOn}T00:00:00Z`)) / 86_400_000) + 1;
}

/** "Every two weeks (14 days)" — how often a period of this length repeats. */
export function payPeriodFrequencyLabel(p: Pick<HrPayPeriod, "startsOn" | "endsOn">): string {
  const days = payPeriodDays(p);
  if (days === 7) return "Weekly (7 days)";
  if (days === 14) return "Every two weeks (14 days)";
  if (days >= 13 && days <= 16) return `Twice a month (${days} days)`;
  if (days >= 28 && days <= 31) return `Monthly (${days} days)`;
  return days === 1 ? "1 day" : `${days} days`;
}

export function weekStartLabel(weekStartsOn: OvertimeLines["weekStartsOn"]): string {
  return weekStartsOn === "monday" ? "Monday" : "Sunday";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A plain note when a period does not start on the work-week start day.
 * Overtime is still worked out by work week (29 CFR 778.104 / 778.105),
 * so a mid-week period is allowed; it just means a week is split across
 * two periods.
 */
export function workWeekAlignmentNote(
  startsOn: string,
  weekStartsOn: OvertimeLines["weekStartsOn"],
): string | null {
  const day = WEEKDAYS[new Date(`${startsOn}T00:00:00Z`).getUTCDay()];
  const want = weekStartLabel(weekStartsOn);
  if (day === want) return null;
  return `This period starts on a ${day}, but your work week starts on ${want}. Overtime is still worked out one work week at a time, so one week will be split across two pay periods.`;
}

/**
 * The next period to suggest: the day after the last period ends, the same
 * length as it (7 to 31 days). With no periods yet: two weeks from the start
 * of the current work week.
 */
export function suggestNextPayPeriod(
  periods: readonly Pick<HrPayPeriod, "startsOn" | "endsOn">[],
  weekStartsOn: OvertimeLines["weekStartsOn"],
  today: string,
): { startsOn: string; endsOn: string } {
  const last = [...periods].sort((a, b) => (a.endsOn < b.endsOn ? 1 : a.endsOn > b.endsOn ? -1 : 0))[0];
  if (last) {
    const days = Math.min(31, Math.max(7, payPeriodDays(last)));
    const startsOn = addDays(last.endsOn, 1);
    return { startsOn, endsOn: addDays(startsOn, days - 1) };
  }
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const startsOn = addDays(today, -(weekStartsOn === "monday" ? (weekday + 6) % 7 : weekday));
  return { startsOn, endsOn: addDays(startsOn, 13) };
}

/**
 * The period a timecard screen opens on: the one containing today (the
 * latest-starting one if periods overlap), else the most recent that has
 * ended, else the soonest to start. Never a future period while a current
 * or past one exists.
 */
export function defaultPayPeriodId(
  periods: readonly Pick<HrPayPeriod, "id" | "startsOn" | "endsOn">[],
  today: string,
): string {
  const current = periods
    .filter((p) => p.startsOn <= today && today <= p.endsOn)
    .sort((a, b) => (a.startsOn < b.startsOn ? 1 : a.startsOn > b.startsOn ? -1 : 0))[0];
  if (current) return current.id;
  const past = periods
    .filter((p) => p.endsOn < today)
    .sort((a, b) => (a.endsOn < b.endsOn ? 1 : a.endsOn > b.endsOn ? -1 : 0))[0];
  if (past) return past.id;
  const future = [...periods].sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : 0))[0];
  return future?.id ?? "";
}

/**
 * Days between the first and last period that no period covers, keyed by the
 * id of the period that follows them. Time worked on those days is on no
 * timecard, so it never reaches payroll. A warning only: nothing is blocked.
 */
export function payPeriodGaps(
  periods: readonly Pick<HrPayPeriod, "id" | "startsOn" | "endsOn">[],
): Map<string, { startsOn: string; endsOn: string }> {
  const gaps = new Map<string, { startsOn: string; endsOn: string }>();
  const sorted = [...periods].sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : 0));
  let coveredTo = "";
  for (const p of sorted) {
    if (coveredTo) {
      const startsOn = addDays(coveredTo, 1);
      if (startsOn < p.startsOn) gaps.set(p.id, { startsOn, endsOn: addDays(p.startsOn, -1) });
    }
    if (p.endsOn > coveredTo) coveredTo = p.endsOn;
  }
  return gaps;
}

/** Pairs of periods that already overlap (made before overlaps were refused). */
export function overlappingPeriodPairs<P extends Pick<HrPayPeriod, "id" | "startsOn" | "endsOn">>(
  periods: readonly P[],
): [P, P][] {
  const sorted = [...periods].sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : 0));
  const pairs: [P, P][] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (sorted[j].startsOn <= sorted[i].endsOn && sorted[j].endsOn >= sorted[i].startsOn) {
        pairs.push([sorted[i], sorted[j]]);
      }
    }
  }
  return pairs;
}
