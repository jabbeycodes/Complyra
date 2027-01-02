/**
 * personalCompliance.ts — pure summaries behind the personal-compliance
 * surfaces (founder design, 2026-10-29: "A staff's dashboard shows their
 * compliance and what they need to complete or coming up; a manager sees
 * both the compliance of their sites and their own personal compliance").
 *
 * Everything here is presentation math over the readiness roll-up the
 * Employee Hub already computes (`rollupCompliance` in data/hr.ts, fed by
 * HrStore.listReadinessRequirements + getComplianceEvidence). No new data
 * model: this module only counts, sorts, and slices ReadinessResults.
 *
 * Status grammar matches the house compliance donuts: Current / Due soon /
 * Missing or expired, always carried as text, never color alone.
 */

import { METER_COLORS } from "../../components/meterTones";
import type { ReadinessResult } from "../../data/hr";

/**
 * The one empty-state sentence for a genuinely empty assigned-requirements
 * population (no readiness requirement AND no required New Hire Binder
 * item applies). Every personal-compliance surface keys it off the SAME
 * population its list and donut count (T189/T193), so it can never sit
 * beside a non-empty list.
 */
export const NO_ITEMS_ASSIGNED_TEXT =
  "No readiness requirement or New Hire Binder item is assigned to your role yet, so readiness is not assessed.";

/** Roles that see the house compliance donuts on the Overview. */
export const HOUSE_DONUT_ROLES = new Set([
  "house_manager",
  "program_manager",
  "administrator",
]);

export interface PersonalComplianceSummary<T extends ReadinessResult = ReadinessResult> {
  total: number;
  /** Items fully current (status "complete"). */
  current: number;
  dueSoon: number;
  missingOrExpired: number;
  /** current / total as a whole percent; 100 when nothing is tracked. */
  percentCurrent: number;
  /** Missing/expired + due-soon count — everything waiting on the person. */
  attentionCount: number;
  /**
   * Attention items in action order: missing/expired first (earliest due
   * first; an item with no due date — nothing on file — sorts first inside
   * its group), then due-soon (earliest due first).
   */
  attention: T[];
}

const STATUS_RANK: Record<ReadinessResult["status"], number> = {
  missing_or_expired: 0,
  due_soon: 1,
  complete: 2,
};

export function summarizePersonalCompliance<T extends ReadinessResult>(
  items: T[],
): PersonalComplianceSummary<T> {
  const current = items.filter((i) => i.status === "complete").length;
  const dueSoon = items.filter((i) => i.status === "due_soon").length;
  const missingOrExpired = items.filter(
    (i) => i.status === "missing_or_expired",
  ).length;
  const total = items.length;
  const attention = items
    .filter((i) => i.status !== "complete")
    .sort((a, b) => {
      const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (rank !== 0) return rank;
      const dueA = a.dueOn ?? "";
      const dueB = b.dueOn ?? "";
      return dueA < dueB ? -1 : dueA > dueB ? 1 : 0;
    });
  return {
    total,
    current,
    dueSoon,
    missingOrExpired,
    percentCurrent: total ? Math.round((current / total) * 100) : 100,
    attentionCount: attention.length,
    attention,
  };
}

export interface ComplianceSegment {
  key: "current" | "dueSoon" | "missingOrExpired" | "needsCount";
  label: string;
  count: number;
  color: string;
}

/**
 * Donut segments in the house-donut palette (StatusMixDonut): the personal
 * statuses wear the same colors as their house-level counterparts.
 */
export function personalComplianceSegments(
  summary: PersonalComplianceSummary,
): ComplianceSegment[] {
  return [
    { key: "current", label: "Current", count: summary.current, color: METER_COLORS.good },
    { key: "dueSoon", label: "Due soon", count: summary.dueSoon, color: METER_COLORS.due },
    {
      key: "missingOrExpired",
      label: "Missing or expired",
      count: summary.missingOrExpired,
      color: METER_COLORS.missing,
    },
  ];
}

/** Text label for a readiness status — the non-color carrier of meaning. */
export function readinessStatusLabel(status: ReadinessResult["status"]): string {
  switch (status) {
    case "complete":
      return "Current";
    case "due_soon":
      return "Due soon";
    case "missing_or_expired":
      return "Missing or expired";
  }
}

/* ------------------------------ team roll-up ----------------------------- */

