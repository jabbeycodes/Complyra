/** What the operator can decide about a waiting application. */
export type AgencyDecision = "active" | "rejected";

/** What the operator can do with an approved agency. */
export type AgencyAccess = "active" | "suspended";

/** The database's refusal while an agency is suspended (require_live_auth_session). */
export const AGENCY_SUSPENDED_CODE = "PT403";
export const AGENCY_SUSPENDED_MESSAGE = "Your agency's access is suspended. Contact Complyrer.";

export const AGENCY_REVIEW_REASON_MAX = 1000;

/** The reason as it is stored; the database applies the same rule. */
export function agencyReviewReason(reason: string): string {
  const text = reason.trim();
  if (!text || text.length > AGENCY_REVIEW_REASON_MAX) {
    throw new Error("Add a reason of up to 1,000 characters.");
  }
  return text;
}
