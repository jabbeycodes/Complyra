/**
 * What a score is made of, as ring slices: the same three states every
 * compliance donut uses, counted from the score's own records.
 */
import { METER_COLORS, type MeterSlice } from "./meterTones";
import type { ComplianceScore } from "../data/complianceScore";
import type { ReadinessItemStatus } from "../data/readinessEvidence";
import type { QaScore } from "../data/qaAudit";

export type LabelledSlice = MeterSlice & { label: string };

/** Audit Me's agency and site scores: every record the score checked. */
export function complianceScoreSlices(score: ComplianceScore): LabelledSlice[] {
  const rows = Object.values(score.breakdown);
  const sum = (key: "good" | "partial" | "bad") => rows.reduce((total, row) => total + row[key], 0);
  return [
    { key: "good", label: "In place", count: sum("good"), color: METER_COLORS.good },
    { key: "partial", label: "Due or in progress", count: sum("partial"), color: METER_COLORS.due },
    { key: "bad", label: "Overdue or missing", count: sum("bad"), color: METER_COLORS.missing },
  ];
}

/** DMH review readiness: evaluated checks only, the percent's own whole. */
export function dmhReadinessSlices(counts: Record<ReadinessItemStatus, number>): LabelledSlice[] {
  return [
    { key: "met", label: "Met", count: counts.met, color: METER_COLORS.good },
    { key: "at-risk", label: "At risk", count: counts["at-risk"], color: METER_COLORS.due },
    { key: "unmet", label: "Unmet", count: counts.unmet, color: METER_COLORS.missing },
  ];
}

/** A QA audit: answered items only, as the score itself counts them. */
export function qaScoreSlices(score: Pick<QaScore, "pass" | "fail">): LabelledSlice[] {
  return [
    { key: "pass", label: "Passed", count: score.pass, color: METER_COLORS.good },
    { key: "fail", label: "Failed", count: score.fail, color: METER_COLORS.missing },
  ];
}