export interface TeamComplianceSummary {
  /** Staff assigned to the house. */
  total: number;
  /**
   * Staff with no missing/expired item. A due-soon-only staff member counts
   * as fully current; so does a staff member with no applicable
   * requirements (nothing outstanding).
   */
  fullyCurrent: number;
  /** Staff with at least one missing/expired item. */
  needAttention: number;
  /** No applicable readiness requirements: never a passing assessment. */
  unassessed: number;
}

export function teamComplianceSummary(
  rollupsByStaff: ReadinessResult[][],
): TeamComplianceSummary {
  let needAttention = 0;
  for (const items of rollupsByStaff) {
    if (items.some((i) => i.status === "missing_or_expired")) needAttention += 1;
  }
  return {
    total: rollupsByStaff.length,
    fullyCurrent: rollupsByStaff.filter(items => items.length > 0 && !items.some(i => i.status === "missing_or_expired")).length,
    needAttention,
    unassessed: rollupsByStaff.filter(items => items.length === 0).length,
  };
}

/**
 * Team readiness for one house (HR P0, 2026-12-05): how many staff the
 * ONE readiness engine says are READY vs NOT READY. Same verdict as the
 * Staff list and Team Compliance, counted.
 */
export interface TeamReadinessCounts {
  ready: number;
  notReady: number;
}

export function teamReadinessCounts(
  verdicts: Array<{ verdict: "ready" | "not_ready" }>,
): TeamReadinessCounts {
  const ready = verdicts.filter((v) => v.verdict === "ready").length;
  return { ready, notReady: verdicts.length - ready };
}

/**
 * T169 (partner QA, 2026-12-10): the ONE "needs attention" count for a
 * staff population, read from the readiness verdicts.
 *
 * Team Compliance used to count "need attention" from the requirement
 * roll-up alone (a missing/expired or due-soon requirement row) while the
 * NOT READY count came from the verdict — which also reads the New Hire
 * Binder and the "not assessed" rule. The header could say "9 staff
 * members need attention" beside "17 of 17 NOT READY", with nothing on
 * screen explaining the 9. Now both numbers come from the same verdicts
 * over the same staff:
 *
 *  - notReady: verdict NOT READY (any unmet requirement or binder item,
 *    or nothing assessed yet);
 *  - dueSoon: verdict READY, but a readiness requirement is due soon;
 *  - needAttention = notReady + dueSoon — every staff member HR has
 *    something to do for, and never more than `total`.
 *
 * `assessed` counts staff whose verdict has loaded; a staff member with
 * no verdict yet is in none of the buckets.
 */
export interface TeamAttention {
  total: number;
  assessed: number;
  ready: number;
  notReady: number;
  dueSoon: number;
  needAttention: number;
}

export function teamAttention(
  staffIds: readonly string[],
  byStaff: ReadonlyMap<
    string,
    { verdict: "ready" | "not_ready"; requirements: ReadonlyArray<{ status: ReadinessResult["status"] }> }
  >,
): TeamAttention {
  let assessed = 0;
  let notReady = 0;
  let dueSoon = 0;
  for (const id of new Set(staffIds)) {
    const verdict = byStaff.get(id);
    if (!verdict) continue;
    assessed += 1;
    if (verdict.verdict === "not_ready") notReady += 1;
    else if (verdict.requirements.some((r) => r.status === "due_soon")) dueSoon += 1;
  }
  return {
    total: new Set(staffIds).size,
    assessed,
    ready: assessed - notReady,
    notReady,
    dueSoon,
    needAttention: notReady + dueSoon,
  };
}

/**
 * The plain-language line for a TeamAttention count — the same words on
 * Team Compliance and the Overview's house cards. Says what "need
 * attention" counts, so the number always has a visible basis.
 */
export function teamAttentionText(a: TeamAttention): string {
  const lead = `${a.notReady} of ${a.total} NOT READY to work`;
  const dueSoon = a.dueSoon > 0 ? ` · ${a.dueSoon} READY with a requirement due soon` : "";
  const attention =
    a.needAttention === 0
      ? "Nobody needs attention."
      : `${a.needAttention} of ${a.total} need${a.needAttention === 1 ? "s" : ""} attention (NOT READY, or READY with a requirement due soon).`;
  return `${lead}${dueSoon}. ${attention}`;
}

/** "Jan 5, 2027" — same rendering the Employee Hub uses for due dates. */
export function formatDueDate(iso: string): string {
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}
