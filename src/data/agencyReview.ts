import type { AgencyStatus } from "./types";

/** What the operator can decide about a waiting application. */
export type AgencyDecision = Exclude<AgencyStatus, "pending">;

export const AGENCY_REVIEW_REASON_MAX = 1000;

/** The reason as it is stored; the database applies the same rule. */
export function agencyReviewReason(reason: string): string {
  const text = reason.trim();
  if (!text || text.length > AGENCY_REVIEW_REASON_MAX) {
    throw new Error("Add a reason of up to 1,000 characters.");
  }
  return text;
}
