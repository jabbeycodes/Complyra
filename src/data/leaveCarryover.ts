/**
 * Year-end leave carryover: who carries what into the new leave year.
 *
 * The database decides on hosted (private.leave_carryover_lines in
 * 20261229060000_leave_carryover_last_policy.sql). This is the same rule for the
 * demo store, plus the shapes both share. Change one, change the other.
 */
import { applyCarryover, ledgerEntryNet, type HrAccrualLedgerEntry, type HrAccrualPolicy, type LeaveType } from "./hr";
import { accessEnded } from "./staffDeactivation";

export type CarryoverBasis = HrAccrualPolicy["carryoverBasis"];

export interface LeaveCarryoverLine {
  staffId: string;
  /** Empty in the demo store; the screen falls back to its staff list. */
  staffName: string;
  leaveType: LeaveType;
  /** YYYY-MM-DD the new leave year starts for this person. */
  startsOn: string;
  /** Hours earned and not used before that day. */
  balance: number;
  carried: number;
  forfeited: number;
  /** Today's balance once the hours over the limit are gone. */
  balanceAfter: number;
  /** False when the limit is the last policy's and HR has since turned it off. */
  policyActive?: boolean;
  /** YYYY-MM-DD that policy started, so HR can tell which one it is. */
  policyStartsOn?: string;
}

/** A member of the agency and the last day of their access, if it has one. */
export interface StaffAccessRef {
  id: string;
  expiresOn?: string | null;
}

export interface LeaveCarryoverRun {
  people: number;
  carriedHours: number;
  forfeitedHours: number;
  ranAt: string;
  ranBy: string;
}

export interface LeaveCarryoverPreview {
  basis: CarryoverBasis;
  year: number;
  /** The latest run for this year, if there was one. */
  run: LeaveCarryoverRun | null;
  canRun: boolean;
  /** Sent back with the run, which is refused if the list has changed. */
  fingerprint: string;
  lines: LeaveCarryoverLine[];
}

export const CARRYOVER_KEY = "carryover:";
export const CARRYOVER_CHANGED_ERROR =
  "Leave balances changed since you opened this list. Check the new list, then try again.";
export const CARRYOVER_EMPTY_ERROR = "There is nothing to carry over.";
export const carryoverDoneError = (year: number) =>
  `The ${year} carryover has already been run. It can only be run once.`;
export const carryoverEarlyError = (year: number) =>
  `The ${year} carryover can be run from January 1, ${year}.`;

const round = (hours: number) => Math.round(hours * 1000) / 1000;

/** Year to show: in December, January 1 is close enough to look ahead to. */
export function leaveCarryoverYear(basis: CarryoverBasis, today: string): number {
  const year = Number(today.slice(0, 4));
  return basis === "calendar_year" && today.slice(5, 7) === "12" ? year + 1 : year;
}

/** The same month and day in another year; February 29 becomes 28. */
function sameDayIn(iso: string, year: number): string {
  const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
  const day = iso.slice(5, 10) === "02-29" && !leap ? "02-28" : iso.slice(5, 10);
  return `${year}-${day}`;
}

/** 11 months before a date: closer than this, the year was already carried. */
function elevenMonthsBefore(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 11);
  return date.toISOString().slice(0, 10);
}

/**
 * The policy that sets a leave type's limit on a boundary: of those that had
 * started by then, the active one, or else the last to start. If that one had
 * ended, or is written for the other basis, nothing is taken; an older policy
 * does not step in.
 */
function governingPolicy(
  policies: readonly HrAccrualPolicy[],
  leaveType: LeaveType,
  basis: CarryoverBasis,
  boundary: string,
): HrAccrualPolicy | null {
  const last = policies
    .filter((p) => p.leaveType === leaveType && p.effectiveFrom <= boundary)
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        b.effectiveFrom.localeCompare(a.effectiveFrom) ||
        (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
    )[0];
  if (!last || last.carryoverBasis !== basis || (last.effectiveTo && last.effectiveTo < boundary)) return null;
  return last;
}

export function leaveCarryoverLines(input: {
  policies: readonly HrAccrualPolicy[];
  ledger: readonly HrAccrualLedgerEntry[];
  basis: CarryoverBasis;
  asOf: string;
  /** People whose access has ended by asOf are left out. The list may cover only the viewer's houses, so someone missing from it is kept. */
  staffAccess?: readonly StaffAccessRef[];
}): LeaveCarryoverLine[] {
  const { basis, asOf } = input;
  const ended = new Set((input.staffAccess ?? []).filter((s) => accessEnded(s.expiresOn, asOf)).map((s) => s.id));
  const year = Number(asOf.slice(0, 4));
  const out: LeaveCarryoverLine[] = [];
  for (const leaveType of new Set(input.policies.map((p) => p.leaveType))) {
    const byStaff = new Map<string, HrAccrualLedgerEntry[]>();
    for (const entry of input.ledger) {
      if (entry.leaveType !== leaveType) continue;
      byStaff.set(entry.staffId, [...(byStaff.get(entry.staffId) ?? []), entry]);
    }
    for (const [staffId, entries] of byStaff) {
      if (ended.has(staffId)) continue;
      let startsOn = `${year}-01-01`;
      if (basis === "anniversary") {
        const first = entries.reduce((min, e) => (e.periodStart < min ? e.periodStart : min), entries[0].periodStart);
        startsOn = sameDayIn(first, year);
        if (startsOn > asOf) startsOn = sameDayIn(first, year - 1);
      }
      const policy = governingPolicy(input.policies, leaveType, basis, startsOn);
      if (!policy) continue;
      const since = elevenMonthsBefore(startsOn);
      if (entries.some((e) => e.submissionKey?.startsWith(CARRYOVER_KEY) && e.periodStart > since)) continue;
      const sum = (rows: HrAccrualLedgerEntry[]) => round(rows.reduce((total, e) => total + ledgerEntryNet(e), 0));
      const balance = sum(entries.filter((e) => e.periodStart < startsOn));
      if (balance <= 0) continue;
      const split = applyCarryover(balance, policy.carryoverCapHours);
      const forfeited = round(split.forfeited);
      out.push({
        staffId,
        staffName: "",
        leaveType,
        startsOn,
        balance,
        carried: round(split.carried),
        forfeited,
        balanceAfter: round(sum(entries) - forfeited),
        policyActive: policy.active,
        policyStartsOn: policy.effectiveFrom,
      });
    }
  }
  return out.sort((a, b) => a.staffId.localeCompare(b.staffId) || a.leaveType.localeCompare(b.leaveType));
}

export function leaveCarryoverFingerprint(lines: readonly LeaveCarryoverLine[]): string {
  return JSON.stringify(lines.map((l) => [l.staffId, l.leaveType, l.startsOn, l.balance, l.carried, l.balanceAfter]));
}

export function leaveCarryoverTotals(lines: readonly LeaveCarryoverLine[]) {
  return {
    people: new Set(lines.map((l) => l.staffId)).size,
    carriedHours: round(lines.reduce((n, l) => n + l.carried, 0)),
    forfeitedHours: round(lines.reduce((n, l) => n + l.forfeited, 0)),
  };
}
